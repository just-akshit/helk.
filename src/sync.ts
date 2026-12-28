// Client for the Go helk-sync server (server/cmd/helk-sync).
// Handles SHA-256 content hashing, deduplicated blob uploads/downloads,
// and pull-then-push delta sync using the server's monotonic `seq` cursor.

import { decryptPayload, deriveKey, encryptPayload, generateSalt, isEncryptedEnvelope } from './crypto.ts';
import type { SyncRecord } from './types';

export const E2E_SALT_ID = 'e2e-salt';

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error';

export interface OutboxEntry {
  seq: number;
  kind: SyncRecord['kind'];
  id: string;
  payload: unknown;
  deleted: boolean;
  updatedAt: number;
}

export interface PushResponse {
  accepted: string[];
  rejected: string[];
  serverSeq: number;
}

export interface PullResponse {
  changes: SyncRecord[];
  nextSeq: number;
  hasMore: boolean;
}

export interface SyncAdapters {
  getOutbox: () => Promise<OutboxEntry[]>;
  clearOutbox: (seqs: number[]) => Promise<void>;
  applyRemote: (changes: SyncRecord[]) => Promise<void>;
  getCursor: () => number;
  setCursor: (seq: number) => void;
  onStatus?: (status: SyncStatus, detail?: string) => void;
}

export interface SyncE2EOptions {
  /** Optional E2E encryption passphrase (or provider). */
  passphrase: string | (() => string | null | undefined);
  /** Optional salt getter/setter persisted by the caller (synced as unencrypted pref `e2e-salt`). */
  getSalt?: () => string | null | undefined;
  setSalt?: (saltB64: string) => void;
}

export interface SyncClientOptions {
  /** Optional bearer token (or provider) sent in Authorization header. */
  token?: string | (() => string | null | undefined);
  /** Optional client-side E2E encryption settings. */
  e2e?: SyncE2EOptions;
  /** Timeout for health/push/pull requests in ms (default 15s). */
  timeoutMs?: number;
  /** Timeout for blob HEAD/PUT/GET requests in ms (default 120s). */
  blobTimeoutMs?: number;
}

const DEVICE_ID_KEY = 'helk-device-id';
const SHA256_RE = /^[0-9a-f]{64}$/;
let memoryDeviceId: string | null = null;

function assertSha256(hash: string): void {
  if (!SHA256_RE.test(hash)) {
    throw new Error(`invalid sha256 hash: ${hash}`);
  }
}

/** Return a stable per-browser device UUID, falling back to memory if localStorage is blocked. */
export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    if (!memoryDeviceId) memoryDeviceId = crypto.randomUUID();
    return memoryDeviceId;
  }
}

