import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { buildSnippet, searchLibrary } from '../src/library-search.ts';
import {
  HIGHLIGHT_COLORS,
  activeNotes,
  createNote,
  exportCollectionMarkdown,
  tombstoneNote,
  updateNote,
} from '../src/notes.ts';
import { computeSummary, pickCommonplaceNote, recordSession, type ReadingDay } from '../src/stats.ts';
import { SMART_SHELVES, addTag, collectAllTags, matchSmartShelf, removeTag } from '../src/tags.ts';
import type { BookMeta, Note } from '../src/types.ts';

// src/arrange.ts imports hexToRgb from src/textures.ts, which transitively
// pulls in WebGL/Three.js modules (served from vendor/ in the browser).
// Stub only ./textures.ts so arrange.ts itself runs unmodified under Node.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './textures.ts' && context.parentURL?.endsWith('/src/arrange.ts')) {
      const code =
        'export const hexToRgb = (hex) => { const n = parseInt((hex || "#888888").replace("#", ""), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };';
      return {
        url: `data:text/javascript,${encodeURIComponent(code)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { layout } = await import('../src/arrange.ts');

function makeBook(overrides: Partial<BookMeta> & { id: string; title: string }): BookMeta {
  return {
    pages: 200,
    aspect: 0.7,
    size: 1024,
    fileName: `${overrides.id}.pdf`,
    addedAt: 1_700_000_000_000,
    bookmarks: [],
    ...overrides,
  };
}

test('Phase 6 end-to-end: tags, smart shelves, arrange layout, notes, search, stats, and collection export', () => {
  const now = 1_700_000_000_000;
  const dayMs = 86_400_000;

  // 1. Create books with tags (including normalization/dedupe/removal) and reading progress.
  let tagsA = addTag(undefined, '  ##Philosophy ');
  tagsA = addTag(tagsA, 'philosophy'); // duplicate ignored
  tagsA = addTag(tagsA, 'Stoicism');
  const stoicReading = makeBook({
    id: 'b-meditations',
    title: 'Meditations',
    author: 'Marcus Aurelius',
    pages: 200,
    addedAt: now - 30 * dayMs, // older than 14-day recent window
    openedAt: now - 1 * dayMs,
    spread: 30, // reading (~page 60)
    tags: tagsA,
  });

  let tagsB = addTag(['Philosophy', 'Draft'], 'draft');
  tagsB = removeTag(tagsB, 'DRAFT');
  tagsB = addTag(tagsB, 'Essays');
  const stoicFinished = makeBook({
    id: 'b-letters',
    title: 'Letters from a Stoic',
    author: 'Seneca',
    pages: 200,
    addedAt: now - 5 * dayMs, // recent
    openedAt: now - 2 * dayMs,
    spread: 100, // finished (readTo >= pages - 2)
    tags: tagsB,
  });

  const poetryUnread = makeBook({
    id: 'b-duan',
    title: 'Selected Poems',
    author: 'Rainer Maria Rilke',
    pages: 120,
    addedAt: now - 2 * dayMs, // recent
    tags: addTag(undefined, 'Poetry'),
  });

  const untaggedUnread = makeBook({
    id: 'b-notes-plain',
    title: 'Field Manual',
    author: 'Anonymous',
    pages: 90,
    addedAt: now - 40 * dayMs,
  });

  const books: BookMeta[] = [stoicReading, stoicFinished, poetryUnread, untaggedUnread];

  // 2. Verify collectAllTags and arrange.layout({ group: 'tag' }).
  assert.deepEqual(collectAllTags(books), [
    { tag: 'Philosophy', count: 2 },
    { tag: 'Essays', count: 1 },
    { tag: 'Poetry', count: 1 },
    { tag: 'Stoicism', count: 1 },
  ]);

  const tagLayout = layout(books, { group: 'tag', order: 'title' });
  assert.equal(tagLayout.mode, 'row');
  assert.equal(tagLayout.rows.length, 1);
  const sections = tagLayout.rows[0].sections ?? [];
  assert.deepEqual(
    sections.map((s) => ({
      label: s.label,
      ids: tagLayout.rows[0].metas.slice(s.from, s.to).map((m) => m.id),
    })),
    [
      { label: '#Philosophy', ids: ['b-letters', 'b-meditations'] },
      { label: '#Poetry', ids: ['b-duan'] },
      { label: 'Untagged', ids: ['b-notes-plain'] },
    ],
  );

  // 3. Create, edit, and tombstone notes across books.
  const nMeditations1 = createNote(
    {
      bookId: stoicReading.id,
      page: 12,
      anchor: { kind: 'text', quote: 'You have power over your mind, not outside events.' },
      body: 'Core stoic discipline reminder.',
      color: HIGHLIGHT_COLORS[2].hex,
    },
    now - 4_000,
  );
  const nMeditationsEdited = updateNote(
    nMeditations1,
    { body: 'Core stoic discipline and equanimity reminder.' },
    now - 3_000,
  );

  const nMeditationsTombstoned = tombstoneNote(
    createNote(
      {
        bookId: stoicReading.id,
        page: 15,
        anchor: { kind: 'rect', x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
        body: 'Obsolete equanimity draft to delete',
      },
      now - 2_000,
    ),
    now - 1_000,
  );

  const nLettersActive = createNote(
    {
      bookId: stoicFinished.id,
      page: 44,
      anchor: { kind: 'text', quote: 'We suffer more often in imagination than in reality.' },
      body: 'Notice equanimity when anxiety arrives.',
    },
    now - 3_500,
  );

  const nPoetryActive = createNote(
    {
      bookId: poetryUnread.id,
      page: 7,
      anchor: { kind: 'text', quote: 'Live the questions now.' },
      body: 'Patient equanimity with uncertainty.',
    },
    now - 3_200,
  );

  const allNotes: Note[] = [
    nMeditationsEdited,
    nMeditationsTombstoned,
    nLettersActive,
    nPoetryActive,
  ];

  // Build active note count map for smart shelf matching.
  const noteCounts = new Map<string, number>();
  for (const n of activeNotes(allNotes)) {
    noteCounts.set(n.bookId, (noteCounts.get(n.bookId) ?? 0) + 1);
  }

  // Verify SMART_SHELVES definitions and matchSmartShelf results.
  const shelfKeys = SMART_SHELVES.map((s) => s.key);
  assert.deepEqual(shelfKeys, ['reading', 'annotated', 'unfinished', 'finished', 'recent']);

  const shelfMatches = Object.fromEntries(
    shelfKeys.map((key) => [
      key,
      books
        .filter((b) => matchSmartShelf(key, b, noteCounts, new Map(), now))
        .map((b) => b.id),
    ]),
  );
  assert.deepEqual(shelfMatches, {
    reading: ['b-meditations'],
    annotated: ['b-meditations', 'b-letters', 'b-duan'],
    unfinished: ['b-meditations', 'b-duan', 'b-notes-plain'],
    finished: ['b-letters'],
    recent: ['b-letters', 'b-duan'],
  });

  // 4. Search across books, notes, and cached page text.
  const longPagePrefix = 'A quiet prelude precedes every deliberate morning reflection in the journal. '.repeat(3);
  const longPageSuffix = ' After dusk the reader closes the folio and rests beside the lamp.'.repeat(3);
  const texts = new Map<string, string[]>([
    [
      untaggedUnread.id,
      [`${longPagePrefix}Practicing equanimity keeps the field manual useful under stress.${longPageSuffix}`],
    ],
  ]);

  const queryBook = makeBook({
    id: 'b-equanimity-guide',
    title: 'Equanimity in Practice',
    author: 'Epictetus',
    tags: ['Philosophy'],
  });
  const searchBooks = [...books, queryBook];

  const hits = searchLibrary('equanimity', searchBooks, texts, allNotes);
  assert.ok(hits.length >= 4);

  // Tombstoned note must never appear in results.
  assert.equal(
    hits.some((h) => h.noteId === nMeditationsTombstoned.id),
    false,
    'tombstoned note must be excluded from search results',
  );
  assert.equal(
    hits.some((h) => h.snippet.toLowerCase().includes('obsolete')),
    false,
  );

  // Ranking order: book hits > note hits > text hits.
  assert.equal(hits[0].kind, 'book');
  assert.equal(hits[0].bookId, queryBook.id);
  const firstNoteIdx = hits.findIndex((h) => h.kind === 'note');
  const firstTextIdx = hits.findIndex((h) => h.kind === 'text');
  assert.ok(firstNoteIdx > 0, 'expected note hits');
  assert.ok(firstTextIdx > firstNoteIdx, 'expected text hits ranked after note hits');

  // Verify snippet centering on long full-text hit.
  const textHit = hits[firstTextIdx];
  assert.equal(textHit.bookId, untaggedUnread.id);
  assert.equal(textHit.page, 1);
  assert.ok(textHit.snippet.startsWith('…'), 'long prefix should be truncated with ellipsis');
  assert.ok(textHit.snippet.endsWith('…'), 'long suffix should be truncated with ellipsis');
  assert.ok(textHit.snippet.toLowerCase().includes('equanimity'));
  assert.equal(textHit.snippet, buildSnippet(texts.get(untaggedUnread.id)![0], 'equanimity'));

  // 5. Record multi-day reading sessions and verify summary + commonplace card.
  let days: ReadingDay[] = [];
  days = recordSession(days, '2026-12-27', 30 * 60_000, 14);
  days = recordSession(days, '2026-12-28', 45 * 60_000, 22);
  days = recordSession(days, '2026-12-29', 25 * 60_000, 12);
  days = recordSession(days, '2026-12-29', 20 * 60_000, 10); // same-day accumulation

  const summary = computeSummary(days, books, '2026-12-29');
  assert.equal(summary.todayMs, 45 * 60_000);
  assert.equal(summary.streakDays, 3);
  assert.equal(summary.booksFinished, 1);
  assert.equal(summary.totalHours, 2);

  // Commonplace picker must be deterministic for a date and exclude tombstones.
  const pick1 = pickCommonplaceNote(allNotes, '2026-12-29');
  const pick2 = pickCommonplaceNote(allNotes, '2026-12-29');
  assert.ok(pick1);
  assert.equal(pick1.id, pick2?.id);
  assert.notEqual(pick1.id, nMeditationsTombstoned.id);
  assert.equal(pick1.deleted, false);

  // 6. Export a tag collection ("Philosophy") and verify only matching books' active notes appear.
  const philosophyBooks = books.filter((b) =>
    (b.tags ?? []).some((t) => t.toLowerCase() === 'philosophy'),
  );
  const collectionMd = exportCollectionMarkdown(
    'Philosophy',
    philosophyBooks.map((book) => ({
      book,
      notes: allNotes.filter((n) => n.bookId === book.id),
    })),
  );

  assert.match(collectionMd, /^# Philosophy — Notes Collection/);
  assert.match(collectionMd, /## Meditations — Marcus Aurelius/);
  assert.match(collectionMd, /Core stoic discipline and equanimity reminder\./);
  assert.match(collectionMd, /## Letters from a Stoic — Seneca/);
  assert.match(collectionMd, /Notice equanimity when anxiety arrives\./);

  // Tombstoned note and non-matching book's note must be excluded.
  assert.doesNotMatch(collectionMd, /Obsolete equanimity draft to delete/);
  assert.doesNotMatch(collectionMd, /Selected Poems/);
  assert.doesNotMatch(collectionMd, /Live the questions now\./);
});
