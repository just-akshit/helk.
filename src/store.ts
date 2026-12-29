// IndexedDB persistence. Everything stays on the device: PDF bytes, covers, reading position, annotations.
//
// stores
//   books  { id, title, author, pages, aspect, size, fileName, addedAt, openedAt, spread (leaves on the left), from, cut (leaves.js), bookmarks[], look{}, outline?,
//            shelf?, shelfName? (one of your shelves), order? (your own order) }
//   files  { id, blob, src?, srcName?, map? } — the PDF; for a book made here (textbook.js) also the text or EPUB it was made
//            from, and where each line of it went
//   covers { id, blob }                 — JPEG of page 1, rendered once at import; under "<id>|own" a picture you chose yourself
//   marks  { key:"<id>|<page>", bookId, page, strokes[] }
//   notes  { id, bookId, page, anchor, color, body, createdAt, updatedAt, deleted? }
//   outbox { seq (auto), kind, id, payload, deleted, updatedAt } — local queue for Phase 3 Go sync

import { drop } from './pagestore.ts';
import { drop as dropText } from './textstore.ts';
import type { BookMeta, Note } from './types.ts';

export type SyncOutboxKind = 'book' | 'shelf' | 'progress' | 'bookmark' | 'note' | 'mark' | 'pref';

export interface StoreBook {
  id: string;
  spread?: number | null;
  openedAt?: number;
  side?: number | null;
  back?: unknown;
  near?: unknown;
  bookmarks?: unknown[] | null;
  flagNames?: Record<string | number, string> | null;
  gone?: number | boolean | null;
  progressUpdatedAt?: number;
  progressDeviceId?: string;
  bookmarksUpdatedAt?: number;
  bookmarksDeviceId?: string;
  updatedAt?: number;
  deviceId?: string;
}

/** A book as it is stored: every metadata field is present (the library writes full metas). */
export type StoredBook = BookMeta & Record<string, unknown>;

export interface BookWriteOptions {
  fromSync?: boolean;
  syncKind?: 'book' | 'progress' | 'bookmark';
}

export interface SyncOptions {
  fromSync?: boolean;
}

export interface PutMarksOptions {
  fromSync?: boolean;
  updatedAt?: number;
  deviceId?: string;
}

export interface MadeFileInfo {
  src?: unknown;
  srcName?: string;
  map?: unknown;
}

export interface FileRecord extends MadeFileInfo {
  id: string;
  blob: Blob;
}

export interface CoverRecord {
  id: string;
  blob: Blob;
}

export interface MarkRow {
  key: string;
  bookId: string;
  page: number;
  strokes: unknown[];
  deleted?: boolean;
  updatedAt?: number;
  deviceId?: string;
}

export type NoteRow = Note;

export interface OutboxEntry {
  seq?: number;
  kind: SyncOutboxKind;
  id: string;
  payload: unknown;
  deleted: boolean;
  updatedAt: number;
}

export type StoredOutboxEntry = OutboxEntry & { seq: number };

const DB_NAME = 'folio-library';
const DB_VERSION = 2;
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('marks')) {
        const s = db.createObjectStore('marks', { keyPath: 'key' });
        s.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('notes')) {
        const n = db.createObjectStore('notes', { keyPath: 'id' });
        n.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      }
    };
    const attachVersionChange = (db: IDBDatabase): IDBDatabase => {
      db.onversionchange = () => {
        db.close();
        dbp = null;
      };
      return db;
    };
    req.onsuccess = () => resolve(attachVersionChange(req.result));
    req.onerror = () => {
      // a newer version of the database (from a newer Folio) still opens, at its own version
      if (req.error && req.error.name === 'VersionError') {
        const again = indexedDB.open(DB_NAME);
        again.onsuccess = () => resolve(attachVersionChange(again.result));
        again.onerror = () => reject(again.error);
      } else reject(req.error);
    };
  });
  return dbp;
}

function tx<T = void>(
  storeNames: string[],
  mode: IDBTransactionMode,
  fn: (t: IDBTransaction) => T | Promise<T>,
): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(storeNames, mode);
        let result: T;
        Promise.resolve(fn(t)).then((r) => (result = r));
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('transaction aborted'));
      }),
  );
}

