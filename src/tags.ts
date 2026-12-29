// Pure helpers for book tags and automatic smart shelves.
// Zero DOM or IndexedDB dependencies so everything stays easy to test under Node.

import { readTo } from './leaves.ts';
import type { BookMeta } from './types.ts';

export type SmartShelfKey = 'reading' | 'annotated' | 'unfinished' | 'finished' | 'recent';

export interface SmartShelfDef {
  readonly key: SmartShelfKey;
  readonly label: string;
}

export const SMART_SHELVES: readonly SmartShelfDef[] = [
  { key: 'reading', label: 'Currently reading' },
  { key: 'annotated', label: 'Annotated' },
  { key: 'unfinished', label: 'Unfinished' },
  { key: 'finished', label: 'Finished' },
  { key: 'recent', label: 'Recently added' },
];

const RECENT_MS = 14 * 24 * 60 * 60 * 1000;

/** Trim, collapse whitespace, and strip leading `#` characters. */
export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim();
}

const tagKey = (raw: string): string => normalizeTag(raw).toLowerCase();

/** Return a new deduplicated tag array with `raw` added (case-insensitive dedupe). */
export function addTag(tags: readonly string[] | undefined, raw: string): string[] {
  const clean = normalizeTag(raw);
  const current = Array.isArray(tags) ? [...tags] : [];
  if (!clean) return current;
  const k = clean.toLowerCase();
  if (current.some((t) => tagKey(t) === k)) return current;
  return [...current, clean];
}

/** Return a new tag array with `raw` removed (case-insensitive match). */
export function removeTag(tags: readonly string[] | undefined, raw: string): string[] {
  if (!Array.isArray(tags) || !tags.length) return [];
  const k = tagKey(raw);
  return tags.filter((t) => tagKey(t) !== k);
}

/** Count tags across all books, sorted by count descending then alphabetically. */
export function collectAllTags(books: readonly BookMeta[]): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const b of books) {
    if (!Array.isArray(b.tags)) continue;
    const seenInBook = new Set<string>();
    for (const raw of b.tags) {
      const clean = normalizeTag(raw);
      if (!clean) continue;
      const k = clean.toLowerCase();
      if (seenInBook.has(k)) continue;
      seenInBook.add(k);
      const entry = counts.get(k);
      if (entry) entry.count++;
      else counts.set(k, { tag: clean, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function bookReadingState(book: BookMeta): 'unread' | 'reading' | 'finished' {
  const read = readTo(book);
  if (!book.openedAt || read <= 1) return 'unread';
  if (book.pages > 0 && read >= book.pages - 2) return 'finished';
  return 'reading';
}

export function matchSmartShelf(
  key: SmartShelfKey,
  book: BookMeta,
  noteCounts: Map<string, number> = new Map(),
  markCounts: Map<string, number> = new Map(),
  now = Date.now(),
): boolean {
  const state = bookReadingState(book);
  switch (key) {
    case 'reading':
      return state === 'reading';
    case 'finished':
      return state === 'finished';
    case 'unfinished':
      return state !== 'finished';
    case 'annotated': {
      const notes = noteCounts.get(book.id) || 0;
      const marks = markCounts.get(book.id) || 0;
      const bms = Array.isArray(book.bookmarks) ? book.bookmarks.length : 0;
      return notes + marks + bms > 0;
    }
    case 'recent':
      return now - (book.addedAt || 0) <= RECENT_MS;
  }
}
