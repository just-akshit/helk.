// Fault injection is restricted to this document's realm, never the running app.
import * as cache from '../src/pagestore.ts';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function checkPagestore(): Promise<string[]> {
  check(location.pathname === '/test/pagestore.browser.html' && !('folio' in window), 'Dedicated test document required');
  const id = `helk-page-test-${crypto.randomUUID()}`;
  const neighbor = `${id}-neighbor`;
  const results: string[] = [];
  await cache.list(id);
  const db = await request(indexedDB.open('folio-pages', 1));
  const raw = (key: string, at = Date.now(), size = 3) => request(db.transaction('pages', 'readwrite').objectStore('pages').put({ key, at, size, blob: new Blob(['raw'], { type: 'image/png' }) }));
  const read = (key: string) => request<{ at: number } | undefined>(db.transaction('pages').objectStore('pages').get(key));
  try {
    check((await cache.list(id)).size === 0 && await cache.get(id, 1, 100) === null, 'misses');
    check(await cache.put(id, 1, 100, new Blob(['picture'], { type: 'image/png' })), 'put');
    const picture = await cache.get(id, 1, 100, 'press');
    check(picture && !picture.typed && picture.blob.type === 'image/png' && await picture.blob.text() === 'picture', 'Blob and untyped round trip');
    await cache.put(id, 1, 200, new Blob(['typed']), 'press');
    check(await cache.get(id, 1, 100) === null && (await cache.get(id, 1, 200, 'press'))?.typed, 'replacement and typed');
    check(await cache.get(id, 1, 200, 'other') === null, 'press mismatch');
    await raw(`${id}|2|300`);
    await raw(`${id}|3|400|other`);
    check((await cache.get(id, 2, 300))?.typed === false, 'legacy read fallback');
    check((await cache.list(id, 'press')).get(2) === 300 && !(await cache.list(id, 'press', false)).has(2), 'legacy filtering');
    check(!(await cache.list(id, 'press')).has(3), 'press filtering');
    await raw(`${id}|2|300|press`);
    await raw(`${id}|2|300|-`);
    check(!(await cache.get(id, 2, 300, 'press'))?.typed, 'untyped preferred over matching and legacy');
    const old = Date.now() - 864e5 - 1000;
    await raw(`${id}|4|500|-`, old);
    await cache.get(id, 4, 500);
    check((await read(`${id}|4|500|-`))!.at > old, 'old access refreshed');
    const recent = Date.now();
    await raw(`${id}|5|600|-`, recent);
    await cache.get(id, 5, 600);
    check((await read(`${id}|5|600|-`))!.at === recent, 'recent access unchanged');
    await cache.put(neighbor, 1, 100, new Blob(['neighbor']));
    await cache.drop(id);
    check((await cache.list(id)).size === 0 && (await cache.list(neighbor)).size === 1, 'drop isolation');
    results.push('misses; Blob/type round trip; height replacement; press/legacy filtering; key precedence; daily access refresh; drop isolation');
    const originalPut = IDBObjectStore.prototype.put;
    try {
      IDBObjectStore.prototype.put = function(value: unknown, key?: IDBValidKey) { const req = originalPut.call(this, value, key); this.transaction.abort(); return req; };
      check(!await cache.put(id, 1, 100, new Blob(['abort'])), 'real aborted request returns false');
    } finally { IDBObjectStore.prototype.put = originalPut; }
    const originalGet = IDBObjectStore.prototype.get;
    const originalKeys = IDBObjectStore.prototype.getAllKeys;
    const failedCursor = IDBIndex.prototype.openCursor;
    try {
      IDBObjectStore.prototype.get = function(key) {
        const req = originalGet.call(this, key);
        this.transaction.abort();
        return req;
      };
      IDBObjectStore.prototype.getAllKeys = function(query, count) {
        const req = originalKeys.call(this, query, count);
        this.transaction.abort();
        return req;
      };
      IDBIndex.prototype.openCursor = function(query, direction) {
        const req = failedCursor.call(this, query, direction);
        this.objectStore.transaction.abort();
        return req;
      };
      check(await cache.get(id, 1, 100) === null && (await cache.list(id)).size === 0, 'real read request errors');
      await cache.trim();
    } finally {
      IDBObjectStore.prototype.get = originalGet;
      IDBObjectStore.prototype.getAllKeys = originalKeys;
      IDBIndex.prototype.openCursor = failedCursor;
    }
    results.push('real aborted get, key-list and cursor requests return null/empty or resolve');
    const originalTransaction = IDBDatabase.prototype.transaction;
    try {
      IDBDatabase.prototype.transaction = function() { throw new DOMException('synthetic', 'InvalidStateError'); };
      check((await cache.list(id)).size === 0 && await cache.get(id, 1, 100) === null && !await cache.put(id, 1, 100, new Blob()), 'transaction fallbacks');
      await cache.drop(id);
      await cache.trim();
    } finally { IDBDatabase.prototype.transaction = originalTransaction; }
    results.push('real IDB abort false; transaction failures empty/null/false and best-effort drop/trim');
    // Trim uses the whole cache: restrict cursor and deletes to our UUID records.
    await raw(`${id}|1|100|-`, 1, 1);
    await raw(`${id}|2|100|-`, 2, 200e6);
    await raw(`${id}|3|100|-`, 3, 300e6);
    const originalCursor = IDBIndex.prototype.openCursor;
    const originalDelete = IDBObjectStore.prototype.delete;
    try {
      IDBIndex.prototype.openCursor = function(_query, direction) { const req = originalCursor.call(this, IDBKeyRange.bound(1, 3), direction);
        req.addEventListener('success', (event) => {
          const cursor = req.result;
          if (cursor && !(typeof cursor.primaryKey === 'string' && cursor.primaryKey.startsWith(`${id}|`))) {
            event.stopImmediatePropagation();
            cursor.continue();
          }
        });
        return req; };
      IDBObjectStore.prototype.delete = function(key) { check(typeof key === 'string' && key.startsWith(`${id}|`), 'only synthetic trim deletion'); return originalDelete.call(this, key); };
      await cache.trim();
    } finally { IDBIndex.prototype.openCursor = originalCursor; IDBObjectStore.prototype.delete = originalDelete; }
    check(!await read(`${id}|1|100|-`) && await read(`${id}|2|100|-`) && await read(`${id}|3|100|-`), 'trim oldest above 500MB, retaining exact threshold');
    results.push('trim 500MB threshold newest-first with synthetic size metadata');
    return results;
  } finally { await cache.drop(id); await cache.drop(neighbor); db.close(); }
}
