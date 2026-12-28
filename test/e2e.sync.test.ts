import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { SyncClient, sha256Hex } from '../src/sync.ts';
import { decryptBlob } from '../src/crypto.ts';
import { downloadVerifiedBlob, syncBlobs } from '../src/sync-runtime.ts';
import type { BookMeta, SyncRecord } from '../src/types.ts';

const TOKEN = 'e2e-secret';

function getFreePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', fail);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => fail(new Error('failed to allocate free port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? fail(err) : ok(port)));
    });
  });
}

async function waitForHealth(url: string, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(`${url}/healthz`);
      if (res.ok) return;
    } catch {
      /* server still starting */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('helk-sync did not become healthy in time');
}

const HAS_GO = spawnSync('go', ['version'], { stdio: 'ignore' }).status === 0;

test('e2e: TS SyncClient <-> real Go helk-sync server (SQLite, auth, blobs)', { skip: !HAS_GO && 'go not installed' }, async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'helk-e2e-'));
  const binPath = join(dataDir, process.platform === 'win32' ? 'helk-sync.exe' : 'helk-sync');
  const built = spawnSync('go', ['build', '-o', binPath, './cmd/helk-sync'], {
    cwd: resolve('server'),
    stdio: 'pipe',
  });
  assert.equal(built.status, 0, `go build failed: ${built.stderr?.toString()}`);

  const port = await getFreePort();
  const BASE_URL = `http://127.0.0.1:${port}`;
  const proc = spawn(binPath, [], {
    cwd: resolve('server'),
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      HELK_AUTH_TOKEN: TOKEN,
      HELK_CORS_ORIGINS: 'http://localhost:5173',
    },
    stdio: 'pipe',
  });

  try {
    await waitForHealth(BASE_URL);

    // 1. /healthz works unauthenticated; /v1/sync/pull rejects missing token with 401.
    const unauth = await fetch(`${BASE_URL}/v1/sync/pull?since=0`);
    assert.equal(unauth.status, 401);

    const mac = new SyncClient(BASE_URL, 'mac-1', { token: TOKEN });
    const iphone = new SyncClient(BASE_URL, 'iphone-1', { token: TOKEN });
    assert.equal(await mac.health(), true);

    // 2. Push -> pull -> update -> tombstone across two devices (notes + book/shelf/progress/bookmark).
    const now = Date.now();
    const received: SyncRecord[] = [];
    let iphoneCursor = 0;

    const r1 = await mac.syncOnce({
      getOutbox: async () => [
        { seq: 1, kind: 'note', id: 'note-1', payload: { body: 'First' }, deleted: false, updatedAt: now },
        { seq: 2, kind: 'shelf', id: 'shelf-1', payload: { id: 'shelf-1', name: 'Classics', order: 0 }, deleted: false, updatedAt: now },
        { seq: 3, kind: 'book', id: 'book-1', payload: { id: 'book-1', title: 'Odyssey', pages: 320, aspect: 0.7, size: 1234, fileName: 'odyssey.pdf', addedAt: now, shelf: 'shelf-1' }, deleted: false, updatedAt: now },
        { seq: 4, kind: 'progress', id: 'book-1', payload: { spread: 14, openedAt: now }, deleted: false, updatedAt: now + 5 },
        { seq: 5, kind: 'bookmark', id: 'book-1', payload: { bookmarks: [7, 14], flagNames: { '7': 'Sirens' } }, deleted: false, updatedAt: now + 6 },
      ],
      clearOutbox: async () => {},
      applyRemote: async () => {},
      getCursor: () => 0,
      setCursor: () => {},
    });
    assert.equal(r1.pushed, 5);

    const p1 = await iphone.syncOnce({
      getOutbox: async () => [],
      clearOutbox: async () => {},
      applyRemote: async (changes) => {
        received.push(...changes);
      },
      getCursor: () => iphoneCursor,
      setCursor: (s) => {
        iphoneCursor = s;
      },
    });
    assert.equal(p1.pulled, 5);
    assert.equal((received[0].payload as { body: string }).body, 'First');
    assert.equal(received.find((c) => c.kind === 'shelf')?.id, 'shelf-1');
    assert.equal((received.find((c) => c.kind === 'book')?.payload as { title: string }).title, 'Odyssey');
    assert.equal((received.find((c) => c.kind === 'progress')?.payload as { spread: number }).spread, 14);
    assert.deepEqual((received.find((c) => c.kind === 'bookmark')?.payload as { bookmarks: number[] }).bookmarks, [7, 14]);

    // Update then tombstone note + tombstone book from iPhone.
    await iphone.push([
      { kind: 'note', id: 'note-1', payload: { body: 'Updated' }, deleted: false, updatedAt: now + 10, deviceId: 'iphone-1' },
      { kind: 'note', id: 'note-1', payload: null, deleted: true, updatedAt: now + 20, deviceId: 'iphone-1' },
      { kind: 'book', id: 'book-1', payload: null, deleted: true, updatedAt: now + 25, deviceId: 'iphone-1' },
    ]);

    const macUpdates: SyncRecord[] = [];
    await mac.syncOnce({
      getOutbox: async () => [],
      clearOutbox: async () => {},
      applyRemote: async (changes) => {
        macUpdates.push(...changes);
      },
      getCursor: () => 5,
      setCursor: () => {},
    });
    assert.equal(macUpdates.length, 2);
    const noteTombs = macUpdates.find((c) => c.kind === 'note');
    const bookTombs = macUpdates.find((c) => c.kind === 'book');
    assert.equal(noteTombs?.deleted, true);
    assert.equal(noteTombs?.payload, null);
    assert.equal(bookTombs?.deleted, true);
    assert.equal(bookTombs?.payload, null);

    // 4. Ink mark sync (push -> pull -> tombstone) across two devices.
    const strokes = [{ tool: 'pen', color: '#111111', pts: [0.1, 0.2, 0.3, 0.4] }];
    await mac.push([
      { kind: 'mark', id: 'book-2|3', payload: { bookId: 'book-2', page: 3, strokes }, deleted: false, updatedAt: now + 30, deviceId: 'mac-1' },
    ]);
    const pulledMarks: SyncRecord[] = [];
    await iphone.syncOnce({
      getOutbox: async () => [],
      clearOutbox: async () => {},
      applyRemote: async (changes) => {
        pulledMarks.push(...changes.filter((c) => c.kind === 'mark'));
      },
      getCursor: () => 8,
      setCursor: () => {},
    });
    assert.equal(pulledMarks.length, 1);
    assert.equal(pulledMarks[0].id, 'book-2|3');
    assert.deepEqual((pulledMarks[0].payload as { strokes: unknown[] }).strokes, strokes);

    await iphone.push([
      { kind: 'mark', id: 'book-2|3', payload: null, deleted: true, updatedAt: now + 40, deviceId: 'iphone-1' },
    ]);
    const markTombs: SyncRecord[] = [];
    await mac.syncOnce({
      getOutbox: async () => [],
      clearOutbox: async () => {},
      applyRemote: async (changes) => {
        markTombs.push(...changes.filter((c) => c.kind === 'mark'));
      },
      getCursor: () => 9,
      setCursor: () => {},
    });
    assert.equal(markTombs.length, 1);
    assert.equal(markTombs[0].deleted, true);
    assert.equal(markTombs[0].payload, null);

    // 3. Blob sync: Device A uploads PDF + cover; Device B eagerly downloads cover & lazily verifies PDF.
    const pdfBlob = new Blob(['%PDF-1.4 e2e test book']);
    const pdfHash = await sha256Hex(pdfBlob);
    const coverBlob = new Blob(['fake-jpeg-cover']);
    const coverHash = await sha256Hex(coverBlob);

    const aBooks: BookMeta[] = [
      { id: 'book-2', title: 'Iliad', pages: 100, aspect: 0.7, size: pdfBlob.size, fileName: 'iliad.pdf', fileSha256: pdfHash, coverSha256: coverHash, addedAt: now, bookmarks: [] },
    ];
    const upRes = await syncBlobs(mac, {
      listBooks: async () => aBooks,
      putBook: async () => {},
      getFile: async () => pdfBlob,
      getCover: async () => coverBlob,
      getOwnCover: async () => undefined,
      putCover: async () => {},
    });
    assert.equal(upRes.uploaded, 2);

    const bCovers = new Map<string, Blob>();
    const downRes = await syncBlobs(iphone, {
      listBooks: async () => aBooks,
      putBook: async () => {},
      getFile: async () => undefined,
      getCover: async () => undefined,
      getOwnCover: async () => undefined,
      putCover: async (id, b) => {
        bCovers.set(id, b);
      },
    });
    assert.equal(downRes.downloadedCovers, 1);
    assert.deepEqual(new Uint8Array(await bCovers.get('book-2')!.arrayBuffer()), new Uint8Array(await coverBlob.arrayBuffer()));

    const lazyPdf = await downloadVerifiedBlob(iphone, pdfHash);
    assert.deepEqual(new Uint8Array(await lazyPdf.arrayBuffer()), new Uint8Array(await pdfBlob.arrayBuffer()));
  } finally {
    if (proc.exitCode === null) {
      proc.kill('SIGTERM');
      await new Promise((r) => proc.once('exit', r));
    }
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('e2e: encrypted 2-device sync stores only ciphertext in SQLite and blobs', { skip: !HAS_GO && 'go not installed' }, async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'helk-e2e-enc-'));
  const binPath = join(dataDir, process.platform === 'win32' ? 'helk-sync.exe' : 'helk-sync');
  const built = spawnSync('go', ['build', '-o', binPath, './cmd/helk-sync'], {
    cwd: resolve('server'),
    stdio: 'pipe',
  });
  assert.equal(built.status, 0, `go build failed: ${built.stderr?.toString()}`);

  const port = await getFreePort();
  const BASE_URL = `http://127.0.0.1:${port}`;
  const proc = spawn(binPath, [], {
    cwd: resolve('server'),
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      HELK_AUTH_TOKEN: TOKEN,
    },
    stdio: 'pipe',
  });

  try {
    await waitForHealth(BASE_URL);

    const SECRET_NOTE = 'ULTRA_SECRET_NOTE_BODY_99182';
    const SECRET_TITLE = 'ULTRA_SECRET_BOOK_TITLE_44712';
    const PASSPHRASE = 'shared-e2e-passphrase';
    const now = Date.now();

    let saltA = '';
    let saltB = '';
    const mac = new SyncClient(BASE_URL, 'mac-enc', {
      token: TOKEN,
      e2e: {
        passphrase: PASSPHRASE,
        getSalt: () => saltA,
        setSalt: (s) => {
          saltA = s;
        },
      },
    });
    const iphone = new SyncClient(BASE_URL, 'iphone-enc', {
      token: TOKEN,
      e2e: {
        passphrase: PASSPHRASE,
        getSalt: () => saltB,
        setSalt: (s) => {
          saltB = s;
        },
      },
    });

    // Device A pushes note + book; salt is generated & synced automatically.
    const pdfPlain = new Blob(['%PDF-1.4 ultra secret e2e encrypted book']);
    const pdfHash = await sha256Hex(pdfPlain);
    const bookA: BookMeta = {
      id: 'enc-book-1',
      title: SECRET_TITLE,
      pages: 10,
      aspect: 0.7,
      size: pdfPlain.size,
      fileName: 'secret.pdf',
      fileSha256: pdfHash,
      addedAt: now,
      bookmarks: [],
    };
    const r1 = await mac.syncOnce({
      getOutbox: async () => [
        { seq: 1, kind: 'note', id: 'enc-note-1', payload: { body: SECRET_NOTE }, deleted: false, updatedAt: now },
        { seq: 2, kind: 'book', id: 'enc-book-1', payload: bookA, deleted: false, updatedAt: now },
      ],
      clearOutbox: async () => {},
      applyRemote: async () => {},
      getCursor: () => 0,
      setCursor: () => {},
    });
    assert.equal(r1.pushed, 2);
    assert.ok(saltA, 'Device A generated salt');

    // Device A encrypts and uploads PDF blob; persists fileEncSha256 on bookA.
    const up = await syncBlobs(mac, {
      listBooks: async () => [bookA],
      putBook: async (updated) => {
        Object.assign(bookA, updated);
      },
      getFile: async () => pdfPlain,
      getCover: async () => undefined,
      getOwnCover: async () => undefined,
      putCover: async () => {},
    });
    assert.equal(up.uploaded, 1);
    assert.ok(bookA.fileEncSha256 && bookA.fileEncSha256 !== pdfHash, 'ciphertext hash differs from plaintext hash');

    // Push updated book record containing fileEncSha256 (encrypted).
    await mac.syncOnce({
      getOutbox: async () => [
        { seq: 3, kind: 'book', id: 'enc-book-1', payload: bookA, deleted: false, updatedAt: now + 5 },
      ],
      clearOutbox: async () => {},
      applyRemote: async () => {},
      getCursor: () => 0,
      setCursor: () => {},
    });

    // Verify on-disk SQLite DB (+ WAL if present) contains NO plaintext note or title!
    for (const file of ['helk.db', 'helk.db-wal']) {
      const p = join(dataDir, file);
      if (!existsSync(p)) continue;
      const bytes = readFileSync(p, 'utf8');
      assert.equal(bytes.includes(SECRET_NOTE), false, `${file} must not contain plaintext note`);
      assert.equal(bytes.includes(SECRET_TITLE), false, `${file} must not contain plaintext title`);
    }

    // Device B (starts with empty salt) pulls, auto-adopts e2e-salt, and decrypts cleanly.
    const pulled = new Map<string, SyncRecord>();
    let cursorB = 0;
    const p1 = await iphone.syncOnce({
      getOutbox: async () => [],
      clearOutbox: async () => {},
      applyRemote: async (changes) => {
        for (const c of changes) pulled.set(`${c.kind}:${c.id}`, c);
      },
      getCursor: () => cursorB,
      setCursor: (s) => {
        cursorB = s;
      },
    });
    assert.ok(p1.pulled >= 3);
    assert.equal(saltB, saltA, 'Device B automatically adopted salt from server');
    assert.equal((pulled.get('note:enc-note-1')?.payload as { body: string }).body, SECRET_NOTE);
    const pulledBook = pulled.get('book:enc-book-1')?.payload as BookMeta;
    assert.equal(pulledBook.title, SECRET_TITLE);
    assert.equal(pulledBook.fileEncSha256, bookA.fileEncSha256);

    // Device B downloads encrypted PDF, verifies ciphertext hash, decrypts, verifies plaintext hash.
    const encKeyB = await iphone.getEncryptionKey();
    assert.ok(encKeyB);
    const encBlob = await downloadVerifiedBlob(iphone, pulledBook.fileEncSha256!);
    const decBytes = await decryptBlob(encKeyB, encBlob);
    assert.equal(await sha256Hex(decBytes), pdfHash);
    assert.deepEqual(decBytes, new Uint8Array(await pdfPlain.arrayBuffer()));
  } finally {
    if (proc.exitCode === null) {
      proc.kill('SIGTERM');
      await new Promise((r) => proc.once('exit', r));
    }
    rmSync(dataDir, { recursive: true, force: true });
  }
});
