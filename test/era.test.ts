import assert from 'node:assert/strict';
import test from 'node:test';
import { eraOf, type EraStory } from '../src/type/era.ts';

const story = (year: number | '', text = ''): EraStory => ({ year, lang: 'en', blocks: [{ k: 'p', runs: [{ t: text }] }], notes: new Map() });

test('era uses historical metadata and preserves cached classification', () => {
  assert.equal(eraOf(story(1819)), 'early');
  assert.equal(eraOf(story(1820)), 'old');
  assert.equal(eraOf(story('')), '');
  const s = story(1819);
  assert.equal(eraOf(s), 'early');
  s.year = 1900;
  assert.equal(eraOf(s), 'early');
  assert.equal(eraOf({ ...story(1800), han: true }), '');
});

test('era ignores isolated dates while accounting for dated notes and Gutenberg fallback', () => {
  assert.equal(eraOf(story('', '1944')), '');
  assert.equal(eraOf(story('', '1944 1945 1946 1947 1948 1949')), 'new');
  const s = story('');
  s.notes.set('endnote', [{ k: 'p', runs: [{ t: '1850 1851 1852 1853 1854 1855' }] }]);
  assert.equal(eraOf(s), 'old');
  assert.equal(eraOf({ ...story(''), gutenberg: true }), 'old');
});
