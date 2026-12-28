// Import PDFs into the library (texts and EPUBs too, made into books first: textbook.ts) and export them back out with
// annotations flattened in.

import { openPdf, readMeta, readOutline, renderPageToCanvas, canvasToBlob, TONE_V, type OutlineEntry, type PdfDocument } from './pdfdoc.ts';
import { NUMS, pdfNames } from './text.js';
import { chooseLook } from './textures.ts';
import { bookDims } from './book3d.js';
import { strokePolygons, strokeLook } from './ink.js';
import { fromFor, realPage, startOf } from './leaves.ts';
import { readsLeft, turnAround, type DirectionDocument, type TurnMeta } from './turned.ts';
import * as store from './store.js';
import { COVER_V, analyseCover, coverCut, judgeCover } from './cover.ts';
import { loadPdf, type PdfLibCryptModule } from './pdfcrypt.ts';
import { coverOf, isText, newChoice, printOf, saidOf, typeset, type TextBookInfo } from './textbook.ts';
import type { MarkStroke, RgbColor, TextMap } from './textmarks.ts';
import { sha256Hex } from './sync.ts';

interface BookLook extends Record<string, unknown> {
  coverMode?: string;
}

export interface LibraryBookMeta extends TurnMeta {
  id: string;
  title: string;
  author: string;
  pages: number;
  aspect: number;
  pageW?: number;
  pageH?: number;
  size: number;
  fileName: string;
  addedAt?: number;
  openedAt: number;
  spread: number;
  bookmarks: number[];
  outline: OutlineEntry[];
  fingerprint?: string;
  source?: string;
  look?: BookLook;
  coverV?: unknown;
  shelf?: string | null;
  shelfName?: string | null;
  section?: string | null;
  order?: number;
  cut?: number;
  nums?: { v: unknown; labels: unknown };
  pageTone?: string;
  toneV?: number;
  inner?: number;
  text?: TextBookInfo;
  fileSha256?: string;
  coverSha256?: string;
}

export interface ImportAbout {
  source?: string;
  title?: string;
  author?: string;
  sure?: boolean;
  rtl?: boolean;
}

export interface ImportOptions {
  shelf?: string | null;
  shelfName?: string | null;
  order?: number | null;
  sectionFor?: ((file: File) => string | null) | null;
  onAdded?: ((meta: LibraryBookMeta) => void) | null;
  about?: ImportAbout | null;
}

export interface ImportResult {
  added: LibraryBookMeta[];
  skipped: string[];
  failed: string[];
  known: { meta: LibraryBookMeta; file: File }[];
}

export interface FolderShelf {
  name: string;
  files: File[];
  sectionOf: Map<File, string | null>;
}

interface DropFileEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file(success: (file: File) => void, error?: () => void): void;
  createReader(): {
    readEntries(success: (entries: DropFileEntry[]) => void, error?: () => void): void;
  };
}

interface DropItemLike {
  webkitGetAsEntry?: () => DropFileEntry | null;
}

export interface DropResult {
  pairs: [File, string][];
  hasFolder: boolean;
}

interface CoverAnalysis {
  text?: boolean;
  [key: string]: unknown;
}

interface StrokeLookInfo {
  rgb: RgbColor;
  alpha: number;
  cover: number;
  kind: string;
}

interface PdfLibPage {
  getCropBox(): { x: number; y: number; width: number; height: number };
  getRotation(): { angle: number };
  drawSvgPath(
    path: string,
    opts: { x: number; y: number; color: unknown; opacity: number; blendMode: unknown },
  ): void;
}

interface PdfLibDoc {
  getPageCount(): number;
  getPage(index: number): PdfLibPage;
  getPages(): PdfLibPage[];
  removePage(index: number): void;
  addPage(page: PdfLibPage): void;
  catalog: {
    delete(key: unknown): void;
    getOrCreateViewerPreferences(): { setReadingDirection(dir: unknown): void };
  };
  save(): Promise<Uint8Array<ArrayBuffer>>;
}

interface PdfLibExportModule extends PdfLibCryptModule {
  ReadingDirection: { R2L: unknown };
  rgb(r: number, g: number, b: number): unknown;
  BlendMode: { Normal: unknown; Multiply: unknown };
}

interface MadePayload {
  src: Blob;
  srcName: string;
  map: TextMap;
}

export interface ExportResult {
  blob: Blob;
  name: string;
  count: number;
}

