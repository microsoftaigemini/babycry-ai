import micWorkletUrl from './mic-processor.worklet.ts?worker&url';
import { SlidingWindowResampler } from './resampler';

export type CaptureState = 'idle' | 'starting' | 'listening' | 'error';

export interface AudioCaptureCallbacks {
  onStateChange?: (state: CaptureState, error?: string) => void;
  onWarmupProgress?: (progress: number) => void;
  onWindowReady: (window48k: Float32Array) => void;
  onWakeLockChange?: (active: boolean) => void;
}

/**
 * Manages microphone capture via AudioWorklet, native->16kHz linear resampling,
 * AnalyserNode exposure for 60fps visualization, and Screen Wake Lock.
 */
export class AudioCaptureManager {
  private audioContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentGainNode: GainNode | null = null;
  private wakeLock: WakeLockSentinel | null = null;

  private state: CaptureState = 'idle';
  private callbacks: AudioCaptureCallbacks;
  private visibilityHandler: (() => void) | null = null;

  constructor(callbacks: AudioCaptureCallbacks) {
    this.callbacks = callbacks;
  }

  public getAnalyserNode(): AnalyserNode | null {
    return this.analyserNode;
  }

  public getSampleRate(): number {
    return this.audioContext?.sampleRate ?? 48_000;
  }

  public getState(): CaptureState {
    return this.state;
  }

  private setState(state: CaptureState, error?: string): void {
    this.state = state;
    this.callbacks.onStateChange?.(state, error);
  }

  public async start(): Promise<void> {
    if (this.state === 'listening' || this.state === 'starting') return;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg =
        'Microphone API (getUserMedia) is unavailable. Ensure the app is served over HTTPS or Capacitor androidScheme: https.';
      this.setState('error', msg);
      throw new Error(msg);
    }

    this.setState('starting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      await ctx.audioWorklet.addModule(micWorkletUrl);

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.78;

      const worklet = new AudioWorkletNode(ctx, 'mic-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });

      // Zero-gain sink keeps Chromium / Android WebView pulling AudioWorklet frames reliably
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      const resampler = new SlidingWindowResampler(ctx.sampleRate);

      worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (this.state !== 'listening') return;
        const chunk = event.data;
        resampler.pushChunk(chunk, (window48k) => {
          this.callbacks.onWindowReady(window48k);
        });
        this.callbacks.onWarmupProgress?.(resampler.getWarmupProgress());
      };

      source.connect(analyser);
      analyser.connect(worklet);
      worklet.connect(silentGain);
      silentGain.connect(ctx.destination);

      this.mediaStream = stream;
      this.audioContext = ctx;
      this.sourceNode = source;
      this.analyserNode = analyser;
      this.workletNode = worklet;
      this.silentGainNode = silentGain;

      this.setState('listening');
      this.callbacks.onWarmupProgress?.(0);

      await this.acquireWakeLock();
      this.installVisibilityListener();
    } catch (err) {
      await this.cleanupNodes();
      const msg =
        err instanceof Error ? err.message : 'Failed to initialize microphone capture.';
      this.setState('error', msg);
      throw err;
    }
  }

  public async stop(): Promise<void> {
    this.removeVisibilityListener();
    await this.releaseWakeLock();
    await this.cleanupNodes();
    this.setState('idle');
    this.callbacks.onWarmupProgress?.(0);
  }

  private async cleanupNodes(): Promise<void> {
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.silentGainNode) {
      this.silentGainNode.disconnect();
      this.silentGainNode = null;
    }
    if (this.analyserNode) {
      this.analyserNode.disconnect();
      this.analyserNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.audioContext) {
      try {
        await this.audioContext.close();
      } catch {
        // Ignore already-closed AudioContext errors
      }
      this.audioContext = null;
    }
  }

  private async acquireWakeLock(): Promise<void> {
    if (!('wakeLock' in navigator)) {
      this.callbacks.onWakeLockChange?.(false);
      return;
    }
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.callbacks.onWakeLockChange?.(true);
      this.wakeLock.addEventListener('release', () => {
        this.callbacks.onWakeLockChange?.(false);
      });
    } catch {
      this.callbacks.onWakeLockChange?.(false);
    }
  }

  private async releaseWakeLock(): Promise<void> {
    if (this.wakeLock) {
      try {
        await this.wakeLock.release();
      } catch {
        // Ignore release error
      }
      this.wakeLock = null;
    }
    this.callbacks.onWakeLockChange?.(false);
  }

  private installVisibilityListener(): void {
    this.removeVisibilityListener();
    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible' && this.state === 'listening') {
        void this.acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  private removeVisibilityListener(): void {
    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
  }
}

/**
 * Generates a realistic 3.0s @ 16kHz (48,000 samples) harmonic cry-like acoustic signal
 * for verifying the end-to-end ONNX pipeline without requiring a live crying baby.
 */
export function generateSyntheticCryTestSignal(): Float32Array {
  const sampleRate = 16_000;
  const totalSamples = 48_000;
  const out = new Float32Array(totalSamples);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    // Rhythmic 0.95s cry burst envelope with 0.35s breath pause
    const cycle = t % 1.3;
    const env = cycle < 0.95 ? Math.sin((Math.PI * cycle) / 0.95) ** 0.65 : 0.02;
    // Infant fundamental frequency contour ~445 Hz +/- 45 Hz + harmonics
    const f0 = 445 + 45 * Math.sin(2 * Math.PI * 1.6 * t);
    const sig =
      0.55 * Math.sin(2 * Math.PI * f0 * t) +
      0.3 * Math.sin(2 * Math.PI * 2 * f0 * t) +
      0.15 * Math.sin(2 * Math.PI * 3 * f0 * t);
    out[i] = Math.max(-1, Math.min(1, env * sig * 0.28));
  }
  return out;
}
