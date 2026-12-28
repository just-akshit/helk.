// What a book needs before it can be set: its faces, the packs of Chinese type its signs are in, where its words may be cut.

import { Case, isHan, LATIN, openFace } from './faces.js';
import { hyphensFor, type Hyphens } from './hyphen.ts';

interface FaceLike {
  name: string;
  has(cp: number): boolean;
}

export interface StoryRun {
  t?: string;
}

interface StoryCell {
  runs?: StoryRun[];
}

type StoryRow = { cells?: StoryCell[] } | StoryCell[];

export interface StoryBlock {
  runs?: StoryRun[];
  rows?: StoryRow[];
  cap?: StoryRun[];
}

interface Story {
  title?: string;
  author?: string;
  subtitle?: string;
  han?: boolean;
  lang?: string;
  greek?: boolean;
  blocks: StoryBlock[];
  notes: Map<unknown, StoryBlock[]>;
}

interface LookFaces {
  r?: string;
  i?: string;
  b?: string;
  d?: string;
  db?: string;
  greek?: string;
  greekScale?: number;
  init?: string;
  spare?: string[];
  holes?: string;
  plain?: boolean;
  roman?: boolean;
  mono?: boolean;
}

export interface Look {
  faces?: LookFaces;
  han0?: string;
  hyphens?: boolean;
}

interface Sources {
  bin(name: string): Promise<Uint8Array>;
  text(name: string): Promise<string>;
}

/** Every sign the book has (code points). */
export function signsOf(story: Story): Set<number> {
  const set = new Set<number>();
  const take = (t?: string) => {
    for (const c of (t || '').normalize('NFC')) set.add(c.codePointAt(0)!);
  };
  const runs = (rs?: StoryRun[]) => {
    for (const r of rs || []) take(r.t);
  };
  take(story.title + (story.author ?? '') + (story.subtitle || '') + '0123456789.·' + (story.han ? '目錄註〇一二三四五六七八九十百「」『』' : ''));
  for (const b of story.blocks) {
    runs(b.runs);
    for (const row of b.rows || []) for (const c of Array.isArray(row) ? row : row.cells || []) runs(c.runs);
    runs(b.cap);
  }
  for (const n of story.notes.values()) for (const b of n) runs(b.runs);
  return set;
}

let index: Promise<Map<number, number>> | null = null;
/** The Chinese signs among them, each with the face (a pack) it is in. */
async function hanFor(
  kind: string,
  signs: Iterable<number>,
  bin: (name: string) => Promise<Uint8Array>,
  text: (name: string) => Promise<string>,
): Promise<Map<number, FaceLike>> {
  index =
    index ||
    text('han').then((t) => {
      const m = new Map<number, number>();
      t.split('\n').forEach((l, n) => {
        for (const c of l) m.set(c.codePointAt(0)!, n);
      });
      return m;
    });
  index.catch(() => (index = null));
  const at = await index;
  const need = new Map<number, number[]>();
  for (const c of [...signs, 0x3001, 0x3002, 0xff0c]) {
    const pack = at.get(c);
    if (pack !== undefined) need.set(pack, [...(need.get(pack) || []), c]);
  }
  const out = new Map<number, FaceLike>();
  await Promise.all(
    [...need].map(async ([n, cs]) => {
      const f = (await openFace(`${kind}-${n}`, bin)) as FaceLike;
      for (const c of cs) if (f.has(c)) out.set(c, f);
    }),
  );
  return out;
}

interface CaseOptions {
  r: FaceLike | null;
  i: FaceLike | null;
  b: FaceLike | null;
  d?: FaceLike | null;
  db?: FaceLike | null;
  greek?: FaceLike | null;
  greekScale?: number;
  init?: FaceLike | null;
  spare?: FaceLike[];
  han?: Map<number, FaceLike> | null;
  kai?: Map<number, FaceLike> | null;
  plain?: boolean;
  holes?: string;
  roman?: boolean;
  mono?: boolean;
  chinese?: boolean;
}

const CaseCtor = Case as unknown as new (opts: CaseOptions) => Case;

const isFace = (x: FaceLike | null): x is FaceLike => Boolean(x);

/**
 * { type (Case), hyphens (lang) => … } for a look (styles.js) and a story. bin(name), text(name): the files' contents, from
 * assets/type.
 */
