import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSyncUrl,
  applyRemoteNotes,
  applyRemoteRecords,
  remoteWins,
  saveSyncConfig,
  SYNC_URL_KEY,
  SYNC_CURSOR_KEY,
  SHELF_TOMBSTONES_KEY,
} from './sync-runtime.ts';
import type { BookMeta, Note, Shelf, SyncRecord } from './types.ts';

function withMemoryLocalStorage(fn: (mem: Map<string, string>) => void | Promise<void>) {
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
  const done = () => {
    if (orig) Object.defineProperty(globalThis, 'localStorage', orig);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  };
  try {
    const res = fn(mem);
    if (res && typeof (res as Promise<void>).then === 'function') {
      return (res as Promise<void>).finally(done);
    }
    done();
  } catch (err) {
    done();
    throw err;
  }
}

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
  withMemoryLocalStorage((mem) => {
    saveSyncConfig('https://a.example.com/', 'tok-1');
    mem.set(SYNC_CURSOR_KEY, '42');
    saveSyncConfig('HTTPS://A.EXAMPLE.COM///', 'tok-2');
    assert.equal(mem.get(SYNC_URL_KEY), 'https://a.example.com');
    assert.equal(mem.get(SYNC_CURSOR_KEY), '42');
    saveSyncConfig('https://b.example.com/', 'tok-2');
    assert.equal(mem.get(SYNC_URL_KEY), 'https://b.example.com');
    assert.equal(mem.has(SYNC_CURSOR_KEY), false);
  });
});

