import test from 'node:test';
import assert from 'node:assert/strict';
import { castOf } from '../src/type/casts.ts';
test('cast lookup matches known works and author restrictions without inventing unknown casts', () => {
  const medea = castOf({ title: 'Medea', author: 'Euripides' });
  assert.equal(medea?.poet, 'Euripides');
  assert.ok(medea?.names.some(person => person.n === 'Μήδεια' && person.count === 94));
  assert.equal(castOf({ title: 'Medea', author: 'Plato' }), null);
  assert.equal(castOf({ title: 'An unknown book' }), null);
  assert.equal(castOf({}), null);
  assert.equal(castOf({ title: 'Crito', author: 'Plato' })?.names[0].n, 'Σωκράτης');
});
