"""Pack original Timeline performer poses for retargeting an embedded character."""

import argparse
import hashlib
import json
import struct
from itertools import groupby
from pathlib import Path

import numpy as np
from pack_native_ex import Capture, publish_bytes


def pack(capture_file, shot, role, destination, manifest, surface=None):
    capture = Capture(capture_file)
    actors = {}
    for frame in range(capture.frame_count):
        for _ in range(capture.i()):
            path = capture.text()
            bones = {}
            for _ in range(capture.i()):
                name = capture.text()
                pose = struct.unpack("<10f", capture.reader.read(40))
                bones.setdefault(name, pose)
            actors.setdefault(path, []).append((frame, bones))
    if not actors or capture.reader.read(1):
        raise ValueError(f"Invalid performer data in {capture_file}")
    binary = bytearray()
    spans = []
    for path, samples in actors.items():
        for _, segment in groupby(enumerate(samples), lambda item: item[1][0] - item[0]):
            segment = [s for _, s in segment]
            bones = segment[0][1].keys()
            if any(frame.keys() != bones for _, frame in segment):
                raise ValueError(f"Performer skeleton changed during {path}")
            tracks = []
            for bone in ["bone_root", *bones]:
                values = (np.array([[0, 0, 0, 0, 0, 0, 1, 1, 1, 1]], dtype="f")
                          if bone == "bone_root" else np.array([poses[bone] for _, poses in segment], dtype="f"))
                values[:, [0, 4, 5]] *= -1  # Mirror the Unity X axis for studio space.
                for i in range(1, len(values)):
                    if values[i, 3:7] @ values[i - 1, 3:7] < 0:
                        values[i, 3:7] *= -1
                for prop, lane in (("position", values[:, :3]), ("quaternion", values[:, 3:7]), ("scale", values[:, 7:])):
                    if np.max(abs(lane - lane[:1])) < 2e-6:
                        lane = lane[:1]
                    tracks.append([bone.replace(" ", "_") + "." + prop, len(binary) // 4, len(lane)])
                    binary.extend(lane.astype("<f4").tobytes())
            spans.append(dict(first=segment[0][0], end=segment[-1][0] + 1, path=path, tracks=tracks))
    def store(buf, suffix):
        name = f"{shot}-cast-{hashlib.sha256(buf).hexdigest()[:12]}.{suffix}"
        publish_bytes(destination / name, bytes(buf), immutable=True)
        return name
    data = dict(fps=capture.fps, frames=capture.frame_count, file=store(binary, "bin"), role=role, actors=spans)
    if surface:
        data["surface"] = surface
    metadata = store(json.dumps(data, separators=(",", ":")).encode(), "json")
    index = json.loads(manifest.read_bytes()) if manifest.exists() else {}
    index[shot] = metadata
    manifest.write_text(json.dumps(index, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("shot")
    parser.add_argument("role", choices=("primary", "copy"))
    parser.add_argument("destination", type=Path)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--surface", help="Original effect material drawn over the separate performer.")
    args = parser.parse_args()
    pack(args.capture, args.shot, args.role, args.destination, args.manifest, args.surface)
