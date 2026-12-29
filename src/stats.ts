// Pure logic for calm reading stats and the daily Commonplace Card.
// Zero DOM or localStorage dependencies.

import { bookReadingState } from './tags.ts';
import type { BookMeta, Note } from './types.ts';

export interface ReadingDay {
  date: string; // YYYY-MM-DD (local)
  ms: number;
  pages: number;
}

export interface ReadingSummary {
  todayMs: number;
  streakDays: number;
  booksFinished: number;
  totalHours: number;
}

/** Format a local calendar date as YYYY-MM-DD. */
export function localDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return localDateKey(dt);
}

/** Add elapsed reading time and pages to a local calendar day entry. */
export function recordSession(days: readonly ReadingDay[], date: string, ms: number, pages = 0): ReadingDay[] {
  const safeMs = Math.max(0, Math.round(ms));
  const safePages = Math.max(0, Math.round(pages));
  if (safeMs === 0 && safePages === 0) return [...days];

  const next = days.map((entry) => ({ ...entry }));
  const existing = next.find((entry) => entry.date === date);
  if (existing) {
    existing.ms += safeMs;
    existing.pages += safePages;
  } else {
    next.push({ date, ms: safeMs, pages: safePages });
    next.sort((a, b) => a.date.localeCompare(b.date));
  }
  // Keep up to 365 most recent days.
  return next.length > 365 ? next.slice(next.length - 365) : next;
}

/** Compute quiet summary stats: today's reading time, streak (today or yesterday keeps it alive), finished count, total hours. */
export function computeSummary(days: readonly ReadingDay[], books: readonly BookMeta[], today: string): ReadingSummary {
  const byDate = new Map<string, ReadingDay>();
  let totalMs = 0;
  for (const d of days) {
    if (d.ms > 0) byDate.set(d.date, d);
    totalMs += Math.max(0, d.ms);
  }
  const todayMs = byDate.get(today)?.ms ?? 0;

  let streakDays = 0;
  let cursor = byDate.has(today) ? today : shiftDateKey(today, -1);
  while (byDate.has(cursor)) {
    streakDays++;
    cursor = shiftDateKey(cursor, -1);
  }

  let booksFinished = 0;
  for (const b of books) {
    if (bookReadingState(b) === 'finished') booksFinished++;
  }

  return {
    todayMs,
    streakDays,
    booksFinished,
    totalHours: Math.round((totalMs / 3_600_000) * 10) / 10,
  };
}

/** Deterministically format a duration calmly (e.g. "24 min", "1 h 12 m"). */
export function formatDuration(ms: number): string {
  const mins = Math.floor(Math.max(0, ms) / 60_000);
  if (mins < 1) return ms > 0 ? '< 1 min' : '0 min';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${h} h ${rem} m` : `${h} h`;
}

/** Simple deterministic string hash (FNV-1a 32-bit). */
function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Pick one active highlight/note deterministically for a given calendar day. */
export function pickCommonplaceNote(notes: readonly Note[], seedDate: string): Note | null {
  const pool = notes
    .filter((n) => {
      if (n.deleted) return false;
      const quote = n.anchor.kind === 'text' ? n.anchor.quote.trim() : '';
      return Boolean(quote || n.body.trim());
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!pool.length) return null;
  const idx = hashSeed(seedDate) % pool.length;
  return pool[idx];
}