const reqP = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/**
 * Wait for every library write queued so far to commit. IndexedDB runs overlapping readwrite transactions in creation
 * order, so a no-op transaction across all stores settles only after the writes before it are on disk.
 */
export function flush(): Promise<void> {
  return tx(['books', 'files', 'covers', 'marks', 'notes', 'outbox'], 'readwrite', () => undefined);
}

export async function persist(): Promise<boolean> {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
  } catch {}
  return false;
}

const allBooks = (): Promise<StoredBook[]> =>
  tx(['books'], 'readonly', (t) => reqP<StoredBook[]>(t.objectStore('books').getAll()));

export const listBooks = (): Promise<StoredBook[]> => allBooks().then((all) => all.filter((m) => !m.gone));

/** Books that were removed (meta.gone: when), and are kept for as long as that can be taken back. */
export const goneBooks = (): Promise<StoredBook[]> => allBooks().then((all) => all.filter((m) => m.gone));

// (`commit`: written even if the app is closed the next moment)
const commit = (t: IDBTransaction): void => {
  if (typeof t.commit === 'function') t.commit();
};

const bookSyncPayload = (book: StoreBook): Omit<
  StoreBook,
  | 'spread'
  | 'openedAt'
  | 'side'
  | 'back'
  | 'near'
  | 'bookmarks'
  | 'flagNames'
  | 'progressUpdatedAt'
  | 'progressDeviceId'
  | 'bookmarksUpdatedAt'
  | 'bookmarksDeviceId'
  | 'updatedAt'
  | 'deviceId'
> => {
  const {
    spread,
    openedAt,
    side,
    back,
    near,
    bookmarks,
    flagNames,
    progressUpdatedAt,
    progressDeviceId,
    bookmarksUpdatedAt,
    bookmarksDeviceId,
    updatedAt,
    deviceId,
    ...meta
  } = book;
  return meta;
};

export function getBook(id: string): Promise<StoredBook | undefined> {
  return tx(['books'], 'readonly', (t) => reqP<StoredBook | undefined>(t.objectStore('books').get(id)));
}

export function putBook(book: StoreBook, opts: BookWriteOptions = {}): Promise<void> {
  const fromSync = !!opts.fromSync;
  const syncKind = opts.syncKind || 'book';
  const now = Date.now();
  const stores = fromSync ? ['books'] : ['books', 'outbox'];
  return tx(stores, 'readwrite', (t) => {
    if (!fromSync) {
      if (syncKind === 'progress') {
        book.progressUpdatedAt = now;
        delete book.progressDeviceId;
        t.objectStore('outbox').add({
          kind: 'progress',
          id: book.id,
          payload: {
            spread: book.spread ?? 0,
            openedAt: book.openedAt ?? now,
            ...(book.side !== undefined ? { side: book.side } : {}),
            ...(book.back !== undefined ? { back: book.back } : {}),
            ...(book.near !== undefined ? { near: book.near } : {}),
          },
          deleted: false,
          updatedAt: now,
        });
      } else if (syncKind === 'bookmark') {
        book.bookmarksUpdatedAt = now;
        delete book.bookmarksDeviceId;
        t.objectStore('outbox').add({
          kind: 'bookmark',
          id: book.id,
          payload: { bookmarks: book.bookmarks || [], flagNames: book.flagNames || {} },
          deleted: false,
          updatedAt: now,
        });
      } else {
        book.updatedAt = now;
        delete book.deviceId;
        t.objectStore('outbox').add({
          kind: 'book',
          id: book.id,
          payload: book.gone ? null : bookSyncPayload(book),
          deleted: !!book.gone,
          updatedAt: now,
        });
      }
    }
    t.objectStore('books').put(book);
    commit(t);
  }).then(() => {
    if (!fromSync) notifyOutbox();
  });
}

