import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeText, noText } from '../src/type/letterset.ts';
test('UTF text decoding preserves Unicode and recognizes binary signatures', () => {
  const text = 'Hello κόσμε 日本語';
  const bytes = new TextEncoder().encode(text);
  assert.equal(decodeText(bytes), text);
  assert.equal(noText(bytes), false);
  assert.equal(decodeText(new Uint8Array()), '');
  for (const signature of ['%PDF', 'PK\x03\x04', 'GIF89a', 'MZ']) assert.equal(noText(new TextEncoder().encode(signature)), true);
  for (const little of [true, false]) {
    const wide = new Uint8Array(12);
    const view = new DataView(wide.buffer);
    for (let i = 0; i < 6; i++) view.setUint16(i * 2, 'Hello!'.charCodeAt(i), little);
    assert.equal(decodeText(wide), 'Hello!');
    assert.equal(noText(wide), false);
  }
});
