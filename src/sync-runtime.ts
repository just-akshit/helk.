// Opt-in browser sync wiring (Phase 3.4, 3.5 & 3.6 C1/C2).
// Zero network calls and zero DOM changes unless localStorage['helk-sync-url'] is configured.

import { clearKeyCache, decryptBlob, encryptBlob } from './crypto.ts';
import { SyncClient, getDeviceId, sha256Hex, type OutboxEntry, type SyncStatus } from './sync.ts';
import type { BookMeta, Note, Shelf, SyncRecord } from './types.ts';

export const SYNC_URL_KEY = 'helk-sync-url';
export const SYNC_TOKEN_KEY = 'helk-sync-token';
export const SYNC_PASSPHRASE_KEY = 'helk-sync-passphrase';
export const SYNC_SALT_KEY = 'helk-sync-salt';
export const SYNC_CURSOR_KEY = 'helk-sync-cursor';
export const SHELF_TOMBSTONES_KEY = 'helk-sync-shelf-tombstones';
export const MAX_BLOB_BYTES = 250 * 1024 * 1024; // matches Go server default MaxSizeBytes

const LOCAL_BOOK_KEYS = [
  'spread',
  'openedAt',
  'side',
  'back',
  'near',
  'flagNames',
  'progressUpdatedAt',
  'progressDeviceId',
  'bookmarksUpdatedAt',
  'bookmarksDeviceId',
] as const;

export interface MarksRow {
  key: string;
  bookId: string;
  page: number;
  strokes: unknown[];
  deleted?: boolean;
  updatedAt?: number;
  deviceId?: string;
}

export interface StoreBridge {
  getOutbox: () => Promise<OutboxEntry[]>;
  clearOutbox: (seqs: number[]) => Promise<void>;
  getNote: (id: string) => Promise<Note | undefined>;
  putNote: (note: Note, opts?: { fromSync?: boolean }) => Promise<void>;
  getMarksRow?: (key: string) => Promise<MarksRow | undefined>;
  putMarks?: (
    bookId: string,
    page: number,
    strokes: unknown[],
    opts?: { fromSync?: boolean; updatedAt?: number; deviceId?: string },
  ) => Promise<void>;
  getBook?: (id: string) => Promise<BookMeta | undefined>;
  listBooks?: () => Promise<BookMeta[]>;
  putBook?: (book: BookMeta, opts?: { fromSync?: boolean }) => Promise<void>;
  deleteBook?: (id: string, opts?: { fromSync?: boolean }) => Promise<void>;
  getFile?: (id: string) => Promise<Blob | undefined>;
  putFile?: (id: string, blob: Blob) => Promise<void>;
  getCover?: (id: string) => Promise<Blob | undefined>;
  getOwnCover?: (id: string) => Promise<Blob | undefined>;
  putCover?: (id: string, blob: Blob, own?: boolean) => Promise<void>;
  loadShelves?: () => Shelf[];
  saveShelves?: (list: Shelf[], opts?: { fromSync?: boolean }) => void;
}

