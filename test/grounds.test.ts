import assert from 'node:assert/strict';
import test from 'node:test';
import { grounds, frame, type GroundBook, type GroundPdf } from '../src/type/grounds.ts';

test('parchment rules and title frames preserve page coordinates and stroke widths', () => {
  const lines: { points: number[][]; width: number }[] = [];
  const colors: number[][] = [];
  const pdf: GroundPdf = { ink: color => { colors.push(color); }, line: (points, width) => { lines.push({ points, width }); } };
  const book: GroundBook = { S: 12, L: 16, W: 400, H: 600, F: 200, N: 24, top: 60, leftOf: n => n % 2 ? 100 : 80 };
  grounds.parchment(pdf, book, 0);
  assert.deepEqual(colors, [[0.72, 0.62, 0.47]]);
  assert.equal(lines.length, 28);
  assert.deepEqual(lines[0].points.map(([x]) => x), [74, 286]);
  assert.ok(lines[0].points.every(([, y]) => Math.abs(y - 70.64) < 1e-8));
  assert.equal(lines[0].width, 0.25);
  assert.deepEqual(lines[27], { points: [[289, 36], [289, 564]], width: 0.25 });
  frame(pdf, book, 1);
  assert.equal(lines.length, 30);
  assert.deepEqual(lines[28].points[0], lines[28].points.at(-1));
  assert.ok(lines[28].points.every(([x, y]) => x > 0 && x < book.W && y > 0 && y < book.H));
  assert.equal(lines[28].width, 0.9);
  assert.equal(lines[29].width, 0.35);
});
