"""Bind cut-in animation and activation switches to the original JP glTF nodes."""
import argparse
import csv
import json
import struct
from pathlib import Path

import numpy as np
from build_ex_lighting import Compiler, Sources, children, container_timeline, lighting, rig_candidates, rig_rank
from build_ex_particle_layers import publish_bytes


def paths_in_model(file):
    with file.open("rb") as stream:
        stream.seek(12)
        size, tag = struct.unpack("<II", stream.read(8))
        if tag != 0x4E4F534A:
            raise ValueError(file)
        data = json.loads(stream.read(size))
    paths = {}
    def visit(index, prefix):
        node = data["nodes"][index]
        path = (*prefix, node.get("name", ""))
        paths[path] = index if path not in paths else None
        for child in node.get("children", []):
            visit(child, path)
    for index in data["scenes"][data.get("scene", 0)]["nodes"]:
        visit(index, ())
    return paths


def build(args):
    source = Sources(args.bundles)
    compiler = Compiler(source, args.work)
    controllers = json.loads(args.tracks.read_bytes())
    with args.index.open(encoding="utf-8-sig") as file:
        rows = {r[0]: r for r in csv.reader(file, delimiter="\t")}
    result = json.loads(args.output.read_bytes()) if args.ids and args.output.is_file() else {}
    shadow_file = getattr(args, "shadow_defaults", None)
    shadows = json.loads(shadow_file.read_bytes()) if shadow_file and args.ids and shadow_file.exists() else {}
    for student in json.loads(args.roster.read_bytes()):
        actor = student["id"]
        if args.ids and actor not in args.ids:
            continue
        rigs = rig_candidates(source, rows[actor], student)
        model = paths_in_model(args.models / (actor + ".glb"))
        rig = next(path[0] for path in model if len(path) == 1)
        if shadow_file and rigs:
            shot = next((track for phase, track in zip(student["cutins"], controllers[actor], strict=True)
                         if phase.get("shot") and track["uri"]), None)
            if shot:
                timeline = container_timeline(source, shot)
                ids = {o.path_id for ptr in timeline.read_typetree()["m_Tracks"]
                       for o, _ in children(source, source.get(timeline.assets_file, ptr))}
                file = max(rigs, key=lambda r: rig_rank(r, ids))[5]
                disabled = []
                for renderer in file.objects.values():
                    if renderer.type.name not in ("MeshRenderer", "SkinnedMeshRenderer"):
                        continue
                    data = renderer.read_typetree()
                    if data["m_CastShadows"]:
                        continue
                    go = source.get(file, data["m_GameObject"])
                    node = model.get(source.object_path(file.name.lower(), go.path_id))
                    if node is not None:
                        disabled.append(node)
                shadows.pop(rig, None)
                if disabled:
                    shadows[rig] = sorted(set(disabled))
        for phase, track in zip(student["cutins"], controllers[actor], strict=True):
            if not phase.get("shot") or not track["uri"]:
                continue
            shot = phase["shot"]["id"]
            channels, morphs = [], []
            lighting(source, phase, track, rigs, compiler, actor_switches=channels, actor_morphs=morphs)
            records = []
            for path, kind, visible in channels:
                node = model.get(path)
                if node is None:
                    print("unresolved", shot, kind, "/".join(path), flush=True)
                    continue
                starts = np.flatnonzero(visible & ~np.r_[False, visible[:-1]])
                stops = np.flatnonzero(visible & ~np.r_[visible[1:], False]) + 1
                records.append([node, kind, [[int(a), int(b)] for a,b in zip(starts,stops)]])
            result.pop(shot, None)
            morph_tracks = [[model[path], name, keys] for path, name, keys in morphs if model.get(path) is not None]
            if records or morph_tracks:
                result[shot] = {"actor": actor, "rig": rig, "tracks": records}
                if morph_tracks:
                    result[shot]["morphs"] = morph_tracks
                print(shot, len(records), flush=True)
    if shadow_file:
        publish_bytes(shadow_file, (json.dumps(shadows, sort_keys=True, separators=(",", ":")) + "\n").encode())
    publish_bytes(args.output, (json.dumps(result, separators=(",", ":"), sort_keys=True) + "\n").encode())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("bundles", "roster", "index", "tracks", "models", "work", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("ids", nargs="*")
    parser.add_argument("--shadow-defaults", type=Path)
    build(parser.parse_args())
