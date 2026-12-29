import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLOSE_FLUSH_TIMEOUT_MS,
  createCoalescingRunner,
  filesFromOpened,
  flushBeforeClose,
  handOverFiles,
  isTauriRuntime,
  openedMetaId,
  parseOpenedFiles,
  settleWithin,
  type DesktopAppHost,
} from '../src/desktop.ts';

test('isTauriRuntime returns true only when __TAURI_INTERNALS__ is present', () => {
  assert.equal(isTauriRuntime({}), false);
  assert.equal(isTauriRuntime({ __TAURI_INTERNALS__: undefined }), false);
  assert.equal(isTauriRuntime({ __TAURI_INTERNALS__: {} }), true);
});

test('parseOpenedFiles keeps only well-formed entries in order', () => {
  assert.deepEqual(parseOpenedFiles(null), []);
  assert.deepEqual(parseOpenedFiles({ token: 'a', name: 'a.pdf' }), []);
  assert.deepEqual(
    parseOpenedFiles([
      { token: 't1', name: 'one.pdf' },
      null,
      { token: '', name: 'empty-token.pdf' },
      { token: 42, name: 'number-token.pdf' },
      { token: 't2', name: '' },
      { token: 't3', name: 'two.epub' },
    ]),
    [
      { token: 't1', name: 'one.pdf' },
      { token: 't3', name: 'two.epub' },
    ],
  );
});

test('filesFromOpened builds files in order and skips unreadable tokens with a warning', async () => {
  const seen: string[] = [];
  const warnings: unknown[][] = [];
  const files = await filesFromOpened(
    [
      { token: 't1', name: 'one.txt' },
      { token: 'bad', name: 'missing.pdf' },
      { token: 't2', name: 'two.md' },
    ],
    async (token) => {
      seen.push(token);
      if (token === 'bad') throw new Error('gone');
      const bytes = new TextEncoder().encode(`content of ${token}`);
      return token === 't2' ? bytes : bytes.buffer;
    },
    (...args) => warnings.push(args),
  );
  assert.deepEqual(seen, ['t1', 'bad', 't2']);
  assert.deepEqual(
    files.map((file) => file.name),
    ['one.txt', 'two.md'],
  );
  assert.equal(await files[0].text(), 'content of t1');
  assert.equal(await files[1].text(), 'content of t2');
  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0][0]), /missing\.pdf/);
});

test('openedMetaId prefers a newly added book, then an already known one', () => {
  assert.equal(openedMetaId({ added: [{ id: 'new' }], known: [{ meta: { id: 'old' } }] }), 'new');
  assert.equal(openedMetaId({ added: [], known: [{ meta: { id: 'old' } }] }), 'old');
  assert.equal(openedMetaId({ added: [{ id: '' }], known: [{ meta: { id: 'old' } }] }), 'old');
  assert.equal(openedMetaId({ added: [], known: [] }), null);
  assert.equal(openedMetaId(null), null);
  assert.equal(openedMetaId(undefined), null);
});

function fakeApp(overrides: Partial<DesktopAppHost> = {}): DesktopAppHost {
  return {
    lastRenderT: 1,
    addFiles: async () => null,
    queueImport: async <T>(_count: number, job: () => Promise<T>) => job(),
    takeFiles: async () => ({ added: [], known: [] }),
    openBookById: () => {},
    flush: async () => {},
    ...overrides,
  };
}

test('handOverFiles ignores an empty list', async () => {
  const calls: string[] = [];
  await handOverFiles([], fakeApp({ addFiles: async () => (calls.push('add'), null), openBookById: (id) => calls.push(`open:${id}`) }));
  assert.deepEqual(calls, []);
});

test('handOverFiles sends several files through addFiles without opening one', async () => {
  const calls: string[] = [];
  const files = [new File(['a'], 'a.pdf'), new File(['b'], 'b.epub')];
  let received: File[] = [];
  const app = fakeApp({
    addFiles: async (list) => {
      received = list;
      calls.push(`add:${list.length}`);
      return null;
    },
    queueImport: async (_count, job) => (calls.push('queue'), job()),
    takeFiles: async () => {
      calls.push('take');
      return { added: [{ id: 'a' }] };
    },
    openBookById: (id) => calls.push(`open:${id}`),
  });
  await handOverFiles(files, app);
  assert.deepEqual(calls, ['add:2']);
  assert.equal(received, files);
});

