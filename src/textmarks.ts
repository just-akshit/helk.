// A book has been set anew (textbook.ts): its marks go along. What was highlighted along the lines lies on the same words
// again, wherever they are now; what was written by hand keeps its shape and stands beside the line it stood beside.

import { MARKER_COLORS, TOOL_KIND } from './ink.js';
import { boxes, readPage } from './text.js';
import { alongLine, markHigh } from './words.ts';

export type RgbColor = readonly number[];

export interface MarkStroke {
  tool: string;
  pts: number[];
  w: number;
  c?: RgbColor;
  a?: number;
  t?: number | null;
  tip?: string;
}

export interface TextMap {
  lines: ArrayLike<number>[];
  places: ArrayLike<number>;
}

interface MappedLine {
  b: number;
  l: number;
  x0: number;
  x1: number;
  y: number;
}

interface BlockLine extends MappedLine {
  n: number;
}

interface ColSpan {
  x0: number;
  x1: number;
}

interface PageTextLine {
  a: number;
  b: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  base: number;
  h: number;
  down?: boolean;
}

interface ReadPageData {
  down?: boolean;
  place: number;
  str: string;
  xs: ArrayLike<number>;
  xe: ArrayLike<number>;
  ys: ArrayLike<number>;
  ye: ArrayLike<number>;
  lines: PageTextLine[];
}

interface LookedPage {
  n: number;
  W: number;
  H: number;
  lines: MappedLine[];
  cols: ColSpan[];
  t: ReadPageData;
}

interface LineBox {
  line: PageTextLine;
}

interface WordRun {
  b: number;
  from: number;
  to: number;
  s: MarkStroke;
  high: number;
}

export interface MarkSide {
  doc: {
    getPage(n: number): Promise<{ getViewport(opts: { scale: number }): { width: number; height: number } }>;
  };
  map: TextMap;
}

interface StrokeBounds {
  s: MarkStroke;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  lit: boolean;
}

export interface NoteGroup {
  strokes: MarkStroke[];
  color: RgbColor | null;
  y: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  last: StrokeBounds;
}

const TOOL_KIND_MAP = TOOL_KIND as Record<string, string | undefined>;
const DEFAULT_MARKER_COLOR: RgbColor = MARKER_COLORS[0].rgb;
const READ_PAGE = readPage as (doc: MarkSide['doc'], n: number, aspect: number) => Promise<ReadPageData>;
const BOXES = boxes as (t: ReadPageData, a: number, b: number) => LineBox[];
const ALONG_LINE = alongLine as unknown as (t: ReadPageData, box: LineBox, tool: string) => MarkStroke;
const MARK_HIGH = markHigh as unknown as (line: PageTextLine) => number;

const LETTER = /[\p{L}\p{N}]/u;
export const followsWords = (s: MarkStroke): boolean => (TOOL_KIND_MAP[s.tool] || 'marker') === 'marker' && s.t != null;

