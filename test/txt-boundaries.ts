/** Compile-checked equivalents of JS consumers (checkJs:false does not check those calls).
 * Keep unstyled runs and absent heading depth: EPUB, TEI and gather emit these shapes.
 */
import { decodeText, noText, declared, free, inline, isChapter, NAMES, nice, open, quoted, quotedSigns, readTxt, tongue, type TxtRun, type TxtStory } from '../src/type/txt.ts';
import { readMd, type MdStory } from '../src/type/md.ts';

export function checkedConsumerBoundaries(raw: string, file: { name: string }) {
  const bytes = new TextEncoder().encode(raw);
  const binary: boolean = noText(bytes);
  const decoded: string = decodeText(bytes);
  const fromBytes: TxtStory = readTxt(decoded, file.name);
  const story: TxtStory = readTxt(raw, file.name); // worker readPlain
  story.kind = 'txt';
  const about = { title: story.title, year: story.year || 0, notes: story.notes.size, lang: story.lang || '' };
  const md: MdStory = story;
  readMd(raw, 'synthetic.md', md);
  open(md); // md readMd, same as EPUB/TEI/dta finalizers
  const epub = { blocks: [{ k: 'img', cap: [{ t: 'Caption' }] }, { k: 'h', open: true, runs: [{ t: 'Chapter' }] }] };
  open(epub);
  const gatherRuns: TxtRun[] = [{ t: 'word', s: 0 }, { n: 'note' }, { br: 1 }, { t: '12', sec: 1 }];
  const quoteMap: string[] = quotedSigns(gatherRuns.map(r => r.t || '').join(''), story.lang);
  const marks: TxtRun[] = inline(raw); // plays/prose say callback result incl gathered note calls
  const say: (text: string) => TxtRun[] = inline;
  const lang: string = declared(NAMES.finnish, tongue(raw).lang); // epub metadata
  const title: string = nice(story.title); // compose running title
  const chapter: boolean = isChapter(title);
  const freedom: number = free(raw.split('\n'), 70);
  const quote: string = quoted(raw, lang);
  return { binary, fromBytes, about, quoteMap, marks, say, title, chapter, freedom, quote };
}