test('remoteWins matches Go LWW + deviceId tie-break semantics', () => {
  assert.equal(remoteWins(undefined, { updatedAt: 1, deviceId: 'a' }), true);
  assert.equal(remoteWins({ updatedAt: 100, deviceId: 'z' }, { updatedAt: 101, deviceId: 'a' }), true);
  assert.equal(remoteWins({ updatedAt: 100, deviceId: 'a' }, { updatedAt: 99, deviceId: 'z' }), false);
  assert.equal(remoteWins({ updatedAt: 100, deviceId: 'a' }, { updatedAt: 100, deviceId: 'b' }), true);
  assert.equal(remoteWins({ updatedAt: 100, deviceId: 'b' }, { updatedAt: 100, deviceId: 'a' }), false);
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

  db.set('n-keep', {
    id: 'n-keep',
    bookId: 'b1',
    page: 1,
    anchor: { kind: 'rect', x: 0, y: 0, w: 1, h: 1 },
    color: '#ffe58f',
    body: 'local newer',
    createdAt: 100,
    updatedAt: 500,
    deviceId: 'mac',
  });

  const changes: SyncRecord[] = [
    { kind: 'note', id: 'n-keep', payload: { bookId: 'b1', body: 'remote older' }, deleted: false, updatedAt: 200, deviceId: 'other' },
    {
      kind: 'note',
      id: 'n-new',
      payload: { id: 'wrong-id', bookId: 'b2', page: 3, anchor: { kind: 'rect', x: 0, y: 0, w: 1, h: 1 }, color: '#ffe58f', body: 'hello', createdAt: 10, updatedAt: 10 },
      deleted: false,
      updatedAt: 300,
      deviceId: 'other',
    },
    { kind: 'note', id: 'n-keep', payload: null, deleted: true, updatedAt: 600, deviceId: 'other' },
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

test('applyRemoteRecords merges book, progress, bookmark, and shelf with LWW, tie-break, tombstones, and fromSync', async () => {
  await withMemoryLocalStorage(async (mem) => {
    const notes = new Map<string, Note>();
    const books = new Map<string, BookMeta>();
    let shelves: Shelf[] = [];

    const store = {
      getNote: async (id: string) => notes.get(id),
      putNote: async (n: Note, opts?: { fromSync?: boolean }) => {
        assert.equal(opts?.fromSync, true);
        notes.set(n.id, n);
      },
      getBook: async (id: string) => books.get(id),
      putBook: async (b: BookMeta, opts?: { fromSync?: boolean }) => {
        assert.equal(opts?.fromSync, true);
        books.set(b.id, b);
      },
      deleteBook: async (id: string, opts?: { fromSync?: boolean }) => {
        assert.equal(opts?.fromSync, true);
        books.delete(id);
      },
      loadShelves: () => shelves,
      saveShelves: (next: Shelf[], opts?: { fromSync?: boolean }) => {
        assert.equal(opts?.fromSync, true);
        shelves = next;
      },
    };

    // 1. Add book, then advance progress, then update bookmarks.
    const r1 = await applyRemoteRecords(store, [
      {
        kind: 'book',
        id: 'b1',
        payload: { id: 'b1', title: 'Dune', pages: 400, aspect: 0.7, size: 1000, fileName: 'dune.pdf', addedAt: 1, bookmarks: [] },
        deleted: false,
        updatedAt: 100,
        deviceId: 'a',
      },
      { kind: 'progress', id: 'b1', payload: { spread: 42, openedAt: 200 }, deleted: false, updatedAt: 200, deviceId: 'a' },
      { kind: 'bookmark', id: 'b1', payload: { bookmarks: [5, 12], flagNames: { '5': 'Intro' } }, deleted: false, updatedAt: 210, deviceId: 'a' },
    ]);
    assert.equal(r1.libraryChanged, true);
    assert.equal(books.get('b1')?.title, 'Dune');
    assert.equal(books.get('b1')?.spread, 42);
    assert.deepEqual(books.get('b1')?.bookmarks, [5, 12]);

    // 2. Newer book metadata rename must NOT wipe newer progress/bookmarks; tie-break on deviceId wins.
    await applyRemoteRecords(store, [
      {
        kind: 'book',
        id: 'b1',
        payload: { id: 'b1', title: 'Dune (Edited)', pages: 400, aspect: 0.7, size: 1000, fileName: 'dune.pdf', addedAt: 1, bookmarks: [] },
        deleted: false,
        updatedAt: 300,
        deviceId: 'z',
      },
      // Stale progress rejected even though book.updatedAt is newer.
      { kind: 'progress', id: 'b1', payload: { spread: 3, openedAt: 150 }, deleted: false, updatedAt: 150, deviceId: 'z' },
      // Same timestamp tie-break: 'z' > 'a' wins.
      { kind: 'bookmark', id: 'b1', payload: { bookmarks: [5, 12, 99], flagNames: { '5': 'Intro' } }, deleted: false, updatedAt: 210, deviceId: 'z' },
    ]);
    assert.equal(books.get('b1')?.title, 'Dune (Edited)');
    assert.equal(books.get('b1')?.spread, 42);
    assert.deepEqual(books.get('b1')?.bookmarks, [5, 12, 99]);

    // 3. Shelf upsert, tombstone, and stale resurrection blocked.
    await applyRemoteRecords(store, [
      { kind: 'shelf', id: 's1', payload: { id: 's1', name: 'Sci-Fi', order: 0 }, deleted: false, updatedAt: 100, deviceId: 'a' },
      { kind: 'shelf', id: 's1', payload: null, deleted: true, updatedAt: 200, deviceId: 'a' },
      { kind: 'shelf', id: 's1', payload: { id: 's1', name: 'Stale Sci-Fi', order: 0 }, deleted: false, updatedAt: 150, deviceId: 'z' },
    ]);
    assert.equal(shelves.length, 0);
    assert.ok(mem.get(SHELF_TOMBSTONES_KEY)?.includes('s1'));

    // 4. Book tombstone deletes local book.
    await applyRemoteRecords(store, [
      { kind: 'book', id: 'b1', payload: null, deleted: true, updatedAt: 400, deviceId: 'a' },
    ]);
    assert.equal(books.has('b1'), false);
  });
});
