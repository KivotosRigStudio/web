"""Prepare a native EX capture from the selected donor's baked body, camera, and Timeline bindings."""

import argparse
import gzip
import json
import struct
from pathlib import Path

import numpy as np
from jp_ex_sources import Sources, asset
from ex_capture_meshes import stage_capture_bundle
from scipy.spatial.transform import Rotation, Slerp


def follow_halo(targets, rotations, follower):
    """Evaluate the source FxFollower on the same 60 Hz clock as the particle simulation."""
    offset = np.asarray(follower["position"])
    lo, hi = np.asarray(follower["min"]), np.asarray(follower["max"])
    tq = (Rotation.from_matrix(rotations) * Rotation.from_quat(follower["rotation"])).as_quat()
    pos, rotation = np.zeros((len(targets), 3)), tq.copy()
    for i, transform in enumerate(targets):
        linear, origin = transform[:3, :3], transform[:3, 3]
        if i == 0:
            local = offset
        else:
            local = np.linalg.solve(linear, pos[i - 1] - origin)
            local = np.clip(local + (offset - local) * np.clip(follower["positionPower"], 0, 1), lo, hi)
            previous = rotation[i - 1]
            dest = tq[i] if np.dot(previous, tq[i]) >= 0 else -tq[i]
            q = previous + (dest - previous) * np.clip(follower["rotationPower"], 0, 1)
            rotation[i] = q / np.linalg.norm(q)
        pos[i] = linear @ local + origin
    return pos, Rotation.from_quat(rotation).as_matrix()


def anchors(student, cut, names, bodies, times):
    blob = gzip.decompress((bodies / student["file"]).read_bytes())
    size = struct.unpack_from("<I", blob, 12)[0]
    doc = json.loads(blob[20 : 20 + size])
    buffer = memoryview(blob)[28 + size :]

    def array(i):
        acc = doc["accessors"][i]
        vw = doc["bufferViews"][acc["bufferView"]]
        width = {"VEC3": 3, "VEC4": 4, "SCALAR": 1}[acc["type"]]
        return np.frombuffer(
            buffer,
            "<f4",
            acc["count"] * width,
            vw.get("byteOffset", 0) + acc.get("byteOffset", 0),
        ).reshape(-1, width)

    ns = doc["nodes"]
    parents = {c: i for i, n in enumerate(ns) for c in n.get("children", [])}
    clip = next(a for a in doc["animations"] if a["name"] == cut["name"])
    curves = {
        (c["target"]["node"], c["target"]["path"]): clip["samplers"][c["sampler"]]
        for c in clip["channels"]
    }
    worlds = {}
    rotations = {}

    def world(i):
        if i in worlds:
            return worlds[i]
        m = np.broadcast_to(np.eye(4), (len(times), 4, 4)).copy()

        def sample(prop):
            ch = curves.get((i, prop))
            if not ch:
                return np.broadcast_to(ns[i][prop], (len(times), len(ns[i][prop])))
            ts = array(ch["input"])[:, 0]
            v = array(ch["output"])
            if len(ts) == 1:
                return np.broadcast_to(v[0], (len(times), v.shape[1]))
            if prop == "rotation":
                return Slerp(ts, Rotation.from_quat(v))(
                    np.clip(times, ts[0], ts[-1])
                ).as_quat()
            return np.stack(
                [np.interp(times, ts, v[:, j]) for j in range(v.shape[1])], axis=-1
            )

        m[:, :3, 3] = sample("translation")
        local_rotation = Rotation.from_quat(sample("rotation")).as_matrix()
        m[:, :3, :3] = local_rotation * sample("scale")[:, None, :]
        worlds[i] = world(parents[i]) @ m if i in parents else m
        rotations[i] = (
            rotations[parents[i]] @ local_rotation if i in parents else local_rotation
        )
        return worlds[i]

    followers = json.loads((Path(__file__).resolve().parents[1] / "src/data/jpExHaloFollowers.json").read_bytes())
    by_path = {tuple(f["node"]): f for f in followers.get(ns[0]["name"], [])}
    result = {}
    for name in sorted(names):
        names = name.split("/")
        match = [i for i, n in enumerate(ns) if n["name"] == names[-1]]
        if len(match) > 1 and len(names) > 1:

            def depth(i, names=names):
                score = 1
                for part in reversed(names[:-1]):
                    if i not in parents or ns[parents[i]]["name"] != part:
                        break
                    i = parents[i]
                    score += 1
                return score

            best = max(map(depth, match))
            match = [i for i in match if depth(i) == best]
        if len(match) != 1:
            continue
        reflect = np.diag([-1, 1, 1, 1])
        m = reflect @ world(match[0]) @ reflect
        scale = np.linalg.norm(m[:, :3, :3], axis=1)
        basis = reflect[:3, :3] @ rotations[match[0]] @ reflect[:3, :3]
        scale *= np.where(np.sum(m[:, :3, :3] * basis, axis=1) < 0, -1, 1)
        node = match[0]
        path = []
        while node in parents:
            path.append(ns[node]["name"])
            node = parents[node]
        follower = by_path.get(tuple(reversed(path)))
        if follower:
            if follower["fixY"] or not np.allclose(times, np.arange(len(times))/60):
                raise ValueError(f"Unsupported halo capture clock or rotation constraint: {name}")
            target = 0
            for segment in follower["target"]:
                target, = [c for c in ns[target].get("children", []) if ns[c]["name"] == segment]
            head = world(target)
            pos, rot = follow_halo(head, rotations[target], follower)
            m[:, :3, 3] = pos @ reflect[:3, :3]
            basis = reflect[:3, :3] @ rot @ reflect[:3, :3]
        q = Rotation.from_matrix(basis).as_quat()
        result[name] = np.column_stack((m[:, :3, 3], q, scale))
    return result


