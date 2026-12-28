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

import { drop } from './pagestore.js';
import { drop as dropText } from './textstore.js';

const DB_NAME = 'folio-library';
const DB_VERSION = 2;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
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
    const attachVersionChange = (db) => {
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

function tx(storeNames, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(storeNames, mode);
        let result;
        Promise.resolve(fn(t)).then((r) => (result = r));
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('transaction aborted'));
      }),
  );
}

const reqP = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function persist() {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
  } catch {}
  return false;
}

const allBooks = () => tx(['books'], 'readonly', (t) => reqP(t.objectStore('books').getAll()));

export const listBooks = () => allBooks().then((all) => all.filter((m) => !m.gone));

/** Books that were removed (meta.gone: when), and are kept for as long as that can be taken back. */
export const goneBooks = () => allBooks().then((all) => all.filter((m) => m.gone));

// (`commit`: written even if the app is closed the next moment)
const commit = (t) => t.commit && t.commit();

const bookSyncPayload = (book) => {
  const {
    spread, openedAt, side, back, near,
    bookmarks, flagNames,
    progressUpdatedAt, progressDeviceId,
    bookmarksUpdatedAt, bookmarksDeviceId,
    updatedAt, deviceId,
    ...meta
  } = book;
  return meta;
};

export function getBook(id) {
  return tx(['books'], 'readonly', (t) => reqP(t.objectStore('books').get(id)));
}

