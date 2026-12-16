"""Build camera cut interpolation hints from independent 960 Hz and 3840 Hz Director captures.

Both directories contain little-endian float32 [position, quaternion, fov, near, far]
per sample, in the same coordinates as the JP player. A channel is eligible only if
both captures reproduce a one-sided jump and both endpoints match the installed camera.
"""
import argparse
import json
import os
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation


ROOT = Path(__file__).resolve().parents[1]
CAMERAS = Path(os.environ.get("JP_EX_FIXTURE_DIR", ROOT / "public")) / "ex-camera"
# Minimum jump, maximum endpoint error, maximum fitted error (world units or degrees).
CHANNELS = {
    "position": (slice(0, 3), .00025, .0001, .00002),
    "rotation": (slice(3, 7), .01, .014, .001),
    "fov": (slice(7, 8), .002, .01, .0002),
}


def distance(a, b, rotation):
    norm = np.linalg.norm
    if rotation:
        chord = np.minimum(norm(a - b, axis=-1), norm(a + b, axis=-1))
        return np.degrees(4 * np.arcsin(np.minimum(1, chord / 2)))
    return norm(a - b, axis=-1)


def channels(data, indices, rotation):
    values = data[:, indices]
    if rotation:
        return values / np.linalg.norm(values, axis=1, keepdims=True)
    return values


def discontinuities(high, stride, installed, rotation, minimum, match):
    ends = high[::stride][:len(installed)]
    # The player rounds a fractional clip duration to the nearest 120 Hz tick.
    # Its last endpoint can fall beyond the high-rate capture's exact duration.
    if len(ends) < len(installed) - 1:
        raise ValueError("incomplete Director capture")
    installed = installed[:len(ends)]
    frame = np.arange(len(installed) - 1)
    change = distance(ends[:-1], ends[1:], rotation)
    endpoint_error = distance(ends, installed, rotation)
    limit = np.minimum(match, .05 * change)
    frame = frame[(change > minimum) & (endpoint_error[:-1] <= limit) & (endpoint_error[1:] <= limit)]
    path = high[frame[:, None] * stride + np.arange(stride + 1)]
    steps = distance(path[:, 1:], path[:, :-1], rotation)
    transition = steps.argmax(axis=1) + 1
    left = distance(path, path[:, :1], rotation)
    right = distance(path, path[:, -1:], rotation)
    drift = np.where(np.arange(stride + 1) < transition[:, None], left, right).max(axis=1)
    jump = steps[np.arange(len(frame)), transition - 1]
    # Dense sampling includes more of the continuous motion immediately before the jump.
    max_drift = .0175 if stride == 8 else .025
    accept = (jump > (1 - max_drift) * change[frame]) & (drift < max_drift * change[frame])
    return {int(i): int(cut) for i, cut in zip(frame[accept], transition[accept]) if cut in (1, stride)}


def fitted_keys(path, ticks, rotation, tolerance):
    """Retain real native samples until the interpolated path fits every high-rate sample."""
    def interior(start, end):
        if end - start < 2:
            return []
        t = np.arange(1, end - start) / (end - start)
        start_value, end_value = path[start], path[end]
        if rotation:
            a, b = Rotation.from_quat([start_value, end_value])
            interp = (a * Rotation.from_rotvec((a.inv() * b).as_rotvec() * t[:, None])).as_quat()
        else:
            interp = start_value + (end_value - start_value) * t[:, None]
        errors = distance(interp, path[start + 1:end], rotation)
        index = int(errors.argmax())
        if errors[index] <= tolerance:
            return []
        middle = start + 1 + index
        return [*interior(start, middle), middle, *interior(middle, end)]

    return [[ticks[k], *path[k].tolist()] for k in [0, *interior(0, len(path) - 1), len(path) - 1]
            if ticks[k] not in (0, 32)]


def build(rough, fine):
    roster = json.loads((ROOT / "src/data/jpEx.json").read_bytes())
    result = {}
    for cutin in (cut for actor in roster for cut in actor["cutins"] if cut.get("shot")):
        shot = cutin["shot"]
        name = shot["id"] + ".bin"
        if not (fine / name).exists():
            continue
        if shot["fps"] != 120:
            raise ValueError(f"unexpected camera frame rate for {name}")
        def read(path, stride):
            return np.fromfile(path, "<f4").astype(np.float64).reshape(-1, stride)
        installed = read(CAMERAS / name, shot.get("stride", 8))
        coarse, dense = read(rough / name, 10), read(fine / name, 10)
        frames = {}
        for key, (indices, minimum, match, tolerance) in CHANNELS.items():
            rotation = key == "rotation"
            lo, mid, hi = [channels(v, indices, rotation) for v in (installed, coarse, dense)]
            first = discontinuities(mid, 8, lo, rotation, minimum, match)
            second = discontinuities(hi, 32, lo, rotation, minimum, match)
            for i, jump in first.items():
                pivot = second.get(i)
                if pivot != (1 if jump == 1 else 32):
                    continue
                side = "right" if pivot == 1 else "left"
                ticks = list(range(1, 33)) if side == "right" else list(range(32))
                path = hi[32 * i + np.array(ticks)].copy()
                base = lo[i + (side == "right")]
                if distance(path, base, rotation).max() <= tolerance:
                    value = side
                else:
                    path[-1 if side == "right" else 0] = base
                    value = {"side": side, "keys": fitted_keys(path, ticks, rotation, tolerance)}
                frames.setdefault(i, {})[key] = value
        if frames:
            result[shot["id"]] = frames
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("captures_960", type=Path)
    parser.add_argument("captures_3840", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "src/data/exCameraCuts.json")
    args = parser.parse_args()
    data = build(args.captures_960, args.captures_3840)
    lines = []
    for shot, frames in sorted(data.items()):
        items = [f'  "{i}": {json.dumps(value, separators=(",", ":"))}' for i, value in sorted(frames.items())]
        lines.append(f' "{shot}": {{\n' + ",\n".join(items) + "\n }")
    args.output.write_text("{\n" + ",\n".join(lines) + "\n}\n")
    print(len(data), "shots,", sum(len(ch) for f in data.values() for ch in f.values()), "channel cuts")


if __name__ == "__main__":
    main()
