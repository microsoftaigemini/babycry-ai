"""
BabyCry AI — End-to-End PyTorch -> ONNX Multi-Dataset Training Pipeline

Supports combining multiple open-source infant cry & non-cry corpora:
  - Donate-a-Cry (hungry/, tired/, discomfort/, belly_pain/, burping/)
  - HuggingFace baby_crying_sound (belly pain/, burping/, cold_hot/, discomfort/, hungry/, tired/, laugh/, noise/, silence/)
  - Baidu Baby Cry Classification (hungry/, sleepy/, diaper/, uncomfortable/, awake/)
  - ESC-50 environmental negatives (--esc50-dir) for robust Calm / Ambient rejection

The exported ONNX model accepts a raw 1D Float32 waveform tensor of shape [1, 48000]
(3.0s @ 16kHz mono PCM) and embeds MelSpectrogram + AmplitudeToDB + Frequency-Preserving
Temporal Pooling CNN + Temperature-Scaled 6-class classifier.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import math
import random
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
import torchaudio
from torch.utils.data import DataLoader, Dataset, WeightedRandomSampler

SAMPLE_RATE = 16_000
WINDOW_SECONDS = 3.0
NUM_SAMPLES = int(SAMPLE_RATE * WINDOW_SECONDS)  # 48,000 samples

# Canonical 6-class label order (MUST match src/ml/cryTypes.ts)
CLASS_NAMES = [
    "Hungry",
    "Sleepy / Tired",
    "Discomfort / Diaper",
    "Belly Pain / Gas",
    "Needs Burping",
    "Calm / Ambient",
]

FOLDER_TO_CLASS_INDEX: Dict[str, int] = {
    "hungry": 0,
    "tired": 1,
    "sleepy": 1,
    "discomfort": 2,
    "diaper": 2,
    "uncomfortable": 2,
    "cold_hot": 2,
    "belly_pain": 3,
    "belly pain": 3,
    "bellypain": 3,
    "gas": 3,
    "burping": 4,
    "calm": 5,
    "ambient": 5,
    "noise": 5,
    "silence": 5,
    "laugh": 5,
    "awake": 5,
}


def set_seed(seed: int = 42) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)


def pad_or_crop(waveform: np.ndarray, target_len: int = NUM_SAMPLES, random_crop: bool = False) -> np.ndarray:
    """Pad shorter clips or crop longer clips to target_len (48,000 samples)."""
    length = len(waveform)
    if length == target_len:
        return waveform.astype(np.float32)
    if length > target_len:
        start = random.randint(0, length - target_len) if random_crop else (length - target_len) // 2
        return waveform[start : start + target_len].astype(np.float32)
    pad_total = target_len - length
    pad_left = random.randint(0, pad_total) if random_crop else pad_total // 2
    pad_right = pad_total - pad_left
    return np.pad(waveform, (pad_left, pad_right), mode="constant").astype(np.float32)


def load_audio_16k_mono(file_path: Path) -> np.ndarray:
    """Load any supported audio file, convert to mono, and resample to 16,000 Hz."""
    import librosa

    audio, _ = librosa.load(str(file_path), sr=SAMPLE_RATE, mono=True)
    peak = np.max(np.abs(audio))
    if peak > 1e-6:
        audio = audio / max(peak, 1.0)
    return audio.astype(np.float32)


def waveform_fingerprint(wav: np.ndarray) -> str:
    """Short content hash on quantized waveform to deduplicate identical clips across datasets."""
    quantized = np.round(wav[: min(len(wav), 16_000)], 3).tobytes()
    return hashlib.md5(quantized).hexdigest()


def generate_synthetic_ambient(num_samples: int = NUM_SAMPLES) -> np.ndarray:
    """Generate diverse non-cry ambient / household negative audio for class 5 (Calm / Ambient)."""
    white = np.random.randn(num_samples).astype(np.float32)
    b = np.array([0.049922035, -0.095993537, 0.050612699, -0.004408786], dtype=np.float32)
    pink = np.convolve(white, b, mode="same")
    pink = pink / (np.std(pink) + 1e-6)

    t = np.arange(num_samples, dtype=np.float32) / SAMPLE_RATE
    mode = random.choice(["quiet_room", "fan_hum", "adult_low_speech", "brown_nursery"])

    if mode == "quiet_room":
        gain = np.random.uniform(0.001, 0.012)
        hum = 0.25 * np.sin(2.0 * math.pi * np.random.uniform(50.0, 60.0) * t)
        sig = gain * (pink + hum)
    elif mode == "fan_hum":
        gain = np.random.uniform(0.01, 0.04)
        base = np.sin(2.0 * math.pi * np.random.uniform(95.0, 145.0) * t)
        sig = gain * (0.65 * pink + 0.35 * base)
    elif mode == "adult_low_speech":
        f0 = np.random.uniform(110.0, 185.0)
        mod = 0.5 + 0.5 * np.sin(2.0 * math.pi * np.random.uniform(2.5, 5.0) * t)
        voice = mod * (
            0.6 * np.sin(2.0 * math.pi * f0 * t)
            + 0.3 * np.sin(2.0 * math.pi * 2.0 * f0 * t)
        )
        sig = np.random.uniform(0.02, 0.08) * (0.7 * voice + 0.3 * pink)
    else:
        brown = np.cumsum(white * 0.02).astype(np.float32)
        brown = brown / (np.std(brown) + 1e-6)
        sig = np.random.uniform(0.005, 0.03) * brown

    return np.clip(sig, -1.0, 1.0).astype(np.float32)


class BabyCryDataset(Dataset):
    """Dataset with fast waveform augmentations (time-shift, resample pitch/tempo shift, SNR noise, gain)."""

    def __init__(self, samples: List[Tuple[np.ndarray, int]], augment: bool = False) -> None:
        self.samples = samples
        self.augment = augment

    def __len__(self) -> int:
        return len(self.samples)

    def _augment_waveform(self, wav: np.ndarray, label: int) -> np.ndarray:
        if random.random() < 0.75:
            max_shift = int(0.4 * SAMPLE_RATE)
            shift = random.randint(-max_shift, max_shift)
            wav = np.roll(wav, shift)

        # Fast pitch/tempo perturbation (+/- ~1.3 semitones) via linear resampling
        if label != 5 and random.random() < 0.35:
            scale = random.uniform(0.92, 1.08)
            new_len = max(1, int(len(wav) / scale))
            idx_src = np.linspace(0, len(wav) - 1, new_len, dtype=np.float32)
            wav_shifted = np.interp(idx_src, np.arange(len(wav), dtype=np.float32), wav).astype(np.float32)
            wav = pad_or_crop(wav_shifted, NUM_SAMPLES, random_crop=True)

        if random.random() < 0.7:
            snr_db = random.uniform(14.0, 32.0)
            sig_rms = np.sqrt(np.mean(wav ** 2) + 1e-9)
            noise_rms = sig_rms / (10.0 ** (snr_db / 20.0))
            noise = np.random.randn(len(wav)).astype(np.float32) * noise_rms
            wav = wav + noise

        if random.random() < 0.6:
            wav = wav * random.uniform(0.65, 1.25)

        return np.clip(wav, -1.0, 1.0).astype(np.float32)

    def __getitem__(self, idx: int) -> Tuple[torch.Tensor, torch.Tensor]:
        raw_wav, label = self.samples[idx]
        wav = pad_or_crop(raw_wav, NUM_SAMPLES, random_crop=self.augment)
        if self.augment:
            wav = self._augment_waveform(wav, label)
        return torch.from_numpy(wav), torch.tensor(label, dtype=torch.long)


class ConvBlock(nn.Module):
    def __init__(self, in_ch: int, out_ch: int, pool: Tuple[int, int] = (2, 2), dropout: float = 0.12) -> None:
        super().__init__()
        self.block = nn.Sequential(
            nn.Conv2d(in_ch, out_ch, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.ReLU(inplace=True),
            nn.Conv2d(out_ch, out_ch, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.ReLU(inplace=True),
            nn.MaxPool2d(kernel_size=pool),
            nn.Dropout2d(p=dropout),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.block(x)


class BabyCryClassifier(nn.Module):
    """
    End-to-End Waveform-to-Emotion Classifier.
    Preserves 4 frequency sub-bands with temporal Mean+Max statistics pooling so
    pitch height (belly pain vs sleepy) and burst cadence (burping vs hungry) remain separable.
    """

    def __init__(self, num_classes: int = len(CLASS_NAMES)) -> None:
        super().__init__()
        self.mel_spec = torchaudio.transforms.MelSpectrogram(
            sample_rate=SAMPLE_RATE,
            n_fft=1024,
            hop_length=256,
            n_mels=64,
            f_min=50.0,
            f_max=7600.0,
            power=2.0,
        )
        self.amplitude_to_db = torchaudio.transforms.AmplitudeToDB(stype="power", top_db=80.0)
        self.spec_augment = nn.Sequential(
            torchaudio.transforms.FrequencyMasking(freq_mask_param=10),
            torchaudio.transforms.TimeMasking(time_mask_param=24),
        )

        n_fft = 1024
        n_freqs = n_fft // 2 + 1
        k = torch.arange(n_freqs, dtype=torch.float32).unsqueeze(1)
        n = torch.arange(n_fft, dtype=torch.float32).unsqueeze(0)
        angles = -2.0 * math.pi * k * n / n_fft
        win = self.mel_spec.spectrogram.window.unsqueeze(0)
        self.register_buffer("stft_cos_kernel", (torch.cos(angles) * win).unsqueeze(1))
        self.register_buffer("stft_sin_kernel", (torch.sin(angles) * win).unsqueeze(1))
        self.register_buffer("temperature", torch.ones(1, dtype=torch.float32))

        self.features = nn.Sequential(
            ConvBlock(1, 24, pool=(2, 2), dropout=0.08),
            ConvBlock(24, 48, pool=(2, 2), dropout=0.10),
            ConvBlock(48, 96, pool=(2, 2), dropout=0.15),
            ConvBlock(96, 128, pool=(2, 2), dropout=0.15),
        )
        # 4 frequency bands x 128 channels x 2 (mean + max over time) = 1024 features
        self.classifier = nn.Sequential(
            nn.Linear(128 * 4 * 2, 128),
            nn.ReLU(inplace=True),
            nn.Dropout(p=0.30),
            nn.Linear(128, num_classes),
        )

    def _compute_mel_onnx_safe(self, waveform: torch.Tensor) -> torch.Tensor:
        pad = 1024 // 2
        wav_pad = F.pad(waveform.unsqueeze(1), (pad, pad), mode="reflect")
        real = F.conv1d(wav_pad, self.stft_cos_kernel, stride=256)
        imag = F.conv1d(wav_pad, self.stft_sin_kernel, stride=256)
        power_spec = real * real + imag * imag
        return torch.matmul(self.mel_spec.mel_scale.fb.t(), power_spec)

    def forward(self, waveform: torch.Tensor) -> torch.Tensor:
        if torch.onnx.is_in_onnx_export():
            mel = self._compute_mel_onnx_safe(waveform)
        else:
            mel = self.mel_spec(waveform)
        mel_db = self.amplitude_to_db(mel)

        mean = mel_db.mean(dim=(-2, -1), keepdim=True)
        std = mel_db.std(dim=(-2, -1), keepdim=True) + 1e-5
        norm_mel = (mel_db - mean) / std

        if self.training and not torch.onnx.is_in_onnx_export():
            norm_mel = self.spec_augment(norm_mel)

        x = norm_mel.unsqueeze(1)  # [B, 1, 64, T]
        x = self.features(x)  # [B, 128, 4, T']
        mean_t = x.mean(dim=-1)  # [B, 128, 4]
        max_t = x.amax(dim=-1)  # [B, 128, 4]
        pooled = torch.cat([mean_t, max_t], dim=1)  # [B, 256, 4]
        flat = pooled.reshape(pooled.size(0), -1)  # [B, 1024]
        logits = self.classifier(flat)  # [B, 6]
        return logits / self.temperature


def load_directory_into_samples(
    root_dir: Path,
    samples: List[Tuple[np.ndarray, int]],
    seen_hashes: set,
    skip_folders: Optional[set] = None,
) -> int:
    supported_exts = {".wav", ".ogg", ".mp3", ".flac", ".m4a"}
    ambient_added = 0
    for sub in sorted(root_dir.iterdir()):
        if not sub.is_dir():
            continue
        folder_key = sub.name.lower().strip()
        if skip_folders and folder_key in skip_folders:
            continue
        if folder_key not in FOLDER_TO_CLASS_INDEX:
            print(f"[WARN] Skipping unknown folder in {root_dir.name}: {sub.name}")
            continue
        label = FOLDER_TO_CLASS_INDEX[folder_key]
        files = [p for p in sub.rglob("*") if p.is_file() and p.suffix.lower() in supported_exts]
        added_here = 0
        dups_here = 0
        for fpath in files:
            try:
                wav = load_audio_16k_mono(fpath)
                fp = waveform_fingerprint(wav)
                if fp in seen_hashes:
                    dups_here += 1
                    continue
                seen_hashes.add(fp)
                samples.append((wav, label))
                added_here += 1
                if label == 5:
                    ambient_added += 1
            except Exception as exc:
                print(f"[WARN] Failed to load {fpath}: {exc}")
        print(
            f"[{root_dir.name}] '{sub.name}' -> {CLASS_NAMES[label]}: "
            f"+{added_here} unique ({dups_here} duplicates skipped)"
        )
    return ambient_added


def load_esc50_negatives(
    esc50_dir: Path,
    samples: List[Tuple[np.ndarray, int]],
    seen_hashes: set,
    max_clips: int = 240,
) -> int:
    meta_csv = esc50_dir / "meta" / "esc50.csv"
    audio_dir = esc50_dir / "audio"
    if not meta_csv.exists() or not audio_dir.exists():
        print(f"[WARN] ESC-50 meta/audio missing in {esc50_dir}, skipping.")
        return 0

    candidates: List[Path] = []
    with open(meta_csv, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            # Exclude crying_baby so non-cry negative class stays pure
            if row.get("category") == "crying_baby":
                continue
            fname = row.get("filename")
            if fname:
                p = audio_dir / fname
                if p.exists():
                    candidates.append(p)

    random.shuffle(candidates)
    added = 0
    for p in candidates[:max_clips]:
        try:
            wav = load_audio_16k_mono(p)
            fp = waveform_fingerprint(wav)
            if fp in seen_hashes:
                continue
            seen_hashes.add(fp)
            samples.append((wav, 5))
            added += 1
        except Exception:
            continue
    print(f"[ESC-50] Added {added} real environmental negative clips -> Calm / Ambient")
    return added


def fit_temperature_scaling(
    model: BabyCryClassifier,
    val_loader: DataLoader,
    device: torch.device,
) -> float:
    model.eval()
    all_logits, all_targets = [], []
    with torch.no_grad():
        model.temperature.fill_(1.0)
        for wavs, targets in val_loader:
            all_logits.append(model(wavs.to(device)).cpu())
            all_targets.append(targets)
    if not all_logits:
        return 1.0

    logits_cat = torch.cat(all_logits, dim=0)
    targets_cat = torch.cat(all_targets, dim=0)
    best_t, best_nll = 1.0, float("inf")
    for t in np.linspace(0.6, 3.5, 59):
        nll = F.cross_entropy(logits_cat / float(t), targets_cat).item()
        if nll < best_nll:
            best_nll, best_t = nll, float(t)

    with torch.no_grad():
        model.temperature.fill_(best_t)
    print(f"Calibrated temperature scaling: T = {best_t:.2f} (Val NLL = {best_nll:.4f})")
    return best_t


def export_onnx_model(model: nn.Module, output_path: Path) -> None:
    model.eval()
    model_cpu = model.to("cpu")
    dummy_input = torch.randn(1, NUM_SAMPLES, dtype=torch.float32)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    export_kwargs = dict(
        export_params=True,
        opset_version=17,
        do_constant_folding=True,
        input_names=["audio_waveform"],
        output_names=["emotion_logits"],
        dynamic_axes={
            "audio_waveform": {0: "batch_size"},
            "emotion_logits": {0: "batch_size"},
        },
    )
    if "dynamo" in torch.onnx.export.__code__.co_varnames:
        export_kwargs["dynamo"] = False
    if "external_data" in torch.onnx.export.__code__.co_varnames:
        export_kwargs["external_data"] = False

    torch.onnx.export(model_cpu, dummy_input, str(output_path), **export_kwargs)
    print(f"Exported ONNX model to: {output_path.resolve()}")


def train(args: argparse.Namespace) -> None:
    from sklearn.metrics import classification_report, f1_score
    from sklearn.model_selection import StratifiedShuffleSplit

    set_seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() and not args.cpu else "cpu")
    print(f"Using training device: {device}")

    samples: List[Tuple[np.ndarray, int]] = []
    seen_hashes: set = set()
    ambient_count = 0

    for raw_dir in [args.data_dir, *(args.extra_dirs or [])]:
        d = Path(raw_dir)
        if not d.exists():
            print(f"[WARN] Dataset directory not found, skipping: {d}")
            continue
        ambient_count += load_directory_into_samples(
            d, samples, seen_hashes, skip_folders={"hug"}
        )

    if args.esc50_dir:
        ambient_count += load_esc50_negatives(
            Path(args.esc50_dir), samples, seen_hashes, max_clips=args.esc50_max
        )

    if ambient_count < 30:
        needed = max(args.ambient_samples - ambient_count, 0)
        print(f"Generating {needed} synthetic ambient negatives...")
        for _ in range(needed):
            samples.append((generate_synthetic_ambient(NUM_SAMPLES), 5))

    if len(samples) < 24:
        raise RuntimeError(f"Not enough audio samples loaded ({len(samples)} total).")

    labels = np.array([lbl for _, lbl in samples])
    splitter = StratifiedShuffleSplit(n_splits=1, test_size=args.val_split, random_state=args.seed)
    train_idx, val_idx = next(splitter.split(np.zeros(len(labels)), labels))

    train_samples = [samples[i] for i in train_idx]
    val_samples = [samples[i] for i in val_idx]

    train_labels = np.array([lbl for _, lbl in train_samples])
    counts = np.bincount(train_labels, minlength=len(CLASS_NAMES)).astype(np.float32)
    counts = np.maximum(counts, 1.0)

    # Strong class balancing (pow=0.90) so minority cry classes (burping/belly_pain/tired)
    # get genuine gradient signal alongside majority hungry & ambient classes.
    inv_freq = len(train_labels) / (len(CLASS_NAMES) * counts)
    sample_weights = np.array([inv_freq[lbl] ** 0.90 for lbl in train_labels], dtype=np.float64)
    sampler = WeightedRandomSampler(
        weights=torch.from_numpy(sample_weights),
        num_samples=max(len(train_samples), 960),
        replacement=True,
    )

    print("Unique train class counts:", dict(zip(CLASS_NAMES, counts.astype(int).tolist())))

    train_ds = BabyCryDataset(train_samples, augment=True)
    val_ds = BabyCryDataset(val_samples, augment=False)

    train_loader = DataLoader(train_ds, batch_size=args.batch_size, sampler=sampler, num_workers=0)
    val_loader = DataLoader(val_ds, batch_size=args.batch_size, shuffle=False, num_workers=0)

    model = BabyCryClassifier(num_classes=len(CLASS_NAMES)).to(device)
    criterion = nn.CrossEntropyLoss(label_smoothing=0.05)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=2e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=args.epochs)

    best_score = -1.0
    best_state = None

    for epoch in range(1, args.epochs + 1):
        model.train()
        train_loss, seen = 0.0, 0
        for wavs, targets in train_loader:
            wavs, targets = wavs.to(device), targets.to(device)
            optimizer.zero_grad()
            logits = model(wavs)
            loss = criterion(logits, targets)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=3.0)
            optimizer.step()
            train_loss += loss.item() * wavs.size(0)
            seen += wavs.size(0)
        scheduler.step()

        model.eval()
        val_loss = 0.0
        all_preds, all_targets = [], []
        with torch.no_grad():
            for wavs, targets in val_loader:
                wavs, targets = wavs.to(device), targets.to(device)
                logits = model(wavs)
                loss = criterion(logits, targets)
                val_loss += loss.item() * wavs.size(0)
                all_preds.extend(logits.argmax(dim=1).cpu().tolist())
                all_targets.extend(targets.cpu().tolist())

        avg_train_loss = train_loss / max(seen, 1)
        avg_val_loss = val_loss / max(len(val_ds), 1)
        acc = float(np.mean(np.array(all_preds) == np.array(all_targets)))
        macro_f1 = float(f1_score(all_targets, all_preds, average="macro", zero_division=0))
        score = 0.65 * macro_f1 + 0.35 * acc

        print(
            f"Epoch {epoch:02d}/{args.epochs} | "
            f"Train Loss: {avg_train_loss:.4f} | Val Loss: {avg_val_loss:.4f} | "
            f"Val Acc: {acc * 100:.1f}% | Macro F1: {macro_f1 * 100:.1f}%"
        )

        if score >= best_score:
            best_score = score
            best_state = {k: v.cpu().clone() for k, v in model.state_dict().items()}

    if best_state is not None:
        model.load_state_dict(best_state)

    fit_temperature_scaling(model, val_loader, device)

    model.eval()
    final_preds, final_targets = [], []
    with torch.no_grad():
        for wavs, targets in val_loader:
            logits = model(wavs.to(device))
            final_preds.extend(logits.argmax(dim=1).cpu().tolist())
            final_targets.extend(targets.tolist())

    present_labels = sorted(set(final_targets))
    print("\nValidation Classification Report:")
    print(
        classification_report(
            final_targets,
            final_preds,
            labels=present_labels,
            target_names=[CLASS_NAMES[i] for i in present_labels],
            zero_division=0,
        )
    )

    output_onnx = Path(args.output)
    export_onnx_model(model, output_onnx)

    if args.checkpoint:
        ckpt_path = Path(args.checkpoint)
        ckpt_path.parent.mkdir(parents=True, exist_ok=True)
        torch.save(model.state_dict(), ckpt_path)
        print(f"Saved PyTorch weights to: {ckpt_path.resolve()}")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train and export BabyCry AI ONNX classifier.")
    parser.add_argument("--data-dir", type=str, required=True, help="Primary dataset folder.")
    parser.add_argument("--extra-dirs", type=str, nargs="*", default=[], help="Additional labeled dataset folders.")
    parser.add_argument("--esc50-dir", type=str, default="", help="Optional ESC-50 folder for non-cry negatives.")
    parser.add_argument("--esc50-max", type=int, default=240, help="Max ESC-50 environmental clips to include.")
    parser.add_argument(
        "--output",
        type=str,
        default="../public/models/baby_cry_classifier.onnx",
        help="Destination ONNX model path.",
    )
    parser.add_argument("--checkpoint", type=str, default="checkpoints/baby_cry_best.pt", help="Optional .pt path.")
    parser.add_argument("--epochs", type=int, default=25)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--lr", type=float, default=8e-4)
    parser.add_argument("--val-split", type=float, default=0.2)
    parser.add_argument("--ambient-samples", type=int, default=90)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--cpu", action="store_true", help="Force CPU training even if CUDA is available.")
    return parser.parse_args()


if __name__ == "__main__":
    train(parse_args())
