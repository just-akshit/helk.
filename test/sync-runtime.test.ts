import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSyncUrl,
  applyRemoteRecords,
  remoteWins,
  saveSyncConfig,
  downloadVerifiedBlob,
  syncBlobs,
  SYNC_URL_KEY,
  SYNC_CURSOR_KEY,
  SHELF_TOMBSTONES_KEY,
} from '../src/sync-runtime.ts';
import { sha256Hex } from '../src/sync.ts';
import { deriveKey, generateSalt } from '../src/crypto.ts';
import type { BookMeta, Note, Shelf, SyncRecord } from '../src/types.ts';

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

test('applyRemoteRecords handles notes, books, progress clearing, bookmarks, and shelves', async () => {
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

    // Seed local newer note.
    notes.set('n-keep', {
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

    const r1 = await applyRemoteRecords(store, [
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
      {
        kind: 'book',
        id: 'b1',
        payload: { id: 'b1', title: 'Dune', pages: 400, aspect: 0.7, size: 1000, fileName: 'dune.pdf', addedAt: 1, bookmarks: [] },
        deleted: false,
        updatedAt: 100,
        deviceId: 'a',
      },
      { kind: 'progress', id: 'b1', payload: { spread: 42, openedAt: 200, side: 1, back: { s: 5 }, near: { page: 2 } }, deleted: false, updatedAt: 200, deviceId: 'a' },
      { kind: 'bookmark', id: 'b1', payload: { bookmarks: [5, 12], flagNames: { '5': 'Intro' } }, deleted: false, updatedAt: 210, deviceId: 'a' },
    ]);
    assert.deepEqual(r1.noteBookIds.sort(), ['b1', 'b2']);
    assert.equal(r1.libraryChanged, true);
    assert.equal(notes.get('n-new')?.id, 'n-new');
    assert.equal(notes.get('n-keep')?.deleted, true);
    assert.equal(books.get('b1')?.spread, 42);
    assert.equal(books.get('b1')?.side, 1);

    // Rename book must not wipe newer progress/bookmarks; clearing side/back/near removes them locally.
    await applyRemoteRecords(store, [
      {
        kind: 'book',
        id: 'b1',
        payload: { id: 'b1', title: 'Dune (Edited)', pages: 400, aspect: 0.7, size: 1000, fileName: 'dune.pdf', addedAt: 1, bookmarks: [] },
        deleted: false,
        updatedAt: 300,
        deviceId: 'z',
      },
      { kind: 'progress', id: 'b1', payload: { spread: 44, openedAt: 310 }, deleted: false, updatedAt: 310, deviceId: 'z' },
      { kind: 'bookmark', id: 'b1', payload: { bookmarks: [5, 12, 99], flagNames: { '5': 'Intro' } }, deleted: false, updatedAt: 210, deviceId: 'z' },
    ]);
    assert.equal(books.get('b1')?.title, 'Dune (Edited)');
    assert.equal(books.get('b1')?.spread, 44);
    assert.equal('side' in (books.get('b1') ?? {}), false);
    assert.equal('back' in (books.get('b1') ?? {}), false);
    assert.equal('near' in (books.get('b1') ?? {}), false);
    assert.deepEqual(books.get('b1')?.bookmarks, [5, 12, 99]);

    // Shelf upsert, tombstone, and stale resurrection blocked.
    await applyRemoteRecords(store, [
      { kind: 'shelf', id: 's1', payload: { id: 's1', name: 'Sci-Fi', order: 0 }, deleted: false, updatedAt: 100, deviceId: 'a' },
      { kind: 'shelf', id: 's1', payload: null, deleted: true, updatedAt: 200, deviceId: 'a' },
      { kind: 'shelf', id: 's1', payload: { id: 's1', name: 'Stale Sci-Fi', order: 0 }, deleted: false, updatedAt: 150, deviceId: 'z' },
    ]);
    assert.equal(shelves.length, 0);
    assert.ok(mem.get(SHELF_TOMBSTONES_KEY)?.includes('s1'));

    // Book tombstone deletes local book.
    await applyRemoteRecords(store, [{ kind: 'book', id: 'b1', payload: null, deleted: true, updatedAt: 400, deviceId: 'a' }]);
    assert.equal(books.has('b1'), false);
  });
});

