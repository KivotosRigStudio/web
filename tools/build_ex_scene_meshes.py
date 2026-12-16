"""Rebuild rigid mesh overlays embedded in Japanese cut-in camera rigs."""
import argparse
import csv
import json
from pathlib import Path

from build_ex_lighting import Compiler, FPS, Sources, lighting, rig_candidates, rounded_rows
from build_ex_particle_layers import publish_bytes
from ex_scene_meshes import SceneMeshes


def build(args):
    source = Sources(args.bundles)
    timelines = json.loads(args.tracks.read_bytes())
    roster = json.loads(args.roster.read_bytes())
    with args.index.open(encoding="utf-8-sig") as file:
        rows = {row[0]: row for row in csv.reader(file, delimiter="\t")}
    compiler = Compiler(source, args.output)
    manifest = set(json.loads(args.manifest.read_bytes())) if args.ids and args.manifest.exists() else set()
    for student in roster:
        actor = student["id"]
        if args.ids and actor not in args.ids:
            continue
        rigs = rig_candidates(source, rows[actor], student)
        for phase, track in zip(student["cutins"], timelines[actor], strict=True):
            if not phase.get("shot") or not track["uri"]:
                continue
            shot = phase["shot"]["id"]
            scene = SceneMeshes(compiler, rounded_rows, FPS)
            lighting(source, phase, track, rigs, compiler, scene)
            manifest.discard(shot)
            if scene.pack["layers"]:
                content = json.dumps(scene.pack, separators=(",", ":"), allow_nan=False).encode()
                publish_bytes(args.output / (shot + "-scene.json"), content)
                manifest.add(shot)
    publish_bytes(args.manifest, (json.dumps(sorted(manifest), separators=(",", ":")) + "\n").encode())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("bundles", "roster", "index", "tracks", "output", "manifest"):
        parser.add_argument(name, type=Path)
    parser.add_argument("ids", nargs="*")
    build(parser.parse_args())
