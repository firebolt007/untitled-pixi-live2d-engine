#!/usr/bin/env python3
"""Convert layered .pngRemix/.save files offline; no server is required."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
import tempfile

from PIL import Image

from importers.pngtube_remix import import_pngtube_remix_model
from importers.pngtuber_plus import import_pngtuber_plus_save


def compact(value):
    """Discard absent importer fields while keeping meaningful false/zero values."""
    if isinstance(value, dict):
        return {key: compact(item) for key, item in value.items() if item is not None}
    if isinstance(value, list):
        return [compact(item) for item in value]
    return value


def convert(source: Path, destination: Path) -> dict:
    source = source.resolve(strict=True)
    if source.suffix.lower() not in {".pngremix", ".save"}:
        raise ValueError("Expected a layered .pngRemix or PNGTuber Plus .save file")
    if destination.exists() and any(destination.iterdir()):
        raise ValueError("Output directory must be empty; existing files are never overwritten")
    # Importers may produce previews/source copies. Only publish referenced layer assets.
    with tempfile.TemporaryDirectory(prefix="pngtuber-convert-") as temporary:
        work = Path(temporary)
        importer = import_pngtube_remix_model if source.suffix.lower() == ".pngremix" else import_pngtuber_plus_save
        result = importer(work, source, source.stem)
        model = result["model_json"]
        config = model["pngtuber"]
        metadata = json.loads((work / config["layered_metadata"]).read_text(encoding="utf-8"))
        warnings = [
            "Rigid layered rendering only: mesh deformation, Godot editor timelines and clipping are unsupported.",
            "Source keyboard shortcuts and per-layer visibility controls are not bound by this runtime.",
        ]
        if any(layer.get("sprite_type") == "WiggleApp" for layer in metadata["layers"]):
            warnings.append("WiggleApp appendages use a rigid rest pose; segmented bending, gravity, anchors and texture tiling are not simulated.")
        # Never guess emotions from costume order. Require a label or explicit mapping.
        metadata["emotion_mappings"] = {
            key: value for key, value in metadata.get("emotion_mappings", {}).items()
            if not isinstance(value, dict) or value.get("source") != "fallback_state_order"
        }
        metadata.setdefault("runtime_features", {})["mesh_deformation"] = False
        metadata.setdefault("capabilities", {})["mesh_runtime"] = False
        metadata["warnings"] = warnings
        destination.mkdir(parents=True, exist_ok=True)
        (destination / "layers").mkdir(exist_ok=True)
        assets = {}
        for layer in metadata["layers"]:
            image_path = (work / layer["image"]).resolve()
            if not image_path.is_relative_to(work.resolve()):
                raise ValueError("Layer asset escapes conversion directory")
            with Image.open(image_path) as image:
                buffer = io.BytesIO()
                image.save(buffer, format="PNG", optimize=True, compress_level=9)
            data = buffer.getvalue()
            digest = hashlib.sha256(data).hexdigest()
            filename = assets.setdefault(digest, f"layers/{digest[:24]}.png")
            (destination / filename).write_bytes(data)
            layer["image"] = filename
        # Our renderer requires layers and never uses flattened idle/talking images.
        config.pop("idle_image", None)
        config.pop("talking_image", None)
        metadata_name = config["layered_metadata"]
        for name, value in [("model.json", model), (metadata_name, metadata)]:
            (destination / name).write_text(json.dumps(compact(value), ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        report = {
            "source_format": result["source_format"], "layers": len(metadata["layers"]),
            "unique_images": len(assets), "warnings": warnings,
            "bytes": sum(path.stat().st_size for path in destination.rglob("*") if path.is_file()),
        }
        return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(convert(args.source, args.destination), indent=2))
    except (ValueError, OSError) as error:
        parser.exit(1, f"Conversion failed: {error}\n")