/** A page: its size, its words, and its lines as the typesetter noted them. */
async function look(cache: Map<number, LookedPage>, { doc, map }: MarkSide, n: number): Promise<LookedPage> {
  let page = cache.get(n);
  if (!page) {
    const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
    const W = vp.width;
    const H = vp.height;
    const raw = map.lines[n - 1] || [];
    const lines: MappedLine[] = [];
    for (let i = 0; i < raw.length; i += 5) lines.push({ b: raw[i], l: raw[i + 1], x0: raw[i + 2], x1: raw[i + 3], y: raw[i + 4] });
    page = { n, W, H, lines, cols: colsOf(lines), t: await READ_PAGE(doc, n, W / H) };
    cache.set(n, page);
    if (cache.size > 6) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  return page;
}

/** The columns of a page that has several, each as wide as its lines: [{ x0, x1 }]. */
function colsOf(lines: readonly MappedLine[]): ColSpan[] {
  const own = lines.filter((l) => l.b >= 0);
  const wide = own.map((l) => l.x1 - l.x0).sort((a, b) => a - b)[Math.floor(own.length * 0.7)] || 0;
  const cols: ColSpan[] = [];
  for (const l of own.sort((a, b) => a.x0 - b.x0)) {
    if (l.x1 - l.x0 > 1.4 * wide) continue; // (a heading across them)
    const c = cols.find((q) => l.x0 < q.x1 - 6 && l.x1 > q.x0 + 6);
    if (c) (c.x0 = Math.min(c.x0, l.x0)), (c.x1 = Math.max(c.x1, l.x1));
    else cols.push({ x0: l.x0, x1: l.x1 });
  }
  return cols;
}
const colOf = (p: LookedPage, l: MappedLine): ColSpan => p.cols.find((c) => l.x0 < c.x1 - 2 && l.x1 > c.x0 + 2) || { x0: l.x0, x1: l.x1 };

/** In a column of Chinese: the piece of it that begins above y (points), or null. */
function pieceAt(p: LookedPage, L: PageTextLine, y: number): MappedLine | null {
  const mid = ((L.x0 + L.x1) / 2) * p.W;
  let best: MappedLine | null = null;
  for (const l of p.lines) if (Math.abs((l.x0 + l.x1) / 2 - mid) < 0.25 * L.h * p.H && l.y <= y + 2 && (!best || l.y > best.y)) best = l;
  return best;
}
const downTo = (p: LookedPage, L: PageTextLine, y: number): number => {
  let i = L.a;
  while (i < L.b && p.t.ys[i] * p.H < y - 2) i++;
  return i;
};

/** The typesetter's line a line of the page's words is, or null (a running head). */
function lineOf(p: LookedPage, L: PageTextLine, x: number): MappedLine | null {
  let best: MappedLine | null = null;
  for (const l of p.lines) if (Math.abs(l.y - L.base * p.H) < 0.3 * L.h * p.H && x > l.x0 - 4 && x < l.x1 + 4) best = l;
  return best;
}
const letters = (t: ReadPageData, a: number, b: number): number => {
  let n = 0;
  for (let i = a; i < b; i++) if (LETTER.test(t.str[i])) n++;
  return n;
};
const startIn = (p: LookedPage, L: PageTextLine, l: MappedLine): number => {
  let i = L.a;
  while (i < L.b && p.t.xe[i] * p.W < l.x0 - 3) i++;
  return i;
};

/** What a stroke along a line lies on: { b, from, to (letters of the block), s, line }, or null. */
function wordsOf(p: LookedPage, s: MarkStroke): WordRun | null {
  let [x0, x1, y] = [1, 0, 0];
  for (let i = 0; i < s.pts.length; i += 2) {
    x0 = Math.min(x0, s.pts[i]);
    x1 = Math.max(x1, s.pts[i]);
    y += (2 * s.pts[i + 1]) / s.pts.length;
  }
  if (p.t.down) return wordsDown(p, s, x0, x1);
  let L: PageTextLine | null = null;
  let far = Infinity;
  for (const l of p.t.lines) {
    const d = Math.abs(l.base - 0.29 * l.h - y) + Math.max(0, l.x0 - x1, x0 - l.x1);
    if (d < far) [far, L] = [d, l];
  }
  if (!L || far > L.h) return null;
  const l = lineOf(p, L, ((x0 + x1) / 2) * p.W);
  if (!l) return null;
  let a = -1;
  let b = -1;
  for (let i = L.a; i < L.b; i++) {
    const c = (p.t.xs[i] + p.t.xe[i]) / 2;
    if (c < x0 || c > x1) continue;
    if (a < 0) a = i;
    b = i + 1;
  }
  if (a < 0) return null;
  const from = l.l + letters(p.t, startIn(p, L, l), a);
  return { b: l.b, from, to: from + letters(p.t, a, b), s, high: (s.w * p.t.place) / MARK_HIGH(L) };
}

/** … and one down a column. */
function wordsDown(p: LookedPage, s: MarkStroke, x0: number, x1: number): WordRun | null {
  const ys = s.pts.filter((_, i) => i % 2);
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const x = (x0 + x1) / 2;
  let L: PageTextLine | null = null;
  let far = Infinity;
  for (const l of p.t.lines) {
    if (!l.down) continue;
    const d = Math.abs((l.x0 + l.x1) / 2 - x) * p.t.place + Math.max(0, l.y0 - y1, y0 - l.y1);
    if (d < far) [far, L] = [d, l];
  }
  if (!L || far > L.h) return null;
  let a = -1;
  let b = -1;
  for (let i = L.a; i < L.b; i++) {
    const c = (p.t.ys[i] + p.t.ye[i]) / 2;
    if (c < y0 || c > y1) continue;
    if (a < 0) a = i;
    b = i + 1;
  }
  if (a < 0) return null;
  const at = pieceAt(p, L, p.t.ys[a] * p.H);
  const to = pieceAt(p, L, p.t.ys[b - 1] * p.H);
  if (!at || !to || to.b !== at.b) return null;
  return { b: at.b, from: at.l + letters(p.t, downTo(p, L, at.y), a), to: to.l + letters(p.t, downTo(p, L, to.y), b), s, high: (s.w * p.t.place) / MARK_HIGH(L) };
}

/**
 * marks: Map(page → strokes); before, after: { doc, map }. → { marks: Map }
 */
export async function moveMarks(
  marks: Map<number, MarkStroke[]>,
  before: MarkSide,
  after: MarkSide,
): Promise<{ marks: Map<number, MarkStroke[]> }> {
  const olds = new Map<number, LookedPage>();
  const news = new Map<number, LookedPage>();
  const out = new Map<number, MarkStroke[]>();
  const put = (n: number, list: MarkStroke[]): void => {
    out.set(n, [...(out.get(n) || []), ...list]);
  };

  // every line of a block, in the order they are read
  const byBlock = new Map<number, BlockLine[]>();
  after.map.lines.forEach((raw, k) => {
    for (let i = 0; i < raw.length; i += 5) {
      let ls = byBlock.get(raw[i]);
      if (!ls) {
        ls = [];
        byBlock.set(raw[i], ls);
      }
      ls.push({ n: k + 1, b: raw[i], l: raw[i + 1], x0: raw[i + 2], x1: raw[i + 3], y: raw[i + 4] });
    }
  });
  for (const ls of byBlock.values()) ls.sort((a, b) => a.l - b.l);
  /** The line letter `l` of block `b` is on now; a block that has no line of its own: the one before it. */
  const lineAt = (b: number, l: number): BlockLine | null => {
    for (let k = b; k >= 0; k--) {
      const ls = byBlock.get(k);
      if (!ls) continue;
      let hit = ls[0];
      if (k < b) return ls[ls.length - 1];
      for (const x of ls) if (x.l <= l) hit = x;
      return hit;
    }
    return null;
  };

  for (const [n, list] of [...marks].sort((a, b) => a[0] - b[0])) {
    if (!list.length) continue;
    const p = await look(olds, before, n);
    const free: MarkStroke[] = [];
    // along the lines: neighbouring strokes of one colour are one piece again
    const runs: WordRun[] = [];
    for (const s of list) {
      const w = followsWords(s) ? wordsOf(p, s) : null;
      if (!w) {
        free.push(s);
        continue;
      }
      const last = runs[runs.length - 1];
      if (last && last.b === w.b && w.from >= last.to - 1 && w.from <= last.to + 1 && last.s.tool === s.tool && String(last.s.c) === String(s.c)) last.to = w.to;
      else runs.push(w);
    }
    for (const w of runs) {
      const ls = byBlock.get(w.b) || [];
      for (let k = 0; k < ls.length; k++) {
        const l = ls[k];
        const end = ls[k + 1] ? ls[k + 1].l : Infinity;
        if (end <= w.from || l.l >= w.to) continue;
        const q = await look(news, after, l.n);
        const L = q.t.lines.find((x) =>
          x.down
            ? Math.abs(((x.x0 + x.x1) / 2) * q.W - (l.x0 + l.x1) / 2) < 0.25 * x.h * q.H && x.y0 * q.H < l.y + 0.7 * x.h * q.H && x.y1 * q.H > l.y + 1
            : lineOf(q, x, (l.x0 + l.x1) / 2) && Math.abs(x.base * q.H - l.y) < 1.5 && x.x1 * q.W > l.x0 && x.x0 * q.W < l.x1,
        );
        if (!L) continue;
        // count along to its first letter, and to its last
        let i = L.down ? downTo(q, L, l.y) : startIn(q, L, l);
        let at = l.l;
        let a = -1;
        let b = -1;
        for (; i < L.b && at < w.to && !(L.down && at >= end); i++) {
          if (!LETTER.test(q.t.str[i])) continue;
          if (at >= w.from) {
            if (a < 0) a = i;
            b = i + 1;
          }
          at++;
        }
        if (a < 0) continue;
        // (points and quotation marks that belong to it, but not the hyphen)
        while (b < L.b && /[.,;:!?”’»)\]·]/.test(q.t.str[b])) b++;
        for (const box of BOXES(q.t, a, b)) {
          const s = ALONG_LINE(q.t, box, w.s.tool);
          const tip = w.s.tip === 'round' ? 'round' : L.down ? 'across' : 'chisel';
          put(l.n, [{ ...s, c: w.s.c, a: w.s.a, tip, w: (w.high * MARK_HIGH(box.line)) / q.t.place }]);
        }
      }
    }
    if (!free.length) continue;
    // by hand: what belongs together moves together
    for (const g of notesOn(free, p.W / p.H)) {
      const mid = ((g.y0 + g.y1) / 2) * p.H;
      const cx = ((g.x0 + g.x1) / 2) * p.W;
      // the line it stands beside: of the nearest column, where a page has several
      const away = (l: MappedLine): number =>
        p.t.down ? Math.abs((l.x0 + l.x1) / 2 - cx) + Math.max(0, l.y - mid) : Math.abs(l.y - mid) + 3 * Math.max(0, colOf(p, l).x0 - cx, cx - colOf(p, l).x1);
      const near = p.lines.reduce<MappedLine | null>((b, l) => (l.b >= 0 && (!b || away(l) < away(b)) ? l : b), null);
      const to = near && lineAt(near.b, near.l);
      const m = to ? to.n : Math.min(after.map.lines.length, n);
      const q = await look(news, after, m);
      let x = (cx / p.W) * q.W;
      let y = (mid / p.H) * q.H;
      if (to && near && q.t.down) x = (to.x0 + to.x1) / 2 + (p.t.down ? cx - (near.x0 + near.x1) / 2 : 0);
      else if (to && near) {
        y = to.y + (p.t.down ? 0 : mid - near.y);
        if (!p.t.down) {
          const [P, Q] = [colOf(p, near), colOf(q, to)];
          x = cx < P.x0 ? Q.x0 + cx - P.x0 : cx > P.x1 ? Q.x1 + cx - P.x1 : Q.x0 + ((cx - P.x0) / (P.x1 - P.x0 || 1)) * (Q.x1 - Q.x0);
        }
      }
      // (on the page, all of it)
      const hw = ((g.x1 - g.x0) / 2) * p.W;
      const hh = ((g.y1 - g.y0) / 2) * p.H;
      x = Math.max(hw + 3, Math.min(q.W - hw - 3, x));
      y = Math.max(hh + 3, Math.min(q.H - hh - 3, y));
      put(
        m,
        g.strokes.map((s) => ({
          ...s,
          w: (s.w * p.W) / q.W,
          pts: s.pts.map((v, i) => +(i % 2 ? (y + v * p.H - mid) / q.H : (x + v * p.W - cx) / q.W).toFixed(5)),
        })),
      );
    }
  }
  return { marks: out };
}