/** Save several books in one transaction. */
export function putBooks(books: StoreBook[], opts: SyncOptions = {}): Promise<void> {
  if (!books.length) return Promise.resolve();
  const fromSync = !!opts.fromSync;
  const now = Date.now();
  const stores = fromSync ? ['books'] : ['books', 'outbox'];
  return tx(stores, 'readwrite', (t) => {
    const s = t.objectStore('books');
    const o = fromSync ? null : t.objectStore('outbox');
    for (const b of books) {
      if (!fromSync && o) {
        b.updatedAt = now;
        o.add({
          kind: 'book',
          id: b.id,
          payload: b.gone ? null : bookSyncPayload(b),
          deleted: !!b.gone,
          updatedAt: now,
        });
      }
      s.put(b);
    }
  }).then(() => {
    if (!fromSync) notifyOutbox();
  });
}

/** made: { src, srcName, map }, for a book made here. */
export async function addBook(
  book: StoreBook,
  fileBlob: Blob,
  coverBlob: Blob | null | undefined,
  made: MadeFileInfo | null = null,
  opts: SyncOptions = {},
): Promise<void> {
  const fromSync = !!opts.fromSync;
  const now = Date.now();
  const stores = fromSync ? ['books', 'files', 'covers'] : ['books', 'files', 'covers', 'outbox'];
  return tx(stores, 'readwrite', (t) => {
    if (!fromSync) {
      book.updatedAt = now;
      t.objectStore('outbox').add({
        kind: 'book',
        id: book.id,
        payload: bookSyncPayload(book),
        deleted: false,
        updatedAt: now,
      });
    }
    t.objectStore('books').put(book);
    t.objectStore('files').put({ id: book.id, blob: fileBlob, ...(made || {}) });
    if (coverBlob) t.objectStore('covers').put({ id: book.id, blob: coverBlob });
  }).then(() => {
    if (!fromSync) notifyOutbox();
  });
}

export function getFile(id: string): Promise<Blob | undefined> {
  return tx(['files'], 'readonly', (t) => reqP<FileRecord | undefined>(t.objectStore('files').get(id))).then(
    (r) => r && r.blob,
  );
}

/** Pure local blob cache write (never touches outbox). */
export function putFile(id: string, blob: Blob): Promise<void> {
  return tx(['files'], 'readwrite', (t) => {
    t.objectStore('files').put({ id, blob });
    commit(t);
  });
}

/** Pure local cover cache write (never touches outbox). */
export function putCover(id: string, blob: Blob, own = false): Promise<void> {
  return tx(['covers'], 'readwrite', (t) => {
    t.objectStore('covers').put({ id: own ? `${id}|own` : id, blob });
    commit(t);
  });
}

/** … with what it was made from, if it was made here. */
export function getMade(id: string): Promise<FileRecord | undefined> {
  return tx(['files'], 'readonly', (t) => reqP<FileRecord | undefined>(t.objectStore('files').get(id)));
}

/** The same book, set anew: its PDF, its places and all its marks (Map(page → strokes), or null: as they are) at once. */
export async function resetBook(
  book: StoreBook,
  fileBlob: Blob,
  made: MadeFileInfo | null | undefined,
  marks: Map<number, unknown[]> | null = null,
  coverBlob: Blob | null = null,
): Promise<void> {
  drop(book.id);
  dropText(book.id);
  const keys = marks
    ? await tx(['marks'], 'readonly', (t) => reqP<IDBValidKey[]>(t.objectStore('marks').index('bookId').getAllKeys(IDBKeyRange.only(book.id))))
    : [];
  return tx(['books', 'files', 'covers', 'marks'], 'readwrite', (t) => {
    t.objectStore('books').put(book);
    t.objectStore('files').put({ id: book.id, blob: fileBlob, ...(made || {}) });
    if (coverBlob) t.objectStore('covers').put({ id: book.id, blob: coverBlob });
    const m = t.objectStore('marks');
    for (const k of keys) m.delete(k);
    if (marks) for (const [page, strokes] of marks) if (strokes.length) m.put({ key: `${book.id}|${page}`, bookId: book.id, page, strokes });
    commit(t);
  });
}

