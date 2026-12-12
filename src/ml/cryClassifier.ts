import * as ort from 'onnxruntime-web';
import { CRY_CLASSES, type CryClassLabel, type CryPredictionResult } from './cryTypes';

// Configure single-threaded WASM execution so Capacitor Android WebView
// works reliably without SharedArrayBuffer / COOP-COEP headers.
function resolveOrtWasmPaths(): string {
  return typeof window !== 'undefined'
    ? new URL('./ort/', window.location.href).href
    : './ort/';
}

ort.env.wasm.wasmPaths = resolveOrtWasmPaths();
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;

const MODEL_URL = './models/baby_cry_classifier.onnx';
export const EXPECTED_SAMPLES = 48_000;
export const EMA_ALPHA = 0.45;
export const EMA_WINDOW_FRAMES = 3;
export const LOW_CONFIDENCE_THRESHOLD = 0.45;
export const LOW_MARGIN_THRESHOLD = 0.10;

export function isPredictionUncertain(
  label: CryClassLabel,
  smoothedProbs: number[]
): boolean {
  if (label === 'Calm / Ambient') return false;
  const sorted = [...smoothedProbs].sort((a, b) => b - a);
  const top1 = sorted[0] ?? 0;
  const top2 = sorted[1] ?? 0;
  return top1 < LOW_CONFIDENCE_THRESHOLD || top1 - top2 < LOW_MARGIN_THRESHOLD;
}

export function computeDbfs(samples: Float32Array): number {
  if (samples.length === 0) return -100;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  const dbfs = 20 * Math.log10(rms + 1e-9);
  return Math.max(-100, Math.min(0, dbfs));
}

export function softmax(logits: Float32Array | number[]): number[] {
  let maxLogit = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > maxLogit) maxLogit = logits[i];
  }
  const exps = new Array<number>(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    const e = Math.exp(logits[i] - maxLogit);
    exps[i] = e;
    sum += e;
  }
  const invSum = sum > 0 ? 1 / sum : 1 / logits.length;
  for (let i = 0; i < logits.length; i++) {
    exps[i] *= invSum;
  }
  return exps;
}

/**
 * Pure 3-frame Exponential Moving Average (alpha = 0.45) helper.
 */
export function computeThreeFrameEma(
  recentFrames: number[][],
  alpha: number = EMA_ALPHA
): number[] {
  if (recentFrames.length === 0) {
    return CRY_CLASSES.map((_, idx) => (idx === 5 ? 1 : 0));
  }
  const smoothed = [...recentFrames[0]];
  for (let f = 1; f < recentFrames.length; f++) {
    const frame = recentFrames[f];
    for (let c = 0; c < CRY_CLASSES.length; c++) {
      smoothed[c] = alpha * frame[c] + (1 - alpha) * smoothed[c];
    }
  }
  const total = smoothed.reduce((acc, v) => acc + v, 0) || 1;
  return smoothed.map((v) => v / total);
}

function toProbRecord(probs: number[]): Record<CryClassLabel, number> {
  const record = {} as Record<CryClassLabel, number>;
  for (let i = 0; i < CRY_CLASSES.length; i++) {
    record[CRY_CLASSES[i]] = probs[i] ?? 0;
  }
  return record;
}

interface PendingRequest {
  resolve: (value: { logits?: Float32Array; inferenceTimeMs?: number }) => void;
  reject: (err: Error) => void;
}

export class CryClassifier {
  private worker: Worker | null = null;
  private directSession: ort.InferenceSession | null = null;
  private inputName = 'audio_waveform';
  private outputName = 'emotion_logits';

  private recentFrames: number[][] = [];
  private initPromise: Promise<void> | null = null;
  private ready = false;
  private nextRequestId = 1;
  private pending = new Map<number, PendingRequest>();

  public async init(modelUrl: string = MODEL_URL): Promise<void> {
    if (this.ready) return;
    if (this.initPromise) return this.initPromise;

    const resolvedModelUrl =
      typeof window !== 'undefined'
        ? new URL(modelUrl, window.location.href).href
        : modelUrl;
    const wasmPaths = resolveOrtWasmPaths();

    this.initPromise = (async () => {
      if (typeof Worker !== 'undefined') {
        const worker = new Worker(new URL('./inference.worker.ts', import.meta.url), {
          type: 'module',
        });
        worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; error?: string; logits?: Float32Array; inferenceTimeMs?: number }>) => {
          const msg = event.data;
          const req = this.pending.get(msg.id);
          if (!req) return;
          this.pending.delete(msg.id);
          if (msg.ok) {
            req.resolve({ logits: msg.logits, inferenceTimeMs: msg.inferenceTimeMs });
          } else {
            req.reject(new Error(msg.error ?? 'ONNX worker error'));
          }
        };
        worker.onerror = (err) => {
          for (const req of this.pending.values()) {
            req.reject(new Error(err.message || 'ONNX worker crashed'));
          }
          this.pending.clear();
        };

        this.worker = worker;
        await this.postWorkerRequest({
          type: 'init',
          modelUrl: resolvedModelUrl,
          wasmPaths,
        });
        this.ready = true;
        return;
      }

      // Direct fallback when Web Workers are unavailable (e.g. Node unit tests)
      const session = await ort.InferenceSession.create(resolvedModelUrl, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      this.directSession = session;
      if (session.inputNames.length > 0) this.inputName = session.inputNames[0];
      if (session.outputNames.length > 0) this.outputName = session.outputNames[0];
      this.ready = true;
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      this.dispose();
      throw err;
    }
  }

