"""Publish renderer object-space matrices sampled alongside world-space EX geometry."""

import argparse
import hashlib
import json
from collections import defaultdict
from pathlib import Path


def pack(captures, destination, manifest):
    files = {}
    for source in sorted(captures.glob("*/object-bases.tsv")):
        # Unity skins use the root bone's matrix in the native draw command.
        curves = defaultdict(list)
        for row in source.read_text().splitlines():
            frame, path, _, _, _, basis, _ = row.split("\t")
            values = [round(float(x), 7) for x in basis.split()]
            if len(values) != 16:
                raise ValueError(f"Invalid renderer matrix in {source}, frame {frame}")
            curve = curves[path]
            if curve and int(frame) <= curve[-1][0]:
                raise ValueError(f"Duplicate renderer frame in {source}, {path}")
            if len(curve) >= 2 and values == curve[-1][1:] == curve[-2][1:]:
                curve.pop()
            curve.append([int(frame), *values])
        if curves:
            data = json.dumps(curves, separators=(",", ":"), allow_nan=False).encode()
            shot = source.parent.name
            filename = f"{shot}-{hashlib.sha256(data).hexdigest()[:16]}-object-matrices.json"
            (destination / filename).write_bytes(data)
            files[shot] = filename
    manifest.write_text(json.dumps(files, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("captures", "destination", "manifest"):
        p.add_argument(name, type=Path)
    args = p.parse_args()
    pack(args.captures, args.destination, args.manifest)
