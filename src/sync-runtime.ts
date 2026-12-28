// Opt-in browser sync wiring (Phase 3.4 & 3.5).
// Zero network calls and zero DOM changes unless localStorage['helk-sync-url'] is configured.

import { SyncClient, getDeviceId, type OutboxEntry, type SyncStatus } from './sync.ts';
import type { Note, SyncRecord } from './types.ts';

export const SYNC_URL_KEY = 'helk-sync-url';
export const SYNC_TOKEN_KEY = 'helk-sync-token';
export const SYNC_CURSOR_KEY = 'helk-sync-cursor';

export interface StoreBridge {
  getOutbox: () => Promise<OutboxEntry[]>;
  clearOutbox: (seqs: number[]) => Promise<void>;
  getNote: (id: string) => Promise<Note | undefined>;
  putNote: (note: Note, opts?: { fromSync?: boolean }) => Promise<void>;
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

/** Apply pulled note records with envelope enforcement and return affected book IDs. */
export async function applyRemoteNotes(
  store: Pick<StoreBridge, 'getNote' | 'putNote'>,
  changes: SyncRecord[],
): Promise<string[]> {
  const touched = new Set<string>();
  for (const rec of changes) {
    if (rec.kind !== 'note') continue;
    const local = await store.getNote(rec.id);
    if (local && (local.updatedAt ?? 0) > rec.updatedAt) continue;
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
      };
      await store.putNote({ ...base, body: '', deleted: true, updatedAt: rec.updatedAt }, { fromSync: true });
      if (base.bookId) touched.add(base.bookId);
    } else if (rec.payload && typeof rec.payload === 'object') {
      const merged: Note = {
        ...(rec.payload as Note),
        id: rec.id,
        updatedAt: rec.updatedAt,
        deleted: false,
      };
      await store.putNote(merged, { fromSync: true });
      if (merged.bookId) touched.add(merged.bookId);
      if (local?.bookId) touched.add(local.bookId);
    }
  }
  return [...touched];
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
    const bookIds = await applyRemoteNotes(store, changes);
    if (bookIds.length && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('helk-notes-changed', { detail: { bookIds } }));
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
