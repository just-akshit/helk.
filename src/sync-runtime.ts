// Opt-in browser sync wiring (Phase 3.4, 3.5 & 3.6 C1).
// Zero network calls and zero DOM changes unless localStorage['helk-sync-url'] is configured.

import { SyncClient, getDeviceId, type OutboxEntry, type SyncStatus } from './sync.ts';
import type { BookMeta, Note, Shelf, SyncRecord } from './types.ts';

export const SYNC_URL_KEY = 'helk-sync-url';
export const SYNC_TOKEN_KEY = 'helk-sync-token';
export const SYNC_CURSOR_KEY = 'helk-sync-cursor';
export const SHELF_TOMBSTONES_KEY = 'helk-sync-shelf-tombstones';

export interface StoreBridge {
  getOutbox: () => Promise<OutboxEntry[]>;
  clearOutbox: (seqs: number[]) => Promise<void>;
  getNote: (id: string) => Promise<Note | undefined>;
  putNote: (note: Note, opts?: { fromSync?: boolean }) => Promise<void>;
  getBook?: (id: string) => Promise<BookMeta | undefined>;
  putBook?: (book: BookMeta, opts?: { fromSync?: boolean }) => Promise<void>;
  deleteBook?: (id: string, opts?: { fromSync?: boolean }) => Promise<void>;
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

export function readSyncConfig(): { url: string; token: string } {
  return { url: readKey(SYNC_URL_KEY).trim(), token: readKey(SYNC_TOKEN_KEY) };
}

export function saveSyncConfig(url: string, token: string): string {
  const clean = validateSyncUrl(url);
  if (readKey(SYNC_URL_KEY).trim() !== clean) writeKey(SYNC_CURSOR_KEY, '');
  writeKey(SYNC_URL_KEY, clean);
  writeKey(SYNC_TOKEN_KEY, token.trim());
  return clean;
}

export function clearSyncConfig(): void {
  writeKey(SYNC_URL_KEY, '');
  writeKey(SYNC_TOKEN_KEY, '');
  writeKey(SYNC_CURSOR_KEY, '');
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

/**
 * Apply pulled records (note, book, progress, bookmark, shelf) using LWW + deviceId tie-break.
 * Every write passes `{ fromSync: true }` to prevent echo loops into the outbox.
 */
export async function applyRemoteRecords(
  store: Pick<StoreBridge, 'getNote' | 'putNote' | 'getBook' | 'putBook' | 'deleteBook' | 'loadShelves' | 'saveShelves'>,
  changes: SyncRecord[],
): Promise<{ noteBookIds: string[]; libraryChanged: boolean }> {
  const noteBookIds = new Set<string>();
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
        const merged: BookMeta = {
          ...(local ?? {}),
          ...(rec.payload as BookMeta),
          id: rec.id,
          bookmarks: local?.bookmarks ?? (rec.payload as BookMeta).bookmarks ?? [],
          // Preserve locally-newer progress & bookmark fields.
          ...(local?.spread !== undefined ? { spread: local.spread } : {}),
          ...(local?.openedAt !== undefined ? { openedAt: local.openedAt } : {}),
          ...(local?.side !== undefined ? { side: local.side } : {}),
          ...(local?.back !== undefined ? { back: local.back } : {}),
          ...(local?.near !== undefined ? { near: local.near } : {}),
          ...(local?.flagNames !== undefined ? { flagNames: local.flagNames } : {}),
          ...(local?.progressUpdatedAt !== undefined ? { progressUpdatedAt: local.progressUpdatedAt } : {}),
          ...(local?.progressDeviceId !== undefined ? { progressDeviceId: local.progressDeviceId } : {}),
          ...(local?.bookmarksUpdatedAt !== undefined ? { bookmarksUpdatedAt: local.bookmarksUpdatedAt } : {}),
          ...(local?.bookmarksDeviceId !== undefined ? { bookmarksDeviceId: local.bookmarksDeviceId } : {}),
          updatedAt: rec.updatedAt,
          deviceId: rec.deviceId,
        };
        await store.putBook(merged, { fromSync: true });
        libraryChanged = true;
      }
      continue;
    }