/** The same PDF, read from its other end: its places, and its marks for the pages as they are called now. */
export async function turnBook(book: StoreBook, marks: Map<number, unknown[]>): Promise<void> {
  drop(book.id);
  dropText(book.id);
  const keys = await tx(['marks'], 'readonly', (t) =>
    reqP<IDBValidKey[]>(t.objectStore('marks').index('bookId').getAllKeys(IDBKeyRange.only(book.id))),
  );
  return tx(['books', 'marks'], 'readwrite', (t) => {
    t.objectStore('books').put(book);
    const m = t.objectStore('marks');
    for (const k of keys) m.delete(k);
    for (const [page, strokes] of marks) if (strokes.length) m.put({ key: `${book.id}|${page}`, bookId: book.id, page, strokes });
    commit(t);
  });
}

export function getCover(id: string): Promise<Blob | undefined> {
  return tx(['covers'], 'readonly', (t) => reqP<CoverRecord | undefined>(t.objectStore('covers').get(id))).then(
    (r) => r && r.blob,
  );
}

/** The picture you put on a book yourself. */
export const getOwnCover = (id: string): Promise<Blob | undefined> => getCover(`${id}|own`);
export function putOwnCover(id: string, blob: Blob): Promise<void> {
  return tx(['covers'], 'readwrite', (t) => {
    t.objectStore('covers').put({ id: `${id}|own`, blob });
    commit(t);
  });
}

export async function deleteBook(id: string, opts: SyncOptions = {}): Promise<void> {
  const fromSync = !!opts.fromSync;
  drop(id);
  dropText(id);
  const [keys, notes] = await Promise.all([
    tx(['marks'], 'readonly', (t) => reqP<IDBValidKey[]>(t.objectStore('marks').index('bookId').getAllKeys(IDBKeyRange.only(id)))),
    tx(['notes'], 'readonly', (t) => reqP<NoteRow[]>(t.objectStore('notes').index('bookId').getAll(IDBKeyRange.only(id)))),
  ]);
  const now = Date.now();
  const stores = fromSync ? ['books', 'files', 'covers', 'marks', 'notes'] : ['books', 'files', 'covers', 'marks', 'notes', 'outbox'];
  return tx(stores, 'readwrite', (t) => {
    t.objectStore('books').delete(id);
    t.objectStore('files').delete(id);
    t.objectStore('covers').delete(id);
    t.objectStore('covers').delete(`${id}|own`);
    const m = t.objectStore('marks');
    const o = fromSync ? null : t.objectStore('outbox');
    let enqueued = 0;
    for (const k of keys) {
      m.delete(k);
      if (o) {
        o.add({ kind: 'mark', id: String(k), payload: null, deleted: true, updatedAt: now });
        enqueued++;
      }
    }
    // Soft-delete notes as tombstones (and enqueue book + note tombstones when local).
    const n = t.objectStore('notes');
    if (o) {
      o.add({ kind: 'book', id, payload: null, deleted: true, updatedAt: now });
      enqueued++;
    }
    for (const note of notes) {
      if (!note.deleted) {
        n.put({ ...note, body: '', deleted: true, updatedAt: now });
        if (o) {
          o.add({ kind: 'note', id: note.id, payload: null, deleted: true, updatedAt: now });
          enqueued++;
        }
      }
    }
    return enqueued;
  }).then((enqueued) => {
    if (enqueued > 0) notifyOutbox();
  });
}

export function getMarksRow(key: string): Promise<MarkRow | undefined> {
  return tx(['marks'], 'readonly', (t) => reqP<MarkRow | undefined>(t.objectStore('marks').get(key)));
}

export async function getMarks(bookId: string): Promise<Map<number, unknown[]>> {
  const rows = await tx(['marks'], 'readonly', (t) =>
    reqP<MarkRow[]>(t.objectStore('marks').index('bookId').getAll(IDBKeyRange.only(bookId))),
  );
  const map = new Map<number, unknown[]>();
  for (const r of rows) if (!r.deleted && r.strokes && r.strokes.length) map.set(r.page, r.strokes);
  return map;
}

