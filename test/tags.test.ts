import test from 'node:test';
import assert from 'node:assert/strict';
import { addTag, collectAllTags, matchSmartShelf, normalizeTag, removeTag } from '../src/tags.ts';
import type { BookMeta } from '../src/types.ts';

function makeBook(overrides: Partial<BookMeta> & { id: string; title: string }): BookMeta {
  return {
    pages: 200,
    aspect: 0.7,
    size: 1000,
    fileName: `${overrides.id}.pdf`,
    addedAt: 1000,
    bookmarks: [],
    ...overrides,
  };
}

test('normalizeTag, addTag, and removeTag handle whitespace, hashes, and case-insensitive dedupe', () => {
  assert.equal(normalizeTag('  ##Sci  Fi  '), 'Sci Fi');
  assert.deepEqual(addTag(undefined, '  Philosophy '), ['Philosophy']);
  assert.deepEqual(addTag(['Philosophy'], 'philosophy'), ['Philosophy']);
  assert.deepEqual(addTag(['Philosophy'], '   '), ['Philosophy']);
  assert.deepEqual(addTag(['Philosophy'], 'History'), ['Philosophy', 'History']);
  assert.deepEqual(removeTag(['Philosophy', 'History'], 'philosophy'), ['History']);
});

test('collectAllTags deduplicates per book and sorts by count then name', () => {
  const books = [
    makeBook({ id: '1', title: 'A', tags: ['Philosophy', 'philosophy', 'History'] }),
    makeBook({ id: '2', title: 'B', tags: ['Philosophy', 'Essays'] }),
    makeBook({ id: '3', title: 'C', tags: ['History'] }),
  ];
  assert.deepEqual(collectAllTags(books), [
    { tag: 'History', count: 2 },
    { tag: 'Philosophy', count: 2 },
    { tag: 'Essays', count: 1 },
  ]);
});

test('matchSmartShelf evaluates reading, finished, unfinished, annotated, and recent', () => {
  const now = 1_700_000_000_000;
  const unread = makeBook({ id: 'u', title: 'Unread', addedAt: now - 1000 });
  const reading = makeBook({ id: 'r', title: 'Reading', openedAt: now - 5000, spread: 20, addedAt: now - 100 * 86_400_000 });
  const finished = makeBook({ id: 'f', title: 'Finished', openedAt: now - 5000, spread: 100, pages: 200, addedAt: now - 100 * 86_400_000 });

  assert.equal(matchSmartShelf('reading', reading, new Map(), new Map(), now), true);
  assert.equal(matchSmartShelf('reading', unread, new Map(), new Map(), now), false);
  assert.equal(matchSmartShelf('finished', finished, new Map(), new Map(), now), true);
  assert.equal(matchSmartShelf('unfinished', reading, new Map(), new Map(), now), true);
  assert.equal(matchSmartShelf('unfinished', finished, new Map(), new Map(), now), false);
  assert.equal(matchSmartShelf('recent', unread, new Map(), new Map(), now), true);
  assert.equal(matchSmartShelf('recent', reading, new Map(), new Map(), now), false);

  const notes = new Map([['r', 2]]);
  const marks = new Map([['f', 1]]);
  assert.equal(matchSmartShelf('annotated', reading, notes, marks, now), true);
  assert.equal(matchSmartShelf('annotated', finished, notes, marks, now), true);
  assert.equal(matchSmartShelf('annotated', unread, notes, marks, now), false);
});