export async function prepare(look: Look, story: Story, { bin, text }: Sources): Promise<{ type: Case; hyphens: (l: string) => Hyphens | null }> {
  const f: LookFaces = look.faces || {};
  const open = (n?: string | null): Promise<FaceLike> | null => (n ? openFace(n, bin) : null);
  const signs = signsOf(story);
  // (〈ὅτι〉: what an editor added, in signs some take from Chinese)
  if (!story.han) for (const [c, x] of LATIN) if (signs.delete(c)) signs.add(x);
  const han = story.han || [...signs].some(isHan);
  const [r, i, b, d, db, greek, init, song, kai] = await Promise.all([
    open(f.r || 'garamond-r'),
    open(f.i),
    open(f.b),
    open(f.d),
    open(f.db),
    open(f.greek),
    open(f.init),
    han ? hanFor(look.han0 || 'song', signs, bin, text) : null,
    han && story.han && look.han0 !== 'kai' ? hanFor('kai', signs, bin, text) : null,
  ]);
  // (a sign the brush never learnt is taken from type, and the other way round)
  if (song) {
    const gone = [...signs].filter((c) => isHan(c) && !song.has(c));
    if (gone.length) for (const [c, x] of await hanFor(look.han0 === 'kai' ? 'song' : 'kai', gone, bin, text)) if (!song.has(c)) song.set(c, x);
  }
  const holes = new Set([...(f.holes || '')].map((c) => c.codePointAt(0)!));
  const has = (c: number) => ([r, i, b, greek].some((x) => x && x.has(c)) && !holes.has(c)) || (song && song.has(c));
  // (what only stands in for a rare sign may be out of reach without a network: the book is set without it)
  const maybe = (n: string): Promise<FaceLike | null> => openFace(n, bin).catch(() => null);
  const own = (await Promise.all((f.spare || []).map(maybe))).filter(isFace);
  const lost = [...signs].filter((c) => c > 0x20 && !has(c) && !own.some((x) => x.has(c)) && !/[\p{M}\p{Cf}\p{Z}]/u.test(String.fromCodePoint(c)));
  const spare = lost.length || holes.size ? [...own, await maybe('noto-r')].filter(isFace) : own;
  // (scripts and signs no book face has: each with its own)
  const away = lost.filter((c) => !spare.some((x) => x.has(c)));
  const scriptRanges: [string, number, number][] = [
    ['armenian-r', 0x530, 0x590],
    ['georgian-r', 0x10a0, 0x1100],
    ['hangul-r', 0x1100, 0x1200],
    ['hangul-r', 0x3130, 0x3190],
    ['hangul-r', 0xac00, 0xd7b0],
  ];
  for (const [n, a, z] of scriptRanges) {
    if (!spare.some((x) => x.name === n) && away.some((c) => c >= a && c < z)) spare.push(...[await maybe(n)].filter(isFace));
  }
  if (away.some((c) => c >= 0xac00 && c < 0xd7b0) && away.some((c) => c >= 0xac00 && c < 0xd7b0 && !spare.some((x) => x.has(c)))) spare.push(...[await maybe('hangul2-r')].filter(isFace));
  if (away.some((c) => c >= 0x2300 && c < 0x3000)) spare.push(...[await maybe('editor-r')].filter(isFace));
  if (away.some((c) => !spare.some((x) => x.has(c)) && (c < 0x530 || (c >= 0x1d00 && c < 0x3000) || c >= 0x10000))) spare.push(...[await maybe('signs-r')].filter(isFace));
  if (lost.some((c) => c >= 0x590 && c < 0x600) || lost.some((c) => c >= 0xfb1d && c < 0xfb50)) spare.push(...[await maybe('hebrew-r'), await maybe('hebrew-b')].filter(isFace));
  if (lost.some((c) => c >= 0x600 && c < 0x700)) spare.push(...[await maybe('arabic-r'), await maybe('arabic-b')].filter(isFace));
  const pats = new Map<string, Hyphens | null>();
  if (look.hyphens !== false) {
    const langs = new Set([story.lang, story.greek || greek ? 'grc' : null].filter((l): l is string => Boolean(l)));
    for (const l of langs) pats.set(l, await hyphensFor(l, (x) => text('hyph-' + x)));
  }
  return {
    type: new CaseCtor({
      r,
      i,
      b,
      d,
      db,
      greek,
      greekScale: f.greekScale,
      init,
      spare,
      han: song,
      kai,
      plain: f.plain,
      holes: f.holes,
      roman: f.roman,
      mono: f.mono,
      chinese: !!story.han,
    }),
    hyphens: (l: string) => pats.get(l) || null,
  };
}