export function putBook(book, opts = {}) {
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
export function putBooks(books, opts = {}) {
  if (!books.length) return Promise.resolve();
  const fromSync = !!opts.fromSync;
  const now = Date.now();
  const stores = fromSync ? ['books'] : ['books', 'outbox'];
  return tx(stores, 'readwrite', (t) => {
    const s = t.objectStore('books');
    const o = fromSync ? null : t.objectStore('outbox');
    for (const b of books) {
      if (!fromSync) {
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
export async function addBook(book, fileBlob, coverBlob, made = null, opts = {}) {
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

export function getFile(id) {
  return tx(['files'], 'readonly', (t) => reqP(t.objectStore('files').get(id))).then((r) => r && r.blob);
}

/** Pure local blob cache write (never touches outbox). */
export function putFile(id, blob) {
  return tx(['files'], 'readwrite', (t) => {
    t.objectStore('files').put({ id, blob });
    commit(t);
  });
}

/** Pure local cover cache write (never touches outbox). */
export function putCover(id, blob, own = false) {
  return tx(['covers'], 'readwrite', (t) => {
    t.objectStore('covers').put({ id: own ? `${id}|own` : id, blob });
    commit(t);
  });
}

/** … with what it was made from, if it was made here. */
export function getMade(id) {
  return tx(['files'], 'readonly', (t) => reqP(t.objectStore('files').get(id)));
}

/** The same book, set anew: its PDF, its places and all its marks (Map(page → strokes), or null: as they are) at once. */
export async function resetBook(book, fileBlob, made, marks = null, coverBlob = null) {
  drop(book.id);
  dropText(book.id);
  const keys = marks
    ? await tx(['marks'], 'readonly', (t) => reqP(t.objectStore('marks').index('bookId').getAllKeys(IDBKeyRange.only(book.id))))
    : [];
  return tx(['books', 'files', 'covers', 'marks'], 'readwrite', (t) => {
    t.objectStore('books').put(book);
    t.objectStore('files').put({ id: book.id, blob: fileBlob, ...made });
    if (coverBlob) t.objectStore('covers').put({ id: book.id, blob: coverBlob });
    const m = t.objectStore('marks');
    for (const k of keys) m.delete(k);
    if (marks) for (const [page, strokes] of marks) if (strokes.length) m.put({ key: `${book.id}|${page}`, bookId: book.id, page, strokes });
    commit(t);
  });
}

/** The same PDF, read from its other end: its places, and its marks for the pages as they are called now. */
export async function turnBook(book, marks) {
  drop(book.id);
  dropText(book.id);
  const keys = await tx(['marks'], 'readonly', (t) => reqP(t.objectStore('marks').index('bookId').getAllKeys(IDBKeyRange.only(book.id))));
  return tx(['books', 'marks'], 'readwrite', (t) => {
    t.objectStore('books').put(book);
    const m = t.objectStore('marks');
    for (const k of keys) m.delete(k);
    for (const [page, strokes] of marks) if (strokes.length) m.put({ key: `${book.id}|${page}`, bookId: book.id, page, strokes });
    commit(t);
  });
}

export function getCover(id) {
  return tx(['covers'], 'readonly', (t) => reqP(t.objectStore('covers').get(id))).then((r) => r && r.blob);
}

/** The picture you put on a book yourself. */
export const getOwnCover = (id) => getCover(`${id}|own`);
export function putOwnCover(id, blob) {
  return tx(['covers'], 'readwrite', (t) => {
    t.objectStore('covers').put({ id: `${id}|own`, blob });
    commit(t);
  });
}

export async function deleteBook(id, opts = {}) {
  const fromSync = !!opts.fromSync;
  drop(id);
  dropText(id);
  const [keys, notes] = await Promise.all([
    tx(['marks'], 'readonly', (t) => reqP(t.objectStore('marks').index('bookId').getAllKeys(IDBKeyRange.only(id)))),
    tx(['notes'], 'readonly', (t) => reqP(t.objectStore('notes').index('bookId').getAll(IDBKeyRange.only(id)))),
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

export function getMarksRow(key) {
  return tx(['marks'], 'readonly', (t) => reqP(t.objectStore('marks').get(key)));
}

export async function getMarks(bookId) {
  const rows = await tx(['marks'], 'readonly', (t) =>
    reqP(t.objectStore('marks').index('bookId').getAll(IDBKeyRange.only(bookId))),
  );
  const map = new Map();
  for (const r of rows) if (!r.deleted && r.strokes && r.strokes.length) map.set(r.page, r.strokes);
  return map;
}

export function putMarks(bookId, page, strokes, opts = {}) {
  const fromSync = !!opts.fromSync;
  const updatedAt = opts.updatedAt ?? Date.now();
  const deviceId = opts.deviceId;
  const key = `${bookId}|${page}`;
  const list = Array.isArray(strokes) ? strokes : [];
  const deleted = list.length === 0;
  const stores = fromSync ? ['marks'] : ['marks', 'outbox'];
  return tx(stores, 'readwrite', (t) => {
    const row = deleted
      ? { key, bookId, page, strokes: [], deleted: true, updatedAt, ...(fromSync && deviceId ? { deviceId } : {}) }
      : { key, bookId, page, strokes: list, deleted: false, updatedAt, ...(fromSync && deviceId ? { deviceId } : {}) };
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
export async function countMarks() {
  const rows = await tx(['marks'], 'readonly', (t) => reqP(t.objectStore('marks').getAll()));
  const out = new Map();
  for (const r of rows) {
    if (r.deleted || !r.strokes || !r.strokes.length) continue;
    out.set(r.bookId, (out.get(r.bookId) || 0) + 1);
  }
  return out;
}

// ---------------------------------------------------------------- notes (Phase 2) & sync outbox (Phase 3)

export async function getNotes(bookId) {
  return tx(['notes'], 'readonly', (t) =>
    reqP(t.objectStore('notes').index('bookId').getAll(IDBKeyRange.only(bookId))),
  );
}

function notifyOutbox() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('helk-outbox'));
}

export function getNote(id) {
  return tx(['notes'], 'readonly', (t) => reqP(t.objectStore('notes').get(id)));
}

export function putNote(note, opts = {}) {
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

export function deleteNote(id, opts = {}) {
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

export function enqueueOutbox(entry) {
  return tx(['outbox'], 'readwrite', (t) => {
    t.objectStore('outbox').add(entry);
    commit(t);
  });
}

export async function getOutbox() {
  return tx(['outbox'], 'readonly', (t) => reqP(t.objectStore('outbox').getAll()));
}

export function clearOutbox(seqs) {
  return tx(['outbox'], 'readwrite', (t) => {
    const s = t.objectStore('outbox');
    for (const seq of seqs) s.delete(seq);
    commit(t);
  });
}

