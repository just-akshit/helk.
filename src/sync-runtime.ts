// Opt-in browser sync wiring (Phase 3.4).
// Zero network calls and zero DOM changes unless localStorage['helk-sync-url'] is configured.

import { SyncClient, getDeviceId, type OutboxEntry, type SyncStatus } from './sync.ts';
import type { Note, SyncRecord } from './types.ts';

const URL_KEY = 'helk-sync-url';
const TOKEN_KEY = 'helk-sync-token';
const CURSOR_KEY = 'helk-sync-cursor';

interface StoreBridge {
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
    localStorage.setItem(key, val);
  } catch {
    /* ignore blocked storage */
  }
}

function makeStatusPill(): (status: SyncStatus, detail?: string) => void {
  const pill = document.createElement('div');
  pill.id = 'sync-pill';
  pill.setAttribute('aria-live', 'polite');
  pill.style.cssText =
    'position:fixed;right:12px;bottom:12px;z-index:20;padding:4px 9px;border-radius:999px;' +
    'font:11px/1.2 system-ui,sans-serif;background:rgba(20,20,20,.65);color:#fff;pointer-events:none;opacity:.85;';
  document.body.appendChild(pill);
  return (status, detail) => {
    pill.textContent = status === 'idle' ? 'Sync: ok' : `Sync: ${status}`;
    pill.title = detail || '';
    pill.style.opacity = status === 'idle' ? '0.45' : '0.92';
  };
}

export function initSync(store: StoreBridge): SyncClient | null {
  const url = readKey(URL_KEY).trim();
  if (!url) return null;

  const client = new SyncClient(url, getDeviceId(), {
    token: () => readKey(TOKEN_KEY) || null,
  });
  const onStatus = makeStatusPill();

  const applyRemote = async (changes: SyncRecord[]) => {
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
      } else if (rec.payload && typeof rec.payload === 'object') {
        await store.putNote(
          { ...(rec.payload as Note), id: rec.id, updatedAt: rec.updatedAt, deleted: false },
          { fromSync: true },
        );
      }
    }
  };

  let timer = 0;
  const run = () => {
    client
      .syncOnce({
        getOutbox: () => store.getOutbox(),
        clearOutbox: (seqs) => store.clearOutbox(seqs),
        applyRemote,
        getCursor: () => Number(readKey(CURSOR_KEY)) || 0,
        setCursor: (seq) => writeKey(CURSOR_KEY, String(seq)),
        onStatus,
      })
      .catch((err) => console.warn('sync failed', err));
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = window.setTimeout(run, 2000);
  };

  window.addEventListener('focus', run);
  window.addEventListener('online', run);
  window.addEventListener('helk-outbox', schedule);
  run();
  return client;
}
