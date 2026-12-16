"""Import selected 120 Hz PlayableDirector camera captures into the JP player.

The input is a directory of little-endian float32 files named <shot>.bin.
Each frame contains a web-coordinate translation, quaternion, vertical field
of view, and the two clip planes. Shot IDs must be chosen explicitly.
"""

import argparse
import json
import math
import os
from pathlib import Path
import struct
import tempfile


ROOT = Path(__file__).resolve().parents[1]
NATIVE = struct.Struct("<10f")
STATIC = struct.Struct("<8f")


def import_track(source, shot):
    data = source.read_bytes()
    count = round(shot["duration"] * shot["fps"]) + 1
    if len(data) != NATIVE.size * count:
        raise ValueError(f"{source.name}: expected {count} native camera frames")
    rows = list(NATIVE.iter_unpack(data))
    for idx, row in enumerate(rows):
        if not (
            all(math.isfinite(x) for x in row)
            and abs(math.hypot(*row[3:7]) - 1) < .001
            and 0 < row[7] < 180
            and 0 < row[8] < row[9]
        ):
            raise ValueError(f"{source.name}: invalid camera at frame {idx}")
    if all((row[8], row[9]) == (shot["near"], shot["far"]) for row in rows):
        return b"".join(STATIC.pack(*row[:8]) for row in rows), 8
    return data, 10


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        name = tmp.name
        try:
            tmp.write(data)
            tmp.flush()
            os.fchmod(tmp.fileno(), path.stat().st_mode & 0o777)
        except BaseException:
            os.unlink(name)
            raise
    try:
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("shots", nargs="+")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    root = args.root
    jp_path = root / "src/data/jpEx.json"
    studio_path = root / "src/data/exCamera.json"
    jp = json.loads(jp_path.read_bytes())
    studio = json.loads(studio_path.read_bytes())
    records = [(cut["shot"], jp_path) for actor in jp for cut in actor["cutins"] if cut.get("shot")]
    records.extend((shot, studio_path) for clips in studio.values() for shot in clips.values())
    manifests = {jp_path: jp, studio_path: studio}
    changed = set()
    outputs = {}
    for shot_id in dict.fromkeys(args.shots):
        matching = [(shot, path) for shot, path in records if shot["id"] == shot_id]
        if not matching:
            parser.error(f"unknown shot {shot_id}")
        filename = shot_id + ".bin"
        data, stride = import_track(args.source / filename, matching[0][0])
        for shot, path in matching:
            if shot["duration"] != matching[0][0]["duration"] or shot["fps"] != matching[0][0]["fps"]:
                raise ValueError(f"Conflicting camera timing in the two catalogs: {shot_id}")
            if stride == 8 and (shot["near"], shot["far"]) != (matching[0][0]["near"], matching[0][0]["far"]):
                raise ValueError(f"Conflicting static clip planes in the two catalogs: {shot_id}")
            if shot.get("stride", 8) != stride:
                if stride == 10:
                    shot["stride"] = 10
                else:
                    shot.pop("stride", None)
                changed.add(path)
        outputs[root / "public/ex-camera" / filename] = data
    for path in changed:
        outputs[path] = (json.dumps(manifests[path], ensure_ascii=False, indent=1) + "\n").encode()
    for path, data in outputs.items():
        if path.read_bytes() != data:
            atomic_write(path, data)
            print(path)


if __name__ == "__main__":
    main()
