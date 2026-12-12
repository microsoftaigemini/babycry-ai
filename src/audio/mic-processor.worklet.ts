// AudioWorkletGlobalScope minimal declarations for TypeScript strict checking
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new (options?: AudioWorkletNodeOptions) => AudioWorkletProcessor
): void;

const RING_BUFFER_SIZE = 8192; // Power of 2 for allocation-free bitmask wrap
const RING_MASK = RING_BUFFER_SIZE - 1;
const CHUNK_SIZE = 1024; // 8 x 128-sample WebAudio render quanta (~21.3ms @ 48kHz)

/**
 * Allocation-free AudioWorkletProcessor that captures mono microphone PCM frames
 * into a pre-allocated ring buffer and posts fixed 1024-sample chunks to the main thread.
 */
class MicCaptureProcessor extends AudioWorkletProcessor {
  private readonly ringBuffer: Float32Array;
  private readonly outChunk: Float32Array;
  private writeIndex = 0;
  private readIndex = 0;
  private bufferedCount = 0;

  constructor() {
    super();
    this.ringBuffer = new Float32Array(RING_BUFFER_SIZE);
    this.outChunk = new Float32Array(CHUNK_SIZE);
  }

  process(inputs: Float32Array[][]): boolean {
    const inputChannels = inputs[0];
    if (!inputChannels || inputChannels.length === 0) {
      return true;
    }

    const monoChannel = inputChannels[0];
    if (!monoChannel || monoChannel.length === 0) {
      return true;
    }

    const frameCount = monoChannel.length;
    for (let i = 0; i < frameCount; i++) {
      this.ringBuffer[this.writeIndex] = monoChannel[i];
      this.writeIndex = (this.writeIndex + 1) & RING_MASK;

      if (this.bufferedCount < RING_BUFFER_SIZE) {
        this.bufferedCount++;
      } else {
        // Overwrite oldest sample if consumer stalls
        this.readIndex = (this.readIndex + 1) & RING_MASK;
      }
    }

    while (this.bufferedCount >= CHUNK_SIZE) {
      for (let i = 0; i < CHUNK_SIZE; i++) {
        this.outChunk[i] = this.ringBuffer[this.readIndex];
        this.readIndex = (this.readIndex + 1) & RING_MASK;
      }
      this.bufferedCount -= CHUNK_SIZE;
      // Structured clone copies pre-allocated outChunk without allocating in process()
      this.port.postMessage(this.outChunk);
    }

    return true;
  }
}

registerProcessor('mic-processor', MicCaptureProcessor);

export {};