const PDF_NAMES = pdfNames as (doc: PdfDocument) => Promise<unknown>;
const CHOOSE_LOOK = chooseLook as unknown as (id: string, title: string, analysis: CoverAnalysis) => BookLook;
const JUDGE_COVER = judgeCover as unknown as (canvas: HTMLCanvasElement, doc: PdfDocument) => Promise<CoverAnalysis>;
const ANALYSE_COVER = analyseCover as unknown as (canvas: HTMLCanvasElement) => CoverAnalysis;
const COVER_CUT = coverCut as unknown as (doc: PdfDocument) => Promise<number | undefined>;
const BOOK_DIMS = bookDims as (pages: number, aspect: number) => { Wp: number; Hp: number };
const STROKE_LOOK = strokeLook as (stroke: MarkStroke) => StrokeLookInfo;
const STROKE_POLYGONS = strokePolygons as (stroke: MarkStroke, W: number, H: number) => number[][];
const ADD_BOOK = store.addBook as (meta: LibraryBookMeta, pdf: Blob, cover: Blob | null, made?: MadePayload) => Promise<void>;
const PUT_BOOK = store.putBook as (meta: LibraryBookMeta) => Promise<void>;
const GET_FILE = store.getFile as (id: string) => Promise<Blob | null | undefined>;
const GET_MARKS = store.getMarks as (id: string) => Promise<Map<number, MarkStroke[]>>;

