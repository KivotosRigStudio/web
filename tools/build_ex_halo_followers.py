"""Read active JP FxFollower constraints attached to the playable cast's halo roots."""

import argparse
import json
import struct
from pathlib import Path

from jp_ex_sources import Sources, asset


def path_to(src, transform):
    parts = []
    while transform:
        f = transform.assets_file
        node = transform.read_typetree()
        parts.append(src.get(f, node["m_GameObject"]).peek_name())
        transform = src.get(f, node["m_Father"])
    return list(reversed(parts))


def vector(d, scale=(-1, 1, 1)):
    return [v * d[k] for k, v in zip("xyzw", scale)]


def build(bundles, models, output):
    roots = set()
    for path in models.glob("*.glb"):
        with path.open("rb") as stream:
            stream.seek(12)
            size, _ = struct.unpack("<II", stream.read(8))
            root = json.loads(stream.read(size))["nodes"][0]["name"]
            roots.add(root)
    sources = Sources(bundles)
    out = {}
    primary = sorted(bundles.glob("character-*-_mxload-prefabs-*.bundle"))
    other = sorted(set(bundles.glob("*prefabs*.bundle")) - set(primary))
    prologue = sorted(bundles.glob("prolog*.bundle"))
    for path in [*primary, *other, *prologue]:
        if roots == out.keys():
            break
        f = asset(path)
        names = {Path(uri).stem for uri in f.container if uri.lower().endswith(".prefab")}
        matches = (roots & names) - out.keys()
        if not matches:
            continue
        for name in matches:
            out[name] = []
        for o in f.objects.values():
            if o.type.name != "MonoBehaviour":
                continue
            v = o.read_typetree()
            if not v.get("m_Enabled") or not v.get("FollowTarget", {}).get("m_PathID"):
                continue
            script = sources.get(f, v["m_Script"])
            if not script or script.peek_name() != "FxFollower":
                continue
            game_object = sources.get(f, v["m_GameObject"])
            if not game_object or "halo" not in game_object.peek_name().lower():
                continue
            components = game_object.read_typetree()["m_Component"]
            tr = next(x for p in components if (x := sources.get(f, p["component"])).type.name=="Transform")
            node = path_to(sources, tr)
            if node[0] not in matches:
                continue
            target = path_to(sources, sources.get(f, v["FollowTarget"]))
            if target[0] != node[0]:
                raise ValueError(f"external halo follow target: {node}")
            lo = vector(v["ClampMinOffset"])
            hi = vector(v["ClampMaxOffset"])
            out[node[0]].append({
                "node": node[1:], "target": target[1:],
                "position": vector(v["TargetRelativePosition"]),
                "rotation": vector(v["TargetRelativeRotation"], (1,-1,-1,1)),
                "min": [min(x,y) for x,y in zip(lo,hi)],
                "max": [max(x,y) for x,y in zip(lo,hi)],
                "positionPower": v["FollowPositionPower"], "rotationPower":v["FollowRotationPower"],
                "fixY": bool(v["FixYRotation"]), "forward":vector(v["LocalForward"]),
                "initial": vector(v["InitialRotation"],(1,-1,-1,1)),
            })
    if missing := roots-out.keys():
        raise ValueError(f"missing cast prefabs: {sorted(missing)}")
    output.write_text(json.dumps(out,separators=(",",":"),sort_keys=True)+"\n")
    print(len(roots), "cast roots,",sum(map(len,out.values())),"halo followers,",
          sum(not r for r in out.values()),"roots with no authored halo constraint")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for k in ("bundles","models","output"):
        p.add_argument(k,type=Path)
    a=p.parse_args()
    build(a.bundles,a.models,a.output)
