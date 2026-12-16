"""Sample the JP cut-in animation tracks which drive HaloRoot and its FxFollower."""
import argparse
import csv
import json
from pathlib import Path

import numpy as np

from build_ex_lighting import FPS, HASH, container_timeline, indexed_scene_bindings, rig_candidates, rig_rank
from extract_ex_camera import binding_euler_rotation, sample_curves
from jp_ex_sources import Sources


def animation_layers(src, obj):
    track = obj.read_typetree()
    if not track.get("m_Muted"):
        yield obj, track
    elif "m_InfiniteClip" not in track:
        return  # Muted groups suppress their descendants. Muted animation layers do not.
    for ptr in track.get("m_Children", []):
        yield from animation_layers(src, src.get(obj.assets_file, ptr))


def halo_lanes(src, clip):
    data = clip.read_typetree()
    props = {HASH(native): name for native, name in [
        ("m_Enabled", "enabled"), ("FollowRotationPower", "rotationPower"),
        ("FollowPositionPower", "positionPower"), ("TargetRelativePosition.y", "offsetY"),
        ("TargetRelativePosition.x", "offsetX"), ("TargetRelativePosition.z", "offsetZ"),
    ]}
    channels = []
    column = 0
    for binding in data["m_ClipBindingConstant"]["genericBindings"]:
        typ, attr = binding["typeID"], binding["attribute"]
        width = (4 if attr == 2 else 3) if typ == 4 and attr in (1, 2, 3, 4) else 1
        if binding["path"] == HASH("HaloRoot"):
            key = {1: "localPosition", 2: "localRotation", 3: "localScale", 4: "localEuler"}.get(attr) if typ == 4 else None
            if typ == 114:
                script = src.get(clip.assets_file, binding["script"])
                if script and script.peek_name() == "FxFollower":
                    key = props[attr]
            if key:
                channels.append((key, column, width, binding))
        column += width
    return channels, data["m_MuscleClip"], column


def build(src, roster, tracks, index):
    output = {}
    for student in roster:
        ident = student["id"]
        for cut, row in zip(student["cutins"], tracks[ident], strict=True):
            if not cut.get("shot"):
                continue
            timeline = container_timeline(src, row)
            layers = [(o, d) for p in timeline.read_typetree()["m_Tracks"]
                      for o, d in animation_layers(src, src.get(timeline.assets_file, p))]
            lanes = {}
            mounts = None
            for obj, track in layers:
                refs = [(track.get("m_InfiniteClip"), obj.assets_file, track.get("m_InfiniteClipTimeOffset", 0), None)]
                for c in track.get("m_Clips", []):
                    asset = src.get(obj.assets_file, c["m_Asset"])
                    if asset:
                        refs.append((asset.read_typetree().get("m_Clip"), asset.assets_file, c["m_ClipIn"], c))
                for ptr, owner, offset, timed in refs:
                    clip = ptr and src.get(owner, ptr)
                    if not clip or clip.type.name != "AnimationClip":
                        continue
                    channels, muscle, columns = halo_lanes(src, clip)
                    if not channels:
                        continue
                    if mounts is None:
                        rig = max(rig_candidates(src, index[ident], student),
                                  key=lambda r: rig_rank(r, {o.path_id for o, _ in layers}))
                        root, _, _, _, bindings, _, _, _, sets = rig
                        indexed = indexed_scene_bindings(src, timeline, root, sets)
                        mounts = {}
                        for node, meta in layers:
                            bound = set(bindings.get(node.path_id, []))
                            mounts[node.path_id] = (next(iter(bound)) if len(bound) == 1 else indexed.get(node.path_id)) or mounts.get(meta.get("m_Parent", {}).get("m_PathID"))
                    mount = mounts[obj.path_id]
                    if mount and mount != (root[0],):
                        continue
                    times = np.arange(round(cut["duration"] * FPS) + 1) / FPS
                    if timed:
                        # The timed halo override uses Timeline's Hold on both sides.
                        if (timed["m_PreExtrapolationMode"], timed["m_PostExtrapolationMode"]) != (1, 1) or any(
                            timed[k] > 0 for k in ("m_EaseInDuration", "m_EaseOutDuration", "m_BlendInDuration", "m_BlendOutDuration")
                        ):
                            raise ValueError(f"Unsupported halo blend or extrapolation in {row['uri']}")
                        times = np.clip(times - timed["m_Start"], 0, timed["m_Duration"]) * timed["m_TimeScale"]
                    times += offset
                    sampled = sample_curves(muscle["m_Clip"]["data"], np.clip(times, muscle["m_StartTime"], muscle["m_StopTime"]))
                    if sampled.shape[1] != columns:
                        raise ValueError(f"Wrong channel count in {clip.peek_name()}")
                    for key, col, width, binding in channels:
                        values = sampled[:, col:col + width].copy()
                        if key == "localEuler":
                            values = binding_euler_rotation(binding, values).as_quat()
                            key = "localRotation"
                        if key in ("localPosition", "offsetX"):
                            values[:, 0] *= -1
                        if key == "localRotation":
                            values[:, 1:3] *= -1
                        if np.max(np.abs(values - values[:1])) < 1e-7:
                            values = values[:1]
                        if key in lanes:
                            raise ValueError(f"Overlapping {key} tracks on {row['uri']}")
                        lanes[key] = values.round(7).flatten().tolist()
            if lanes:
                output[cut["shot"]["id"]] = lanes
                print(cut["shot"]["id"], sorted(lanes), flush=True)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("bundles", "roster", "tracks", "index", "output"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    with args.index.open(encoding="utf-8-sig") as f:
        index = {r[0]: r for r in csv.reader(f, delimiter="\t")}
    result = build(Sources(args.bundles), json.loads(args.roster.read_bytes()),
                   json.loads(args.tracks.read_bytes()), index)
    args.output.write_text(json.dumps(result, separators=(",", ":"), sort_keys=True) + "\n")