test('downloadVerifiedBlob accepts matching SHA-256 and rejects corrupt bytes', async () => {
  const good = new Blob(['valid-pdf-bytes']);
  const goodHash = await sha256Hex(good);
  const bad = new Blob(['corrupted-bytes']);

  const okBlob = await downloadVerifiedBlob({ downloadBlob: async () => good }, goodHash);
  assert.equal(await okBlob.text(), 'valid-pdf-bytes');

  await assert.rejects(
    () => downloadVerifiedBlob({ downloadBlob: async () => bad }, goodHash),
    /checksum mismatch/,
  );
});

test('syncBlobs backfills fileSha256, skips >maxBytes and 413, and eagerly downloads covers', async () => {
  const fileBlob = new Blob(['hello book']);
  const fileHash = await sha256Hex(fileBlob);
  const coverBlob = new Blob(['jpeg-cover']);
  const coverHash = await sha256Hex(coverBlob);
  const bigBlob = new Blob([new Uint8Array(32)]);

  const books: BookMeta[] = [
    { id: 'b1', title: 'Book 1', pages: 1, aspect: 0.7, size: 10, fileName: 'b1.pdf', addedAt: 1, bookmarks: [], coverSha256: coverHash },
    { id: 'b2', title: 'Big', pages: 1, aspect: 0.7, size: 32, fileName: 'big.pdf', fileSha256: 'c'.repeat(64), addedAt: 2, bookmarks: [] },
    { id: 'b3', title: 'Err413', pages: 1, aspect: 0.7, size: 5, fileName: 'err.pdf', fileSha256: 'd'.repeat(64), addedAt: 3, bookmarks: [] },
  ];
  const savedCovers = new Map<string, Blob>();
  const uploadCalls: string[] = [];
  const uploaded = new Set<string>();
  const skipped = new Set<string>();

  const res = await syncBlobs(
    {
      hasBlob: async () => false,
      uploadBlob: async (_blob, hash) => {
        if (hash === 'd'.repeat(64)) throw new Error('blob upload failed: 413');
        uploadCalls.push(hash ?? '');
        return hash ?? '';
      },
      downloadBlob: async () => coverBlob,
    },
    {
      listBooks: async () => books,
      putBook: async () => {},
      getFile: async (id) => (id === 'b1' ? fileBlob : id === 'b2' ? bigBlob : new Blob(['small'])),
      getCover: async () => undefined,
      getOwnCover: async () => undefined,
      putCover: async (id, blob) => {
        savedCovers.set(id, blob);
      },
    },
    { uploaded, skipped, maxBytes: 20 },
  );

  assert.equal(books[0].fileSha256, fileHash);
  assert.deepEqual(uploadCalls, [fileHash]);
  assert.equal(res.uploaded, 1);
  assert.equal(res.downloadedCovers, 1);
  assert.equal(res.skipped, 2);
  assert.equal(await savedCovers.get('b1')?.text(), 'jpeg-cover');
  assert.ok(skipped.has('c'.repeat(64)));
  assert.ok(skipped.has('d'.repeat(64)));
});

test('syncBlobs does not fall back to getCover when coverMode is own and getOwnCover is missing', async () => {
  const customCover = new Blob(['custom-jpeg']);
  const customHash = await sha256Hex(customCover);
  const uploaded: string[] = [];
  const saved: { id: string; own?: boolean }[] = [];

  const res = await syncBlobs(
    {
      hasBlob: async () => false,
      uploadBlob: async (_b, h) => {
        uploaded.push(h ?? '');
        return h ?? '';
      },
      downloadBlob: async () => customCover,
    },
    {
      listBooks: async () => [
        { id: 'b-own', title: 'Own', pages: 1, aspect: 0.7, size: 1, fileName: 'own.pdf', addedAt: 1, bookmarks: [], coverSha256: customHash, look: { coverMode: 'own' } },
      ],
      putBook: async () => {},
      getFile: async () => undefined,
      getCover: async () => new Blob(['default-page-1']),
      getOwnCover: async () => undefined,
      putCover: async (id, _b, own) => {
        saved.push({ id, own });
      },
    },
  );

  assert.deepEqual(uploaded, []);
  assert.equal(res.downloadedCovers, 1);
  assert.deepEqual(saved, [{ id: 'b-own', own: true }]);
});