function readKey(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeKey(key: string, val: string): void {
  try {
    if (val) localStorage.setItem(key, val);
    else localStorage.removeItem(key);
  } catch {
    /* ignore blocked storage */
  }
}

function readShelfTombstones(): Record<string, { updatedAt: number; deviceId?: string }> {
  try {
    const parsed = JSON.parse(readKey(SHELF_TOMBSTONES_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeShelfTombstones(map: Record<string, { updatedAt: number; deviceId?: string }>): void {
  writeKey(SHELF_TOMBSTONES_KEY, Object.keys(map).length ? JSON.stringify(map) : '');
}

/** Exact client-side parity with Go's wins(incoming, existing) in server/internal/sync/sync.go. */
export function remoteWins(
  local: { updatedAt?: number; deviceId?: string } | undefined,
  rec: Pick<SyncRecord, 'updatedAt' | 'deviceId'>,
): boolean {
  if (!local) return true;
  const localTs = local.updatedAt ?? 0;
  if (rec.updatedAt !== localTs) return rec.updatedAt > localTs;
  return rec.deviceId > (local.deviceId ?? '');
}

/** Validate and normalize a sync server URL. Throws a user-facing Error if invalid. */
export function validateSyncUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Enter a server URL.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Server URL must start with http:// or https://.');
  }
  return parsed.href.replace(/\/+$/, '');
}

export function readSyncConfig(): { url: string; token: string; passphrase: string } {
  return {
    url: readKey(SYNC_URL_KEY).trim(),
    token: readKey(SYNC_TOKEN_KEY),
    passphrase: readKey(SYNC_PASSPHRASE_KEY),
  };
}

export function saveSyncConfig(url: string, token: string, passphrase = ''): string {
  const clean = validateSyncUrl(url);
  if (readKey(SYNC_URL_KEY).trim() !== clean) {
    writeKey(SYNC_CURSOR_KEY, '');
    writeKey(SYNC_SALT_KEY, '');
  }
  writeKey(SYNC_URL_KEY, clean);
  writeKey(SYNC_TOKEN_KEY, token.trim());
  writeKey(SYNC_PASSPHRASE_KEY, passphrase);
  return clean;
}

export function clearSyncConfig(): void {
  writeKey(SYNC_URL_KEY, '');
  writeKey(SYNC_TOKEN_KEY, '');
  writeKey(SYNC_PASSPHRASE_KEY, '');
  writeKey(SYNC_SALT_KEY, '');
  writeKey(SYNC_CURSOR_KEY, '');
  clearKeyCache();
  teardownActive();
}

export async function testSyncConnection(rawUrl: string, token: string): Promise<{ ok: boolean; message: string }> {
  let clean: string;
  try {
    clean = validateSyncUrl(rawUrl);
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  const client = new SyncClient(clean, getDeviceId(), {
    token: token.trim() || undefined,
    timeoutMs: 8000,
  });
  const healthy = await client.health();
  if (!healthy) return { ok: false, message: 'Server unreachable (/healthz failed).' };
  try {
    await client.pull(0, 1);
    return { ok: true, message: 'Connected.' };
  } catch (err) {
    const msg = (err as Error).message || 'auth check failed';
    return { ok: false, message: msg.includes('401') ? 'Reachable, but token rejected (401).' : msg };
  }
}

/** Download a blob and verify its SHA-256 matches `expectedHash` before returning it. */
export async function downloadVerifiedBlob(client: Pick<SyncClient, 'downloadBlob'>, expectedHash: string): Promise<Blob> {
  const blob = await client.downloadBlob(expectedHash);
  const actual = await sha256Hex(blob);
  if (actual !== expectedHash) {
    throw new Error(`blob checksum mismatch (expected ${expectedHash.slice(0, 8)}, got ${actual.slice(0, 8)})`);
  }
  return blob;
}

export interface BlobSyncOptions {
  uploaded?: Set<string>;
  skipped?: Set<string>;
  maxBytes?: number;
  encKey?: CryptoKey | null;
  onProgress?: (detail: string) => void;
}

/**
 * Download an encrypted blob, verify ciphertext SHA-256, decrypt, and verify plaintext SHA-256.
 */
async function downloadDecryptedBlob(
  client: Pick<SyncClient, 'downloadBlob'>,
  encKey: CryptoKey,
  encHash: string,
  plainHash?: string,
): Promise<Blob> {
  const encBlob = await downloadVerifiedBlob(client, encHash);
  const plainBytes = await decryptBlob(encKey, encBlob);
  if (plainHash) {
    const actual = await sha256Hex(plainBytes);
    if (actual !== plainHash) {
      throw new Error(`decrypted blob checksum mismatch (expected ${plainHash.slice(0, 8)}, got ${actual.slice(0, 8)})`);
    }
  }
  return new Blob([plainBytes]);
}

/**
 * Sequential blob sync: uploads local files/covers (HEAD dedup, lazy fileSha256 backfill,
 * optional E2E encryption, client ceiling & 413 skip-set) and eagerly downloads missing tiny covers.
 * Full PDFs/EPUBs download lazily on open via `ensureLocalBookFile`.
 */
export async function syncBlobs(
  client: Pick<SyncClient, 'hasBlob' | 'uploadBlob' | 'downloadBlob'> & { getEncryptionKey?: () => Promise<CryptoKey | null> },
  store: Pick<StoreBridge, 'listBooks' | 'putBook' | 'getFile' | 'getCover' | 'getOwnCover' | 'putCover'>,
  opts: BlobSyncOptions = {},
): Promise<{ uploaded: number; downloadedCovers: number; skipped: number }> {
  if (!store.listBooks) return { uploaded: 0, downloadedCovers: 0, skipped: 0 };
  const uploadedSet = opts.uploaded ?? new Set<string>();
  const skippedSet = opts.skipped ?? new Set<string>();
  const maxBytes = opts.maxBytes ?? MAX_BLOB_BYTES;
  const encKey = opts.encKey !== undefined ? opts.encKey : (await client.getEncryptionKey?.()) ?? null;

  const books = await store.listBooks();
  let uploaded = 0;
  let downloadedCovers = 0;
  let skipped = 0;

  const tryUpload = async (blob: Blob | Uint8Array<ArrayBuffer>, hash: string, label: string) => {
    if (uploadedSet.has(hash) || skippedSet.has(hash)) return;
    const size = blob instanceof Blob ? blob.size : blob.byteLength;
    if (size > maxBytes) {
      skippedSet.add(hash);
      skipped++;
      opts.onProgress?.(`Skipped ${label} (> ${Math.round(maxBytes / (1024 * 1024))} MiB)`);
      return;
    }
    try {
      opts.onProgress?.(`Syncing ${label}…`);
      await client.uploadBlob(blob, hash);
      uploadedSet.add(hash);
      uploaded++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('413')) {
        skippedSet.add(hash);
        skipped++;
        opts.onProgress?.(`Server rejected ${label} (413 too large)`);
        return;
      }
      throw err;
    }
  };

  for (const book of books) {
    // 1. File upload (with lazy fileSha256 backfill for pre-existing books).
    if (store.getFile) {
      const fileBlob = await store.getFile(book.id);
      if (fileBlob) {
        let hash = book.fileSha256;
        if (!hash && store.putBook) {
          hash = await sha256Hex(fileBlob);
          book.fileSha256 = hash;
          await store.putBook(book);
        }
        if (encKey) {
          if (book.fileEncSha256 && (uploadedSet.has(book.fileEncSha256) || skippedSet.has(book.fileEncSha256))) {
            /* already synced or skipped */
          } else if (book.fileEncSha256 && (await client.hasBlob(book.fileEncSha256))) {
            uploadedSet.add(book.fileEncSha256);
          } else if (fileBlob.size + 29 > maxBytes) {
            const key = book.fileEncSha256 || hash || book.id;
            skippedSet.add(key);
            skipped++;
            opts.onProgress?.(`Skipped ${book.title || book.fileName} (> ${Math.round(maxBytes / (1024 * 1024))} MiB)`);
          } else {
            const encBytes = await encryptBlob(encKey, fileBlob);
            const encHash = await sha256Hex(encBytes);
            if (book.fileEncSha256 !== encHash && store.putBook) {
              book.fileEncSha256 = encHash;
              await store.putBook(book);
            }
            await tryUpload(encBytes, encHash, book.title || book.fileName);
          }
        } else if (hash) {
          await tryUpload(fileBlob, hash, book.title || book.fileName);
        }
      }
    }

    // 2. Cover upload or eager background download.
    const isOwn = book.look && book.look.coverMode === 'own';
    const localCover = isOwn ? await store.getOwnCover?.(book.id) : await store.getCover?.(book.id);

    if (localCover && book.coverSha256) {
      if (encKey) {
        if (book.coverEncSha256 && (uploadedSet.has(book.coverEncSha256) || skippedSet.has(book.coverEncSha256))) {
          /* already synced or skipped */
        } else if (book.coverEncSha256 && (await client.hasBlob(book.coverEncSha256))) {
          uploadedSet.add(book.coverEncSha256);
        } else {
          const encBytes = await encryptBlob(encKey, localCover);
          const encHash = await sha256Hex(encBytes);
          if (book.coverEncSha256 !== encHash && store.putBook) {
            book.coverEncSha256 = encHash;
            await store.putBook(book);
          }
          await tryUpload(encBytes, encHash, `cover: ${book.title || book.id}`);
        }
      } else {
        await tryUpload(localCover, book.coverSha256, `cover: ${book.title || book.id}`);
      }
    } else if (!localCover && store.putCover) {
      if (book.coverEncSha256) {
        if (!encKey) throw new Error('Sync passphrase required');
        const cov = await downloadDecryptedBlob(client, encKey, book.coverEncSha256, book.coverSha256);
        await store.putCover(book.id, cov, !!isOwn);
        downloadedCovers++;
      } else if (book.coverSha256) {
        const cov = await downloadVerifiedBlob(client, book.coverSha256);
        await store.putCover(book.id, cov, !!isOwn);
        downloadedCovers++;
      }
    }
  }

  return { uploaded, downloadedCovers, skipped };
}

/**
 * Apply pulled records (note, book, progress, bookmark, shelf) using LWW + deviceId tie-break.
 * Every write passes `{ fromSync: true }` to prevent echo loops into the outbox.
 */
export async function applyRemoteRecords(
  store: Pick<
    StoreBridge,
    'getNote' | 'putNote' | 'getMarksRow' | 'putMarks' | 'getBook' | 'putBook' | 'deleteBook' | 'loadShelves' | 'saveShelves'
  >,
  changes: SyncRecord[],
): Promise<{ noteBookIds: string[]; markBookIds: string[]; libraryChanged: boolean }> {
  const noteBookIds = new Set<string>();
  const markBookIds = new Set<string>();
  let libraryChanged = false;
  let shelves: Shelf[] | null = null;
  let shelvesDirty = false;
  let tombstones: Record<string, { updatedAt: number; deviceId?: string }> | null = null;
  let tombsDirty = false;

  for (const rec of changes) {
    if (rec.kind === 'note') {
      const local = await store.getNote(rec.id);
      if (!remoteWins(local, rec)) continue;
      if (rec.deleted) {
        const base: Note = local ?? {
          id: rec.id,
          bookId: '',
          page: 0,
          anchor: { kind: 'rect', x: 0, y: 0, w: 0, h: 0 },
          color: '',
          body: '',
          createdAt: rec.updatedAt,
          updatedAt: rec.updatedAt,
          deviceId: rec.deviceId,
        };
        await store.putNote(
          { ...base, body: '', deleted: true, updatedAt: rec.updatedAt, deviceId: rec.deviceId },
          { fromSync: true },
        );
        if (base.bookId) noteBookIds.add(base.bookId);
      } else if (rec.payload && typeof rec.payload === 'object') {
        const merged: Note = {
          ...(rec.payload as Note),
          id: rec.id,
          updatedAt: rec.updatedAt,
          deviceId: rec.deviceId,
          deleted: false,
        };
        await store.putNote(merged, { fromSync: true });
        if (merged.bookId) noteBookIds.add(merged.bookId);
        if (local?.bookId) noteBookIds.add(local.bookId);
      }
      continue;
    }

    if (rec.kind === 'book' && store.getBook && store.putBook && store.deleteBook) {
      const local = await store.getBook(rec.id);
      if (!remoteWins(local, rec)) continue;
      if (rec.deleted) {
        if (local) {
          await store.deleteBook(rec.id, { fromSync: true });
          libraryChanged = true;
        }
      } else if (rec.payload && typeof rec.payload === 'object') {
        const merged: Record<string, unknown> = {
          ...(local ?? {}),
          ...(rec.payload as BookMeta),
          id: rec.id,
          bookmarks: local?.bookmarks ?? (rec.payload as BookMeta).bookmarks ?? [],
          updatedAt: rec.updatedAt,
          deviceId: rec.deviceId,
        };
        if (local) {
          for (const k of LOCAL_BOOK_KEYS) {
            if (local[k] !== undefined) merged[k] = local[k];
          }
        }
        await store.putBook(merged as unknown as BookMeta, { fromSync: true });
        libraryChanged = true;
      }
      continue;
    }

    if (rec.kind === 'progress' && store.getBook && store.putBook) {
      const local = await store.getBook(rec.id);
      if (!local || rec.deleted || !rec.payload || typeof rec.payload !== 'object') continue;
      if (!remoteWins({ updatedAt: local.progressUpdatedAt, deviceId: local.progressDeviceId }, rec)) continue;
      const p = rec.payload as Partial<BookMeta>;
      const next: BookMeta = {
        ...local,
        ...(p.spread !== undefined ? { spread: p.spread } : {}),
        ...(p.openedAt !== undefined ? { openedAt: p.openedAt } : {}),
        progressUpdatedAt: rec.updatedAt,
        progressDeviceId: rec.deviceId,
      };
      // Clear optional position fields when absent/null remotely so they don't stick.
      const mutable = next as unknown as Record<string, unknown>;
      for (const k of ['side', 'back', 'near'] as const) {
        if (p[k] === undefined || p[k] === null) delete mutable[k];
        else mutable[k] = p[k];
      }
      await store.putBook(next, { fromSync: true });
      libraryChanged = true;
      continue;
    }

    if (rec.kind === 'bookmark' && store.getBook && store.putBook) {
      const local = await store.getBook(rec.id);
      if (!local || rec.deleted || !rec.payload || typeof rec.payload !== 'object') continue;
      if (!remoteWins({ updatedAt: local.bookmarksUpdatedAt, deviceId: local.bookmarksDeviceId }, rec)) continue;
      const p = rec.payload as { bookmarks?: BookMeta['bookmarks']; flagNames?: Record<string, string> };
      await store.putBook(
        {
          ...local,
          bookmarks: p.bookmarks ?? [],
          ...(p.flagNames !== undefined ? { flagNames: p.flagNames } : {}),
          bookmarksUpdatedAt: rec.updatedAt,
          bookmarksDeviceId: rec.deviceId,
        },
        { fromSync: true },
      );
      libraryChanged = true;
      continue;
    }

    if (rec.kind === 'mark' && store.getMarksRow && store.putMarks) {
      const local = await store.getMarksRow(rec.id);
      if (!remoteWins(local, rec)) continue;
      const sep = rec.id.lastIndexOf('|');
      const fallbackBookId = sep > 0 ? rec.id.slice(0, sep) : '';
      const fallbackPage = sep > 0 ? Number(rec.id.slice(sep + 1)) : NaN;
      const p = !rec.deleted && rec.payload && typeof rec.payload === 'object'
        ? (rec.payload as { bookId?: string; page?: number; strokes?: unknown[] })
        : null;
      const bookId = p?.bookId || fallbackBookId;
      const page = p?.page ?? fallbackPage;
      if (!bookId || !Number.isInteger(page) || page <= 0) continue;
      await store.putMarks(bookId, page, rec.deleted ? [] : (p?.strokes ?? []), {
        fromSync: true,
        updatedAt: rec.updatedAt,
        deviceId: rec.deviceId,
      });
      markBookIds.add(bookId);
      continue;
    }

    if (rec.kind === 'shelf' && store.loadShelves && store.saveShelves) {
      if (!shelves) shelves = [...store.loadShelves()];
      if (!tombstones) tombstones = readShelfTombstones();
      const idx = shelves.findIndex((s) => s.id === rec.id);
      const local = idx >= 0 ? shelves[idx] : tombstones[rec.id];
      if (!remoteWins(local, rec)) continue;
      if (rec.deleted) {
        if (idx >= 0) {
          shelves.splice(idx, 1);
          shelvesDirty = true;
        }
        tombstones[rec.id] = { updatedAt: rec.updatedAt, deviceId: rec.deviceId };
        tombsDirty = true;
      } else if (rec.payload && typeof rec.payload === 'object') {
        const next: Shelf = {
          ...(rec.payload as Shelf),
          id: rec.id,
          updatedAt: rec.updatedAt,
          deviceId: rec.deviceId,
        };
        if (idx >= 0) shelves[idx] = next;
        else shelves.push(next);
        if (tombstones[rec.id]) {
          delete tombstones[rec.id];
          tombsDirty = true;
        }
        shelvesDirty = true;
      }
    }
  }

  if (tombsDirty && tombstones) writeShelfTombstones(tombstones);
  if (shelvesDirty && shelves && store.saveShelves) {
    store.saveShelves(shelves, { fromSync: true });
    libraryChanged = true;
  }

  return { noteBookIds: [...noteBookIds], markBookIds: [...markBookIds], libraryChanged };
}

function makeStatusPill(): { set: (status: SyncStatus, detail?: string) => void; remove: () => void } {
  document.getElementById('sync-pill')?.remove();
  const pill = document.createElement('div');
  pill.id = 'sync-pill';
  pill.setAttribute('aria-live', 'polite');
  pill.style.cssText =
    'position:fixed;right:12px;bottom:12px;z-index:20;padding:4px 9px;border-radius:999px;' +
    'font:11px/1.2 system-ui,sans-serif;background:rgba(20,20,20,.65);color:#fff;pointer-events:none;opacity:.85;';
  document.body.appendChild(pill);
  return {
    set: (status, detail) => {
      pill.textContent = status === 'idle' ? 'Sync: ok' : `Sync: ${status}`;
      pill.title = detail || '';
      pill.style.opacity = status === 'idle' ? '0.45' : '0.92';
    },
    remove: () => pill.remove(),
  };
}

let activeClient: SyncClient | null = null;
let activeTeardown: (() => void) | null = null;
let activeRun: (() => Promise<{ ok: boolean; error?: string }>) | null = null;

function teardownActive(): void {
  if (activeTeardown) {
    activeTeardown();
    activeTeardown = null;
  }
  activeRun = null;
  activeClient = null;
}

export function triggerSyncNow(): Promise<{ ok: boolean; error?: string }> {
  return activeRun ? activeRun() : Promise.resolve({ ok: false, error: 'Not connected.' });
}

/** Lazy on-open download of a book's PDF/EPUB blob with SHA-256 verification (and E2E decryption when `encHash` is set). */
export async function ensureLocalBookFile(
  bookId: string,
  expectedHash: string,
  store: Pick<StoreBridge, 'putFile'>,
  expectedEncHash?: string,
): Promise<Blob | null> {
  if (!activeClient || !store.putFile) return null;
  let blob: Blob;
  if (expectedEncHash) {
    const encKey = await activeClient.getEncryptionKey();
    if (!encKey) throw new Error('Sync passphrase required');
    blob = await downloadDecryptedBlob(activeClient, encKey, expectedEncHash, expectedHash);
  } else {
    blob = await downloadVerifiedBlob(activeClient, expectedHash);
  }
  await store.putFile(bookId, blob);
  return blob;
}

export function initSync(store: StoreBridge): SyncClient | null {
  teardownActive();
  const url = readKey(SYNC_URL_KEY).trim();
  if (!url) return null;

  const client = new SyncClient(url, getDeviceId(), {
    token: () => readKey(SYNC_TOKEN_KEY) || null,
    e2e: {
      passphrase: () => readKey(SYNC_PASSPHRASE_KEY) || null,
      getSalt: () => readKey(SYNC_SALT_KEY) || null,
      setSalt: (s) => writeKey(SYNC_SALT_KEY, s),
    },
  });
  activeClient = client;
  const pill = makeStatusPill();
  const uploadedHashes = new Set<string>();
  const skippedHashes = new Set<string>();

  const applyRemote = async (changes: SyncRecord[]) => {
    const { noteBookIds, markBookIds, libraryChanged } = await applyRemoteRecords(store, changes);
    if (typeof window !== 'undefined') {
      if (noteBookIds.length) {
        window.dispatchEvent(new CustomEvent('helk-notes-changed', { detail: { bookIds: noteBookIds } }));
      }
      if (markBookIds.length) {
        window.dispatchEvent(new CustomEvent('helk-marks-changed', { detail: { bookIds: markBookIds } }));
      }
      if (libraryChanged) {
        window.dispatchEvent(new CustomEvent('helk-library-changed'));
      }
    }
  };

  let timer = 0;
  let running = false;
  const run = async (): Promise<{ ok: boolean; error?: string }> => {
    if (running) return { ok: true };
    running = true;
    try {
      await client.syncOnce({
        getOutbox: () => store.getOutbox(),
        clearOutbox: (seqs) => store.clearOutbox(seqs),
        applyRemote,
        getCursor: () => Number(readKey(SYNC_CURSOR_KEY)) || 0,
        setCursor: (seq) => writeKey(SYNC_CURSOR_KEY, String(seq)),
        onStatus: pill.set,
      });
      const blobRes = await syncBlobs(client, store, {
        uploaded: uploadedHashes,
        skipped: skippedHashes,
        onProgress: (detail) => pill.set('syncing', detail),
      });
      pill.set('idle', blobRes.skipped ? `${blobRes.skipped} oversized blob(s) skipped` : '');
      if (blobRes.downloadedCovers > 0 && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('helk-library-changed'));
      }
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn('sync failed', err);
      pill.set('error', message);
      return { ok: false, error: message };
    } finally {
      running = false;
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = window.setTimeout(run, 2000);
  };

  window.addEventListener('focus', run);
  window.addEventListener('online', run);
  window.addEventListener('helk-outbox', schedule);
  activeRun = run;
  activeTeardown = () => {
    clearTimeout(timer);
    window.removeEventListener('focus', run);
    window.removeEventListener('online', run);
    window.removeEventListener('helk-outbox', schedule);
    pill.remove();
  };
  run();
  return client;
}
