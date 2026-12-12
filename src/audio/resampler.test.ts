import { describe, expect, it } from 'vitest';
import {
  SlidingWindowResampler,
  WINDOW_SAMPLES,
} from './resampler';

describe('SlidingWindowResampler', () => {
  it('downsamples 48kHz audio to 16kHz and emits 48000-sample windows at 3.0s and every 1.5s', () => {
    const resampler = new SlidingWindowResampler(48_000);
    const emitted: Float32Array[] = [];

    const chunk = new Float32Array(1024);
    const totalChunks = Math.ceil((48_000 * 6.0) / 1024);

    for (let c = 0; c < totalChunks; c++) {
      for (let i = 0; i < chunk.length; i++) {
        chunk[i] = Math.sin((c * 1024 + i) * 0.04);
      }
      resampler.pushChunk(chunk, (win) => emitted.push(win));
    }

    expect(emitted.length).toBe(3); // 3.0s, 4.5s, 6.0s
    for (const win of emitted) {
      expect(win.length).toBe(WINDOW_SAMPLES);
    }
    expect(resampler.getWarmupProgress()).toBe(1);
  });

  it('handles 44.1kHz -> 16kHz non-integer ratio without sample drift', () => {
    const resampler = new SlidingWindowResampler(44_100);
    let count = 0;
    const chunk = new Float32Array(1024).fill(0.1);
    const totalChunks = Math.ceil((44_100 * 6.05) / 1024);

    for (let c = 0; c < totalChunks; c++) {
      resampler.pushChunk(chunk, (win) => {
        count++;
        expect(win.length).toBe(48_000);
      });
    }

    expect(count).toBe(3);
  });

  it('passes through 16kHz audio identically and resets state cleanly', () => {
    const resampler = new SlidingWindowResampler(16_000);
    const input = new Float32Array(48_000);
    for (let i = 0; i < input.length; i++) {
      input[i] = (i % 100) / 100 - 0.5;
    }

    let captured: Float32Array | null = null;
    resampler.pushChunk(input, (win) => {
      captured = win;
    });

    expect(captured).not.toBeNull();
    expect(captured![0]).toBeCloseTo(input[0], 5);
    expect(captured![47_999]).toBeCloseTo(input[47_999], 5);

    resampler.reset();
    expect(resampler.getWarmupProgress()).toBe(0);
  });
});