function newId(): string {
  return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/**
 * Import files one at a time (keeps memory low on iPad).
 *   shelf, shelfName  put the new books on one of your shelves
 *   sectionFor(file)  their section on it (a folder's subfolder), or null
 *   onAdded(meta)     after each book is stored
 *   about             from the catalogue: { source, title, author, sure (what it says of the book counts more than the file) }
 * @returns {Promise<{added: object[], skipped: string[], failed: string[], known: {meta, file}[]}>}
 *   known: files that were already in the library, with the book they are
 */
export async function importFiles(
  files: Iterable<File>,
  existing: readonly LibraryBookMeta[],
  onProgress?: ((current: number, total: number, name: string) => void) | null,
  { shelf = null, shelfName = null, order = null, sectionFor = null, onAdded = null, about = null }: ImportOptions = {},
): Promise<ImportResult> {
  const added: LibraryBookMeta[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  const already: { meta: LibraryBookMeta; file: File }[] = [];
  const byPrint = new Map(existing.filter((m): m is LibraryBookMeta & { fingerprint: string } => !!m.fingerprint).map((m) => [m.fingerprint, m]));
  const known = new Set(byPrint.keys());
  const list = [...files];
  for (let i = 0; i < list.length; i++) {
    const file = list[i];
    const text = isText(file);
    if (!text && !isPdf(file)) {
      failed.push(file.name);
      continue;
    }
    if (onProgress) onProgress(i, list.length, file.name);
    let doc: PdfDocument | null = null;
    try {
      const buf = await file.arrayBuffer();
      if (text) {
        const fp = await printOf(buf);
        if (known.has(fp)) {
          skipped.push(file.name);
          const match = byPrint.get(fp);
          if (match) already.push({ meta: await cameFrom(match, about), file });
          continue;
        }
        const { meta, pdf, cover, made } = await makeBook(file, buf, fp, (x) => onProgress && onProgress(i + x - 0.5, list.length, file.name));
        Object.assign(meta, {
          addedAt: Date.now() + i,
          ...(about && { source: about.source }),
          ...(about && about.title && about.sure && { title: about.title }),
          ...(about && about.author && (about.sure || !meta.author) && { author: about.author }),
          shelf,
          shelfName,
          section: (shelf && sectionFor && sectionFor(file)) || null,
          ...(order != null ? { order: order + i } : {}),
        });
        meta.fileSha256 = await sha256Hex(pdf).catch(() => undefined);
        if (cover) meta.coverSha256 = await sha256Hex(cover).catch(() => undefined);
        await ADD_BOOK(meta, pdf, cover, made);
        known.add(fp);
        added.push(meta);
        if (onAdded) onAdded(meta);
        continue;
      }
      doc = await openPdf(buf);
      const fp = `${(doc.fingerprints && doc.fingerprints[0]) || ''}:${file.size}`;
      if (known.has(fp)) {
        skipped.push(file.name);
        const match = byPrint.get(fp);
        if (match) already.push({ meta: await cameFrom(match, about), file });
        continue;
      }
      const m = await readMeta(doc, file.name);
      if (about && about.sure) Object.assign(m, { title: about.title || m.title, author: about.author || m.author });
      const outline = await readOutline(doc);
      const coverW = 1024;
      const cover = (await renderPageToCanvas(doc, 1, coverW, Math.round(coverW / m.coverAspect))) as HTMLCanvasElement;
      const analysis = await JUDGE_COVER(cover, doc);
      const coverBlob = await canvasToBlob(cover, 'image/jpeg', 0.86);
      cover.width = cover.height = 1;
      const id = newId();
      const look = CHOOSE_LOOK(id, m.title, analysis);
      const meta: LibraryBookMeta = {
        id,
        title: m.title,
        author: m.author,
        pages: m.pages,
        aspect: m.aspect,
        pageW: m.pageW,
        pageH: m.pageH,
        size: file.size,
        fileName: file.name,
        addedAt: Date.now() + i,
        openedAt: 0,
        spread: 0,
        bookmarks: [],
        outline: outline.slice(0, 400),
        fingerprint: fp,
        ...(about && { source: about.source }),
        look,
        coverV: COVER_V,
        shelf,
        shelfName,
        section: (shelf && sectionFor && sectionFor(file)) || null,
        ...(order != null ? { order: order + i } : {}),
      };
      if (analysis.text) meta.cut = 1; // (should you want it on the outside, it is still there to read)
      else if (look.coverMode === 'image') meta.cut = await COVER_CUT(doc).catch(() => undefined);
      if (fromFor(meta) > 1) meta.from = fromFor(meta);
      await namePages(meta, doc);
      if ((about && about.rtl) || (await readsLeft(doc as unknown as DirectionDocument))) turnAround(meta);
      meta.fileSha256 = await sha256Hex(buf).catch(() => undefined);
      if (coverBlob) meta.coverSha256 = await sha256Hex(coverBlob).catch(() => undefined);
      await ADD_BOOK(meta, new Blob([buf], { type: 'application/pdf' }), coverBlob);
      known.add(fp);
      added.push(meta);
      if (onAdded) onAdded(meta);
    } catch (err) {
      console.error('import failed', file.name, err);
      failed.push(file.name);
    } finally {
      if (doc) doc.destroy();
    }
  }
  return { added, skipped, failed, known: already };
}

/** (it was here before the catalogue brought it: now it is known there too) */
async function cameFrom(meta: LibraryBookMeta, about: ImportAbout | null): Promise<LibraryBookMeta> {
  if (about && !meta.source) {
    meta.source = about.source;
    await PUT_BOOK(meta);
  }
  return meta;
}

const isPdf = (f: Pick<File, 'name' | 'type'>): boolean => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name);

/** What the file itself calls its pages; where it doesn't say, the numbers printed on them are read when it's opened (words.js). */
async function namePages(meta: LibraryBookMeta, doc: PdfDocument): Promise<void> {
  const labels = await PDF_NAMES(doc);
  if (labels) meta.nums = { v: NUMS, labels };
}

/** A text or an EPUB becomes a book: → { meta, pdf, cover (Blobs), made (what it is kept with) }. */
async function makeBook(
  file: File,
  buf: ArrayBuffer,
  fingerprint: string,
  step: (progress: number) => void,
): Promise<{ meta: LibraryBookMeta; pdf: Blob; cover: Blob | null; made: MadePayload }> {
  const choice = newChoice();
  const src = new Blob([buf], { type: /\.epub$/i.test(file.name) ? 'application/epub+zip' : 'text/plain' });
  const made = await typeset({ key: fingerprint, file: { name: file.name, bytes: buf }, choice, cover: true }, step);
  const pdf = new Blob([made.pdf], { type: 'application/pdf' });
  const doc = await openPdf(made.pdf);
  try {
    const m = await readMeta(doc, file.name);
    const id = newId();
    const title = made.about?.title || m.title;
    // its own cover, or its title page for want of one (the board is stamped then)
    const own = await coverOf(made);
    const inner = made.rtl ? made.pages : Math.min(made.pages, made.front > 2 ? 3 : 1);
    const cover = own || ((await renderPageToCanvas(doc, inner, 1024, Math.round(1024 / m.aspect))) as HTMLCanvasElement);
    const analysis = ANALYSE_COVER(cover);
    const coverBlob = await canvasToBlob(cover, 'image/jpeg', 0.88);
    cover.width = cover.height = 1;
    const meta: LibraryBookMeta = {
      id,
      title,
      author: made.about?.author || '',
      pages: made.pages,
      aspect: m.aspect,
      pageW: m.pageW,
      pageH: m.pageH,
      size: pdf.size,
      fileName: file.name,
      openedAt: 0,
      spread: 0,
      bookmarks: [],
      outline: (await readOutline(doc)).slice(0, 400),
      fingerprint,
      look: CHOOSE_LOOK(id, title, { ...analysis, designed: !!own }),
      coverV: COVER_V,
      cut: 1, // (its cover is a picture of its own: every page is inside)
      // (nothing to measure on its pages: they are white, their margins wide enough)
      pageTone: '#ffffff',
      toneV: TONE_V,
      inner: 1,
      text: saidOf(made, choice),
      ...(made.rtl ? { rtl: true } : {}),
    };
    meta.spread = startOf(meta);
    await namePages(meta, doc);
    return { meta, pdf, cover: coverBlob, made: { src, srcName: file.name, map: made.map } };
  } finally {
    doc.destroy();
  }
}

// ------------------------------------------------------------------ folders
const HIDDEN = (seg: string): boolean => seg.startsWith('.') || seg === '__MACOSX';

/**
 * Sort a folder's files into shelves: the folder itself becomes a shelf (several dropped folders, several
 * shelves) and each subfolder a section on it ("Ancient / Greek" for a folder inside a folder). Hidden files
 * and macOS's "._" companions are left out. `pathOf(file)` gives "Folder/Sub/file.pdf".
 * @returns {{ name: string, files: File[], sectionOf: Map<File, string|null> }[]}
 */
export function folderShelves(
  files: Iterable<File>,
  pathOf: (f: File) => string = (f) => f.webkitRelativePath || f.name,
): FolderShelf[] {
  const out = new Map<string, FolderShelf>();
  const list = [...files]
    .map((f) => ({ f, parts: pathOf(f).split('/').filter(Boolean) }))
    .filter(({ f, parts }) => (isPdf(f) || isText(f)) && !parts.some(HIDDEN))
    .sort((a, b) => collator.compare(a.parts.join('/'), b.parts.join('/')));
  for (const { f, parts } of list) {
    const name = parts.length > 1 ? parts[0] : '';
    let g = out.get(name);
    if (!g) {
      g = { name, files: [], sectionOf: new Map() };
      out.set(name, g);
    }
    g.files.push(f);
    const sub = parts.slice(1, -1);
    g.sectionOf.set(f, sub.length ? sub.join(' / ') : null);
  }
  return [...out.values()];
}
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Every file under the folders dropped on the page (desktop browsers), as [File, "Folder/Sub/file.pdf"]. */
export async function filesFromDrop(items: Iterable<DropItemLike>): Promise<DropResult> {
  const entries = [...items]
    .map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null))
    .filter((e): e is DropFileEntry => !!e);
  const out: [File, string][] = [];
  const readAll = (dir: DropFileEntry): Promise<DropFileEntry[]> =>
    new Promise((resolve) => {
      const reader = dir.createReader();
      const all: DropFileEntry[] = [];
      const more = (): void =>
        reader.readEntries(
          (batch) => {
            if (!batch.length) return resolve(all);
            all.push(...batch);
            more();
          },
          () => resolve(all),
        );
      more();
    });
  const walk = async (entry: DropFileEntry, path: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File | null>((res) => entry.file(res, () => res(null)));
      if (file) out.push([file, path + entry.name]);
    } else if (entry.isDirectory && !HIDDEN(entry.name)) {
      for (const child of await readAll(entry)) await walk(child, `${path}${entry.name}/`);
    }
  };
  for (const e of entries) await walk(e, '');
  return { pairs: out, hasFolder: entries.some((e) => e.isDirectory) };
}

