// Pure logic for typed notes and highlights.
// Every note has a stable UUID, updatedAt timestamp, and soft-delete tombstone flag
// so Phase 3's Go sync service can merge offline edits cleanly across devices.

import type { Note, NoteAnchor } from './types';

export const HIGHLIGHT_COLORS = [
  { id: 'yellow', label: 'Yellow', hex: '#f6d860' },
  { id: 'pink', label: 'Pink', hex: '#f4a4b8' },
  { id: 'green', label: 'Green', hex: '#9ed5a0' },
  { id: 'blue', label: 'Blue', hex: '#8ecae6' },
  { id: 'purple', label: 'Purple', hex: '#c5a3e0' },
] as const;

export type HighlightColorId = (typeof HIGHLIGHT_COLORS)[number]['id'];

export interface CreateNoteInput {
  bookId: string;
  page: number;
  anchor: NoteAnchor;
  body: string;
  color?: string;
}

export function createNote(input: CreateNoteInput, now = Date.now()): Note {
  return {
    id: crypto.randomUUID(),
    bookId: input.bookId,
    page: input.page,
    anchor: input.anchor,
    color: input.color ?? HIGHLIGHT_COLORS[0].hex,
    body: input.body.trim(),
    createdAt: now,
    updatedAt: now,
    deleted: false,
  };
}

export function updateNote(
  note: Note,
  patch: Partial<Pick<Note, 'body' | 'color' | 'anchor'>>,
  now = Date.now(),
): Note {
  return {
    ...note,
    ...patch,
    body: patch.body !== undefined ? patch.body.trim() : note.body,
    updatedAt: now,
  };
}

export function tombstoneNote(note: Note, now = Date.now()): Note {
  return {
    ...note,
    body: '',
    deleted: true,
    updatedAt: now,
  };
}

/** Return non-deleted notes sorted in reading order (page, then creation time). */
export function activeNotes(notes: Note[]): Note[] {
  return notes
    .filter((n) => !n.deleted)
    .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
}

/** Export a book's active notes as clean Markdown for sharing or backup. */
export function exportNotesMarkdown(bookTitle: string, notes: Note[]): string {
  const list = activeNotes(notes);
  const lines: string[] = [`# ${bookTitle} — Notes`, ''];
  if (!list.length) {
    lines.push('_No notes yet._');
    return lines.join('\n');
  }
  for (const n of list) {
    lines.push(`## Page ${n.page}`);
    if (n.anchor.kind === 'text' && n.anchor.quote) {
      lines.push(`> ${n.anchor.quote.replace(/\n/g, '\n> ')}`);
      lines.push('');
    }
    if (n.body) {
      lines.push(n.body);
      lines.push('');
    }
  }
  return lines.join('\n');
}

/** Export notes across multiple books (e.g., a tag or smart-shelf collection) as clean Markdown. */
export function exportCollectionMarkdown(
  title: string,
  items: readonly { book: { title: string; author?: string }; notes: Note[] }[],
): string {
  const lines: string[] = [`# ${title} — Notes Collection`, ''];
  let wrote = false;
  for (const item of items) {
    const list = activeNotes(item.notes);
    if (!list.length) continue;
    wrote = true;
    const heading = item.book.author ? `${item.book.title} — ${item.book.author}` : item.book.title;
    lines.push(`## ${heading}`, '');
    for (const n of list) {
      lines.push(`### Page ${n.page}`);
      if (n.anchor.kind === 'text' && n.anchor.quote) {
        lines.push(`> ${n.anchor.quote.replace(/\n/g, '\n> ')}`);
        lines.push('');
      }
      if (n.body) {
        lines.push(n.body);
        lines.push('');
      }
    }
  }
  if (!wrote) {
    lines.push('_No notes in this collection yet._');
  }
  return lines.join('\n');
}
