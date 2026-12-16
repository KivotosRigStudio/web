"""Recover the layer seen by each cut-in lens for particles belonging to the performer."""
import argparse
import csv
import json
from pathlib import Path

from build_ex_lighting import children, container_timeline, rig_candidates, rig_rank
from jp_ex_sources import Sources, asset


def camera_mask(src, student, track, rigs):
    timeline = container_timeline(src, track)
    track_ids = {o.path_id for p in timeline.read_typetree()["m_Tracks"]
                 for o, _ in children(src, src.get(timeline.assets_file, p))}
    ranked = [(rig_rank(r, track_ids), r) for r in rigs]
    best = max((rank for rank, _ in ranked), default=None)
    masks = set()
    for rank, rig in ranked:
        if rank == best:
            camera = src.get(rig[5], rig[2]["TimelineCamera"])
            if camera:
                masks.add(camera.read_typetree()["m_CullingMask"]["m_Bits"])
    if not masks:
        # A few TimelineEnvironments leave their camera PPtr empty. Read the
        # actual Camera inside that character's EX rig and require agreement.
        model = student["dev"].lower()
        for path in src.directory.glob(f"character-{model}-_mxload-prefabs-*"):
            f = asset(path)
            for o in f.objects.values():
                if o.type.name != "Camera":
                    continue
                camera = o.read_typetree()
                obj = src.get(f, camera["m_GameObject"])
                parts = src.object_path(f.name.lower(), obj.path_id)
                if parts[0].lower() == model and any(p.lower() == "ex_root" for p in parts):
                    masks.add(camera["m_CullingMask"]["m_Bits"])
    if len(masks) != 1:
        raise ValueError(f"{track['uri']}: ambiguous camera masks {masks}")
    return masks.pop()


def emitter_layers(src, work):
    actors = {}
    for entry in json.loads((work / "actors.json").read_bytes()):
        actor = entry["actor"]
        config = json.loads((work / actor / "actor.json").read_bytes())
        root = Path(config["prefab"]).stem
        expected = set(config["emitters"])
        layers = {}
        f = asset(src.directory / Path(config["owner"]).name)
        for o in f.objects.values():
            if o.type.name != "ParticleSystemRenderer":
                continue
            obj = src.get(f, o.read_typetree()["m_GameObject"])
            p = src.object_path(f.name.lower(), obj.path_id)
            if p[:2] != (root, "HaloRoot"):
                continue
            name = "/".join(p[2:])
            if name in expected:
                layers[name] = obj.read_typetree()["m_Layer"]
        if set(layers) != expected:
            raise ValueError(f"Incomplete halo emitter layers for {actor}")
        actors[actor] = layers
    return actors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ["bundles", "roster", "index", "tracks", "halo_work", "output"]:
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    src = Sources(args.bundles)
    with args.index.open(encoding="utf-8-sig") as f:
        rows = {r[0]: r for r in csv.reader(f, delimiter="\t")}
    tracks = json.loads(args.tracks.read_bytes())
    masks = {}
    for student in json.loads(args.roster.read_bytes()):
        sid = student["id"]
        rigs = rig_candidates(src, rows[sid], student)
        for phase, track in zip(student["cutins"], tracks[sid], strict=True):
            if "shot" in phase:
                masks[phase["shot"]["id"]] = camera_mask(src, student, track, rigs)
    data = {"cameras": masks, "actors": emitter_layers(src, args.halo_work)}
    args.output.write_text(json.dumps(data, sort_keys=True, separators=(",", ":")) + "\n")
    print(len(masks), "camera masks,", sum(map(len, data["actors"].values())), "actor particle layers")


if __name__ == "__main__":
    main()
