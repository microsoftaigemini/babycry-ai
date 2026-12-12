export type SoothingSoundType = 'pink' | 'brown' | 'heartbeat';

/**
 * Pure Web Audio API soothing sound synthesizer.
 * Generates seamless pink noise, brown noise, and a gentle 65 BPM low-pass heartbeat
 * with zero external audio files and an optional auto-fade sleep timer.
 */
export class SoothingSynthesizer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private heartbeatTimer: number | null = null;
  private sleepTimerHandle: number | null = null;
  private currentSound: SoothingSoundType | null = null;
  private volume = 0.5;
  private onAutoStopCallback: (() => void) | null = null;

  public setOnAutoStop(cb: (() => void) | null): void {
    this.onAutoStopCallback = cb;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public getActiveSound(): SoothingSoundType | null {
    return this.currentSound;
  }

  public setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.ctx && this.masterGain && this.currentSound !== null) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  public setSleepTimer(minutes: number | null): void {
    if (this.sleepTimerHandle !== null) {
      window.clearTimeout(this.sleepTimerHandle);
      this.sleepTimerHandle = null;
    }
    if (minutes !== null && minutes > 0 && this.currentSound !== null) {
      this.sleepTimerHandle = window.setTimeout(() => {
        this.sleepTimerHandle = null;
        void this.stop(8.0).then(() => {
          this.onAutoStopCallback?.();
        });
      }, minutes * 60 * 1000);
    }
  }

  public async play(type: SoothingSoundType, timerMinutes: number | null = null): Promise<void> {
    if (this.currentSound === type) {
      await this.stop();
      return;
    }

    await this.stopImmediate();
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.currentSound = type;

    if (type === 'pink') {
      this.startNoiseLoop(ctx, 'pink', 2000);
    } else if (type === 'brown') {
      this.startNoiseLoop(ctx, 'brown', 650);
    } else {
      this.startHeartbeat();
    }

    if (this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(ctx.currentTime);
      this.masterGain.gain.setValueAtTime(0.001, ctx.currentTime);
      this.masterGain.gain.linearRampToValueAtTime(this.volume, ctx.currentTime + 0.35);
    }

    this.setSleepTimer(timerMinutes);
  }

  public async stop(fadeSeconds: number = 0.24): Promise<void> {
    if (this.sleepTimerHandle !== null) {
      window.clearTimeout(this.sleepTimerHandle);
      this.sleepTimerHandle = null;
    }
    if (!this.ctx || !this.masterGain || this.currentSound === null) {
      await this.stopImmediate();
      return;
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(0, now + fadeSeconds);
    this.currentSound = null;

    window.setTimeout(() => {
      if (this.currentSound === null) {
        void this.stopImmediate();
      }
    }, Math.round(fadeSeconds * 1000) + 40);
  }

  private async stopImmediate(): Promise<void> {
    if (this.sleepTimerHandle !== null) {
      window.clearTimeout(this.sleepTimerHandle);
      this.sleepTimerHandle = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // Ignore already-stopped source
      }
      this.activeSource.disconnect();
      this.activeSource = null;
    }
    this.currentSound = null;
  }

  public async dispose(): Promise<void> {
    await this.stopImmediate();
    if (this.ctx) {
      try {
        await this.ctx.close();
      } catch {
        // Ignore close errors
      }
      this.ctx = null;
      this.masterGain = null;
    }
  }

  private startNoiseLoop(
    ctx: AudioContext,
    kind: 'pink' | 'brown',
    lowPassHz: number
  ): void {
    const durationSec = 4;
    const bufferSize = ctx.sampleRate * durationSec;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    if (kind === 'pink') {
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.05;
        b6 = white * 0.115926;
      }
    } else {
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.02 * white) / 1.02;
        data[i] = lastOut * 1.9;
      }
    }

    const fadeLen = Math.min(2048, Math.floor(bufferSize / 8));
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen;
      const tailIdx = bufferSize - fadeLen + i;
      const blended = data[i] * t + data[tailIdx] * (1 - t);
      data[i] = blended;
      data[tailIdx] = blended;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = lowPassHz;
    filter.Q.value = 0.707;

    source.connect(filter);
    filter.connect(this.masterGain!);
    source.start();
    this.activeSource = source;
  }

  private startHeartbeat(): void {
    const beatIntervalMs = (60 / 65) * 1000;

    const triggerPulse = (offsetSec: number, startHz: number, endHz: number, peakGain: number) => {
      if (!this.ctx || !this.masterGain) return;
      const startTime = this.ctx.currentTime + offsetSec;

      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startHz, startTime);
      osc.frequency.exponentialRampToValueAtTime(endHz, startTime + 0.14);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(125, startTime);
      filter.Q.value = 1.2;

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peakGain, startTime + 0.022);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.18);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.masterGain);

      osc.start(startTime);
      osc.stop(startTime + 0.2);
    };

    const scheduleLubDub = () => {
      if (this.currentSound !== 'heartbeat') return;
      triggerPulse(0.02, 72, 34, 0.95);
      triggerPulse(0.28, 62, 30, 0.65);
    };

    scheduleLubDub();
    this.heartbeatTimer = window.setInterval(scheduleLubDub, beatIntervalMs);
  }
}
