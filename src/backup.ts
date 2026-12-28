// The whole library in one file, to keep somewhere safe or take to another device: a ZIP with every PDF as it is (it can
// be opened without Folio, too), the texts and EPUBs books were made from here, and library.json with everything Folio knows about them: titles, covers, shelves, where
// you were, bookmarks, all you marked and wrote, and the settings. Bringing one back never takes anything away.
import { loadShelves, saveShelves } from './arrange.ts';
import { fromOf, relay } from './leaves.ts';
import { turnAround } from './turned.ts';
import { openPdf } from './pdfdoc.ts';
import * as store from './store.ts';
import { carry, setAlike } from './textbook.ts';
import { unzip, zip } from './zip.ts';

const VERSION = 1;
const NOT_KEPT = /^folio\.(hint\.|test)/;

export type BackupStep = (i: number, n: number, title: string) => void;

export interface ShelfEntry {
  id: string;
  name: string;
}

export interface BookMeta {
  id: string;
  title?: string;
  author?: string;
  size?: number;
  fingerprint?: string;
  shelf?: string | null;
  shelfName?: string | null;
  text?: boolean | Record<string, unknown>;
  rtl?: boolean;
  pages?: number;
  from?: number;
  turned?: boolean;
  spread?: number;
  openedAt?: number;
  bookmarks?: number[];
  flagNames?: Record<number, string>;
  own?: boolean;
  [key: string]: unknown;
}

interface MadeRef {
  src: string;
  srcName: string;
  map: string;
}

interface BackupBook extends BookMeta {
  file: string;
  made?: MadeRef;
}

interface KeptMade {
  blob?: Blob;
  src?: Blob;
  srcName: string;
  map?: unknown;
}

interface BackupFile {
  name: string;
  blob: Blob;
  title?: string;
}

interface BackupLib {
  folio: number;
  made?: string;
  books: BackupBook[];
  marks?: Record<string, [number, unknown][]>;
  shelves?: ShelfEntry[];
  settings?: Record<string, string>;
}

export interface OpenedBackup {
  parts: Map<string, Blob>;
  lib: BackupLib;
}

export interface RestoreResult {
  added: BookMeta[];
  joined: number;
  lost: (string | undefined)[];
  settings: boolean;
  marked: string[];
}

interface CarryResult {
  marks?: Map<number, unknown>;
  spread?: number;
  bookmarks?: number[];
  flagNames?: Record<number, string>;
}

interface PdfDocLike {
  destroy(): void;
}

/** → a File. `step(i, n, title)` as it goes. */
export async function makeBackup(metas: BookMeta[], step: BackupStep = () => {}): Promise<File> {
  const files: BackupFile[] = [];
  const books: BackupBook[] = [];
  const marks: Record<string, [number, unknown][]> = {};
  const names = new Set<string>();
  for (const m of metas) {
    const kept = (await store.getMade(m.id)) as KeptMade | null;
    const pdf = kept && kept.blob;
    if (!pdf) continue;
    const base = [m.author, m.title].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 110) || m.id;
    let name = base;
    for (let k = 2; names.has(name.toLowerCase()); k++) name = `${base} (${k})`;
    names.add(name.toLowerCase());
    const cover = await store.getCover(m.id);
    files.push({ name: `PDFs/${name}.pdf`, blob: pdf, title: m.title });
    if (cover) files.push({ name: `covers/${m.id}.jpg`, blob: cover, title: m.title });
    const own = await store.getOwnCover(m.id);
    if (own) files.push({ name: `covers/${m.id}.own.jpg`, blob: own, title: m.title });
    const book: BackupBook = { ...m, file: `PDFs/${name}.pdf` };
    if (kept.src) {
      // (what it was made from, and where each line of it stands: to be set again in another way)
      const ext = (kept.srcName.match(/\.\w+$/) || ['.txt'])[0].toLowerCase();
      book.made = { src: `Texts/${name}${ext}`, srcName: kept.srcName, map: `texts/${m.id}.json` };
      files.push({ name: book.made.src, blob: kept.src, title: m.title }, { name: book.made.map, blob: new Blob([writeMap(kept.map)], { type: 'application/json' }), title: m.title });
    }
    books.push(book);
    const its = (await store.getMarks(m.id)) as Map<number, unknown>;
    if (its.size) marks[m.id] = [...its];
  }
  const settings: Record<string, string | null> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith('folio.') && !NOT_KEPT.test(k)) settings[k] = localStorage.getItem(k);
  }
  const made = new Date();
  const json = new Blob([JSON.stringify({ folio: VERSION, made: made.toISOString(), books, marks, shelves: loadShelves(), settings })], { type: 'application/json' });
  const out = await zip([{ name: 'library.json', blob: json }, ...files], (i: number) => step(i, files.length + 1, i ? files[i - 1].title || '' : ''));
  const day = [made.getFullYear(), made.getMonth() + 1, made.getDate()].map((x) => String(x).padStart(2, '0')).join('-');
  return new File([out], `Folio ${day}.zip`, { type: 'application/zip' });
}

