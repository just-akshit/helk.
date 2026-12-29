import test from 'node:test';
import assert from 'node:assert/strict';
import { MotionGuard } from '../src/perf.ts';

test('MotionGuard: normal 16ms frames never lower pixelRatio', () => {
  const g = new MotionGuard({ dpr: 2 });
  assert.equal(g.currentRatio(), 2);
  for (let i = 0; i < 20; i++) {
    const res = g.step(16.6, true);
    assert.equal(res.ratio, 2);
    assert.equal(res.changed, false);
  }
  assert.equal(g.isDownscaled(), false);
});

test('MotionGuard: sustained >28ms motion frames step down during motion and snap back at rest', () => {
  const g = new MotionGuard({ dpr: 2 });
  let sawDownscale = false;
  for (let i = 0; i < 10; i++) {
    const res = g.step(36, true);
    if (res.ratio === 1.25) sawDownscale = true;
  }
  assert.equal(sawDownscale, true);
  assert.equal(g.isDownscaled(), true);
  assert.equal(g.currentRatio(), 1.25);

  const settle = g.step(16, false);
  assert.equal(settle.ratio, 2);
  assert.equal(settle.changed, true);
  assert.equal(g.isDownscaled(), false);
});

test('MotionGuard: idle gaps >250ms do not pollute the EMA', () => {
  const g = new MotionGuard({ dpr: 2 });
  // Feed a few normal frames, then a huge idle gap while busy flips on
  g.step(16, true);
  g.step(16, true);
  const gap = g.step(1200, true);
  assert.equal(gap.ratio, 2);
  assert.equal(g.isDownscaled(), false);
  // Subsequent normal frames stay at 2
  const next = g.step(16, true);
  assert.equal(next.ratio, 2);
});

test('MotionGuard: powerSave locks pixelRatio to reduced DPR even at rest', () => {
  const g = new MotionGuard({ dpr: 2, powerSave: true });
  assert.equal(g.currentRatio(), 1.25);
  const idle = g.step(16, false);
  assert.equal(idle.ratio, 1.25);
  assert.equal(idle.changed, false);

  const off = g.setPowerSave(false);
  assert.equal(off, true);
  assert.equal(g.currentRatio(), 2);
});