test('applyRemoteRecords handles mark upsert, stale rejection, deviceId tie-break, and tombstone', async () => {
  const rows = new Map<string, { key: string; bookId: string; page: number; strokes: unknown[]; deleted?: boolean; updatedAt?: number; deviceId?: string }>();
  const store = {
    getNote: async () => undefined,
    putNote: async () => {},
    getMarksRow: async (key: string) => rows.get(key),
    putMarks: async (
      bookId: string,
      page: number,
      strokes: unknown[],
      opts?: { fromSync?: boolean; updatedAt?: number; deviceId?: string },
    ) => {
      assert.equal(opts?.fromSync, true);
      const key = `${bookId}|${page}`;
      rows.set(key, { key, bookId, page, strokes, deleted: strokes.length === 0, updatedAt: opts?.updatedAt, deviceId: opts?.deviceId });
    },
  };

  // 1. Initial mark upsert.
  const r1 = await applyRemoteRecords(store, [
    { kind: 'mark', id: 'b1|3', payload: { bookId: 'b1', page: 3, strokes: [{ tool: 'pen', pts: [0, 0, 1, 1] }] }, deleted: false, updatedAt: 100, deviceId: 'a' },
  ]);
  assert.deepEqual(r1.markBookIds, ['b1']);
  assert.equal(rows.get('b1|3')?.strokes.length, 1);

  // 2. Stale rejected; same-timestamp tie-break 'z' > 'a' accepted.
  await applyRemoteRecords(store, [
    { kind: 'mark', id: 'b1|3', payload: { bookId: 'b1', page: 3, strokes: [{ tool: 'pen', pts: [9, 9] }] }, deleted: false, updatedAt: 90, deviceId: 'z' },
    { kind: 'mark', id: 'b1|3', payload: { bookId: 'b1', page: 3, strokes: [{ tool: 'yellow', pts: [2, 2] }] }, deleted: false, updatedAt: 100, deviceId: 'z' },
  ]);
  assert.deepEqual(rows.get('b1|3')?.strokes, [{ tool: 'yellow', pts: [2, 2] }]);

  // 3. Tombstone clears strokes and blocks stale resurrection.
  await applyRemoteRecords(store, [
    { kind: 'mark', id: 'b1|3', payload: null, deleted: true, updatedAt: 200, deviceId: 'a' },
    { kind: 'mark', id: 'b1|3', payload: { bookId: 'b1', page: 3, strokes: [{ tool: 'pen', pts: [5, 5] }] }, deleted: false, updatedAt: 150, deviceId: 'z' },
  ]);
  assert.equal(rows.get('b1|3')?.deleted, true);
  assert.deepEqual(rows.get('b1|3')?.strokes, []);
});

test('syncBlobs skips re-encrypting and uploading when server already has fileEncSha256 / coverEncSha256', async () => {
  const encKey = await deriveKey('pass', generateSalt());
  const fileBlob = new Blob(['%PDF-1.4 already encrypted']);
  const coverBlob = new Blob(['cover-bytes']);
  const fileEncHash = 'a'.repeat(64);
  const coverEncHash = 'b'.repeat(64);
  const book: BookMeta = {
    id: 'b-enc',
    title: 'Already Synced',
    pages: 1,
    aspect: 0.7,
    size: fileBlob.size,
    fileName: 'b.pdf',
    fileSha256: await sha256Hex(fileBlob),
    fileEncSha256: fileEncHash,
    coverSha256: await sha256Hex(coverBlob),
    coverEncSha256: coverEncHash,
    addedAt: 1,
    bookmarks: [],
  };

  const hasCalls: string[] = [];
  let uploadCalls = 0;
  let putBookCalls = 0;
  const uploaded = new Set<string>();

  const res = await syncBlobs(
    {
      hasBlob: async (h) => {
        hasCalls.push(h);
        return h === fileEncHash || h === coverEncHash;
      },
      uploadBlob: async () => {
        uploadCalls++;
        return '';
      },
      downloadBlob: async () => {
        throw new Error('should not download');
      },
    },
    {
      listBooks: async () => [book],
      putBook: async () => {
        putBookCalls++;
      },
      getFile: async () => fileBlob,
      getCover: async () => coverBlob,
      getOwnCover: async () => undefined,
      putCover: async () => {},
    },
    { uploaded, encKey },
  );

  assert.deepEqual(hasCalls, [fileEncHash, coverEncHash]);
  assert.equal(uploadCalls, 0);
  assert.equal(putBookCalls, 0);
  assert.equal(res.uploaded, 0);
  assert.ok(uploaded.has(fileEncHash));
  assert.ok(uploaded.has(coverEncHash));
});