/** Map a point in the book's page box (u across, v down) to PDF user space for this page. */
function boxToPdf(u: number, v: number, page: PdfLibPage, boxAspect: number): { X: number; Y: number; boxW: number } {
  const crop = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  // size of the page as displayed (rotation applied)
  const vw = rot % 180 === 0 ? crop.width : crop.height;
  const vh = rot % 180 === 0 ? crop.height : crop.width;
  // the page was fitted (letterboxed) into the box when rendered
  const pageAspect = vw / vh;
  let fw = 1;
  let fh = 1;
  if (pageAspect > boxAspect) fh = boxAspect / pageAspect;
  else fw = pageAspect / boxAspect;
  const pu = (u - (1 - fw) / 2) / fw;
  const pv = (v - (1 - fh) / 2) / fh;
  let X: number;
  let Y: number;
  switch (rot) {
    case 90:
      X = crop.x + pv * crop.width;
      Y = crop.y + pu * crop.height;
      break;
    case 180:
      X = crop.x + crop.width - pu * crop.width;
      Y = crop.y + pv * crop.height;
      break;
    case 270:
      X = crop.x + crop.width - pv * crop.width;
      Y = crop.y + crop.height - pu * crop.height;
      break;
    default:
      X = crop.x + pu * crop.width;
      Y = crop.y + crop.height - pv * crop.height;
  }
  return { X, Y, boxW: vw / fw };
}

