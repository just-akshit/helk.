import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { isMarkdown, readMd, type MdStory } from '../src/type/md.ts';
import { isMarkdown as wasMarkdown, readMd as wasReadMd } from './fixtures/md-original.js';
import { readTxt } from '../src/type/txt.ts';
import { mdCases } from './fixtures/md-cases.ts';

const fresh = (): MdStory => ({ title: '', author: '', lang: '', year: 0, blocks: [], notes: new Map(), others: [], rights: [], images: new Map() });
for (const [label, raw] of mdCases) test(`Markdown differential: ${label}`, () => {
  const actual = fresh(), expected = fresh();
  assert.equal(readMd(raw, 'synthetic.md', actual), actual, 'mutates and returns the caller story');
  assert.equal(wasReadMd(raw, 'synthetic.md', expected), expected);
  assert.deepEqual(actual, expected);
  assert.equal(isMarkdown(raw), wasMarkdown(raw));
  assert.equal(isMarkdown(raw, 'SYNTHETIC.MDOWN'), true);
});

test('Markdown detection boundaries retain original behavior', () => {
  for (const raw of ['', '# A\n## B', '# A\n## B\n**bold**', '# A\n## B\n### C\n#### D', 'x'.repeat(60000) + '\n# A\n## B\n**bold**']) {
    for (const name of ['', 'x.md', 'x.txt', 'x.MARKDOWN', 'x.mkd']) assert.equal(isMarkdown(raw, name), wasMarkdown(raw, name));
  }
});

test('Markdown preserves existing metadata, mutable notes and arrays', () => {
  const actual = fresh();
  Object.assign(actual, { title: 'Existing', author: 'Existing Author', year: 1900, subtitle: 'Existing Subtitle' });
  actual.notes.set('prior', [{ k: 'p', runs: [{ t: 'kept', s: 0 }] }]);
  const expected = structuredClone(actual), notes = actual.notes, rights = actual.rights, others = actual.others;
  const raw = '---\ntitle: Replacement\nauthor: Replacement\ntranslator: Translator\nyear: 2000\n---\nBody[^a].\n\n[^a]: Added note.';
  readMd(raw, 'x.md', actual); wasReadMd(raw, 'x.md', expected);
  assert.deepEqual(actual, expected);
  assert.equal(actual.notes, notes); assert.equal(actual.rights, rights); assert.equal(actual.others, others);
});

test('Markdown emitted JavaScript matches original parser exactly', () => {
  const emit = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const original = readFileSync(new URL('./fixtures/md-original.js', import.meta.url), 'utf8').replaceAll('../../src/type/', './');
  assert.equal(emit(readFileSync(new URL('../src/type/md.ts', import.meta.url), 'utf8')), emit(original));
});


test('Markdown caller normalizes BOM, CRLF and decomposed Unicode', () => {
  const actual = readTxt('\ufeff# Synthetic\r\n\r\ncafe\u0301 **bold**\r\n', 'synthetic.md');
  const expected = wasReadMd('# Synthetic\n\ncafé **bold**\n', 'synthetic.md', fresh());
  assert.deepEqual(actual, expected);
});

test('Markdown retains original invalid entity failure behavior', () => {
  for (const raw of ['Text &#1114112;', 'Text &#x110000;']) {
    assert.throws(() => wasReadMd(raw, 'x.md', fresh()), RangeError);
    assert.throws(() => readMd(raw, 'x.md', fresh()), RangeError);
  }
});
