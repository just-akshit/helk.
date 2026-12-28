import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as txt from '../src/type/txt.ts';
import * as baseline from './fixtures/txt-original.js';
import { txtCases } from './fixtures/txt-cases.ts';

for (const [label, raw, name = 'synthetic.txt'] of txtCases) test(`Text differential: ${label}`, () => {
  assert.deepEqual(txt.readTxt(raw, name), baseline.readTxt(raw, name));
});

test('Text emitted JavaScript matches baseline exactly', () => {
  const emit = (s: string) => ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const before = readFileSync(new URL('./fixtures/txt-original.js', import.meta.url), 'utf8').replaceAll('../../src/type/', './');
  assert.equal(emit(readFileSync(new URL('../src/type/txt.ts', import.meta.url), 'utf8')), emit(before));
});

test('Text public helpers preserve languages, quotes, styles and width boundaries', () => {
  const samples = ['', '"Hello," he said. \'tis M^r y^{e} {17} _slant_ =bold= **strong**', '1-10 -- dash ....', 'Straße Thal Thier muß daß seyn', '山 河。。。 "人"', 'Ἄνθρωπος λόγος', 'שלום און די איז דער מיט פֿון', 'سلام است که این از را با به می', '日本語の物語です', '한국어 이야기', 'русский текст'];
  for (const s of samples) {
    assert.deepEqual(txt.tongue(s), baseline.tongue(s));
    assert.equal(txt.nice(s), baseline.nice(s));
    assert.deepEqual(txt.inline(s), baseline.inline(s));
    assert.deepEqual(txt.legendOf(s), baseline.legendOf(s));
    assert.equal(txt.isChapter(s), baseline.isChapter(s));
    for (const lang of ['en', 'de', 'cs', 'fi', 'sv', 'pl', 'hu', 'ro', 'da', 'no', 'ru', 'fr', 'zh']) {
      assert.equal(txt.tidy(s, lang), baseline.tidy(s, lang));
      assert.equal(txt.quoted(s, lang), baseline.quoted(s, lang));
      assert.deepEqual(txt.quotedSigns(s, lang), baseline.quotedSigns(s, lang));
    }
  }
  for (const [name, guess] of [['Finnish', 'en'], ['French', 'en'], ['Portuguese', 'es'], ['German', 'nl'], ['English', 'grc'], ['', 'ru']]) assert.equal(txt.declared(name, guess), baseline.declared(name, guess));
  for (const lines of [[], ['one'], ['one', 'two'], ['one long line', 'next', 'third']]) for (const w of [0, 4, 5, 14, Infinity]) assert.equal(txt.free(lines, w), baseline.free(lines, w));
  assert.deepEqual(txt.NAMES, baseline.NAMES);
});

test('Text heading mutation accepts missing depths and mixed blocks unchanged', () => {
  const blocks = Array.from({ length: 10 }, (_, i) => ({ k: 'h', open: true, lvl0: 3, ...(i % 2 && { depth: 1 }), runs: [{ t: 'Small' }] }));
  const actual = { blocks: [...blocks, { k: 'img', runs: [] }] }, expected = structuredClone(actual);
  const identity = actual.blocks;
  assert.equal(txt.open(actual), undefined);
  baseline.open(expected);
  assert.equal(actual.blocks, identity);
  assert.deepEqual(actual, expected);
});

test('Text preserves Markdown invalid entity failures', () => {
  for (const raw of ['&#1114112;', '&#x110000;']) {
    assert.throws(() => txt.readTxt(raw, 'synthetic.md'), RangeError);
    assert.throws(() => baseline.readTxt(raw, 'synthetic.md'), RangeError);
  }
});

test('Differential fixtures reach notes, tables, drama, poetry and multilingual headings', () => {
  const read = (label: string) => {
    const found = txtCases.find(c => c[0] === label)!;
    return txt.readTxt(found[1], found[2] || 'synthetic.txt');
  };
  assert.equal(read('notes').notes.size, 2);
  assert.ok(read('lists tables breaks').blocks.some(b => b.k === 'table'));
  assert.equal(read('drama').play, true);
  assert.ok(read('poetry counts and continuation').blocks.some(b => b.cls === 'verse'));
  assert.equal(read('Eulogikon verse references').eul, true);
  assert.equal(read('Chinese').lang, 'zh');
  assert.equal(read('Japanese Aozora').lang, 'ja');
  assert.ok(read('headings contents and ranks').blocks.some(b => b.k === 'h'));
});
