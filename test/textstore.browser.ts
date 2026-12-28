// Run only in the dedicated Vite test document: /test/textstore.browser.html.
// Only synthetic records are removed; no database or library is deleted.
import * as cache from '../src/textstore.ts';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function checkTextstore(): Promise<string[]> {
  check(location.pathname.endsWith('/test/textstore.browser.html') && !('folio' in window), 'Use the dedicated cache test document, never the app page');
  const id = `helk-textcache-test-${crypto.randomUUID()}`;
  const neighbor = `${id}-neighbor`;
  const results: string[] = [];
  // Initialize the cache first if this origin has never opened it.
  await cache.getText(id);
  const opened = await request(indexedDB.open('folio-text', 1));
  const write = (v: number) => request(opened.transaction('text', 'readwrite').objectStore('text').put({ id, v, pages: ['old'] }));
  try {
    check(await cache.getText(id) === null, 'missing text must be null');
    check((await cache.getThumbs(id)).size === 0, 'missing thumbnails must be empty');
    await cache.putText(id, ['α page\n', '', '中文']);
    check(JSON.stringify(await cache.getText(id)) === JSON.stringify(['α page\n', '', '中文']), 'text round trip');
    await cache.putText(id, ['replacement']);
    check((await cache.getText(id))?.[0] === 'replacement', 'text replacement');
    results.push('text miss, round trip, replacement');
    await write(1);
    check(await cache.getText(id) === null, 'old version must be ignored');
    await write(3);
    check(await cache.getText(id) === null, 'future version must be ignored');
    await cache.putText(id, ['current']);
    check((await cache.getText(id))?.[0] === 'current', 'current version restored');
    results.push('old and future version misses, current version recovery');
    await cache.putText(neighbor, ['neighbor']);
    await cache.putThumb(id, 2, new Blob(['two'], { type: 'image/jpeg' }));
    await cache.putThumb(id, 12, new Blob(['twelve'], { type: 'image/png' }));
    await cache.putThumb(neighbor, 2, new Blob(['neighbor']));
    await cache.putThumb(id, 2, new Blob(['replacement'], { type: 'image/jpeg' }));
    const thumbs = await cache.getThumbs(id);
    check(thumbs.size === 2 && thumbs.has(2) && thumbs.has(12), 'numeric page keys and book isolation');
    check(await thumbs.get(2)?.text() === 'replacement', 'thumbnail replacement');
    check(thumbs.get(2)?.type === 'image/jpeg' && await thumbs.get(12)?.text() === 'twelve', 'Blob payload and type');
    results.push('thumbnail Blob round trip, numeric keys, replacement, book isolation');
    await cache.drop(id);
    check(await cache.getText(id) === null && (await cache.getThumbs(id)).size === 0, 'drop both stores');
    check((await cache.getText(neighbor))?.[0] === 'neighbor' && (await cache.getThumbs(neighbor)).size === 1, 'drop leaves neighbor intact');
    results.push('drop removes both caches and preserves neighbor');
    // Real IDB request error: a duplicate primary key, with request handlers retained.
    const originalPut = IDBObjectStore.prototype.put;
    try {
      IDBObjectStore.prototype.put = function(value: unknown, key?: IDBValidKey) {
        // add rather than put produces a real ConstraintError for the existing synthetic key.
        return this.add(value, key);
      };
      await cache.putText(neighbor, ['must fail']);
      await cache.putThumb(neighbor, 2, new Blob(['must fail']));
    } finally {
      IDBObjectStore.prototype.put = originalPut;
    }
    check((await cache.getText(neighbor))?.[0] === 'neighbor', 'failed text write preserves old value');
    check(await (await cache.getThumbs(neighbor)).get(2)?.text() === 'neighbor', 'failed thumbnail write preserves old value');
    results.push('real IDB ConstraintError writes are swallowed');
    const originalGet = IDBObjectStore.prototype.get;
    const originalGetAll = IDBObjectStore.prototype.getAll;
    try {
      const failedRead = () => opened.transaction('text', 'readwrite').objectStore('text').add({ id: neighbor, v: 2, pages: [] });
      IDBObjectStore.prototype.get = failedRead;
      IDBObjectStore.prototype.getAll = () => {
        const tx = opened.transaction('thumbs', 'readonly');
        const req = originalGetAll.call(tx.objectStore('thumbs'));
        tx.abort();
        return req;
      };
      check(await cache.getText(neighbor) === null, 'request error text fallback');
      check((await cache.getThumbs(neighbor)).size === 0, 'request error thumbnail fallback');
    } finally {
      IDBObjectStore.prototype.get = originalGet;
      IDBObjectStore.prototype.getAll = originalGetAll;
    }
    results.push('real IDB request errors: null/empty readers');
    const originalTransaction = IDBDatabase.prototype.transaction;
    try {
      IDBDatabase.prototype.transaction = function() { throw new DOMException('test failure', 'InvalidStateError'); };
      check(await cache.getText(id) === null, 'transaction error text fallback');
      check((await cache.getThumbs(id)).size === 0, 'transaction error thumbnail fallback');
      await cache.putText(id, ['ignored']);
      await cache.putThumb(id, 1, new Blob(['ignored']));
      await cache.drop(id);
    } finally {
      IDBDatabase.prototype.transaction = originalTransaction;
    }
    results.push('transaction error: null/empty readers and best-effort writers/drop');
    return results;
  } finally {
    await cache.drop(id);
    await cache.drop(neighbor);
    opened.close();
  }
}
