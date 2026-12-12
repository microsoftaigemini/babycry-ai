import * as ort from 'onnxruntime-web';

interface InitRequest {
  id: number;
  type: 'init';
  modelUrl: string;
  wasmPaths: string;
}

interface InferRequest {
  id: number;
  type: 'infer';
  audioBuffer: Float32Array;
}

type WorkerRequest = InitRequest | InferRequest;

let session: ort.InferenceSession | null = null;
let inputName = 'audio_waveform';
let outputName = 'emotion_logits';

async function fetchModelBytes(modelUrl: string): Promise<Uint8Array> {
  try {
    const res = await fetch(modelUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ONNX model`);
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    // Fallback bypasses HTTP disk cache when browser cache quota is tight
    const res = await fetch(modelUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ONNX model`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      ort.env.wasm.wasmPaths = msg.wasmPaths;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.simd = true;

      if (!session) {
        const modelBytes = await fetchModelBytes(msg.modelUrl);
        session = await ort.InferenceSession.create(modelBytes, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        });
        if (session.inputNames.length > 0) {
          inputName = session.inputNames[0];
        }
        if (session.outputNames.length > 0) {
          outputName = session.outputNames[0];
        }
      }
      self.postMessage({ id: msg.id, ok: true });
    } catch (err) {
      self.postMessage({
        id: msg.id,
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to initialize ONNX worker session',
      });
    }
    return;
  }

  if (msg.type === 'infer') {
    if (!session) {
      self.postMessage({
        id: msg.id,
        ok: false,
        error: 'ONNX worker session is not initialized',
      });
      return;
    }

    const t0 = performance.now();
    const inputTensor = new ort.Tensor('float32', msg.audioBuffer, [1, msg.audioBuffer.length]);
    let results: ort.InferenceSession.OnnxValueMapType | null = null;

    try {
      results = await session.run({ [inputName]: inputTensor });
      const outputTensor = results[outputName] ?? Object.values(results)[0];
      const logits = new Float32Array(outputTensor.data as Float32Array);
      const inferenceTimeMs = performance.now() - t0;

      self.postMessage(
        {
          id: msg.id,
          ok: true,
          logits,
          inferenceTimeMs,
        },
        [logits.buffer] as unknown as StructuredSerializeOptions
      );
    } catch (err) {
      self.postMessage({
        id: msg.id,
        ok: false,
        error: err instanceof Error ? err.message : 'ONNX worker inference failed',
      });
    } finally {
      inputTensor.dispose();
      if (results) {
        for (const tensor of Object.values(results)) {
          tensor.dispose();
        }
      }
    }
  }
};
