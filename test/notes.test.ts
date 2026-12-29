import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HIGHLIGHT_COLORS,
  activeNotes,
  createNote,
  exportCollectionMarkdown,
  exportNotesMarkdown,
  tombstoneNote,
  updateNote,
} from '../src/notes.ts';

test('createNote, updateNote, tombstoneNote, and activeNotes ordering', () => {
  const n2 = createNote({ bookId: 'b1', page: 10, anchor: { kind: 'text', quote: 'Later' }, body: '  hello  ' }, 200);
  const n1 = createNote({ bookId: 'b1', page: 3, anchor: { kind: 'rect', x: 0, y: 0, w: 1, h: 1 }, body: 'First' }, 100);
  assert.equal(n2.body, 'hello');
  assert.equal(n2.color, HIGHLIGHT_COLORS[0].hex);
  assert.equal(n2.deleted, false);
  assert.ok(n1.id && n2.id && n1.id !== n2.id);

  const edited = updateNote(n1, { body: '  Updated  ', color: HIGHLIGHT_COLORS[2].hex }, 300);
  assert.equal(edited.body, 'Updated');
  assert.equal(edited.color, HIGHLIGHT_COLORS[2].hex);
  assert.equal(edited.updatedAt, 300);

  const gone = tombstoneNote(edited, 400);
  assert.equal(gone.deleted, true);
  assert.equal(gone.body, '');
  assert.equal(gone.updatedAt, 400);

  const active = activeNotes([n2, gone]);
  assert.deepEqual(active.map((n) => n.id), [n2.id]);
});

test('exportNotesMarkdown formats active notes with quotes and skips tombstones', () => {
  const n1 = createNote({ bookId: 'b1', page: 4, anchor: { kind: 'text', quote: 'Line 1\nLine 2' }, body: 'Thought' }, 10);
  const n2 = tombstoneNote(createNote({ bookId: 'b1', page: 2, anchor: { kind: 'rect', x: 0, y: 0, w: 1, h: 1 }, body: 'Gone' }, 5), 20);
  const md = exportNotesMarkdown('Dune', [n1, n2]);
  assert.match(md, /^# Dune — Notes/);
  assert.match(md, /## Page 4/);
  assert.match(md, /> Line 1\n> Line 2/);
  assert.match(md, /Thought/);
  assert.doesNotMatch(md, /Gone/);

  assert.match(exportNotesMarkdown('Empty', []), /_No notes yet\._/);
});

test('exportCollectionMarkdown groups active notes by book and handles empty collections', () => {
  const n1 = createNote({ bookId: 'b1', page: 2, anchor: { kind: 'text', quote: 'Quote A' }, body: 'Note A' }, 10);
  const n2 = createNote({ bookId: 'b2', page: 9, anchor: { kind: 'rect', x: 0, y: 0, w: 1, h: 1 }, body: 'Note B' }, 20);
  const md = exportCollectionMarkdown('Philosophy', [
    { book: { title: 'Meditations', author: 'Marcus Aurelius' }, notes: [n1] },
    { book: { title: 'Empty Book' }, notes: [] },
    { book: { title: 'Letters' }, notes: [n2] },
  ]);
  assert.match(md, /^# Philosophy — Notes Collection/);
  assert.match(md, /## Meditations — Marcus Aurelius/);
  assert.match(md, /### Page 2/);
  assert.match(md, /> Quote A/);
  assert.match(md, /## Letters/);
  assert.doesNotMatch(md, /Empty Book/);
  assert.match(exportCollectionMarkdown('Empty', []), /_No notes in this collection yet\._/);
});
