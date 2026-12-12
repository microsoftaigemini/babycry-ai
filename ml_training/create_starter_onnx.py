"""
Generate a valid, initialized end-to-end ONNX starter model (`public/models/baby_cry_classifier.onnx`)
so the web app and Android APK run real ONNX inference out-of-the-box before full Donate-a-Cry training.

Usage:
  python ml_training/create_starter_onnx.py
"""

from __future__ import annotations

import argparse
from pathlib import Path

import onnx
import torch

from train_baby_cry import BabyCryClassifier, NUM_SAMPLES, export_onnx_model


def main() -> None:
    parser = argparse.ArgumentParser(description="Create initialized starter baby_cry_classifier.onnx")
    parser.add_argument(
        "--output",
        type=str,
        default=str(Path(__file__).resolve().parent.parent / "public" / "models" / "baby_cry_classifier.onnx"),
        help="Output ONNX file path",
    )
    args = parser.parse_args()

    torch.manual_seed(42)
    model = BabyCryClassifier(num_classes=6)

    # Slightly bias the starter head so low-energy/untrained inputs don't produce extreme logits
    with torch.no_grad():
        for m in model.modules():
            if isinstance(m, torch.nn.Linear):
                torch.nn.init.xavier_uniform_(m.weight, gain=0.5)
                if m.bias is not None:
                    torch.nn.init.zeros_(m.bias)

    output_path = Path(args.output)
    export_onnx_model(model, output_path)

    # Validate exported ONNX graph structure
    onnx_model = onnx.load(str(output_path))
    onnx.checker.check_model(onnx_model)
    print(f"Verified starter ONNX graph (opset {onnx_model.opset_import[0].version}, input [1, {NUM_SAMPLES}]).")


if __name__ == "__main__":
    main()
