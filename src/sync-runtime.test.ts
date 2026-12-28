import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSyncUrl, applyRemoteNotes, saveSyncConfig, SYNC_URL_KEY, SYNC_CURSOR_KEY } from './sync-runtime.ts';
import type { Note, SyncRecord } from './types.ts';

test('validateSyncUrl normalizes valid URLs and rejects invalid ones', () => {
  assert.equal(validateSyncUrl('  https://sync.example.com/// '), 'https://sync.example.com');
  assert.equal(validateSyncUrl('HTTPS://SYNC.EXAMPLE.COM///'), 'https://sync.example.com');
  assert.equal(validateSyncUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080');
  assert.throws(() => validateSyncUrl('   '));
  assert.throws(() => validateSyncUrl('ftp://sync.example.com'));
  assert.throws(() => validateSyncUrl('javascript:alert(1)'));
  assert.throws(() => validateSyncUrl('not-a-url'));
});

test('saveSyncConfig resets cursor only when server URL changes', () => {
  const mem = new Map<string, string>();
  const orig = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    },
  });
  try {
    saveSyncConfig('https://a.example.com/', 'tok-1');
    mem.set(SYNC_CURSOR_KEY, '42');
    // Same URL (different trailing slash/case) keeps cursor.
    saveSyncConfig('HTTPS://A.EXAMPLE.COM///', 'tok-2');
    assert.equal(mem.get(SYNC_URL_KEY), 'https://a.example.com');
    assert.equal(mem.get(SYNC_CURSOR_KEY), '42');
    // Different URL resets cursor.
    saveSyncConfig('https://b.example.com/', 'tok-2');
    assert.equal(mem.get(SYNC_URL_KEY), 'https://b.example.com');
    assert.equal(mem.has(SYNC_CURSOR_KEY), false);
  } finally {
    if (orig) Object.defineProperty(globalThis, 'localStorage', orig);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test('applyRemoteNotes enforces envelope fields, respects LWW, handles tombstones, and returns bookIds', async () => {
  const db = new Map<string, Note>();
  const store = {
    getNote: async (id: string) => db.get(id),
    putNote: async (note: Note, opts?: { fromSync?: boolean }) => {
      assert.equal(opts?.fromSync, true);
      db.set(note.id, note);
    },
  };

  // Seed a local note that is newer than the first incoming record.
  db.set('n-keep', {
    id: 'n-keep',
    bookId: 'b1',
    page: 1,
    anchor: { kind: 'rect', x: 0, y: 0, w: 1, h: 1 },
    color: '#ffe58f',
    body: 'local newer',
    createdAt: 100,
    updatedAt: 500,
  });

  const changes: SyncRecord[] = [
    // Stale record for n-keep -> ignored
    { kind: 'note', id: 'n-keep', payload: { bookId: 'b1', body: 'remote older' }, deleted: false, updatedAt: 200, deviceId: 'other' },
    // Payload has mismatched id & stale updatedAt -> envelope fields must win
    {
      kind: 'note',
      id: 'n-new',
      payload: { id: 'wrong-id', bookId: 'b2', page: 3, anchor: { kind: 'rect', x: 0, y: 0, w: 1, h: 1 }, color: '#ffe58f', body: 'hello', createdAt: 10, updatedAt: 10 },
      deleted: false,
      updatedAt: 300,
      deviceId: 'other',
    },
    // Tombstone for an existing note
    { kind: 'note', id: 'n-keep', payload: null, deleted: true, updatedAt: 600, deviceId: 'other' },
    // Non-note record -> ignored
    { kind: 'book', id: 'b9', payload: { title: 'x' }, deleted: false, updatedAt: 700, deviceId: 'other' },
  ];

  const touched = await applyRemoteNotes(store, changes);
  assert.deepEqual(touched.sort(), ['b1', 'b2']);
  assert.equal(db.get('n-new')?.id, 'n-new');
  assert.equal(db.get('n-new')?.updatedAt, 300);
  assert.equal(db.get('n-new')?.deleted, false);
  assert.equal(db.get('n-keep')?.deleted, true);
  assert.equal(db.get('n-keep')?.body, '');
  assert.equal(db.get('n-keep')?.updatedAt, 600);
});
