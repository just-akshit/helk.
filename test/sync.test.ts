import test from 'node:test';
import assert from 'node:assert/strict';
import { SyncClient, getDeviceId, sha256Hex } from '../src/sync.ts';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

test('sha256Hex matches known digest and handles sub-views safely', async () => {
  const enc = new TextEncoder().encode('hello');
  const expected = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
  assert.equal(await sha256Hex(enc), expected);

  const padded = new TextEncoder().encode('xxhelloyy');
  const slice = padded.subarray(2, 7);
  assert.equal(await sha256Hex(slice), expected);
});

test('getDeviceId falls back to in-memory UUID when localStorage throws', () => {
  const orig = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('blocked');
    },
  });
  try {
    const id1 = getDeviceId();
    const id2 = getDeviceId();
    assert.ok(id1.length > 0);
    assert.equal(id1, id2);
  } finally {
    if (orig) Object.defineProperty(globalThis, 'localStorage', orig);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test('blob methods validate SHA-256 format before calling fetch', async () => {
  const client = new SyncClient('http://localhost:8080', 'dev-1');
  await assert.rejects(() => client.hasBlob('../etc/passwd'), /invalid sha256/);
  await assert.rejects(() => client.uploadBlob(new Uint8Array([1]), 'BAD'), /invalid sha256/);
  await assert.rejects(() => client.downloadBlob(HASH_A.toUpperCase()), /invalid sha256/);
});

test('syncOnce only clears accepted outbox entries and throws on rejected', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/v1/sync/pull')) {
      return new Response(JSON.stringify({ changes: [], nextSeq: 5, hasMore: false }), { status: 200 });
    }
    if (url.includes('/v1/sync/push')) {
      return new Response(
        JSON.stringify({ accepted: ['note:ok'], rejected: ['note:stale'], serverSeq: 6 }),
        { status: 200 },
      );
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  try {
    const client = new SyncClient('http://localhost:8080', 'dev-1', { token: 'secret' });
    const cleared: number[] = [];
    let cursor = 0;
    await assert.rejects(
      () =>
        client.syncOnce({
          getOutbox: async () => [
            { seq: 1, kind: 'note', id: 'ok', payload: { body: 'a' }, deleted: false, updatedAt: 100 },
            { seq: 2, kind: 'note', id: 'stale', payload: { body: 'b' }, deleted: false, updatedAt: 50 },
          ],
          clearOutbox: async (seqs) => {
            cleared.push(...seqs);
          },
          applyRemote: async () => {},
          getCursor: () => cursor,
          setCursor: (s) => {
            cursor = s;
          },
        }),
      /rejected 1 record/,
    );
    assert.deepEqual(cleared, [1]);
    assert.equal(cursor, 5);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('syncOnce aborts if pull cursor does not advance when hasMore is true', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ changes: [], nextSeq: 3, hasMore: true }), { status: 200 })) as typeof fetch;

  try {
    const client = new SyncClient('http://localhost:8080', 'dev-1');
    await assert.rejects(
      () =>
        client.syncOnce({
          getOutbox: async () => [],
          clearOutbox: async () => {},
          applyRemote: async () => {},
          getCursor: () => 3,
          setCursor: () => {},
        }),
      /cursor did not advance/,
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('syncOnce does not clear outbox entries whose key appears in both accepted and rejected', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/v1/sync/pull')) {
      return new Response(JSON.stringify({ changes: [], nextSeq: 1, hasMore: false }), { status: 200 });
    }
    return new Response(
      JSON.stringify({ accepted: ['note:dup'], rejected: ['note:dup'], serverSeq: 2 }),
      { status: 200 },
    );
  }) as typeof fetch;

  try {
    const client = new SyncClient('http://localhost:8080', 'dev-1');
    const cleared: number[] = [];
    await assert.rejects(
      () =>
        client.syncOnce({
          getOutbox: async () => [
            { seq: 1, kind: 'note', id: 'dup', payload: { body: 'v1' }, deleted: false, updatedAt: 100 },
            { seq: 2, kind: 'note', id: 'dup', payload: { body: 'v2' }, deleted: false, updatedAt: 50 },
          ],
          clearOutbox: async (seqs) => {
            cleared.push(...seqs);
          },
          applyRemote: async () => {},
          getCursor: () => 0,
          setCursor: () => {},
        }),
      /rejected 1 record/,
    );
    assert.deepEqual(cleared, []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('uploadBlob sends auth header and skips PUT when HEAD returns 200', async () => {
  const origFetch = globalThis.fetch;
  const calls: { method: string; auth: string | null }[] = [];
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    calls.push({ method: init?.method ?? 'GET', auth: h.get('Authorization') });
    return new Response(null, { status: 200 });
  }) as typeof fetch;

  try {
    const client = new SyncClient('http://localhost:8080', 'dev-1', { token: () => 'tok-123' });
    const got = await client.uploadBlob(new Uint8Array([1, 2, 3]), HASH_B);
    assert.equal(got, HASH_B);
    assert.deepEqual(calls, [{ method: 'HEAD', auth: 'Bearer tok-123' }]);
  } finally {
    globalThis.fetch = origFetch;
  }
});
