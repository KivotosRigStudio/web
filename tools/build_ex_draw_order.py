"""Publish only transparent draw ties measured by the Unity camera on the original renderers."""
import argparse
import hashlib
import json
from collections import defaultdict
from pathlib import Path


def compile_order(directory, manifest, verification=None):
    config = json.loads((directory / "order-targets.json").read_bytes())
    expected = manifest["chunks"][-1]["end"]
    # A renderer can change materials mid-clip. Keep each of its baked tracks
    # in its own priority bucket, retaining the source pass order for variants.
    candidates = {name for name in config["paths"] if not name.endswith(" / trail")}
    buckets = defaultdict(lambda: defaultdict(list))
    for index, track in enumerate(manifest["tracks"]):
        name = track["name"]
        if name not in candidates:
            continue
        material = manifest["materials"][track["material"]]
        queue = material.get("renderQueue", 3000)
        if queue <= 2500:
            continue
        priority = (queue, track.get("order", 0), track.get("sort", 0))
        buckets[priority][name].append(index)
    groups = []
    slots = defaultdict(list)
    for members in buckets.values():
        if len(members) < 2:
            continue
        group = len(groups)
        groups.append([])
        for name, indices in members.items():
            slots[name].append((group, indices))

    def source_frames(capture):
        order_names = json.loads((capture / "order-targets.json").read_bytes())["paths"]
        lines = (capture / "order-gpu.tsv").read_text().splitlines()
        if len(lines) != expected:
            raise ValueError(f"{capture.name}: expected {expected} frames, found {len(lines)}")
        for frame, line in enumerate(lines):
            label, raw = line.split("\t")
            if int(label) != frame:
                raise ValueError(f"Missing draw-order frame {frame} in {capture}")
            per_group = [[] for _ in groups]
            renderer_counts = [0] * len(groups)
            if raw and raw != "ambiguous":
                for source_index in map(int, raw.split(",")):
                    for group_index, track_indices in slots[order_names[source_index]]:
                        per_group[group_index].extend(track_indices)
                        renderer_counts[group_index] += 1
            yield [members if count >= 2 else []
                   for members, count in zip(per_group, renderer_counts)]

    last = [[] for _ in groups]
    second = source_frames(verification) if verification else None
    for frame, per_group in enumerate(source_frames(directory)):
        # Unity may break exact depth ties differently between editor sessions.
        # Only replay priorities for which both independent GPU captures agreed.
        confirmed = next(second) if second else per_group
        for i, order in enumerate(per_group):
            if order != confirmed[i]:
                order = []
            if order != last[i]:
                groups[i].append([frame, *order])
                last[i] = order
    return [keys for keys in groups if keys]


def publish(captures, output, index_path, verification=None):
    index = {}
    total_groups = total_changes = 0
    for done in sorted(captures.glob("*/order-complete.txt")):
        directory = done.parent
        shot = directory.name
        manifest = json.loads((output / (shot + "-native.json")).read_bytes())
        groups = compile_order(directory, manifest, verification / shot if verification else None)
        if not groups:
            continue
        data = json.dumps(groups, separators=(",", ":")).encode()
        filename = shot + "-order-" + hashlib.sha256(data).hexdigest()[:12] + ".json"
        if not (output / filename).exists():
            (output / filename).write_bytes(data)
        index[shot] = filename
        total_groups += len(groups)
        total_changes += sum(map(len, groups))
    index_path.write_text(json.dumps(index, separators=(",", ":")) + "\n")
    print(len(index), "shots,", total_groups, "priority groups,", total_changes, "order changes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("captures", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("index", type=Path)
    parser.add_argument("--verify-with", type=Path, required=True)
    args = parser.parse_args()
    publish(args.captures, args.output, args.index, args.verify_with)
