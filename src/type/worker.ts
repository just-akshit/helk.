// The typesetter at its case, out of the way of the page you are reading (textbook.js asks it): reads a text or an EPUB, sets
// it as a book, and hands back the PDF with a map of where everything went.

import { CURIOS, lookFor, suggest } from './styles.ts';
import { prepare, type Look as PrepareLook, type StoryRun } from './load.ts';
import { decodeText, noText, readTxt } from './txt.ts';
import { readEpub } from './epub.ts';
import { inflate } from './faces.ts';
import { haveScenes, setScenes } from './scenes.ts';
import { isReadingFile, isTei, readReadingFile, readTei } from './tei.ts';
import { Book, plainOf, type ComposeLook } from './compose.ts';
import { Columns } from './columns.ts';

interface WorkerFile {
  name: string;
  bytes: ArrayBuffer;
}

interface StoryBlock {
  runs?: StoryRun[];
}

interface StoryCover {
  type: string;
  bytes?: Uint8Array;
}

interface Story {
  kind?: string;
  title: string;
  subtitle?: string;
  author?: string;
  year?: number | '';
  lang?: string;
  blocks: StoryBlock[];
  notes: Map<string, StoryBlock[]>;
  cover?: StoryCover;
}

interface Curio {
  hidden?: boolean;
  suits(story: Story): boolean;
}

interface Look extends PrepareLook {
  id: string;
  columnar?: boolean;
  sheet?: unknown;
  paper?: string;
}

interface MadeBook {
  pdf: { save(): Promise<Uint8Array> };
  pages: number;
  front: number;
  rtl?: boolean;
  places: [number, number][];
  spots: [number, number, number, number, number][][];
}

interface BookMap {
  places: Float32Array;
  lines: Float32Array[];
}

interface BookAbout {
  kind: string | undefined;
  title: string;
  subtitle: string;
  author: string;
  year: number;
  lang: string;
  suits: string[];
  best: unknown;
  notes: number;
}

interface SetRequest {
  id: number;
  key: string;
  file?: WorkerFile;
  choice?: Record<string, unknown>;
  only?: number;
  cover?: boolean;
}

interface PicturedReply {
  pictured: number;
  got: unknown;
}

type WorkerIncoming = SetRequest | PicturedReply;

interface SetResult {
  need?: true;
  pdf?: Uint8Array;
  pages?: number;
  front?: number;
  rtl?: boolean;
  style?: string;
  sheet?: unknown;
  map?: BookMap;
  about?: BookAbout;
  cover?: { type: string; bytes: Uint8Array };
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

const root = new URL(import.meta.url);
root.search = '';
root.pathname = root.pathname.replace(/\/(?:js\/type|src\/type|assets)\/[^/]+\.(?:js|ts)$/, '/assets/type/');
const dir = root.href;
async function get(name: string): Promise<Response> {
  const r = await fetch(dir + name);
  if (!r.ok) throw new Error(`${name} is missing`);
  return r;
}
const bin = async (n: string): Promise<Uint8Array> => new Uint8Array(await (await get(n + '.bin')).arrayBuffer());
const text = async (n: string): Promise<string> => (await get(n + '.txt')).text();

// ------------------------------------------------------------------ pictures (only the page can unpack them)
const asked = new Map<number, (value: unknown) => void>();
let asks = 0;
function picture(bytes: Uint8Array, type: string): Promise<unknown> {
  // a JPEG goes into the PDF as it is, unless it is far larger than a page needs
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.length < 1.5e6) {
    for (let i = 2; i + 9 < bytes.length; ) {
      if (bytes[i] !== 0xff) break;
      const m = bytes[i + 1];
      if (m >= 0xc0 && m <= 0xc2) {
        const h = (bytes[i + 5] << 8) | bytes[i + 6];
        const w = (bytes[i + 7] << 8) | bytes[i + 8];
        if (Math.max(w, h) > 2400) break;
        return Promise.resolve({ w, h, comps: bytes[i + 9], jpeg: bytes });
      }
      i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
    }
  }
  return new Promise((resolve) => {
    const n = ++asks;
    asked.set(n, resolve);
    const copy = bytes.slice();
    scope.postMessage({ picture: n, bytes: copy, type }, [copy.buffer]);
  });
}

// ------------------------------------------------------------------ the books at hand
const readEpubBook = readEpub as unknown as (
  bytes: Uint8Array,
  opts: { picture: (bytes: Uint8Array, type: string) => Promise<unknown>; step: (x: number) => void },
) => Promise<Story>;

