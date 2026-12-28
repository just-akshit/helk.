import assert from 'node:assert/strict';
import test from 'node:test';
import * as leaves from '../src/leaves.ts';
// Frozen verbatim from 736e077:src/leaves.js, before the TypeScript migration.
import * as baseline from './fixtures/leaves-baseline.js';

test('pagination boundaries include blanks, covers, and the last spread', () => {
  assert.deepEqual(leaves.pagesAt(1, 4, 0), { left: null, right: 1 });
  assert.deepEqual(leaves.pagesAt(1, 4, 2), { left: 4, right: null });
  assert.deepEqual(leaves.pagesAt(3, 4, 0), { left: 2, right: 3 });
  assert.deepEqual(leaves.pagesAt(0, 4, 1), { left: 1, right: 2 });
  assert.equal(leaves.leavesOf(0), 1);
  assert.equal(leaves.pageOf(3, 4, 99), 4);
  assert.equal(leaves.fromOf({ from: 0 }), 0);
});

test('cover and RTL mapping preserve outside covers, cuts, and unread progress', () => {
  assert.equal(leaves.fromFor({ pages: 8, look: { coverMode: 'image' } }), 3);
  assert.equal(leaves.fromFor({ pages: 8, cut: 2, look: { coverMode: 'image' } }), 2);
  assert.equal(leaves.fromFor({ pages: 8, cut: 2, look: { coverMode: 'own' } }), 1);
  const meta = { pages: 7, turned: 8, rtl: true, from: 1, look: { coverMode: 'image' } };
  assert.equal(leaves.pagesFor(meta), 7);
  assert.equal(leaves.pagesFor({ ...meta, cut: 1 }), 8);
  assert.equal(leaves.realPage(meta, 1), 8);
  assert.equal(leaves.startOf(meta), 3);
  assert.equal(leaves.readTo({ ...meta, spread: 3 }), 0);
  assert.equal(leaves.readTo({ ...meta, spread: 2 }), 4);
  assert.equal(leaves.readTo({ pages: 8, spread: 0 }), 0);
});

test('relay preserves the exact single page, bookmarks, names, and unrelated metadata', () => {
  const meta = { from: 1, spread: 3, side: 1, back: { s: 2, spot: { x: 1 }, label: 'return' },
    bookmarks: [3, 0, 1, 1], flagNames: { 0: 'first', 1: 'next', 3: 'last' }, inner: [1, 2], title: 'kept' };
  const expected = structuredClone(meta);
  assert.equal(leaves.relay(meta, 2), baseline.relay(expected, 2));
  assert.deepEqual(meta, expected);
  assert.equal(meta.title, 'kept');
  assert.equal(meta.back.label, 'return');
  assert.equal(meta.back.spot, null);
  assert.equal('inner' in meta, false);
  assert.deepEqual(meta.bookmarks, [0, 2]);
  const before = structuredClone(meta);
  const back = meta.back;
  const bookmarks = meta.bookmarks;
  assert.equal(leaves.relay(meta, 2), false);
  assert.deepEqual(meta, before);
  assert.equal(meta.back, back);
  assert.equal(meta.bookmarks, bookmarks);
  leaves.relay(meta, 1);
  assert.equal('from' in meta, false);
});

test('all exports match the original across pagination, cover, RTL, and relay cases', () => {
  for (const pages of [0, 1, 2, 3, 4, 7, 8, 101]) for (const from of [0, 1, 2, 3]) {
    assert.equal(leaves.firstInside(from), baseline.firstInside(from));
    assert.equal(leaves.leavesOf(pages, from), baseline.leavesOf(pages, from));
    for (const n of [-1, 0, 1, 2, pages, pages + 1]) {
      assert.equal(leaves.onRight(from, n), baseline.onRight(from, n));
      assert.equal(leaves.spreadOf(from, n), baseline.spreadOf(from, n));
    }
    for (const spread of [undefined, null, 0, 1, 2, 5, 60]) {
      const s = spread ?? 0;
      assert.deepEqual(leaves.pagesAt(from, pages, s), baseline.pagesAt(from, pages, s));
      assert.equal(leaves.pageOf(from, pages, s), baseline.pageOf(from, pages, s));
      for (const rtl of [false, true]) for (const turned of [undefined, 0, 1, 8, 9])
        for (const cut of [undefined, 0, 1, 2, 3]) for (const look of [undefined, { coverMode: 'image' }, { coverMode: 'own' }]) {
          const meta = { pages, from, spread, rtl, turned, cut, look };
          for (const name of ['fromOf', 'readTo', 'startOf', 'pagesFor', 'fromFor'] as const)
            assert.equal(leaves[name](meta), baseline[name](meta), name + JSON.stringify(meta));
          assert.equal(leaves.realPage(meta, s), baseline.realPage(meta, s));
        }
      for (const to of [0, 1, 2, 3]) for (const side of [undefined, null, 0, 1]) {
        assert.equal(leaves.moved(s, from, to), baseline.moved(s, from, to));
        const meta = { from, spread, side, back: { s, spot: 'position', extra: 42 }, bookmarks: [0, 1, 1, 2, 5],
          flagNames: { 0: 'start', 1: 'middle', 2: 'end' }, inner: { measured: true } };
        const expected = structuredClone(meta);
        assert.equal(leaves.relay(meta, to), baseline.relay(expected, to));
        assert.deepEqual(meta, expected);
        const sparse = { spread, side };
        const sparseExpected = structuredClone(sparse);
        assert.equal(leaves.relay(sparse, to), baseline.relay(sparseExpected, to));
        assert.deepEqual(sparse, sparseExpected);
      }
    }
  }
});