test('handOverFiles imports one loose book, then opens it', async () => {
  const calls: string[] = [];
  const files = [new File(['a'], 'a.pdf')];
  let shelfArg: string | null | undefined;
  const app = fakeApp({
    takeFiles: async (received, shelfId) => {
      shelfArg = shelfId;
      calls.push(`take:${received[0].name}`);
      return { added: [{ id: 'new-book' }], known: [] };
    },
    openBookById: (id) => calls.push(`open:${id}`),
    queueImport: async (_count, job) => {
      calls.push('queue');
      const res = await job();
      calls.push('queued');
      return res;
    },
  });
  await handOverFiles(files, app);
  assert.equal(shelfArg, null);
  assert.deepEqual(calls, ['queue', 'take:a.pdf', 'queued', 'open:new-book']);
});

test('handOverFiles puts a single book on the open shelf in the bookcase and opens known books', async () => {
  let shelfArg: string | null | undefined;
  let queuedCount = -1;
  const opened: string[] = [];
  const app = fakeApp({
    shelf: { mode: 'case', row: { shelfId: 'shelf-7' } },
    takeFiles: async (_files, shelfId) => {
      shelfArg = shelfId;
      return { added: [], known: [{ meta: { id: 'known-book' } }] };
    },
    queueImport: async (count, job) => {
      queuedCount = count;
      return job();
    },
    openBookById: (id) => opened.push(id),
  });
  await handOverFiles([new File(['a'], 'a.txt')], app);
  assert.equal(shelfArg, 'shelf-7');
  assert.equal(queuedCount, 1);
  assert.deepEqual(opened, ['known-book']);
});

test('settleWithin reports done, failed, and timeout without rejecting', async () => {
  assert.equal(await settleWithin(Promise.resolve('ok'), 100), 'done');
  assert.equal(await settleWithin(Promise.reject(new Error('no')), 100), 'failed');
  assert.equal(await settleWithin(new Promise(() => {}), 10), 'timeout');
});

test('flushBeforeClose flushes before destroying and reports completion', async () => {
  const order: string[] = [];
  const warnings: string[] = [];
  const status = await flushBeforeClose(
    async () => {
      order.push('flush-start');
      await Promise.resolve();
      order.push('flush-end');
    },
    async () => {
      order.push('destroy');
    },
    CLOSE_FLUSH_TIMEOUT_MS,
    (message) => warnings.push(message),
  );
  assert.equal(status, 'done');
  assert.deepEqual(order, ['flush-start', 'flush-end', 'destroy']);
  assert.deepEqual(warnings, []);
});

test('flushBeforeClose still destroys after a save timeout and logs it', async () => {
  const order: string[] = [];
  const warnings: string[] = [];
  const status = await flushBeforeClose(
    () => new Promise<void>(() => {}),
    async () => {
      order.push('destroy');
    },
    10,
    (message) => warnings.push(message),
  );
  assert.equal(status, 'timeout');
  assert.deepEqual(order, ['destroy']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /pending saves/);
});

test('flushBeforeClose still destroys when the flush fails or throws', async () => {
  const warnings: string[] = [];
  let destroyed = 0;
  const status = await flushBeforeClose(
    async () => {
      throw new Error('idb is closed');
    },
    async () => {
      destroyed++;
    },
    100,
    (message) => warnings.push(message),
  );
  assert.equal(status, 'failed');
  assert.equal(destroyed, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /couldn't be flushed/);

  const thrownStatus = await flushBeforeClose(
    (() => {
      throw new Error('sync failure');
    }) as unknown as () => Promise<void>,
    async () => {
      destroyed++;
    },
    100,
    (message) => warnings.push(message),
  );
  assert.equal(thrownStatus, 'failed');
  assert.equal(destroyed, 2);
  assert.equal(warnings.length, 2);
});

test('createCoalescingRunner runs once more when triggered during a run', async () => {
  let runs = 0;
  const gates: Array<() => void> = [];
  const run = createCoalescingRunner(
    () =>
      new Promise<void>((resolve) => {
        runs++;
        gates.push(resolve);
      }),
  );

  const first = run();
  assert.equal(runs, 1);
  const second = run();
  const third = run();
  assert.equal(second, first);
  assert.equal(third, first);

  gates[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(runs, 2);

  gates[1]();
  await Promise.all([first, second, third]);
  assert.equal(runs, 2);

  // A trigger after the runner is idle starts a fresh run.
  const fourth = run();
  assert.equal(runs, 3);
  gates[2]();
  await fourth;
});

test('createCoalescingRunner does not queue an extra run when idle', async () => {
  let runs = 0;
  const run = createCoalescingRunner(async () => {
    runs++;
  });
  await run();
  await run();
  assert.equal(runs, 2);
});