export async function exportAnnotated(meta: LibraryBookMeta): Promise<ExportResult> {
  const lib = (await import('../vendor/pdf-lib/pdf-lib.esm.min.js')) as unknown as PdfLibExportModule;
  const { PDFName, ReadingDirection, rgb, BlendMode } = lib;
  const blob = await GET_FILE(meta.id);
  if (!blob) throw new Error('The PDF file is missing.');
  const bytes = await blob.arrayBuffer();
  const marks = await GET_MARKS(meta.id);
  const d = BOOK_DIMS(meta.pages, meta.aspect);
  const boxAspect = d.Wp / d.Hp;
  const pdf = await loadPdf<PdfLibDoc>(lib, bytes);
  let count = 0;
  for (const [pageNum, strokes] of marks) {
    const own = realPage(meta, pageNum);
    if (own < 1 || own > pdf.getPageCount()) continue;
    const page = pdf.getPage(own - 1);
    // page box (u across, v down) → PDF user space is a similarity: fix it from three points
    const o = boxToPdf(0, 0, page, boxAspect);
    const ex = boxToPdf(1, 0, page, boxAspect);
    const ey = boxToPdf(0, 1, page, boxAspect);
    const W = o.boxW; // the stroke outlines are built in points, so their curves keep their detail
    const H = W / boxAspect;
    for (const s of strokes) {
      if (!s.pts || s.pts.length < 2) continue;
      const look = STROKE_LOOK(s);
      let path = '';
      for (const poly of STROKE_POLYGONS(s, W, H)) {
        for (let i = 0; i < poly.length; i += 2) {
          const u = poly[i] / W;
          const v = poly[i + 1] / H;
          const X = o.X + (ex.X - o.X) * u + (ey.X - o.X) * v;
          const Y = o.Y + (ex.Y - o.Y) * u + (ey.Y - o.Y) * v;
          // drawSvgPath draws relative to (0,0) with y pointing down → negate Y
          path += `${i ? 'L' : 'M'}${X.toFixed(2)} ${(-Y).toFixed(2)}`;
        }
        path += 'Z';
      }
      // one nonzero fill per stroke: like on screen, a stroke never darkens where it crosses itself
      page.drawSvgPath(path, {
        x: 0,
        y: 0,
        color: rgb(look.rgb[0] / 255, look.rgb[1] / 255, look.rgb[2] / 255),
        // a pencil's grain stays on screen; in the PDF it is an even grey of the same weight
        opacity: look.alpha * look.cover,
        blendMode: look.kind === 'pen' ? BlendMode.Normal : BlendMode.Multiply,
      });
      count++;
    }
  }
  if (meta.turned) pdf.catalog.getOrCreateViewerPreferences().setReadingDirection(ReadingDirection.R2L);
  else if (meta.rtl) {
    // (here its last page lies first, as in the hand; elsewhere it's read from page 1)
    const all = pdf.getPages();
    for (let i = all.length - 1; i >= 0; i--) pdf.removePage(i);
    for (const p of all.reverse()) pdf.addPage(p);
    pdf.catalog.delete(PDFName.of('PageLabels'));
    pdf.catalog.getOrCreateViewerPreferences().setReadingDirection(ReadingDirection.R2L);
  }
  const out = await pdf.save();
  const base = (meta.fileName || meta.title || 'book').replace(/\.(?:pdf|epub|txt|text|md|markdown)$/i, '');
  return { blob: new Blob([out], { type: 'application/pdf' }), name: count || !meta.text ? `${base} (annotated).pdf` : `${base}.pdf`, count };
}
