import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { isDta, readDta, type DtaStory, type DtaRun } from '../src/type/dta.ts';
import { parse, textOf, all, type TextContentNode } from '../src/type/markup.ts';
import type { MdStory } from '../src/type/md.ts';
import { readTei } from '../src/type/tei.ts';
import { isDta as wasDta, readDta as wasRead } from './fixtures/dta-original.js';
import { dtaCases } from './fixtures/dta-cases.ts';
export const freshDta = (): DtaStory => ({ title: '', author: '', lang: '', year: 0, blocks: [], notes: new Map(), rights: [], others: [] });
const snapshot = (story: DtaStory) => ({ ...story, bookName: story.bookName?.('2') });
for (const [name, raw] of dtaCases) test(`DTA baseline differential: ${name}`, () => {
  const actual = freshDta(), expected = freshDta();
  assert.equal(readDta(parse(raw), actual, 'Synthetic Volume.xml'), actual);
  assert.equal(wasRead(parse(raw), expected, 'Synthetic Volume.xml'), expected);
  assert.deepEqual(snapshot(actual), snapshot(expected));
  assert.equal(isDta(raw), wasDta(raw));
});
test('DTA emitted runtime equals baseline', () => {
  const emit = (s: string) => ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true } }).outputText;
  const old = readFileSync(new URL('./fixtures/dta-original.js', import.meta.url), 'utf8').replaceAll('../../src/type/', './');
  assert.equal(emit(readFileSync(new URL('../src/type/dta.ts', import.meta.url), 'utf8')), emit(old));
});
test('DTA detector retains case and scan boundaries', () => {
  for (const raw of ['basisformat', 'DEUTSCHESTEXTARCHIV', 'x'.repeat(9000) + 'basisformat', '<hi rendition="#i"><pb facs="#x"/>', '<HI rendition="#i"><pb facs="#x"/>']) assert.equal(isDta(raw), wasDta(raw));
});
test('DTA styles, page placement and note references remain consumable', () => {
  const story = freshDta();
  readDta(parse('<TEI><text><body><pb n="2"/><p>unter-<lb/>schieden <hi rendition="#i">kursiv</hi><note>*) Annotation</note></p></body></text></TEI>'), story);
  const p = story.blocks.find(b => b.k === 'p');
  assert.ok(p && p.k === 'p');
  assert.equal(p.runs.filter(r => !r.sec).map(r => r.t || '').join(''), 'unterschieden kursiv');
  assert.equal(p.runs[0].t, '2'); assert.equal(p.runs[0].sec, 1);
  assert.ok(p.runs.some(r => r.t === 'kursiv' && r.s !== 0));
  const note = p.runs.find(r => r.n); assert.ok(note?.n);
  assert.equal(story.notes.get(note.n)?.[0].runs.map(r => r.t).join(''), 'Annotation');
});
test('DTA accepts markup contracts and preserves caller collections', () => {
  const tree = parse('<TEI><text><body><p>Existing body.</p></body></text></TEI>');
  const content: TextContentNode = tree;
  assert.equal(textOf(content), 'Existing body.'); assert.equal(all(tree, 'p').length, 1);
  const story = freshDta(), notes = story.notes, rights = story.rights, others = story.others;
  const sharedConsumer: MdStory = story;
  assert.equal(sharedConsumer, story);
  notes.set('prior', [{ k: 'p', runs: [{ t: 'Retained', s: 0 }] }]);
  readDta(tree, story);
  assert.equal(story.notes, notes); assert.equal(story.rights, rights); assert.equal(story.others, others); assert.ok(notes.has('prior'));
  // Structural assignments compile with strict TS rather than unchecked JS consumers.
  const consumeRuns = (runs: { t?: string; n?: string; s?: number; sec?: number }[]) => runs;
  for (const b of story.blocks) if (b.runs) { const runs: DtaRun[] = b.runs; consumeRuns(runs); }
});
test('TEI caller dispatches DTA using the migrated module', () => {
  const raw = '<TEI><!-- basisformat --><text><body><p>Integration content.</p></body></text></TEI>';
  assert.deepEqual(snapshot(readTei(raw, 'synthetic.xml')), snapshot(readDta(parse(raw), { ...freshDta(), subtitle: '', publisher: '', images: new Map() }, 'synthetic.xml')));
});
