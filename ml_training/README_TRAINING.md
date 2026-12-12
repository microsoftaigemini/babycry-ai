# BabyCry AI — Model Training Guide

This directory contains the PyTorch + Torchaudio training pipeline that builds `public/models/baby_cry_classifier.onnx`.

Because the **Mel-Spectrogram (`64` mel bands, `n_fft=1024`, `hop_length=256`) + `AmplitudeToDB`** preprocessing is embedded directly inside the PyTorch `nn.Module` (`BabyCryClassifier`), the exported ONNX graph accepts a raw 1D `Float32` waveform tensor of shape `[1, 48000]` (3.0 seconds @ 16,000 Hz mono PCM). There is zero feature mismatch between training and browser/Android inference.

## 1. Environment Setup

```bash
cd ml_training
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
```

## 2. Generate the Starter ONNX Model (Out-of-the-Box Inference)

If you want to run or build the PWA / Android APK immediately before downloading a dataset:

```bash
python create_starter_onnx.py
```

This creates `public/models/baby_cry_classifier.onnx` with valid initialized weights and verified ONNX opset-17 structure.

## 3. Prepare the Donate-a-Cry Dataset

Download the open-source **Donate-a-Cry** corpus (e.g. from GitHub `gveres/donateacry-corpus`) and arrange the folders as follows:

```text
ml_training/data/donateacry/
├── hungry/
├── tired/
├── discomfort/
├── belly_pain/
├── burping/
└── ambient/      # (Optional) calm background recordings; synthetic ambient clips are auto-generated if omitted
```

## 4. Train & Export to ONNX

```bash
python train_baby_cry.py --data-dir ./data/donateacry --epochs 45 --batch-size 16 --output ../public/models/baby_cry_classifier.onnx
```

### Key Training Safeguards Built-In
- **Severe Class Imbalance Handling:** Donate-a-Cry is heavily skewed toward `hungry`. The trainer computes dampened inverse-frequency class weights (`sqrt(N / (K * count_c))`) in `CrossEntropyLoss` and tracks **Macro Recall** so minority classes (`burping`, `belly_pain`, `discomfort`) are not ignored.
- **Waveform Augmentations:** Random time shifts (`±0.35s`), slight pitch shifts (`±1.5` semitones), additive Gaussian noise (`14–32 dB SNR`), and random gain scaling.
- **Single-File Export:** Overwrites `../public/models/baby_cry_classifier.onnx`, which Vite automatically serves and bundles into the PWA and Capacitor Android APK.