/** Is this file a backup? → what is in it, or null. */
export async function openBackup(file: Blob): Promise<OpenedBackup | null> {
  try {
    const parts = (await unzip(file)) as Map<string, Blob>;
    const json = parts.get('library.json');
    if (!json) return null;
    const lib = JSON.parse(await json.text()) as BackupLib | null;
    return lib && lib.folio && Array.isArray(lib.books) ? { parts, lib } : null;
  } catch {
    return null;
  }
}

/**
 * Bring a backup back. Books that aren't here are added as they were. Those that are keep what they have, and get what is
 * only in the backup: marks on pages without any, bookmarks, their names; your place is the one you read at last. The
 * settings come along only into an empty library. `metas` are changed in place. → { added, joined, lost: titles of books
 * whose PDF is missing from the file, settings: true if they were taken over }
 */
export async function restoreBackup({ parts, lib }: OpenedBackup, metas: BookMeta[], step: BackupStep = () => {}): Promise<RestoreResult> {
  const fresh = !metas.length;
  const res: RestoreResult = { added: [], joined: 0, lost: [], settings: false, marked: [] };
  const shelves = loadShelves() as ShelfEntry[];
  const shelfOf = new Map<string, ShelfEntry>(); // the backup's shelf → the one here
  const shelfFor = (id: string | null | undefined, name: string | null | undefined): ShelfEntry | null => {
    if (!id) return null;
    if (!shelfOf.has(id)) {
      let s = shelves.find((x) => x.id === id) || shelves.find((x) => name && x.name === name);
      if (!s) shelves.push((s = { id, name: name || 'Shelf' }));
      shelfOf.set(id, s);
    }
    return shelfOf.get(id)!;
  };
  if (fresh) for (const s of lib.shelves || []) if (s && s.id) shelfFor(s.id, s.name);
  const here = new Map<string, BookMeta>(metas.filter((m) => m.fingerprint).map((m) => [m.fingerprint!, m]));
  const ids = new Set(metas.map((m) => m.id));
  let i = 0;
  for (const { file, made, ...was } of lib.books) {
    step(i++, lib.books.length, was.title || '');
    const marks = new Map<number, unknown>((lib.marks || {})[was.id] || []);
    const mine = (was.fingerprint ? here.get(was.fingerprint) : undefined) || metas.find((m) => m.id === was.id && m.size === was.size);
    if (mine) {
      if (await join(mine, was, marks, { pdf: parts.get(file), map: made && parts.get(made.map) })) res.marked.push(mine.id);
      res.joined++;
      continue;
    }
    const pdf = parts.get(file);
    if (!pdf) {
      res.lost.push(was.title);
      continue;
    }
    const s = shelfFor(was.shelf, was.shelfName);
    const meta: BookMeta = { ...was, shelf: s ? s.id : null, shelfName: s ? s.name : null };
    if (ids.has(meta.id)) meta.id = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    ids.add(meta.id);
    const cover = parts.get(`covers/${was.id}.jpg`);
    // (copies: slices of the chosen file would be gone with it)
    const addBook = store.addBook as (meta: BookMeta, pdf: Blob, cover: Blob | null | undefined, made: unknown) => Promise<unknown>;
    await addBook(meta, new Blob([await pdf.arrayBuffer()], { type: 'application/pdf' }), cover && new Blob([await cover.arrayBuffer()], { type: 'image/jpeg' }), await madeOf(made, parts));
    const own = parts.get(`covers/${was.id}.own.jpg`);
    if (own) await store.putOwnCover(meta.id, new Blob([await own.arrayBuffer()], { type: 'image/jpeg' }));
    for (const [page, strokes] of marks) await store.putMarks(meta.id, page, strokes as unknown[]);
    if (meta.fingerprint) here.set(meta.fingerprint, meta);
    res.added.push(meta);
  }
  if (fresh && res.added.length) {
    for (const [k, v] of Object.entries(lib.settings || {})) if (k.startsWith('folio.') && !NOT_KEPT.test(k)) localStorage.setItem(k, v);
    res.settings = true;
  }
  saveShelves(shelves);
  return res;
}