/** Compute lowercase hex SHA-256 digest of bytes using Web Crypto without redundant copies. */
export async function sha256Hex(data: ArrayBuffer | Uint8Array | Blob): Promise<string> {
  let bytes: ArrayBuffer;
  if (data instanceof Blob) {
    bytes = await data.arrayBuffer();
  } else if (data instanceof Uint8Array) {
    bytes =
      data.byteOffset === 0 && data.byteLength === data.buffer.byteLength && data.buffer instanceof ArrayBuffer
        ? data.buffer
        : new Uint8Array(data).buffer;
  } else {
    bytes = data;
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class SyncClient {
  readonly baseUrl: string;
  readonly deviceId: string;
  private readonly token?: string | (() => string | null | undefined);
  private readonly e2e?: SyncE2EOptions;
  private memorySalt: string | null = null;
  private readonly timeoutMs: number;
  private readonly blobTimeoutMs: number;
  private syncing = false;

  constructor(baseUrl = 'http://localhost:8080', deviceId = getDeviceId(), opts: SyncClientOptions = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.deviceId = deviceId;
    this.token = opts.token;
    this.e2e = opts.e2e;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.blobTimeoutMs = opts.blobTimeoutMs ?? 120_000;
  }

  private getPassphrase(): string {
    if (!this.e2e) return '';
    const p = typeof this.e2e.passphrase === 'function' ? this.e2e.passphrase() : this.e2e.passphrase;
    return p || '';
  }

  private getSalt(): string {
    const s = this.e2e?.getSalt?.();
    return s || this.memorySalt || '';
  }

  private setSalt(saltB64: string): void {
    this.memorySalt = saltB64;
    this.e2e?.setSalt?.(saltB64);
  }

  /** Return the cached AES-256-GCM key when a passphrase and salt are both available, else null. */
  async getEncryptionKey(): Promise<CryptoKey | null> {
    const pass = this.getPassphrase();
    const salt = this.getSalt();
    if (!pass || !salt) return null;
    return deriveKey(pass, salt);
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = { ...extra };
    const tok = typeof this.token === 'function' ? this.token() : this.token;
    if (tok) out.Authorization = `Bearer ${tok}`;
    return out;
  }

  async health(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/healthz`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** HEAD /v1/blobs/:sha256 — lets us skip re-uploading identical PDFs/EPUBs. */
  async hasBlob(hash: string): Promise<boolean> {
    assertSha256(hash);
    const res = await fetch(`${this.baseUrl}/v1/blobs/${hash}`, {
      method: 'HEAD',
      headers: this.headers(),
      signal: AbortSignal.timeout(this.blobTimeoutMs),
    });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`blob check failed: ${res.status}`);
    return true;
  }

  /** Upload a blob only if the server does not already hold its SHA-256. */
  async uploadBlob(data: Blob | Uint8Array | ArrayBuffer, knownHash?: string): Promise<string> {
    const hash = knownHash ?? (await sha256Hex(data));
    assertSha256(hash);
    if (await this.hasBlob(hash)) return hash;
    const body: BodyInit =
      data instanceof Blob ? data : data instanceof Uint8Array ? (data as Uint8Array<ArrayBuffer>) : new Uint8Array(data);
    const res = await fetch(`${this.baseUrl}/v1/blobs/${hash}`, {
      method: 'PUT',
      headers: this.headers({ 'Content-Type': 'application/octet-stream' }),
      body,
      signal: AbortSignal.timeout(this.blobTimeoutMs),
    });
    if (!res.ok) throw new Error(`blob upload failed: ${res.status}`);
    return hash;
  }

  /** Download a blob by SHA-256. */
  async downloadBlob(hash: string): Promise<Blob> {
    assertSha256(hash);
    const res = await fetch(`${this.baseUrl}/v1/blobs/${hash}`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(this.blobTimeoutMs),
    });
    if (!res.ok) throw new Error(`blob download failed: ${res.status}`);
    return res.blob();
  }

  async push(changes: SyncRecord[]): Promise<PushResponse> {
    const res = await fetch(`${this.baseUrl}/v1/sync/push`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ deviceId: this.deviceId, changes }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`push failed: ${res.status}`);
    return res.json() as Promise<PushResponse>;
  }

  async pull(since: number, limit = 500): Promise<PullResponse> {
    const res = await fetch(`${this.baseUrl}/v1/sync/pull?since=${since}&limit=${limit}`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`pull failed: ${res.status}`);
    return res.json() as Promise<PullResponse>;
  }

  /**
   * Run one pull-then-push sync cycle.
   * Pulls every page past `getCursor()` first, then pushes queued outbox entries.
   * Only clears accepted entries from the outbox; throws if any entries are rejected.
   */
  async syncOnce(adapters: SyncAdapters): Promise<{ pulled: number; pushed: number; rejected: string[] }> {
    if (this.syncing) return { pulled: 0, pushed: 0, rejected: [] };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      adapters.onStatus?.('offline');
      return { pulled: 0, pushed: 0, rejected: [] };
    }

    this.syncing = true;
    adapters.onStatus?.('syncing');
    let pulled = 0;
    let pushed = 0;

    try {
      let cursor = adapters.getCursor();
      let hasMore = true;
      while (hasMore) {
        const page = await this.pull(cursor);
        if (page.hasMore && page.nextSeq <= cursor) {
          throw new Error(`pull cursor did not advance (cursor=${cursor}, nextSeq=${page.nextSeq})`);
        }
        if (page.changes.length > 0) {
          // Adopt the synced E2E salt before decrypting any record in the same page.
          for (const rec of page.changes) {
            if (rec.kind === 'pref' && rec.id === E2E_SALT_ID && !rec.deleted && rec.payload && typeof rec.payload === 'object') {
              const s = (rec.payload as { salt?: unknown }).salt;
              if (typeof s === 'string' && s) this.setSalt(s);
            }
          }
          const encKey = await this.getEncryptionKey();
          const decoded: SyncRecord[] = [];
          for (const rec of page.changes) {
            if (rec.kind === 'pref' && rec.id === E2E_SALT_ID) {
              decoded.push(rec);
              continue;
            }
            if (isEncryptedEnvelope(rec.payload)) {
              decoded.push({
                ...rec,
                payload: await decryptPayload(encKey, rec.kind, rec.id, rec.payload),
              });
            } else {
              decoded.push(rec);
            }
          }
          await adapters.applyRemote(decoded);
          pulled += decoded.length;
        }
        cursor = page.nextSeq;
        adapters.setCursor(cursor);
        hasMore = page.hasMore;
      }

      const pass = this.getPassphrase();
      let saltRec: SyncRecord | null = null;
      if (pass && !this.getSalt()) {
        const salt = generateSalt();
        this.setSalt(salt);
        saltRec = {
          kind: 'pref',
          id: E2E_SALT_ID,
          payload: { salt },
          deleted: false,
          updatedAt: Date.now(),
          deviceId: this.deviceId,
        };
      }

      const pending = await adapters.getOutbox();
      let rejected: string[] = [];
      if (pending.length > 0 || saltRec) {
        const encKey = pass ? await deriveKey(pass, this.getSalt()) : null;
        const records: SyncRecord[] = [];
        if (saltRec) records.push(saltRec);
        for (const e of pending) {
          const isSalt = e.kind === 'pref' && e.id === E2E_SALT_ID;
          const rawPayload = e.deleted ? null : e.payload;
          const payload =
            encKey && !isSalt && rawPayload != null
              ? await encryptPayload(encKey, e.kind, e.id, rawPayload)
              : rawPayload;
          records.push({
            kind: e.kind,
            id: e.id,
            payload,
            deleted: e.deleted,
            updatedAt: e.updatedAt,
            deviceId: this.deviceId,
          });
        }
        const resp = await this.push(records);
        const acceptedSet = new Set(resp.accepted ?? []);
        rejected = resp.rejected ?? [];
        const rejectedSet = new Set(rejected);
        const acceptedSeqs = pending
          .filter((e) => {
            const key = `${e.kind}:${e.id}`;
            return acceptedSet.has(key) && !rejectedSet.has(key);
          })
          .map((e) => e.seq);
        if (acceptedSeqs.length > 0) {
          await adapters.clearOutbox(acceptedSeqs);
          pushed = acceptedSeqs.length;
        }
        if (rejected.length > 0) {
          throw new Error(`sync push rejected ${rejected.length} record(s): ${rejected.join(', ')}`);
        }
      }

      adapters.onStatus?.('idle');
      return { pulled, pushed, rejected };
    } catch (err) {
      adapters.onStatus?.('error', err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      this.syncing = false;
    }
  }
}
