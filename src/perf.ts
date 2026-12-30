export const POWER_SAVE_KEY = 'helk.powerSave';

export interface MotionGuardOptions {
  dpr?: number;
  slowThresholdMs?: number;
  fastThresholdMs?: number;
  idleGapMs?: number;
  emaAlpha?: number;
  minSamples?: number;
  powerSave?: boolean;
}

export function isLowMemoryDevice(): boolean {
  const mem = (typeof navigator !== 'undefined' ? (navigator as { deviceMemory?: number }).deviceMemory : undefined);
  return typeof mem === 'number' && mem <= 8;
}

export function readPowerSave(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(POWER_SAVE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writePowerSave(on: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(POWER_SAVE_KEY, on ? '1' : '0');
  } catch {}
}

/**
 * Tracks active-motion frame intervals and temporarily steps pixelRatio down
 * only while a machine struggles during motion, snapping back to full Retina
 * crispness the instant motion settles.
 */
export class MotionGuard {
  private fullDpr: number;
  private reducedDpr: number;
  private readonly slowThresholdMs: number;
  private readonly fastThresholdMs: number;
  private readonly idleGapMs: number;
  private readonly emaAlpha: number;
  private readonly minSamples: number;
  private powerSave: boolean;
  private emaMs = 16.67;
  private motionSamples = 0;
  private downscaled = false;
  private lastRatio: number;

  constructor(opts: MotionGuardOptions = {}) {
    const dpr = opts.dpr ?? 1;
    this.fullDpr = Math.min(dpr || 1, 2);
    this.reducedDpr = Math.min(dpr || 1, 1.25);
    this.slowThresholdMs = opts.slowThresholdMs ?? 28;
    this.fastThresholdMs = opts.fastThresholdMs ?? 20;
    this.idleGapMs = opts.idleGapMs ?? 250;
    this.emaAlpha = opts.emaAlpha ?? 0.18;
    this.minSamples = opts.minSamples ?? 4;
    this.powerSave = Boolean(opts.powerSave);
    this.lastRatio = this.currentRatio();
  }

  setDevicePixelRatio(dpr: number): boolean {
    this.fullDpr = Math.min(dpr || 1, 2);
    this.reducedDpr = Math.min(dpr || 1, 1.25);
    const next = this.currentRatio();
    const changed = next !== this.lastRatio;
    this.lastRatio = next;
    return changed;
  }

  setPowerSave(on: boolean): boolean {
    this.powerSave = on;
    if (!on) {
      this.downscaled = false;
      this.motionSamples = 0;
    }
    const next = this.currentRatio();
    const changed = next !== this.lastRatio;
    this.lastRatio = next;
    return changed;
  }

  isPowerSave(): boolean {
    return this.powerSave;
  }

  isDownscaled(): boolean {
    return this.downscaled;
  }

  currentRatio(): number {
    if (this.powerSave || this.downscaled) return this.reducedDpr;
    return this.fullDpr;
  }

  step(dtMs: number, busy: boolean): { ratio: number; changed: boolean } {
    if (!this.powerSave) {
      if (!busy) {
        this.downscaled = false;
        this.motionSamples = 0;
      } else if (dtMs > 0 && dtMs <= this.idleGapMs) {
        this.emaMs = this.motionSamples === 0 ? dtMs : this.emaMs + (dtMs - this.emaMs) * this.emaAlpha;
        this.motionSamples++;
        if (!this.downscaled && this.motionSamples >= this.minSamples && this.emaMs > this.slowThresholdMs) {
          this.downscaled = true;
        } else if (this.downscaled && this.emaMs < this.fastThresholdMs) {
          this.downscaled = false;
        }
      }
    }
    const ratio = this.currentRatio();
    const changed = ratio !== this.lastRatio;
    this.lastRatio = ratio;
    return { ratio, changed };
  }
}