// Where the lines stand (textbook.js: Places) is kept in typed arrays, which JSON would write as objects without a length;
// backups made that way are read all the same.
const writeMap = (map: unknown): string => JSON.stringify(map, (_k, v: unknown) => (ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : v));
function readMap(json: string): { places: Float32Array; lines: Float32Array[]; [key: string]: unknown } {
  const map = JSON.parse(json) as { places: Record<string, number> | number[]; lines: (Record<string, number> | number[])[]; [key: string]: unknown };
  const floats = (v: Record<string, number> | number[]) => Float32Array.from(Object.values(v));
  return { ...map, places: floats(map.places), lines: map.lines.map(floats) };
}

async function madeOf(made: MadeRef | undefined, parts: Map<string, Blob>) {
  const src = made && parts.get(made.src);
  const map = made && parts.get(made.map);
  return src && map ? { src: new Blob([await src.arrayBuffer()]), srcName: made.srcName, map: readMap(await map.text()) } : null;
}

async function join(mine: BookMeta, was: BookMeta, marks: Map<number, unknown>, theirs: { pdf?: Blob; map?: Blob }): Promise<boolean> {
  if (mine.text && was.text && !setAlike(mine as unknown as Parameters<typeof setAlike>[0], was as unknown as Parameters<typeof setAlike>[1])) {
    // the same text, set in another way: its places and marks are where the words are here
    const own = (await store.getMade(mine.id)) as KeptMade | null;
    if (!own || !own.map || !theirs.pdf || !theirs.map) return false;
    const doc = (await openPdf(await own.blob!.arrayBuffer())) as PdfDocLike;
    try {
      const gone = (await carry({ meta: was as unknown as Parameters<typeof carry>[0]['meta'], marks: marks as Parameters<typeof carry>[0]['marks'], blob: theirs.pdf, map: readMap(await theirs.map.text()) }, { doc: doc as Parameters<typeof carry>[1]['doc'], map: own.map as Parameters<typeof carry>[1]['map'], rtl: !!mine.rtl, pages: mine.pages ?? 0 })) as unknown as CarryResult;
      marks = gone.marks || new Map();
      was = { ...was, spread: gone.spread ?? mine.spread, bookmarks: gone.bookmarks, flagNames: gone.flagNames };
    } finally {
      doc.destroy();
    }
  } else {
    if (!!was.turned !== !!mine.turned) marks = turnAround(was as Parameters<typeof turnAround>[0], marks) as Map<number, unknown>; // (there it was read from the other end)
    relay(was, fromOf(mine)); // (its places counted as they are here)
  }
  const flags = new Set([...(mine.bookmarks || []), ...(was.bookmarks || [])]);
  mine.bookmarks = [...flags].sort((a, b) => a - b);
  const names = { ...(was.flagNames || {}), ...(mine.flagNames || {}) };
  if (Object.keys(names).length) mine.flagNames = names;
  if (!mine.own && was.own) mine.own = was.own;
  if ((was.openedAt || 0) > (mine.openedAt || 0)) {
    mine.spread = was.spread;
    mine.openedAt = was.openedAt;
  }
  await store.putBook(mine);
  let added = 0;
  if (marks.size) {
    const have = (await store.getMarks(mine.id)) as Map<number, unknown>;
    for (const [page, strokes] of marks)
      if (!have.has(page)) {
        await store.putMarks(mine.id, page, strokes as unknown[]);
        added++;
      }
  }
  return added > 0;
}
