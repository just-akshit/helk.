import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { readDta, type DtaStory } from '../src/type/dta.ts';
import { open, type TxtStory } from '../src/type/txt.ts';
import type { MdStory } from '../src/type/md.ts';
import { parse } from '../src/type/markup.ts';
import { isTei, isReadingFile, readTei, readReadingFile, fromLibrary, libraryOf, type TeiStory, type ReadingLibrary, type LibraryDocument } from '../src/type/tei.ts';
// Frozen baseline: de8dbe2:src/type/tei.js, with dependency paths relocated only.
import * as baseline from './fixtures/tei-baseline.js';
import { teiCases, libraryCases } from './fixtures/tei-cases.ts';

const snapshot = (story: TeiStory) => ({ ...story, bookName: story.bookName ? ['1','2','25','pr.','hyp.','βʹ','chapter'].map(n=>story.bookName!(n)) : undefined });
for (const [label, xml] of teiCases) test(`TEI differential: ${label}`, () => {
  assert.deepEqual(snapshot(readTei(xml, 'synthetic.xml')), snapshot(baseline.readTei(xml, 'synthetic.xml')));
  assert.equal(isTei(xml), baseline.isTei(xml));
});
for (const [label, library] of libraryCases) test(`Reading library differential: ${label}`, () => {
  assert.deepEqual(snapshot(fromLibrary(structuredClone(library))), snapshot(baseline.fromLibrary(structuredClone(library))));
  const json = JSON.stringify({schemaVersion:1, ...library});
  assert.equal(isReadingFile(json), true);
  assert.deepEqual(snapshot(readReadingFile(json)), snapshot(baseline.readReadingFile(json)));
});

test('TEI emitted JavaScript matches baseline exactly', () => {
  const emit = (s: string) => ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const old = readFileSync(new URL('./fixtures/tei-baseline.js', import.meta.url),'utf8').replaceAll('../../src/type/', './');
  assert.equal(emit(readFileSync(new URL('../src/type/tei.ts',import.meta.url),'utf8')), emit(old));
});

test('Greek Library EPUB extraction preserves nested headings and note references', () => {
  const docs: LibraryDocument[] = [
    {href:'garde.xhtml',body:parse('<body><h1>Synthetic title</h1><p class="auteur">AUTHOR</p><p class="grec">Δοκιμή</p><p class="source">The Greek Library</p><p class="source">Synthetic source</p><p class="droits">Synthetic rights</p></body>')},
    {href:'nav.xhtml',body:parse('<nav><p>Skip navigation</p></nav>')},
    {href:'body.xhtml',body:parse('<body><h2>Book 1</h2><h3>Chapter 2</h3><p class="line"><span class="ref">17</span> First.</p><h2>Inside title</h2><p class="paragraph">Second.</p></body>')},
  ].map(d=>({...d,body:d.body.kids.find(k=>k.tag==='body') as typeof d.body || d.body}));
  const extracted: ReadingLibrary | null = libraryOf(docs);
  assert.deepEqual(extracted, baseline.libraryOf(docs) as ReadingLibrary | null);
  assert.ok(extracted);
  assert.equal(extracted.sections.length, 1);
  assert.equal(extracted.sections[0].children?.length, 1);
  assert.deepEqual(snapshot(fromLibrary(extracted)),snapshot(baseline.fromLibrary(extracted)));
  assert.equal(libraryOf([{href:'other.xhtml',body:parse('<p>Other</p>')}]),null);
});

test('detection boundaries and invalid JSON retain baseline behavior', () => {
  for(const s of ['', '<TEI.2>', '<TEI>', '<tei>', 'x'.repeat(6000)+'<TEI>', '{"sections":[],"urn":"test"}', '{"sections":[]}']) {
    assert.equal(isTei(s),baseline.isTei(s)); assert.equal(isReadingFile(s),baseline.isReadingFile(s));
  }
  assert.throws(()=>readReadingFile('{'),SyntaxError);
  assert.throws(()=>baseline.readReadingFile('{'),SyntaxError);
});

test('checked caller contracts cover worker story metadata, notes and EPUB documents', () => {
  // These assignments and accesses are compiled by strict tsc, unlike the JS callers.
  const readPlain: (source: string, name: string) => TeiStory = readTei;
  const readJson: (source: string) => TeiStory = readReadingFile;
  const extract: (docs: LibraryDocument[]) => ReadingLibrary | null = libraryOf;
  const s: TeiStory = readPlain('<TEI><text><body><p>Hello<note>Note</note>.</p></body></text></TEI>', 'test.xml');
  const compositorStory: MdStory = s;
  const title: string = compositorStory.title;
  const metadata: {subtitle:string;author:string;lang:string;year:number;notes:number} = {...s,notes:s.notes.size};
  const noteText: string[] = [...s.notes.values()].flatMap(bs=>bs.flatMap(b=>b.runs.map(r=>r.t || '')));
  assert.ok(title === '' && metadata.notes === 1 && noteText.includes('Note'));
  assert.equal(readJson('{"sections":[]}').blocks.length,0);
  assert.equal(extract([]),null);
});

test('nested headings, normalized Unicode, note calls and table padding have concrete output', () => {
  const s = readTei('<TEI><text><body><div type="chapter" n="1"><head>Nested<lb/>Heading<note>Heading annotation</note></head><p>cafe\u0301<note>Footnote.</note></p><table><row><cell>A</cell><cell>B</cell></row><row><cell>C</cell></row></table></div></body></text></TEI>');
  const text = s.blocks.flatMap(b => b.runs || []).map(r => r.t || '').join(' ');
  assert.match(text, /Nested Heading/);
  assert.match(text, /café/);
  assert.doesNotMatch(text, /Heading annotation/);
  const calls = s.blocks.flatMap(b=>b.runs || []).flatMap(r=>r.n ? [r.n] : []);
  assert.equal(calls.length,1);
  assert.equal(s.notes.get(calls[0])?.[0].runs.map(r=>r.t || '').join(''),'Footnote.');
  const table = s.blocks.find(b=>b.k==='table');
  assert.ok(table && table.k==='table');
  assert.deepEqual(table.rows.map(r=>r.length),[2,2]);
  assert.equal(table.rows[1][1].runs.length,0);
});

// Compile the real factory -> DTA -> TEI return boundary, including metadata that
// DTA does not require, and the shared TXT heading finalizer.
test('DTA preserves the TEI factory return type and shares the TXT consumer boundary', () => {
  const root = parse('<TEI><text><body><p>Boundary content<note>Note.</note></p></body></text></TEI>');
  const tei = readTei('<TEI><text><body/></text></TEI>');
  const boundary: DtaStory = tei;
  const returned: TeiStory = readDta(root, tei);
  const textReturned: TxtStory = returned;
  open(returned);
  open(textReturned);
  assert.equal(returned, boundary);
  assert.equal(textReturned, returned);
  assert.equal(typeof returned.subtitle, 'string');
  assert.equal(typeof returned.year, 'number');
  assert.ok(returned.notes.size > 0);
});
