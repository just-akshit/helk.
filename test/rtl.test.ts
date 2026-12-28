import assert from 'node:assert/strict';
import test from 'node:test';
import { seen, goesRight, leftward, RTL, OURS } from '../src/type/rtl.ts';
import * as baseline from './fixtures/rtl-baseline.js';

const texts = ['', 'abc', 'שלום', 'שָׁלוֹם', 'سلام', 'لَا', 'بلا', 'می‌خواهم', 'ـبـ', 'אב abc 123,45! (سلام)', '١٢٣٫٤٥ אב', 'אב [abc] {12} «x» <y>', '\u200c\u200dאב\u200f', 'אב😀𐐀x', 'αβ Ж אב'];

test('shaping preserves original signs, marks, joining and mixed-direction behavior', () => {
  for (const text of texts) {
    assert.deepEqual(seen(text), baseline.seen(text), text);
    assert.equal(goesRight(text), baseline.goesRight(text), text);
    assert.equal(RTL.test(text), baseline.RTL.test(text));
    assert.equal(OURS.test(text), baseline.OURS.test(text));
  }
  assert.deepEqual(seen(''), []);
  assert.deepEqual(seen('لا'), [{ c: '\ufefb', says: 'لا', marks: [] }]);
  assert.equal(seen('بب').map(u => u.c).join(''), '\ufe90\ufe91');
  assert.equal(seen('ب‌ب').map(u => u.c).join(''), '\ufe8f\ufe8f');
  assert.deepEqual(seen('אב 123,45').map(u => u.c), ['1', '2', '3', ',', '4', '5', ' ', 'ב', 'א']);
  assert.deepEqual(seen('(אב)').map(u => u.c), ['(', 'ב', 'א', ')']);
  // Each logical code point belongs to one visual unit (ligatures combine two;
  // marks and directional controls attach to their preceding letter).
  for (const text of texts.filter(t => !t.startsWith('\u200c'))) {
    const logical = Array.from(text).sort();
    assert.deepEqual(seen(text).flatMap(u => Array.from(u.says)).sort(), logical, text);
    assert.equal(seen(text).reduce((n, u) => n + u.says.length, 0), text.length);
  }
});

interface Part { text: string; start: number; end: number; way?: 'l' }
function partsOf(text: string): Part[] {
  let at = 0;
  return text.split(/(\s+)/).map(text => {
    const start = at;
    at += text.length;
    return { text, start, end: at };
  });
}
const says = (p: Part) => p.text.trim() ? p.text : '';
const shape = (p: Part, way?: 'l') => { p.way = way; };
const cut = (p: Part, at: number): [Part, Part] => [
  { ...p, text: p.text.slice(0, at), end: p.start + at },
  { ...p, text: p.text.slice(at), start: p.start + at },
];

test('leftward mutates caller parts in place, splits outside punctuation and preserves text offsets', () => {
  for (const text of [...texts, 'אב “hello world! גד', 'אב hello) גד', 'אב (hello) גד', 'אב «hello גד', 'one two 123!', 'אב hello, world! גד']) {
    const parts = partsOf(text);
    const expected = partsOf(text);
    assert.equal(leftward(parts, says, shape, cut), parts);
    baseline.leftward(expected, says, shape, cut);
    assert.deepEqual(parts, expected, text);
    for (const p of parts) assert.equal(text.slice(p.start, p.end), p.text);
    assert.equal([...parts].sort((a, b) => a.start - b.start).map(p => p.text).join(''), text);
  }
  const parts = partsOf('אב hello) גד');
  leftward(parts, says, shape, cut);
  assert.ok(parts.some(p => p.text === ')' && p.way === undefined));
  assert.ok(parts.some(p => p.text === 'hello' && p.way === 'l'));
  assert.deepEqual(leftward([], says, shape, cut), []);
  const latin = partsOf('one two');
  const originals = [...latin];
  leftward(latin, says, shape, cut);
  assert.deepEqual(latin, originals.reverse());
  assert.equal(goesRight('123'), false);
  assert.equal(goesRight('αβ'), true);
  assert.equal(goesRight('Ж'), true);
  assert.equal(goesRight('abc אב'), false);
});

test('Arabic shaping table and joining boundaries match the original across the Arabic block', () => {
  for (let cp = 0x600; cp <= 0x6ff; cp++) {
    const c = String.fromCodePoint(cp);
    for (const text of [c, `ب${c}`, `${c}ب`, `ب${c}ب`, `ب${c}\u200cب`, `ب${c}\u0651\u064eب`]) {
      assert.deepEqual(seen(text), baseline.seen(text), text);
    }
  }
  for (const alef of ['آ', 'أ', 'إ', 'ا']) {
    for (const text of [`ل${alef}`, `بل${alef}`, `لَ${alef}ِ`]) {
      assert.deepEqual(seen(text), baseline.seen(text), text);
      assert.ok(seen(text).some(u => u.says.includes('ل') && u.says.includes(alef)));
    }
  }
});