const stories = new Map<string, Story>(); // key → story, the last few
async function storyOf(key: string, file: WorkerFile | undefined, step: (x: number) => void): Promise<Story | null> {
  let s = stories.get(key);
  if (!s) {
    if (!file) return null;
    let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(file.bytes);
    // (told by what is in it, not by its name)
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = (await inflate(bytes)) as Uint8Array<ArrayBuffer>;
    const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (!zipped && noText(bytes)) throw new Error('no text');
    const plain = zipped ? '' : decodeText(bytes);
    // (the plays, line by line: scenes.js)
    if (!haveScenes() && (zipped || /[\u1f00-\u1fff]/.test(plain.slice(0, 200000)))) await text('scenes').then(setScenes, () => {});
    s = zipped ? await readEpubBook(bytes, { picture, step }) : readPlain(plain, file.name);
    s.kind = zipped ? 'epub' : 'txt';
    if (!s.blocks.length) throw new Error('empty');
  }
  stories.delete(key);
  stories.set(key, s);
  if (stories.size > 2) stories.delete(stories.keys().next().value!);
  return s;
}

/** A text, or an edition in XML or in one of The Greek Library's reading files. */
const readPlain = (s: string, name: string): Story => (isTei(s) ? readTei(s, name) : isReadingFile(s) ? readReadingFile(s) : readTxt(s, name));

/** What the shelf and the panel want to know about it. */
const curios = CURIOS as Record<string, Curio>;
const about = (s: Story): BookAbout => ({
  kind: s.kind,
  title: s.title,
  subtitle: s.subtitle || '',
  author: s.author || '',
  year: s.year || 0,
  lang: s.lang || '',
  suits: Object.keys(curios).filter((k) => !curios[k].hidden && curios[k].suits(s)),
  best: suggest(s),
  notes: s.notes.size,
});

const LETTERS = /[\p{L}\p{N}]/gu;
/**
 * Where each line went, page by page: [block, letter (how many letters and figures of the block come before it), left,
 * right, base line] × lines, in points from the page's left and head.
 */
function mapOf(made: MadeBook, story: Story): BookMap {
  const texts = new Map<number, string>();
  const notes = [...story.notes.values()];
  const before = (i: number, at: number): number => {
    // (below −999: a note's paragraph, compose.noteNumber)
    const b = i <= -1000 ? (notes[Math.floor(-i / 1000) - 1] || [])[-i % 1000] : story.blocks[i];
    if (!b || !b.runs) return 0;
    if (!texts.has(i)) texts.set(i, plainOf(b.runs));
    return (texts.get(i)!.slice(0, at).match(LETTERS) || []).length;
  };
  return {
    places: Float32Array.from(made.places.flatMap(([i, at]) => [i, at >= 1e9 ? 1e9 : before(i, at)])),
    lines: made.spots.map((q) => Float32Array.from(q.flatMap(([i, at, a, b, y]) => [i, before(i, at), a, b, y]))),
  };
}

async function set({ key, file, choice, only = 0, cover = false }: SetRequest, step: (x: number) => void): Promise<SetResult> {
  const story = await storyOf(key, file, (x) => step(0.3 * x));
  if (!story) return { need: true };
  const look = lookFor(choice || {}, story) as Look;
  const { type, hyphens } = await prepare(look, story, { bin, text });
  const book = (look.columnar ? new Columns(story, look, type) : new Book(story, look as unknown as ComposeLook, type, hyphens)) as unknown as {
    make(opts: { only: number; step: (x: number) => void }): MadeBook;
  };
  const made = book.make({ only, step: (x: number) => step(0.3 + 0.6 * x) });
  const pdf = await made.pdf.save();
  return {
    pdf,
    pages: made.pages,
    front: made.front,
    rtl: !!made.rtl,
    style: look.id,
    sheet: look.sheet || (look.paper ? { type: look.paper } : null),
    ...(only ? {} : { map: mapOf(made, story), about: about(story) }),
    ...(cover && story.cover && story.cover.bytes ? { cover: { type: story.cover.type, bytes: story.cover.bytes.slice() } } : {}),
  };
}

let line = Promise.resolve();
scope.onmessage = ({ data }: MessageEvent<WorkerIncoming>) => {
  if ('pictured' in data) {
    asked.get(data.pictured)?.(data.got);
    asked.delete(data.pictured);
    return;
  }
  const { id } = data;
  let told = 0;
  const step = (x: number): void => {
    if (x - told < 0.04) return;
    told = x;
    scope.postMessage({ id, step: x });
  };
  line = line.then(async () => {
    try {
      const done = await set(data, step);
      const transfers = [done.pdf && done.pdf.buffer, done.cover && done.cover.bytes.buffer].filter(Boolean) as Transferable[];
      scope.postMessage({ id, done }, transfers);
    } catch (err) {
      console.error('typesetter', err);
      const message = (err as { message?: unknown } | null | undefined)?.message;
      scope.postMessage({ id, failed: message || String(err) });
    }
  });
};