  private postWorkerRequest(
    payload:
      | { type: 'init'; modelUrl: string; wasmPaths: string }
      | { type: 'infer'; audioBuffer: Float32Array },
    transfer?: Transferable[]
  ): Promise<{ logits?: Float32Array; inferenceTimeMs?: number }> {
    return new Promise((resolve, reject) => {
      if (!this.worker) {
        reject(new Error('Inference worker not available'));
        return;
      }
      const id = this.nextRequestId++;
      this.pending.set(id, { resolve, reject });
      if (transfer && transfer.length > 0) {
        this.worker.postMessage({ id, ...payload }, transfer);
      } else {
        this.worker.postMessage({ id, ...payload });
      }
    });
  }

  public isReady(): boolean {
    return this.ready;
  }

  public resetSmoothing(): void {
    this.recentFrames = [];
  }

  public dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pending.clear();
    this.directSession = null;
    this.ready = false;
    this.initPromise = null;
  }

  private smoothWithEma(currentProbs: number[]): number[] {
    this.recentFrames.push(currentProbs);
    if (this.recentFrames.length > EMA_WINDOW_FRAMES) {
      this.recentFrames.shift();
    }
    return computeThreeFrameEma(this.recentFrames, EMA_ALPHA);
  }

  /**
   * Two-stage detection:
   * 1. RMS Energy Gate (VAD): If dBFS < thresholdDb, skip ONNX inference and emit Calm / Ambient.
   * 2. Off-main-thread ONNX Inference + Softmax + 3-frame EMA smoothing (alpha = 0.45).
   */
  public async classify(
    audioWindow48k: Float32Array,
    sensitivityThresholdDb: number = -45
  ): Promise<CryPredictionResult> {
    if (audioWindow48k.length !== EXPECTED_SAMPLES) {
      throw new Error(
        `Expected ${EXPECTED_SAMPLES} samples (3.0s @ 16kHz), got ${audioWindow48k.length}`
      );
    }

    const dbfs = computeDbfs(audioWindow48k);
    const timestamp = Date.now();

    // Stage 1: RMS Energy Gate (VAD)
    if (dbfs < sensitivityThresholdDb) {
      const calmRaw = [0, 0, 0, 0, 0, 1];
      const smoothed = this.smoothWithEma(calmRaw);
      const calmIndex = 5;
      return {
        label: CRY_CLASSES[calmIndex],
        classIndex: calmIndex,
        confidence: smoothed[calmIndex],
        isLowConfidence: false,
        probabilities: toProbRecord(smoothed),
        rawProbabilities: toProbRecord(calmRaw),
        dbfs,
        isGatedAmbient: true,
        inferenceTimeMs: 0,
        timestamp,
      };
    }

    // Stage 2: ONNX Runtime Web Inference (Web Worker when available)
    if (!this.ready) {
      await this.init();
    }

    let logits: Float32Array;
    let inferenceTimeMs = 0;

    if (this.worker) {
      const copy = new Float32Array(audioWindow48k);
      const result = await this.postWorkerRequest(
        { type: 'infer', audioBuffer: copy },
        [copy.buffer]
      );
      logits = result.logits ?? new Float32Array(CRY_CLASSES.length);
      inferenceTimeMs = result.inferenceTimeMs ?? 0;
    } else if (this.directSession) {
      const t0 = performance.now();
      const inputTensor = new ort.Tensor('float32', audioWindow48k, [1, EXPECTED_SAMPLES]);
      let results: ort.InferenceSession.OnnxValueMapType | null = null;
      try {
        results = await this.directSession.run({ [this.inputName]: inputTensor });
        const outputTensor = results[this.outputName] ?? Object.values(results)[0];
        logits = new Float32Array(outputTensor.data as Float32Array);
        inferenceTimeMs = performance.now() - t0;
      } finally {
        inputTensor.dispose();
        if (results) {
          for (const tensor of Object.values(results)) {
            tensor.dispose();
          }
        }
      }
    } else {
      throw new Error('No ONNX inference session available');
    }

    const rawProbs = softmax(logits);
    const smoothed = this.smoothWithEma(rawProbs);

    let bestIdx = 0;
    let bestProb = -1;
    for (let i = 0; i < smoothed.length; i++) {
      if (smoothed[i] > bestProb) {
        bestProb = smoothed[i];
        bestIdx = i;
      }
    }

    const label = CRY_CLASSES[bestIdx];
    const isLowConfidence = isPredictionUncertain(label, smoothed);

    return {
      label,
      classIndex: bestIdx,
      confidence: bestProb,
      isLowConfidence,
      probabilities: toProbRecord(smoothed),
      rawProbabilities: toProbRecord(rawProbs),
      dbfs,
      isGatedAmbient: false,
      inferenceTimeMs,
      timestamp,
    };
  }
}
