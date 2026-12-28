import assert from 'node:assert/strict';
import test from 'node:test';
import { turnAround, readsLeft, type TurnMeta, type DirectionDocument } from '../src/turned.ts';
import * as baseline from './fixtures/turned-baseline.js';

test('reversal and round trips match baseline across covers, cuts, places and sparse metadata', () => {
  for (const pages of [0, 1, 2, 7, 8, 9]) for (const from of [undefined, 0, 1, 2, 3])
    for (const spread of [undefined, null, 0, 1, 3, 99]) for (const side of [undefined, null, 0, 1])
      for (const cut of [undefined, 1, 2, 3]) for (const coverMode of ['image', 'own', undefined]) {
        const meta: TurnMeta = { pages, from, spread, side, cut, look: { coverMode },
          bookmarks: [0, 1, 1, 3], flagNames: { 0: 'front', 1: '', 3: 'last' },
          outline: [{ page: 0 }, { page: 1 }, { page: pages }, {}], inner: [1], near: { x: 1 } };
        const expected = structuredClone(meta);
        const strokes = [{ x: 1 }];
        const marks = new Map([[1, strokes], [pages, strokes]]);
        let actualMarks = marks;
        let expectedMarks = marks;
        for (let turn = 0; turn < 2; turn++) {
          actualMarks = turnAround(meta, actualMarks);
          expectedMarks = baseline.turnAround(expected, expectedMarks);
          assert.deepEqual(meta, expected);
          assert.deepEqual(actualMarks, expectedMarks);
          assert.equal([...actualMarks.values()][0], strokes);
          assert.equal('inner' in meta, false);
          assert.equal('near' in meta, false);
          assert.equal('side' in meta, false);
        }
        assert.deepEqual(actualMarks, marks);
      }
  const sparse: TurnMeta = { pages: 8 };
  turnAround(sparse);
  assert.deepEqual(sparse, { pages: 8, turned: 8, rtl: true, spread: 4, bookmarks: [] });
  turnAround(sparse);
  assert.deepEqual(sparse, { pages: 8, spread: 0, bookmarks: [] });
});

test('single-page place, named flags, outline and unrelated fields follow pages', () => {
  const meta = { pages: 8, spread: 2, side: 1, bookmarks: [1, 2], flagNames: { 1: 'one', 2: 'two' },
    outline: [{ page: 2, title: 'chapter' }], title: 'kept' };
  turnAround(meta);
  assert.equal(meta.spread, 2);
  assert.deepEqual(meta.bookmarks, [2, 3]);
  assert.deepEqual(meta.flagNames, { 2: 'two', 3: 'one' });
  assert.deepEqual(meta.outline, [{ page: 7, title: 'chapter' }]);
  assert.equal(meta.title, 'kept');
});

function document(text: string, numPages = 12, Direction?: string | { name?: string }): DirectionDocument {
  return { numPages, async getViewerPreferences() { return { Direction }; },
    async getPage() { return { async getTextContent() { return { items: [{ str: text }, {}] }; } }; } };
}

test('direction preferences, letter thresholds, sampling and baseline parity', async () => {
  for (const direction of [undefined, '', 'L2R', 'R2L', { name: 'R2L' }, { name: 'L2R' }])
    for (const text of ['', 'a'.repeat(80), 'א'.repeat(80), 'ع'.repeat(80), 'א'.repeat(10), 'א'.repeat(31) + 'a'.repeat(30), 'א'.repeat(30) + 'a'.repeat(31), 'א'.repeat(30) + 'a'.repeat(30)])
      for (const pages of [0, 1, 2, 5, 12]) {
        const doc = document(text, pages, direction);
        assert.equal(await readsLeft(doc), await baseline.readsLeft(doc));
      }
  assert.equal(await readsLeft(document('א'.repeat(30), 2)), false);
  assert.equal(await readsLeft(document('א'.repeat(31), 2)), true);
  assert.equal(await readsLeft(document('א'.repeat(31) + 'a'.repeat(31), 2)), false);
  const sampled: number[] = [];
  const doc = document('א'.repeat(80), 5);
  const getPage = doc.getPage;
  doc.getPage = async n => { sampled.push(n); return getPage(n); };
  assert.equal(await readsLeft(doc), true);
  assert.deepEqual(sampled, [2, 5, 3]);
  doc.getViewerPreferences = async () => ({ Direction: 'R2L' });
  sampled.length = 0;
  assert.equal(await readsLeft(doc), true);
  assert.deepEqual(sampled, []);
});

test('direction errors at preferences, page and text stages fall back to false', async () => {
  for (const stage of ['preferences', 'page', 'text']) {
    const doc = document('א'.repeat(80));
    const fail = async (): Promise<never> => { throw new Error(stage); };
    if (stage === 'preferences') doc.getViewerPreferences = fail;
    if (stage === 'page') doc.getPage = fail;
    if (stage === 'text') doc.getPage = async () => ({ getTextContent: fail });
    assert.equal(await readsLeft(doc), false);
  }
});

// PDF.js returns text and marked-content items in the same array.
interface PdfTextItem { str: string; dir: string }
interface PdfMarkedContent { type: string; id?: string }
test('direction inference accepts the PDF.js text and marked-content union', async () => {
  const items: (PdfTextItem | PdfMarkedContent)[] = [
    { type: 'beginMarkedContent', id: 'section' },
    { str: 'שלום'.repeat(20), dir: 'rtl' },
    { type: 'endMarkedContent' },
  ];
  const doc: DirectionDocument = {
    numPages: 2,
    getViewerPreferences: async () => null,
    getPage: async () => ({ getTextContent: async () => ({ items }) }),
  };
  assert.equal(await readsLeft(doc), true);
});
