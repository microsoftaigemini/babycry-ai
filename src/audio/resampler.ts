export const TARGET_SAMPLE_RATE = 16_000;
export const WINDOW_SECONDS = 3.0;
export const WINDOW_SAMPLES = TARGET_SAMPLE_RATE * WINDOW_SECONDS; // 48,000 samples
export const HOP_SECONDS = 1.5;
export const HOP_SAMPLES = TARGET_SAMPLE_RATE * HOP_SECONDS; // 24,000 samples (50% overlap)

/**
 * Streaming linear-interpolation resampler that converts native device sample rate
 * (e.g., 44.1 kHz or 48 kHz) down to 16,000 Hz mono PCM, maintaining a sliding 3.0s
 * (48,000-sample) ring window evaluated every 1.5s (24,000 new samples).
 */
export class SlidingWindowResampler {
  private readonly sourceRate: number;
  private readonly stepRatio: number;
  private readonly slidingWindow: Float32Array;

  private writePos = 0;
  private total16kSamplesWritten = 0;
  private samplesSinceLastEmit = 0;

  // Phase tracking for continuous linear interpolation across chunks
  private lastSample = 0;
  private hasLastSample = false;
  private phase = 0;

  constructor(sourceSampleRate: number) {
    this.sourceRate = Math.max(1, sourceSampleRate);
    this.stepRatio = this.sourceRate / TARGET_SAMPLE_RATE;
    this.slidingWindow = new Float32Array(WINDOW_SAMPLES);
  }

  public reset(): void {
    this.slidingWindow.fill(0);
    this.writePos = 0;
    this.total16kSamplesWritten = 0;
    this.samplesSinceLastEmit = 0;
    this.lastSample = 0;
    this.hasLastSample = false;
    this.phase = 0;
  }

  /** Returns 0..1 warmup progress until the initial 3.0s (48,000-sample) window is filled. */
  public getWarmupProgress(): number {
    return Math.min(1, this.total16kSamplesWritten / WINDOW_SAMPLES);
  }

  /**
   * Push a native-rate mono PCM chunk.
   * Invokes `onWindowReady` with a chronological Float32Array(48000) copy
   * once the initial 3.0s window fills and every 1.5s (24,000 samples) thereafter.
   */
  public pushChunk(
    input: Float32Array,
    onWindowReady: (window48k: Float32Array) => void
  ): void {
    if (input.length === 0) return;

    if (this.sourceRate === TARGET_SAMPLE_RATE) {
      for (let i = 0; i < input.length; i++) {
        this.push16kSample(input[i], onWindowReady);
      }
      return;
    }

    if (!this.hasLastSample) {
      this.lastSample = input[0];
      this.hasLastSample = true;
    }

    // phase is relative to [lastSample, input[0], input[1], ...] where index -1 is lastSample
    while (this.phase < input.length - 1) {
      let s0: number;
      let s1: number;
      let frac: number;

      if (this.phase < 0) {
        s0 = this.lastSample;
        s1 = input[0];
        frac = this.phase + 1;
      } else {
        const idx = Math.floor(this.phase);
        frac = this.phase - idx;
        s0 = input[idx];
        s1 = input[idx + 1];
      }

      const interpolated = s0 + frac * (s1 - s0);
      this.push16kSample(interpolated, onWindowReady);
      this.phase += this.stepRatio;
    }

    // Shift phase into the next chunk's [-1, ...) coordinate space
    this.phase -= input.length;
    this.lastSample = input[input.length - 1];
  }

  private push16kSample(
    sample: number,
    onWindowReady: (window48k: Float32Array) => void
  ): void {
    this.slidingWindow[this.writePos] = sample;
    this.writePos = (this.writePos + 1) % WINDOW_SAMPLES;
    this.total16kSamplesWritten++;
    this.samplesSinceLastEmit++;

    if (
      this.total16kSamplesWritten >= WINDOW_SAMPLES &&
      this.samplesSinceLastEmit >= HOP_SAMPLES
    ) {
      this.samplesSinceLastEmit = 0;
      onWindowReady(this.extractChronologicalWindow());
    } else if (this.total16kSamplesWritten === WINDOW_SAMPLES) {
      // Emit immediately as soon as the very first 3.0s window completes
      this.samplesSinceLastEmit = 0;
      onWindowReady(this.extractChronologicalWindow());
    }
  }

  /** Return a contiguous chronological [48000] Float32Array from oldest to newest sample. */
  public extractChronologicalWindow(): Float32Array {
    const out = new Float32Array(WINDOW_SAMPLES);
    const firstPartLen = WINDOW_SAMPLES - this.writePos;
    out.set(this.slidingWindow.subarray(this.writePos), 0);
    out.set(this.slidingWindow.subarray(0, this.writePos), firstPartLen);
    return out;
  }
}
