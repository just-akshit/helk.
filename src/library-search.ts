// Pure offline library-wide search across book metadata, active notes/highlights, and cached page text.
// Zero DOM or IndexedDB dependencies so it can be unit-tested directly under Node.

import type { BookMeta, Note } from './types.ts';

export type SearchHitKind = 'book' | 'note' | 'text';

export interface LibrarySearchHit {
  kind: SearchHitKind;
  bookId: string;
  title: string;
  author?: string;
  page?: number;
  snippet: string;
  noteId?: string;
  score: number;
}

export interface SearchLibraryOptions {
  limit?: number;
  maxTextHitsPerBook?: number;
  kind?: SearchHitKind | 'all';
}

const normalize = (value: string): string => value.toLowerCase().replace(/\s+/g, ' ').trim();

/** Build a readable single-line excerpt centered around the first match of `query`. */
export function buildSnippet(text: string, query: string, radius = 56): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const needle = normalize(query);
  if (!needle) return flat.length > radius * 2 ? `${flat.slice(0, radius * 2).trimEnd()}…` : flat;

  const lower = flat.toLowerCase();
  const terms = needle.split(' ').filter(Boolean);
  let idx = lower.indexOf(needle);
  let matchLen = needle.length;
  if (idx < 0) {
    for (const term of terms) {
      const i = lower.indexOf(term);
      if (i >= 0) {
        idx = i;
        matchLen = term.length;
        break;
      }
    }
  }
  if (idx < 0) return flat.length > radius * 2 ? `${flat.slice(0, radius * 2).trimEnd()}…` : flat;

  const start = Math.max(0, idx - radius);
  const end = Math.min(flat.length, idx + matchLen + radius);
  let excerpt = flat.slice(start, end).trim();
  if (start > 0) excerpt = `…${excerpt}`;
  if (end < flat.length) excerpt = `${excerpt}…`;
  return excerpt;
}

function matchesAllTerms(haystackLower: string, terms: readonly string[]): boolean {
  for (const term of terms) {
    if (!haystackLower.includes(term)) return false;
  }
  return true;
}

/**
 * Search across books, active notes/highlights, and cached page text.
 * Ranking: title/author matches first, then notes/highlights, then full-text page hits.
 */
export function searchLibrary(
  query: string,
  books: readonly BookMeta[],
  texts: Map<string, string[]>,
  notes: readonly Note[],
  opts: SearchLibraryOptions = {},
): LibrarySearchHit[] {
  const clean = normalize(query);
  if (!clean) return [];
  const terms = clean.split(' ').filter(Boolean);
  const limit = opts.limit ?? 60;
  const maxTextPerBook = opts.maxTextHitsPerBook ?? 5;
  const filterKind = opts.kind ?? 'all';

  const byId = new Map<string, BookMeta>();
  for (const b of books) byId.set(b.id, b);

  const hits: LibrarySearchHit[] = [];

  // 1. Book title, author, and tag matches
  if (filterKind === 'all' || filterKind === 'book') {
    for (const b of books) {
      const titleLower = (b.title || '').toLowerCase();
      const authorLower = (b.author || '').toLowerCase();
      const tagsLower = Array.isArray(b.tags) ? b.tags.join(' ').toLowerCase() : '';
      const combined = `${titleLower} ${authorLower} ${tagsLower}`;
      if (!matchesAllTerms(combined, terms)) continue;

      let score = 300;
      if (titleLower === clean) score += 120;
      else if (titleLower.startsWith(clean)) score += 80;
      else if (titleLower.includes(clean)) score += 50;
      if (authorLower.includes(clean)) score += 25;
      if (tagsLower.includes(clean)) score += 15;

      const metaParts = [b.author, b.tags?.length ? b.tags.map((t) => `#${t}`).join(' ') : ''].filter(Boolean);
      hits.push({
        kind: 'book',
        bookId: b.id,
        title: b.title,
        author: b.author,
        snippet: metaParts.join(' · ') || b.fileName || '',
        score,
      });
    }
  }

  // 2. Active notes & highlights
  if (filterKind === 'all' || filterKind === 'note') {
    for (const n of notes) {
      if (n.deleted) continue;
      const book = byId.get(n.bookId);
      if (!book) continue;
      const quote = n.anchor.kind === 'text' ? n.anchor.quote : '';
      const body = n.body || '';
      const combined = `${quote} ${body}`.toLowerCase();
      if (!combined.trim() || !matchesAllTerms(combined, terms)) continue;

      let score = 200;
      if (quote.toLowerCase().includes(clean)) score += 30;
      if (body.toLowerCase().includes(clean)) score += 25;
      hits.push({
        kind: 'note',
        bookId: book.id,
        title: book.title,
        author: book.author,
        page: n.page,
        noteId: n.id,
        snippet: buildSnippet(body || quote, clean),
        score,
      });
    }
  }

  // 3. Cached full-text pages
  if (filterKind === 'all' || filterKind === 'text') {
    for (const b of books) {
      const pages = texts.get(b.id);
      if (!pages || !pages.length) continue;
      let count = 0;
      for (let i = 0; i < pages.length; i++) {
        const raw = pages[i];
        if (!raw) continue;
        const lower = raw.toLowerCase();
        if (!matchesAllTerms(lower, terms)) continue;
        const exact = lower.includes(clean);
        hits.push({
          kind: 'text',
          bookId: b.id,
          title: b.title,
          author: b.author,
          page: i + 1,
          snippet: buildSnippet(raw, clean),
          score: exact ? 120 : 100,
        });
        count++;
        if (count >= maxTextPerBook) break;
      }
    }
  }

  hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title) || (a.page ?? 0) - (b.page ?? 0));
  return hits.slice(0, limit);
}
