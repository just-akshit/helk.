import test from 'node:test';
import assert from 'node:assert/strict';
import { clamp, lerp, invLerp, smoothstep, easeInOutCubic, easeOutCubic, easeInOutSine, seg, smoothDamp, hash01, rng } from '../src/anim.ts';

test('animation timelines clamp at endpoints and interpolate through their midpoint', () => {
  assert.equal(clamp(-1, 0, 1), 0);
  assert.equal(clamp(2, 0, 1), 1);
  assert.equal(lerp(10, 20, 0.5), 15);
  assert.equal(invLerp(10, 20, 15), 0.5);
  assert.equal(smoothstep(10, 20, 0), 0);
  assert.equal(smoothstep(10, 20, 15), 0.5);
  assert.equal(smoothstep(10, 20, 30), 1);
  for (const ease of [easeInOutCubic, easeOutCubic, easeInOutSine]) {
    assert.ok(Math.abs(ease(0)) < 1e-12);
    assert.equal(ease(1), 1);
    assert.equal(seg(0, 1, 2, ease), ease(0));
    assert.equal(seg(4, 1, 2, ease), 1);
    assert.equal(seg(2, 1, 2, ease), ease(0.5));
  }
});

test('damping pauses without mutating velocity, converges in both directions and prevents overshoot', () => {
  for (const [current, target] of [[0, 10], [10, 0]]) {
    const state = { v: 0 };
    assert.equal(smoothDamp(current, target, state, 0.2, 0), current);
    assert.equal(state.v, 0);
    let value = current;
    for (let i = 0; i < 240; i++) {
      const next = smoothDamp(value, target, state, 0.2, 1 / 60);
      assert.ok(next >= Math.min(current, target) && next <= Math.max(current, target));
      assert.ok(Math.abs(target - next) <= Math.abs(target - value));
      value = next;
    }
    assert.ok(Math.abs(target - value) < 1e-10);
  }
  const state = { v: 1000 };
  assert.equal(smoothDamp(0, 1, state, 0.2, 0.1), 1);
  assert.equal(state.v, 0);
});

test('book texture randomness is reproducible across reloads and stays in range', () => {
  assert.equal(hash01('book', 3), hash01('book', 3));
  assert.notEqual(hash01('book', 3), hash01('book', 4));
  const a = rng(0.25), b = rng(0.25), c = rng(0.5);
  const sequence = Array.from({ length: 100 }, () => a());
  assert.deepEqual(sequence, Array.from({ length: 100 }, () => b()));
  assert.notDeepEqual(sequence, Array.from({ length: 100 }, () => c()));
  for (const n of [...sequence, hash01(''), hash01('日本語')]) assert.ok(n >= 0 && n < 1);
});
