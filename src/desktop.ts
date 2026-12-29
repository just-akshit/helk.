// Frontend bridge for the Tauri v2 desktop shell (Slices 5A/5B).
// Loaded dynamically only when running inside Tauri (__TAURI_INTERNALS__ present),
// so browser/PWA builds incur zero desktop-specific runtime behavior or network calls.

export interface DesktopHost {
  __TAURI_INTERNALS__?: unknown;
}

export function isTauriRuntime(host: DesktopHost = window as unknown as DesktopHost): boolean {
  return Boolean(host && host.__TAURI_INTERNALS__);
}

/** One queued file token handed over by the Rust side. */
export interface OpenedFileEntry {
  token: string;
  name: string;
}

/** The pieces of `App` the desktop bridge calls. */
export interface DesktopAppHost {
  lastRenderT?: number;
  shelf?: { mode?: string; row?: { shelfId?: string | null } };
  addFiles(files: File[]): Promise<unknown> | null;
  queueImport<T>(count: number, job: () => Promise<T>): Promise<unknown>;
  takeFiles(files: File[], shelfId: string | null): Promise<unknown>;
  openBookById(id: string): void;
  flush(): Promise<void>;
}

export interface ImportOutcome {
  added?: Array<{ id?: string }>;
  known?: Array<{ meta?: { id?: string } }>;
}

export type OpenedFileReader = (token: string) => Promise<ArrayBuffer | ArrayBufferView>;

export interface DesktopWindowLike {
  onCloseRequested(handler: (event: { preventDefault(): void }) => void | Promise<void>): Promise<unknown>;
  destroy(): Promise<void>;
}

export type SettleStatus = 'done' | 'failed' | 'timeout';

export const OPENED_EVENT = 'helk://opened';
export const CLOSE_FLUSH_TIMEOUT_MS = 3000;

/** Keep only well-formed `{ token, name }` entries from an IPC reply. */
export function parseOpenedFiles(value: unknown): OpenedFileEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: OpenedFileEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { token, name } = item as { token?: unknown; name?: unknown };
    if (typeof token !== 'string' || !token || typeof name !== 'string' || !name) continue;
    entries.push({ token, name });
  }
  return entries;
}

/**
 * Redeem each token for raw bytes and build `File`s in the order given. A token
 * that fails is logged and skipped so the remaining books still import.
 */
export async function filesFromOpened(
  entries: OpenedFileEntry[],
  read: OpenedFileReader,
  warn: (...args: unknown[]) => void = console.warn,
): Promise<File[]> {
  const loaded = await Promise.all(
    entries.map(async (entry) => {
      try {
        const bytes = await read(entry.token);
        return new File([bytes as BlobPart], entry.name);
      } catch (err) {
        warn(`[desktop] couldn't read ${entry.name}`, err);
        return null;
      }
    }),
  );
  return loaded.filter((file): file is File => file !== null);
}

/** The book to open after a single-file import: newly added, or already known. */
export function openedMetaId(result: unknown): string | null {
  const outcome = result as ImportOutcome | null | undefined;
  for (const id of [outcome?.added?.[0]?.id, outcome?.known?.[0]?.meta?.id]) {
    if (typeof id === 'string' && id) return id;
  }
  return null;
}

/**
 * Hand files from the OS to the app, matching the previous desktop shell:
 * several files go onto the shelf, a single file is also opened.
 */
export async function handOverFiles(files: File[], app: DesktopAppHost): Promise<void> {
  if (!files.length) return;
  if (files.length > 1) {
    await app.addFiles(files);
    return;
  }
  let result: unknown = null;
  await app.queueImport(1, async () => {
    // In the bookcase, new books go onto the shelf being looked at.
    const shelfId = app.shelf?.mode === 'case' ? (app.shelf.row?.shelfId ?? null) : null;
    result = await app.takeFiles(files, shelfId);
  });
  const id = openedMetaId(result);
  if (id) app.openBookById(id);
}

/**
 * Coalesce repeated triggers of an async task: a trigger during a run schedules
 * exactly one follow-up run after the current one finishes.
 */
export function createCoalescingRunner(task: () => Promise<void>): () => Promise<void> {
  let active: Promise<void> | null = null;
  let again = false;
  return () => {
    if (active) {
      again = true;
      return active;
    }
    active = (async () => {
      try {
        do {
          again = false;
          await task();
        } while (again);
      } finally {
        active = null;
      }
    })();
    return active;
  };
}

/** Wait for a promise to settle, or give up after `ms`. Never rejects. */
export function settleWithin(task: Promise<unknown>, ms: number): Promise<SettleStatus> {
  return new Promise<SettleStatus>((resolve) => {
    let settled = false;
    const finish = (status: SettleStatus): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(status);
    };
    const timer = setTimeout(() => finish('timeout'), ms);
    task.then(
      () => finish('done'),
      () => finish('failed'),
    );
  });
}

/**
 * Flush the app's pending saves (bounded by `timeoutMs`), then destroy the
 * window. Saves that time out or fail are logged; closing is never trapped.
 */
export async function flushBeforeClose(
  flush: () => Promise<void>,
  destroy: () => Promise<void>,
  timeoutMs: number = CLOSE_FLUSH_TIMEOUT_MS,
  warn: (message: string) => void = console.warn,
): Promise<SettleStatus> {
  const status = await settleWithin(
    Promise.resolve().then(flush),
    timeoutMs,
  );
  if (status === 'timeout') warn('[desktop] closing before pending saves finished');
  else if (status === 'failed') warn("[desktop] pending saves couldn't be flushed");
  await destroy();
  return status;
}

function waitForApp(host: Window): Promise<DesktopAppHost> {
  return new Promise((resolve) => {
    const check = (): void => {
      const app = host.helk as unknown as DesktopAppHost | undefined;
      if (app && app.lastRenderT) resolve(app);
      else setTimeout(check, 50);
    };
    check();
  });
}

export async function initDesktop(): Promise<void> {
  if (!isTauriRuntime()) return;
  document.documentElement.dataset.desktop = 'tauri';

  const [{ invoke }, { listen }, { getCurrentWindow }] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event'),
    import('@tauri-apps/api/window'),
  ]);
  const appWindow = getCurrentWindow();

  // Closing waits for debounced saves and pending IndexedDB writes, then
  // destroys the window so the app exits. Duplicate requests are ignored.
  let closing = false;
  await appWindow.onCloseRequested(async (event) => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    const app = window.helk as unknown as DesktopAppHost | undefined;
    try {
      await flushBeforeClose(
        () => (app && typeof app.flush === 'function' ? app.flush() : Promise.resolve()),
        () => appWindow.destroy(),
      );
    } catch (err) {
      console.error('[desktop] close', err);
    }
  });

  const app = await waitForApp(window);

  const drain = createCoalescingRunner(async () => {
    try {
      const entries = parseOpenedFiles(await invoke<unknown>('take_opened_files'));
      if (!entries.length) return;
      const files = await filesFromOpened(entries, async (token) => {
        return (await invoke<ArrayBuffer | ArrayBufferView>('read_opened_file', { token })) as ArrayBuffer;
      });
      if (files.length) await handOverFiles(files, app);
    } catch (err) {
      console.warn("[desktop] couldn't take opened files", err);
    }
  });

  // Register before the first drain so a file opened meanwhile is not missed;
  // anything already queued is still pending on the Rust side.
  await listen(OPENED_EVENT, () => {
    void drain();
  });
  await drain();
}
