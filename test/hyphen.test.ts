import assert from 'node:assert/strict';
import test from 'node:test';
import { Hyphens, hyphensFor } from '../src/type/hyphen.ts';

test('hyphenation respects odd/even pattern priorities, side limits and cached results', () => {
  const hyphens = new Hyphens('a1b b2c c1d', 1, 1);
  assert.deepEqual(hyphens.points('abcd'), [1, 3]);
  assert.deepEqual(hyphens.points('ABCD'), [1, 3]);
  assert.deepEqual(new Hyphens('a1b b2c c1d', 2, 2).points('abcd'), []);
  assert.deepEqual(hyphens.points('a'), []);
  assert.equal(hyphens.points('abcd'), hyphens.points('abcd'));
});

test('hyphenation languages share aliases, cache concurrent reads and retry failures', async () => {
  let calls = 0;
  const read = async (lang: string) => { calls++; assert.equal(lang, 'nb'); return 'a1b'; };
  const a = hyphensFor('nn', read);
  const b = hyphensFor('no', read);
  assert.equal(a, b);
  assert.ok(await a instanceof Hyphens);
  assert.equal(calls, 1);
  assert.equal(await hyphensFor('xx', read), null);
  assert.equal(calls, 1);
  assert.equal(await hyphensFor('en', async () => { throw new Error('offline'); }), null);
  assert.ok(await hyphensFor('en-US', async lang => { assert.equal(lang, 'en'); return 'a1b'; }) instanceof Hyphens);
});
