import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

test('type erasure preserves the original runtime code, including request timing', () => {
  const emit = (path: string) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true },
  }).outputText;
  assert.equal(emit('../src/pagestore.ts'), emit('./fixtures/pagestore-baseline.js'));
});

test('unavailable IndexedDB remains a cache miss and best-effort writes', async () => {
  const fresh: typeof import('../src/pagestore.ts') = await import(new URL('../src/pagestore.ts?unavailable', import.meta.url).href);
  assert.deepEqual(await fresh.list('synthetic'), new Map());
  assert.equal(await fresh.get('synthetic', 1, 100), null);
  assert.equal(await fresh.put('synthetic', 1, 100, new Blob()), false);
  await assert.doesNotReject(fresh.drop('synthetic'));
  await assert.doesNotReject(fresh.trim());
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
      const moduleUrl = new URL(`../src/pagestore.ts?open-failure=${failure}`, import.meta.url);
      const fresh: typeof import('../src/pagestore.ts') = await import(moduleUrl.href);
      assert.equal(await fresh.get('synthetic', 1, 100), null);
      assert.deepEqual(await fresh.list('synthetic'), new Map());
      assert.equal(await fresh.put('synthetic', 1, 100, new Blob(['page'])), false);
      await assert.doesNotReject(fresh.trim());
      await assert.doesNotReject(fresh.drop('synthetic'));
      assert.equal(opens, 1, `${failure} must not retry the rejected open`);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
});
