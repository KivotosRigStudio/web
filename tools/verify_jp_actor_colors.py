"""Check the exact color stream used by the Japanese character shaders in every delivered GLB."""
import argparse
import csv
import hashlib
import json
import struct

import numpy as np


def inspect(filename, expected):
    raw = filename.read_bytes()
    if hashlib.sha256(raw).hexdigest()[:12] != expected:
        raise ValueError(f"Actor index does not match {filename}")
    size, = struct.unpack_from("<I", raw, 12)
    doc = json.loads(raw[20:20 + size])
    streams = {p["attributes"]["COLOR_0"] for m in doc["meshes"] for p in m["primitives"] if "COLOR_0" in p["attributes"]}
    values, low, high = 0, 1., 0.
    for index in sorted(streams):
        acc = doc["accessors"][index]
        if acc["type"] != "VEC4" or acc["componentType"] != 5126:
            raise ValueError(f"Unexpected native character color stream in {filename}")
        view = doc["bufferViews"][acc["bufferView"]]
        offset = 28 + size + view.get("byteOffset", 0) + acc.get("byteOffset", 0)
        arr = np.ndarray((acc["count"], 4), "<f4", raw, offset, (view.get("byteStride", 16), 4))
        if not np.isfinite(arr).all() or np.any(arr < 0) or np.any(arr > 1):
            raise ValueError(f"Invalid normalized color in {filename}, accessor {index}")
        values += len(arr)
        low, high = min(low, float(arr.min())), max(high, float(arr.max()))
    return [filename.stem, expected, len(streams), values, low if streams else "", high if streams else ""]


if __name__ == "__main__":
    from pathlib import Path
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("models", "index", "report"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    rows = [inspect(args.models / (i + ".glb"), digest) for i, digest in json.loads(args.index.read_bytes()).items()]
    with args.report.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream, delimiter="\t")
        writer.writerow(["日服ID", "模型SHA256前12位", "颜色流", "RGBA顶点", "最小值", "最大值"])
        writer.writerows(rows)
    print(len(rows), "actors,", sum(r[2] for r in rows), "streams,", sum(r[3] for r in rows), "RGBA vertices")