    if (rec.kind === 'progress' && store.getBook && store.putBook) {
      const local = await store.getBook(rec.id);
      if (!local || rec.deleted || !rec.payload || typeof rec.payload !== 'object') continue;
      const prev = { updatedAt: local.progressUpdatedAt, deviceId: local.progressDeviceId };
      if (!remoteWins(prev, rec)) continue;
      const p = rec.payload as Partial<BookMeta>;
      await store.putBook(
        {
          ...local,
          ...(p.spread !== undefined ? { spread: p.spread } : {}),
          ...(p.openedAt !== undefined ? { openedAt: p.openedAt } : {}),
          ...(p.side !== undefined ? { side: p.side } : {}),
          ...(p.back !== undefined ? { back: p.back } : {}),
          ...(p.near !== undefined ? { near: p.near } : {}),
          progressUpdatedAt: rec.updatedAt,
          progressDeviceId: rec.deviceId,
        },
        { fromSync: true },
      );
      libraryChanged = true;
      continue;
    }

    if (rec.kind === 'bookmark' && store.getBook && store.putBook) {
      const local = await store.getBook(rec.id);
      if (!local || rec.deleted || !rec.payload || typeof rec.payload !== 'object') continue;
      const prev = { updatedAt: local.bookmarksUpdatedAt, deviceId: local.bookmarksDeviceId };
      if (!remoteWins(prev, rec)) continue;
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

  return { noteBookIds: [...noteBookIds], libraryChanged };
}

/** Convenience wrapper kept for callers/tests expecting only touched note book IDs. */
export async function applyRemoteNotes(
  store: Pick<StoreBridge, 'getNote' | 'putNote'>,
  changes: SyncRecord[],
): Promise<string[]> {
  const { noteBookIds } = await applyRemoteRecords(store, changes);
  return noteBookIds;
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

let activeTeardown: (() => void) | null = null;
let activeRun: (() => Promise<{ ok: boolean; error?: string }>) | null = null;

function teardownActive(): void {
  if (activeTeardown) {
    activeTeardown();
    activeTeardown = null;
  }
  activeRun = null;
}

export function triggerSyncNow(): Promise<{ ok: boolean; error?: string }> {
  return activeRun ? activeRun() : Promise.resolve({ ok: false, error: 'Not connected.' });
}

export function initSync(store: StoreBridge): SyncClient | null {
  teardownActive();
  const url = readKey(SYNC_URL_KEY).trim();
  if (!url) return null;

  const client = new SyncClient(url, getDeviceId(), {
    token: () => readKey(SYNC_TOKEN_KEY) || null,
  });
  const pill = makeStatusPill();

  const applyRemote = async (changes: SyncRecord[]) => {
    const { noteBookIds, libraryChanged } = await applyRemoteRecords(store, changes);
    if (typeof window !== 'undefined') {
      if (noteBookIds.length) {
        window.dispatchEvent(new CustomEvent('helk-notes-changed', { detail: { bookIds: noteBookIds } }));
      }
      if (libraryChanged) {
        window.dispatchEvent(new CustomEvent('helk-library-changed'));
      }
    }
  };

  let timer = 0;
  const run = async (): Promise<{ ok: boolean; error?: string }> => {
    try {
      await client.syncOnce({
        getOutbox: () => store.getOutbox(),
        clearOutbox: (seqs) => store.clearOutbox(seqs),
        applyRemote,
        getCursor: () => Number(readKey(SYNC_CURSOR_KEY)) || 0,
        setCursor: (seq) => writeKey(SYNC_CURSOR_KEY, String(seq)),
        onStatus: pill.set,
      });
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn('sync failed', err);
      return { ok: false, error: message };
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
