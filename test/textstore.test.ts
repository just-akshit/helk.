import assert from 'node:assert/strict';
import test from 'node:test';
import { getText, putText, getThumbs, putThumb, drop } from '../src/textstore.ts';

test('unavailable IndexedDB is a cache miss and writes/deletes remain best effort', async () => {
  assert.equal(await getText('missing-browser-idb'), null);
  assert.deepEqual(await getThumbs('missing-browser-idb'), new Map());
  await assert.doesNotReject(putText('missing-browser-idb', ['page']));
  await assert.doesNotReject(putThumb('missing-browser-idb', 1, new Blob(['thumb'])));
  await assert.doesNotReject(drop('missing-browser-idb'));
  // The rejected open promise remains cached, so subsequent readers also fall back.
  assert.equal(await getText('missing-browser-idb'), null);
});

test('blocked and failed opens stay cached and all cache operations fall back', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  try {
    for (const failure of ['blocked', 'error'] as const) {
      let opens = 0;
      interface FailedOpen {
        error: DOMException | null;
        onblocked: (() => void) | null;
        onerror: (() => void) | null;
      }
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {
        open() {
          opens++;
          const req: FailedOpen = { error: failure === 'error' ? new DOMException('test open failure', 'UnknownError') : null, onblocked: null, onerror: null };
          queueMicrotask(() => failure === 'blocked' ? req.onblocked?.() : req.onerror?.());
          return req;
        },
      } });
      const moduleUrl = new URL(`../src/textstore.ts?open-failure=${failure}`, import.meta.url);
      const fresh: typeof import('../src/textstore.ts') = await import(moduleUrl.href);
      assert.equal(await fresh.getText('synthetic'), null);
      assert.deepEqual(await fresh.getThumbs('synthetic'), new Map());
      await assert.doesNotReject(fresh.putText('synthetic', ['page']));
      await assert.doesNotReject(fresh.putThumb('synthetic', 1, new Blob(['thumb'])));
      await assert.doesNotReject(fresh.drop('synthetic'));
      assert.equal(opens, 1, `${failure} must not retry the rejected open`);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
});
