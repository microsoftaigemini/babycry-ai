import { describe, expect, it } from 'vitest';
import {
  computeDbfs,
  computeThreeFrameEma,
  EMA_ALPHA,
  isPredictionUncertain,
  softmax,
} from './cryClassifier';

describe('CryClassifier DSP & Smoothing Helpers', () => {
  it('computes accurate dBFS levels for silence and full-scale sine wave', () => {
    const silence = new Float32Array(1024);
    expect(computeDbfs(silence)).toBeLessThan(-95);

    const sine = new Float32Array(16_000);
    for (let i = 0; i < sine.length; i++) {
      sine[i] = Math.sin((2 * Math.PI * 440 * i) / 16_000);
    }
    // Full-scale sine RMS = 1/sqrt(2) -> ~ -3.01 dBFS
    expect(computeDbfs(sine)).toBeCloseTo(-3.01, 1);
  });

  it('computes numerically stable softmax summing to 1.0', () => {
    const probs = softmax([1000, 1001, 999, 998, 997, 996]);
    const sum = probs.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1.0, 6);
    expect(probs[1]).toBeGreaterThan(probs[0]);
  });

  it('applies 3-frame EMA with alpha = 0.45 without flickering', () => {
    const f0 = [0, 0, 0, 0, 0, 1]; // Calm
    const f1 = [1, 0, 0, 0, 0, 0]; // Hungry spike
    const f2 = [1, 0, 0, 0, 0, 0]; // Hungry sustained

    const after1 = computeThreeFrameEma([f0, f1], EMA_ALPHA);
    expect(after1[0]).toBeCloseTo(0.45, 5);
    expect(after1[5]).toBeCloseTo(0.55, 5);

    const after2 = computeThreeFrameEma([f0, f1, f2], EMA_ALPHA);
    expect(after2[0]).toBeCloseTo(0.45 * 1 + 0.55 * 0.45, 5);
  });

  it('flags low confidence when probability is <45% or top-2 margin is <10%', () => {
    expect(isPredictionUncertain('Calm / Ambient', [0.1, 0.1, 0.1, 0.1, 0.1, 0.5])).toBe(false);
    expect(isPredictionUncertain('Hungry', [0.38, 0.25, 0.15, 0.1, 0.05, 0.07])).toBe(true);
    // High top1 (48%) but tied closely with second class (42% -> margin 6% < 10%)
    expect(isPredictionUncertain('Hungry', [0.48, 0.42, 0.04, 0.02, 0.02, 0.02])).toBe(true);
    expect(isPredictionUncertain('Hungry', [0.72, 0.12, 0.06, 0.04, 0.03, 0.03])).toBe(false);
  });
});