def director_anchors(root, shot, names, rate, samples):
    """Read world-space Unity transforms including the Timeline's override layers."""
    if root is None:
        return {}
    directory = root / shot
    if not directory.exists():
        return {}
    info = json.loads((directory / "director-mounts.json").read_bytes())
    paths = info["mounts"]
    if (info["shot"] != shot or info["fps"] != rate or info["frames"] != samples
            or not isinstance(paths, list) or not all(isinstance(p, str) for p in paths)
            or len(set(paths)) != len(paths) or not set(paths) <= names):
        raise ValueError(f"{shot}: director mount identity or sample clock mismatch")
    payload = (directory / "director-mounts.bin").read_bytes()
    if len(payload) != samples * len(paths) * 10 * 4:
        raise ValueError(f"{shot}: incorrect director transform data length")
    poses = np.frombuffer(payload, "<f4").reshape(samples, len(paths), 10)
    if (not np.isfinite(poses).all()
            or not np.allclose(np.linalg.norm(poses[:, :, 3:7], axis=2), 1, atol=1e-4)):
        raise ValueError(f"{shot}: invalid director transform")
    return {path: poses[:, index] for index, path in enumerate(paths)}


def prepare(src, student, cut, track, bodies, cameras, directory, director_mounts=None):
    shot = cut["shot"]
    rate = 60
    samples = round(shot["duration"] * rate) + 1
    times = np.arange(samples) / rate
    battle = shot.get("battle", False)
    if battle:
        cam = np.tile([0, 1, 4, 0, 0, 0, 1, 35], (samples, 1))
    else:
        all_cam = np.fromfile(cameras / (shot["id"] + ".bin"), "<f4").reshape(
            -1, shot.get("stride", 8)
        )
        cam = all_cam[
            np.minimum(np.round(times * shot["fps"]).astype(int), len(all_cam) - 1)
        ]
    controls = [
        c
        for c in track["controls"]
        if c["prefab"]
        and (c["particles"] or c["nested"])
        and len(c["anchors"]) == 1
        and not (battle and c["anchors"][0] == "Camera001")
    ]

    def mount_key(c):
        name = c["anchors"][0]
        paths = c.get("anchorPaths", [])
        return "/".join(paths[0]) if name != "Camera001" and len(paths) == 1 else name

    keys = {mount_key(c) for c in controls}
    actor_keys = keys - {"Camera001", "__World__"}
    recorded = director_anchors(director_mounts, shot["id"], actor_keys, rate, samples)
    mounts = anchors(student, cut, actor_keys - recorded.keys(), bodies, times)
    mounts.update(recorded)
    if "__World__" in keys:
        mounts["__World__"] = np.tile([0, 0, 0, 0, 0, 0, 1, 1, 1, 1], (samples, 1))
    ordered = sorted(mounts)
    clips = [
        {
            "exposed": c["exposed"],
            "name": c["prefab"],
            "ref": c["ref"],
            "start": c["start"],
            "mount": -1 if key == "Camera001" else ordered.index(key),
        }
        for c in controls
        if (key := mount_key(c)) == "Camera001" or key in mounts
    ]
    if not clips:
        return False
    directory.mkdir(parents=True, exist_ok=True)
    direct = directory / "Bundles"
    direct.mkdir(exist_ok=True)
    # Follow CAB dependencies and retain vertex access for the offline mesh bake.
    selected = set()

    def include(path):
        if path in selected:
            return
        selected.add(path)
        f = asset(path)
        for ext in f.externals:
            other = src.files.get(ext.path.split("/")[-1].lower())
            if other:
                include(other)

    for c in controls:
        if c["ref"][0] in src.files:
            include(src.files[c["ref"][0]])
    # The top-level timeline may be stored separately from the controlled prefabs.
    include(src.directory / track["bundle"])
    for path in selected:
        target = direct / path.name
        stage_capture_bundle(path, target, directory.parent / ".readable-mesh-bundles")
    cam[:, :8].astype("<f4").tofile(directory / "camera.bin")
    if ordered:
        np.stack([mounts[n] for n in ordered], axis=1).astype("<f4").tofile(
            directory / "mounts.bin"
        )
    cfg = {
        "timeline": track["uri"],
        "effects": [],
        "clips": clips,
        "mounts": ordered,
        "duration": shot["duration"],
        "fps": rate,
        "near": shot["near"],
        "far": shot["far"],
        "aspect": 16 / 9,
    }
    if battle:
        schedule = track["bodySchedule"]
        direct = all(
            abs(start - offset) < 1e-5 and abs(scale - 1) < 1e-5
            for start, offset, _, scale in schedule
        )
        if not direct:
            clock = np.full(len(times), -1.0)
            for start, offset, duration, scale in schedule:
                local = (times - offset) / scale
                active = (local >= -1e-7) & (local < duration)
                mapped = start + np.maximum(0, local[active])
                previous = clock[active]
                if np.any((previous >= 0) & (abs(previous - mapped) > 1e-4)):
                    return False
                clock[active] = mapped
            clock.astype("<f8").tofile(directory / "director.bin")
            cfg["sampleDirectorClock"] = True
    (directory / "capture.json").write_text(json.dumps(cfg, separators=(",", ":")))
    return True


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for n in ("bundles", "manifest", "controls", "bodies", "cameras", "output"):
        p.add_argument(n, type=Path)
    p.add_argument("ids", nargs="*")
    p.add_argument("--battle", action="store_true")
    p.add_argument("--director-mounts", type=Path,
                   help="Per-shot Unity Timeline mount recordings (default: director-mounts next to the controls file)")
    a = p.parse_args()
    if a.director_mounts is not None and not a.director_mounts.is_dir():
        p.error("--director-mounts must point to the directory of per-shot recordings")
    mount_root = a.director_mounts or a.controls.parent / "director-mounts"
    src = Sources(a.bundles)
    tracks = json.loads(a.controls.read_text())
    for s in json.loads(a.manifest.read_text()):
        if a.ids and s["id"] not in a.ids:
            continue
        for idx, (cut, tr) in enumerate(
            zip(s["battles" if a.battle else "cutins"], tracks[s["id"]], strict=True)
        ):
            if a.battle:
                cut = {
                    **cut,
                    "shot": {
                        "id": f"cast-{s['id']}-{idx}",
                        "battle": True,
                        "duration": cut["duration"],
                        "near": 0.01,
                        "far": 1000,
                    },
                }

            if cut.get("shot") and tr["uri"]:
                ok = prepare(
                    src, s, cut, tr, a.bodies, a.cameras, a.output / cut["shot"]["id"],
                    director_mounts=mount_root,
                )
                print(cut["shot"]["id"], ok, flush=True)