export function putMarks(bookId: string, page: number, strokes: unknown[] | null | undefined, opts: PutMarksOptions = {}): Promise<void> {
  const fromSync = !!opts.fromSync;
  const updatedAt = opts.updatedAt ?? Date.now();
  const deviceId = opts.deviceId;
  const key = `${bookId}|${page}`;
  const list = Array.isArray(strokes) ? strokes : [];
  const deleted = list.length === 0;
  const stores = fromSync ? ['marks'] : ['marks', 'outbox'];
  return tx(stores, 'readwrite', (t) => {
    const row: MarkRow = {
      key,
      bookId,
      page,
      strokes: deleted ? [] : list,
      deleted,
      updatedAt,
      ...(fromSync && deviceId ? { deviceId } : {}),
    };
    t.objectStore('marks').put(row);
    if (!fromSync) {
      t.objectStore('outbox').add({
        kind: 'mark',
        id: key,
        payload: deleted ? null : { bookId, page, strokes: list },
        deleted,
        updatedAt,
      });
    }
    commit(t);
  }).then(() => {
    if (!fromSync) notifyOutbox();
  });
}

/** How many pages of each book carry marks: Map(bookId → count). Skips tombstoned rows. */
export async function countMarks(): Promise<Map<string, number>> {
  const rows = await tx(['marks'], 'readonly', (t) => reqP<MarkRow[]>(t.objectStore('marks').getAll()));
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.deleted || !r.strokes || !r.strokes.length) continue;
    out.set(r.bookId, (out.get(r.bookId) || 0) + 1);
  }
  return out;
}

// ---------------------------------------------------------------- notes (Phase 2) & sync outbox (Phase 3)

export async function getNotes(bookId: string): Promise<NoteRow[]> {
  return tx(['notes'], 'readonly', (t) =>
    reqP<NoteRow[]>(t.objectStore('notes').index('bookId').getAll(IDBKeyRange.only(bookId))),
  );
}

/** Return all non-deleted notes across the entire library. */
export async function getAllActiveNotes(): Promise<NoteRow[]> {
  const rows = await tx(['notes'], 'readonly', (t) => reqP<NoteRow[]>(t.objectStore('notes').getAll()));
  return rows.filter((n) => !n.deleted);
}

function notifyOutbox(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('helk-outbox'));
}

export function getNote(id: string): Promise<NoteRow | undefined> {
  return tx(['notes'], 'readonly', (t) => reqP<NoteRow | undefined>(t.objectStore('notes').get(id)));
}

export function putNote(note: NoteRow, opts: SyncOptions = {}): Promise<void> {
  const fromSync = !!opts.fromSync;
  const stores = fromSync ? ['notes'] : ['notes', 'outbox'];
  return tx(stores, 'readwrite', (t) => {
    t.objectStore('notes').put(note);
    if (!fromSync) {
      t.objectStore('outbox').add({
        kind: 'note',
        id: note.id,
        payload: note.deleted ? null : note,
        deleted: !!note.deleted,
        updatedAt: note.updatedAt || Date.now(),
      });
    }
    commit(t);
  }).then(() => {
    if (!fromSync) notifyOutbox();
  });
}

export function deleteNote(id: string, opts: SyncOptions = {}): Promise<void> {
  const fromSync = !!opts.fromSync;
  const stores = fromSync ? ['notes'] : ['notes', 'outbox'];
  return tx(stores, 'readwrite', (t) => {
    t.objectStore('notes').delete(id);
    if (!fromSync) {
      t.objectStore('outbox').add({
        kind: 'note',
        id,
        payload: null,
        deleted: true,
        updatedAt: Date.now(),
      });
    }
    commit(t);
  }).then(() => {
    if (!fromSync) notifyOutbox();
  });
}

export function enqueueOutbox(entry: OutboxEntry): Promise<void> {
  return tx(['outbox'], 'readwrite', (t) => {
    t.objectStore('outbox').add(entry);
    commit(t);
  });
}

export async function getOutbox(): Promise<StoredOutboxEntry[]> {
  return tx(['outbox'], 'readonly', (t) => reqP<StoredOutboxEntry[]>(t.objectStore('outbox').getAll()));
}

export function clearOutbox(seqs: IDBValidKey[]): Promise<void> {
  return tx(['outbox'], 'readwrite', (t) => {
    const s = t.objectStore('outbox');
    for (const seq of seqs) s.delete(seq);
    commit(t);
  });
}
