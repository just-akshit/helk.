// Client for the Go helk-sync server (server/cmd/helk-sync).
// Handles SHA-256 content hashing, deduplicated blob uploads/downloads,
// and pull-then-push delta sync using the server's monotonic `seq` cursor.

import type { SyncRecord } from './types';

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

const DEVICE_ID_KEY = 'helk-device-id';

/** Return a stable per-browser device UUID, creating one on first run. */
export function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

/** Compute lowercase hex SHA-256 digest of bytes using Web Crypto. */
export async function sha256Hex(data: ArrayBuffer | Uint8Array | Blob): Promise<string> {
  const bytes =
    data instanceof Blob
      ? await data.arrayBuffer()
      : data instanceof Uint8Array
        ? new Uint8Array(data).buffer
        : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class SyncClient {
  readonly baseUrl: string;
  readonly deviceId: string;
  private syncing = false;

  constructor(baseUrl = 'http://localhost:8080', deviceId = getDeviceId()) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.deviceId = deviceId;
  }

  async health(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/healthz`);
      return res.ok;
    } catch {
      return false;
    }
  }

  /** HEAD /v1/blobs/:sha256 — lets us skip re-uploading identical PDFs/EPUBs. */
  async hasBlob(hash: string): Promise<boolean> {
    const res = await fetch(`${this.baseUrl}/v1/blobs/${hash}`, { method: 'HEAD' });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`blob check failed: ${res.status}`);
    return true;
  }

  /** Upload a blob only if the server does not already hold its SHA-256. */
  async uploadBlob(data: Blob | Uint8Array | ArrayBuffer, knownHash?: string): Promise<string> {
    const hash = knownHash ?? (await sha256Hex(data));
    if (await this.hasBlob(hash)) return hash;
    const body = data instanceof Blob ? data : new Uint8Array(data instanceof ArrayBuffer ? data : new Uint8Array(data));
    const res = await fetch(`${this.baseUrl}/v1/blobs/${hash}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body,
    });
    if (!res.ok) throw new Error(`blob upload failed: ${res.status}`);
    return hash;
  }

  /** Download a blob by SHA-256. */
  async downloadBlob(hash: string): Promise<Blob> {
    const res = await fetch(`${this.baseUrl}/v1/blobs/${hash}`);
    if (!res.ok) throw new Error(`blob download failed: ${res.status}`);
    return res.blob();
  }

  async push(changes: SyncRecord[]): Promise<PushResponse> {
    const res = await fetch(`${this.baseUrl}/v1/sync/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: this.deviceId, changes }),
    });
    if (!res.ok) throw new Error(`push failed: ${res.status}`);
    return res.json() as Promise<PushResponse>;
  }

  async pull(since: number, limit = 500): Promise<PullResponse> {
    const res = await fetch(`${this.baseUrl}/v1/sync/pull?since=${since}&limit=${limit}`);
    if (!res.ok) throw new Error(`pull failed: ${res.status}`);
    return res.json() as Promise<PullResponse>;
  }

  /**
   * Run one pull-then-push sync cycle.
   * Pulls every page past `getCursor()` first, then pushes queued outbox entries.
   */
  async syncOnce(adapters: SyncAdapters): Promise<{ pulled: number; pushed: number }> {
    if (this.syncing) return { pulled: 0, pushed: 0 };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      adapters.onStatus?.('offline');
      return { pulled: 0, pushed: 0 };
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
        if (page.changes.length > 0) {
          await adapters.applyRemote(page.changes);
          pulled += page.changes.length;
        }
        cursor = page.nextSeq;
        adapters.setCursor(cursor);
        hasMore = page.hasMore;
      }

      const pending = await adapters.getOutbox();
      if (pending.length > 0) {
        const records: SyncRecord[] = pending.map((e) => ({
          kind: e.kind,
          id: e.id,
          payload: e.deleted ? null : e.payload,
          deleted: e.deleted,
          updatedAt: e.updatedAt,
          deviceId: this.deviceId,
        }));
        await this.push(records);
        await adapters.clearOutbox(pending.map((e) => e.seq));
        pushed = pending.length;
      }

      adapters.onStatus?.('idle');
      return { pulled, pushed };
    } catch (err) {
      adapters.onStatus?.('error', err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      this.syncing = false;
    }
  }
}