// ------------------------------------------------------------------ a page's marks, sorted into notes
/**
 * What belongs together: a highlighter's strokes line after line, and what was written close by. → [{ strokes, y, color
 * (highlighted) or null (written), x0, x1, y0, y1 }], from the top of the page down.
 */
export function notesOn(strokes: readonly MarkStroke[], aspect: number): NoteGroup[] {
  const all: StrokeBounds[] = strokes
    .filter((s) => s.pts && s.pts.length > 1)
    .map((s) => {
      const b: StrokeBounds = { s, x0: 1, x1: 0, y0: 1, y1: 0, lit: (TOOL_KIND_MAP[s.tool] || 'marker') === 'marker' };
      for (let i = 0; i < s.pts.length; i += 2) {
        b.x0 = Math.min(b.x0, s.pts[i]);
        b.x1 = Math.max(b.x1, s.pts[i]);
        b.y0 = Math.min(b.y0, s.pts[i + 1]);
        b.y1 = Math.max(b.y1, s.pts[i + 1]);
      }
      const r = (s.w / 2) * aspect;
      b.y0 -= r;
      b.y1 += r;
      return b;
    })
    .sort((a, b) => (a.s.tip === 'across' && b.s.tip === 'across' ? b.x0 - a.x0 || a.y0 - b.y0 : a.y0 - b.y0 || a.x0 - b.x0));
  const out: NoteGroup[] = [];
  const like = (a: RgbColor | null, b: RgbColor | null): boolean => !!a && !!b && a.join() === b.join();
  for (const b of all) {
    const color = b.lit ? b.s.c || DEFAULT_MARKER_COLOR : null;
    const near = out.find((g) =>
      b.s.tip === 'across' // (down a column of Chinese, and on in the next one)
        ? like(g.color, color) && g.last.s.tip === 'across' && b.x1 < g.last.x1 && g.last.x0 - b.x1 < 0.06 && b.y0 < g.last.y0 + 0.02 && g.last.y1 > b.y1
        : b.lit
        ? like(g.color, color) && b.y0 - g.y1 < 0.45 * (b.y1 - b.y0) && b.s.pts.length > 0 && !(b.s.t != null && g.last.s.t != null && b.x0 > 0.45 && g.last.x1 < 0.6)
        : !g.color && b.y0 - g.y1 < 0.03 && b.x0 - g.x1 < 0.12 && g.x0 - b.x1 < 0.12,
    );
    if (!near) {
      out.push({ strokes: [b.s], color, y: b.y0, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, last: b });
      continue;
    }
    near.strokes.push(b.s);
    near.last = b;
    near.x0 = Math.min(near.x0, b.x0);
    near.x1 = Math.max(near.x1, b.x1);
    near.y0 = Math.min(near.y0, b.y0);
    near.y1 = Math.max(near.y1, b.y1);
  }
  return out;
}
