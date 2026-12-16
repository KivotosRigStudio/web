"""Bake compact actor-only GLBs, a cast catalog, and original Director cameras.

The source is an extracted local patch. No runtime requests to a patch server.
See docs/recast-development.md for input paths and the output schema.
"""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
import csv
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sys

import numpy as np
import UnityPy

from build_jp_ex import animation, glb, grid, mouth_events
from recast_rigs import match_rig, model_rigs, prefab_rigs, prepare_rigs, root_name

GROUPS = dict(npcs="npc", characters="character", character="joint",
              prodresources="story", minigame="game", field="field",
              undercover="undercover", iaworldraid="lobby", cafe="cafe")
ACTORS = {
    "ch0258": "Hoshino (Battle)", "hina_original": "Hina",
    "np0206": "NPC Ayame", "np0229": "NPC AyameStory",
    "ch0222": "Nagusa", "ch0161": "Yukari", "ch0225": "Kikyou",
    "ch0336": "Yuzu (Battle)",
}


def group(path):
    return path.name.removeprefix("assets-_mx-").split("-", 1)[0]


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def json_bytes(item):
    return json.dumps(item, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def asset(output, data, suffix):
    digest = hashlib.sha256(data).hexdigest()[:24]
    name = digest[:2] + "/" + digest + suffix
    path = output / name
    path.parent.mkdir(exist_ok=True, parents=True)
    if not path.exists():
        temp = path.with_suffix(".tmp." + str(os.getpid()))
        temp.write_bytes(data)
        temp.replace(path)
    return name


def prepare(args, pool):
    if args.rigs and args.rigs.exists():
        rigs = json.loads(gzip.decompress(args.rigs.read_bytes()))
    else:
        rigs = list(model_rigs(args.models))
        sources = sorted(p for p in args.bundles.glob("*-prefabs-*.bundle") if group(p) in GROUPS)
        for more in pool.map(prefab_rigs, sources, chunksize=8):
            rigs.extend(more)
        if args.rigs:
            args.rigs.write_bytes(gzip.compress(json_bytes(rigs), 1, mtime=0))
    # Discard identical prefab hierarchies, keeping the different GLB labels.
    seen, unique = set(), []
    for r in rigs:
        key = (r["model"], tuple((n["name"], tuple(n.get("children", []))) for n in r["nodes"]))
        if key not in seen:
            seen.add(key)
            unique.append(r)
    if not unique:
        raise ValueError("No model rigs")
    return unique


def inspect_bundle(job):
    path, selected, limited = job
    env = UnityPy.load(path.read_bytes())
    result = []
    for obj in env.objects:
        if obj.type.name != "AnimationClip":
            continue
        name = obj.peek_name()
        category = GROUPS[group(path)]
        if re.search(r"fo(?:r)?mation[_ ](?:pickup|idle)$", name, re.I):
            category = "formation"
        if limited and category in ("cafe", "character") and name not in selected:
            continue
        clip = obj.read()
        muscle = clip.m_MuscleClip
        if not muscle or not clip.m_ClipBindingConstant:
            continue
        paths = sorted({b.path for b in clip.m_ClipBindingConstant.genericBindings if b.typeID == 4})
        if len(paths) < 6:
            continue
        result.append((name, category, obj.path_id, paths, muscle.m_StartTime, muscle.m_StopTime))
    return result


def bake(job):
    path, output, rate, plans = job
    env = UnityPy.load(path.read_bytes())
    objects = {o.path_id: o for o in env.objects if o.type.name == "AnimationClip"}
    baked = []
    for tag, record, nodes, mapping, start in plans:
        obj = objects[tag]
        duration = record["duration"]
        times = grid(duration, rate)
        tracks = animation(obj, times + start, mapping)
        if not tracks:
            raise ValueError(record["name"] + ": no transform tracks")
        encoded = glb(nodes, {record["name"]: (times, tracks)})
        record["file"] = asset(output, gzip.compress(encoded, 3, mtime=0), ".glb.gz")
        events = mouth_events([(obj, dict(m_Start=0, m_Duration=duration,
                                         m_ClipIn=start, m_TimeScale=1))])
        if events:
            record["mouth"] = events
        baked.append(record)
    return baked


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("bundles", type=Path)
    ap.add_argument("models", type=Path)
    ap.add_argument("output", type=Path)
    ap.add_argument("--candidates", type=Path, help="Optional inventory CSV with 动作 and 资源包 columns")
    ap.add_argument("--rigs", type=Path, help="Optional cache for the corresponding patch and models")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--fps", type=int, choices=(30, 60), default=60)
    ap.add_argument("--only", help="Regex on input bundle filename for a partial build")
    args = ap.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    candidates = defaultdict(set)
    if args.candidates:
        with args.candidates.open(encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                candidates[row["资源包"]].add(row["动作"])
    files = [p for p in args.bundles.glob("*-animationclips-*.bundle")
             if group(p) in GROUPS and (not args.only or re.search(args.only, p.name))]
    files.sort(key=lambda p: (group(p) not in ("prodresources", "character"), p.name))
    if not files:
        raise ValueError("No animation bundles")
    jobs = [(p, candidates[p.name], bool(args.candidates)) for p in files]
    records, missed, ids = [], [], set()
    with ProcessPoolExecutor(args.workers) as pool:
        rigs = prepare(args, pool)
        print("Indexing", len(rigs), "rigs and", len(jobs), "bundles", flush=True)
        scanned = pool.map(inspect_bundle, jobs, chunksize=3)
        index = prepare_rigs(rigs)
        lookup = {}
        for rig in rigs:
            if rig["model"]:
                lookup.setdefault(root_name(rig["nodes"]), rig["model"])
        lookup.update(ACTORS)
        cache, tasks = {}, []
        for i, (path, actions) in enumerate(zip(files, scanned)):
            plans = []
            for name, kind, tag, hashes, start, stop in sorted(actions):
                if stop <= start or not np.isfinite([start, stop]).all():
                    continue
                code = path.name.removeprefix("assets-_mx-").split("-")[1]
                tokens = "_" + name.lower() + "_"
                keys = [k for k in lookup if k and "_" + k + "_" in tokens]
                owner = max(keys, key=len, default=code)
                model = lookup.get(owner)
                # Multiple limbs on disjoint skeletons do not count.
                key = (tuple(hashes), owner, model)
                if key not in cache:
                    cache[key] = match_rig(rigs, index, hashes, name, model)
                match = cache[key]
                if not match:
                    if name in candidates[path.name]:
                        missed.append((name, path.name))
                    continue
                nodes, mapping, driver, root = match
                if 0 in hashes:
                    mapping = {0: 0, **mapping}
                identifier = kind + "/" + slug(name)
                if identifier in ids:
                    identifier += "-" + hashlib.sha256((path.name + str(tag)).encode()).hexdigest()[:10]
                ids.add(identifier)
                row = dict(id=identifier, kind=kind, name=name, duration=stop-start,
                           matched=len(mapping), paths=len(hashes), rig=root)
                if driver:
                    row["driver"] = driver
                if model:
                    row["actor"] = model
                if name in candidates[path.name]:
                    row["candidate"] = True
                plans.append((tag, row, nodes, mapping, start))
            if plans:
                tasks.append(pool.submit(bake, (path, args.output, args.fps, plans)))
            if i % 100 == 0:
                print(i, "bundles", len(ids), "matched", flush=True)
        for i, task in enumerate(tasks):
            records.extend(task.result())
            if i % 50 == 0:
                print("baked", len(records), flush=True)
    if not records:
        raise ValueError("No supported animation clips")
    print("Baked", len(records), Counter(r["kind"] for r in records), "missing", len(missed), flush=True)
    if missed:
        print(json.dumps(missed, ensure_ascii=False), file=sys.stderr)
    # The final catalog is assembled only after all required files have been written.
    target = args.output / "actions.json"
    temp = target.with_suffix(".tmp")
    temp.write_bytes(json_bytes(sorted(records, key=lambda r: r["id"])))
    temp.replace(target)


if __name__ == "__main__":
    main()
