# BabyCry AI

100% open-source, offline-capable **Real-Time Baby Cry & Voice Emotion Detection** app running as a **Progressive Web App (PWA)** and native **Android APK** via Capacitor.

## Architecture Highlights
- **Single-Runtime ONNX Inference (`onnxruntime-web`):** Runs inside a dedicated Web Worker (`src/ml/inference.worker.ts`) with single-threaded WASM (`numThreads = 1`, `wasmPaths = './ort/'`) so it works in Capacitor Android WebView without requiring `SharedArrayBuffer` / COOP-COEP headers.
- **End-to-End `[1, 48000]` Waveform Model:** `MelSpectrogram(16 kHz, n_fft=1024, hop_length=256, n_mels=64) → AmplitudeToDB` is embedded inside the exported opset-17 ONNX graph (`public/models/baby_cry_classifier.onnx`), eliminating TypeScript/Python feature drift.
- **Allocation-Free Audio Pipeline:**
  - `src/audio/mic-processor.worklet.ts` captures 128-sample Web Audio frames into a pre-allocated ring buffer.
  - `src/audio/resampler.ts` downsamples native device audio (`44.1 / 48 kHz`) to `16,000 Hz` via continuous linear interpolation over a sliding `3.0s` (`48,000`-sample) window evaluated every `1.5s` (50% overlap).
- **Two-Stage Detection & Smoothing:**
  1. **RMS Energy Gate (VAD):** Skips ONNX inference below the sensitivity threshold (default `-45 dBFS`, plus `+8 dB` automatic Soother Guard when playing soothing audio).
  2. **ONNX Inference + 3-Frame EMA (`alpha = 0.45`):** Smooths probabilities across 6 states (`Hungry`, `Sleepy / Tired`, `Discomfort / Diaper`, `Belly Pain / Gas`, `Needs Burping`, `Calm / Ambient`) with top-2 margin uncertainty detection.
- **Caregiver Suite:** Age-adaptive checklists (`0–3m`, `3–6m`, `6–12+m`), pure Web Audio API **Soothing Soundstage** (Pink Noise, Brown Noise, 65 BPM low-pass Heartbeat with auto-fade sleep timer), optional 10s sustained-cry alert, and IndexedDB cry & care history with 24-hour timeline + JSON/CSV export.
- **Android Foreground Service:** Native `CryMonitorForegroundService` (`foregroundServiceType="microphone"`) keeps monitoring alive when the screen locks.

## Quick Start (Web PWA)

```bash
npm install
npm test
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

## Deploying to Vercel

This repo includes [vercel.json](./vercel.json) with WASM/ONNX caching headers:
1. Import the GitHub repository in **Vercel** (`Framework Preset: Vite`, Build Command: `npm run build`, Output Directory: `dist`).
2. Deploy — all ONNX WASM assets (`~29.5 MB` `jsep.wasm`) and Service Worker precache deploy directly. *(Note: Cloudflare Pages enforces a hard 25 MiB per-file limit, which rejects `ort-wasm-simd-threaded.jsep.wasm`.)*

## Training & Android APK

- **Model Training:** See [ml_training/README_TRAINING.md](./ml_training/README_TRAINING.md).
- **Native Android APK:** See [BUILD_APK.md](./BUILD_APK.md).
