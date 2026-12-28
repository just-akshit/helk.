import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Pdf, lostNumbers } from '../src/type/pdf.ts';
import { rule, bar, ornament } from '../src/type/ornaments.ts';

const kinds = ['stars', 'star', 'swelled', 'short', 'lozenge', 'fleuron', 'palmette', 'none', '', 'unknown'];

test('ornaments preserve baseline PDF instructions, including mirrored paths and text boundaries', () => {
  const pdf = new Pdf({ w: 400, h: 600 });
  const page = pdf.page();
  pdf.textBegin();
  const lost = lostNumbers();
  for (const mirror of [false, true]) {
    pdf.mirror = mirror;
    rule(pdf, 100, 200, 80);
    rule(pdf, 100, 200, 80, 2);
    bar(pdf, 100, 200, 80, 3);
    for (const kind of kinds) ornament(pdf, kind, 200, 300, 12);
  }
  assert.equal(lostNumbers(), lost);
  // Captured from the JavaScript implementation at 736e077.
  assert.equal(createHash('sha256').update(JSON.stringify(page.ops)).digest('hex'), 'e7043c8d778670df3b818ca9b757911e26346821118e6cbe56ffa19993a3b8ac');
  let inText = false;
  for (const op of page.ops) {
    if (op === 'BT') { assert.equal(inText, false); inText = true; }
    else if (op === 'ET') { assert.equal(inText, true); inText = false; }
    else {
      assert.equal(inText, false);
      assert.match(op, /(?:h|re) f$/);
      assert.doesNotMatch(op, /NaN|Infinity|undefined/);
    }
  }
  assert.equal(inText, true);
});

test('absent ornaments leave text state and page instructions untouched', () => {
  const pdf = new Pdf({ w: 400, h: 600 });
  const page = pdf.page();
  pdf.textBegin();
  for (const kind of [undefined, null, '', 'none']) ornament(pdf, kind, 200, 300, 12);
  assert.deepEqual(page.ops, ['BT']);
});
