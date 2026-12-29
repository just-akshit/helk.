import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnippet, searchLibrary } from '../src/library-search.ts';
import type { BookMeta, Note } from '../src/types.ts';

function makeBook(overrides: Partial<BookMeta> & { id: string; title: string }): BookMeta {
  return {
    pages: 100,
    aspect: 0.7,
    size: 1000,
    fileName: `${overrides.id}.pdf`,
    addedAt: 1000,
    bookmarks: [],
    ...overrides,
  };
}

function makeNote(overrides: Partial<Note> & { id: string; bookId: string; page: number }): Note {
  return {
    anchor: { kind: 'text', quote: '' },
    color: '#f6d860',
    body: '',
    createdAt: 1000,
    updatedAt: 1000,
    deleted: false,
    ...overrides,
  };
}

test('buildSnippet centers around match and adds ellipses when truncated', () => {
  const text = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau';
  const snippet = buildSnippet(text, 'iota', 12);
  assert.ok(snippet.includes('iota'));
  assert.ok(snippet.startsWith('…'));
  assert.ok(snippet.endsWith('…'));
});

test('searchLibrary returns empty array for blank query', () => {
  const books = [makeBook({ id: 'b1', title: 'Meditations', author: 'Marcus Aurelius' })];
  assert.deepEqual(searchLibrary('   ', books, new Map(), []), []);
});

test('searchLibrary ranks books ahead of notes ahead of text and ignores tombstoned notes', () => {
  const books = [
    makeBook({ id: 'b1', title: 'Stoic Wisdom', author: 'Seneca', tags: ['philosophy'] }),
    makeBook({ id: 'b2', title: 'Modern Systems', author: 'Kleppmann' }),
  ];
  const notes = [
    makeNote({ id: 'n1', bookId: 'b2', page: 12, body: 'Reminds me of stoic resilience' }),
    makeNote({ id: 'n2', bookId: 'b2', page: 18, body: 'stoic deleted note', deleted: true }),
  ];
  const texts = new Map<string, string[]>([
    ['b2', ['Intro page', 'A quiet stoic passage on distributed consensus.']],
  ]);

  const hits = searchLibrary('stoic', books, texts, notes);
  assert.equal(hits.length, 3);
  assert.deepEqual(
    hits.map((h) => h.kind),
    ['book', 'note', 'text'],
  );
  assert.equal(hits[1].noteId, 'n1');
  assert.equal(hits[2].page, 2);
});

test('searchLibrary caps full-text hits per book', () => {
  const books = [makeBook({ id: 'b1', title: 'Long Book' })];
  const texts = new Map<string, string[]>([
    ['b1', Array.from({ length: 12 }, (_, i) => `Page ${i + 1} mentions replication clearly.`)],
  ]);

  const hits = searchLibrary('replication', books, texts, [], { maxTextHitsPerBook: 3 });
  assert.equal(hits.length, 3);
  assert.deepEqual(
    hits.map((h) => h.page),
    [1, 2, 3],
  );
});

test('searchLibrary matches kind filter and multi-term queries across fields', () => {
  const books = [
    makeBook({ id: 'b1', title: 'Designing Data-Intensive Applications', author: 'Martin Kleppmann' }),
  ];
  const notes = [
    makeNote({ id: 'n1', bookId: 'b1', page: 44, anchor: { kind: 'text', quote: 'Replication lag matters' } }),
  ];

  const bookHits = searchLibrary('kleppmann intensive', books, new Map(), notes, { kind: 'book' });
  assert.equal(bookHits.length, 1);
  assert.equal(bookHits[0].kind, 'book');

  const noteHits = searchLibrary('lag', books, new Map(), notes, { kind: 'note' });
  assert.equal(noteHits.length, 1);
  assert.equal(noteHits[0].page, 44);
});
