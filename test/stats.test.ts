import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSummary, formatDuration, pickCommonplaceNote, recordSession } from '../src/stats.ts';
import type { BookMeta, Note } from '../src/types.ts';

function makeBook(overrides: Partial<BookMeta> & { id: string }): BookMeta {
  return {
    title: overrides.id,
    pages: 100,
    aspect: 0.7,
    size: 1000,
    fileName: `${overrides.id}.pdf`,
    addedAt: 1000,
    bookmarks: [],
    ...overrides,
  };
}

function makeNote(id: string, body: string, deleted = false): Note {
  return {
    id,
    bookId: 'b1',
    page: 5,
    anchor: { kind: 'text', quote: '' },
    color: '#f6d860',
    body,
    createdAt: 1000,
    updatedAt: 1000,
    deleted,
  };
}

test('recordSession accumulates within a day and sorts chronologically', () => {
  let days = recordSession([], '2026-12-28', 600_000, 4);
  days = recordSession(days, '2026-12-29', 900_000, 6);
  days = recordSession(days, '2026-12-28', 300_000, 2);
  assert.deepEqual(days, [
    { date: '2026-12-28', ms: 900_000, pages: 6 },
    { date: '2026-12-29', ms: 900_000, pages: 6 },
  ]);
});

test('computeSummary keeps streak alive through yesterday and resets on gaps', () => {
  const days = [
    { date: '2026-12-25', ms: 600_000, pages: 3 },
    { date: '2026-12-27', ms: 600_000, pages: 5 },
    { date: '2026-12-28', ms: 1_200_000, pages: 10 },
  ];
  const books = [
    makeBook({ id: 'b1', pages: 100, openedAt: 1000, spread: 50 }),
    makeBook({ id: 'b2', pages: 100, openedAt: 1000, spread: 10 }),
  ];

  // Yesterday counts, gap before Dec 27 stops streak at 2.
  const summary = computeSummary(days, books, '2026-12-29');
  assert.equal(summary.todayMs, 0);
  assert.equal(summary.streakDays, 2);
  assert.equal(summary.booksFinished, 1);

  // Gap of 2 days resets streak to 0.
  const later = computeSummary(days, books, '2026-12-30');
  assert.equal(later.streakDays, 0);
});

test('formatDuration formats calmly', () => {
  assert.equal(formatDuration(0), '0 min');
  assert.equal(formatDuration(30_000), '< 1 min');
  assert.equal(formatDuration(24 * 60_000), '24 min');
  assert.equal(formatDuration(72 * 60_000), '1 h 12 m');
  assert.equal(formatDuration(120 * 60_000), '2 h');
});

test('pickCommonplaceNote is deterministic per day and ignores empty/deleted notes', () => {
  const notes = [
    makeNote('a', 'First quote'),
    makeNote('b', 'Second quote'),
    makeNote('c', 'Deleted', true),
    makeNote('d', '   '),
  ];
  const first = pickCommonplaceNote(notes, '2026-12-29');
  const second = pickCommonplaceNote(notes, '2026-12-29');
  assert.ok(first);
  assert.equal(first.id, second?.id);
  assert.ok(first.id === 'a' || first.id === 'b');
  assert.equal(pickCommonplaceNote([makeNote('c', 'Deleted', true)], '2026-12-29'), null);
});
