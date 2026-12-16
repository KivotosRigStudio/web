"""Bake JP cut-in camera rigs against the matching studio GLB actions.

Requires UnityPy, numpy and scipy. Inputs are the unpacked official Android
bundles, the JP cut-in TSV index, and a directory of studio GLBs.
"""

import argparse
import csv
import json
import re
import struct
import zlib
from pathlib import Path

import numpy as np
import UnityPy
from scipy.spatial.transform import Rotation

FPS = 120
FOV = zlib.crc32(b"field of view")
ROLL = 4294967285
NEAR = zlib.crc32(b"near clip plane")
FAR = zlib.crc32(b"far clip plane")
BACKGROUND = {zlib.crc32(("m_BackGroundColor." + c).encode()) for c in "rgba"}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def pointer(ref):
    return ref["m_PathID"]


def vec(mapping, fields="xyz"):
    return [mapping[k] for k in fields]


def binding_euler_rotation(binding, angles):
    """Decode a Transform Euler lane with its serialized UnityEngine.RotationOrder."""
    orders = ("xyz", "xzy", "yzx", "yxz", "zxy", "zyx")
    index = binding["customType"]
    require(0 <= index < len(orders), f"unknown Euler rotation order {index}")
    order = orders[index]
    axes = ["xyz".index(axis) for axis in order]
    return Rotation.from_euler(order, np.asarray(angles)[..., axes], degrees=True)


def sample_curves(clip, times):
    streams = clip["m_StreamedClip"]
    data = np.asarray(streams["data"], dtype="<u4").tobytes()
    offset = 0
    keys = [[] for _ in range(streams["curveCount"] + streams.get("discreteCurveCount", 0))]
    while offset < len(data):
        time, count = struct.unpack_from("<fi", data, offset)
        offset += 8
        for _ in range(count):
            channel, a, b, c, value = struct.unpack_from("<iffff", data, offset)
            offset += 20
            keys[channel].append((time, a, b, c, value))
    columns = []
    for key in keys:
        require(key, "empty streamed channel")
        frame, a, b, c, value = np.asarray(key).T
        i = np.maximum(0, np.searchsorted(frame, times, side="right") - 1)
        dt = times - frame[i]
        columns.append(((a[i] * dt + b[i]) * dt + c[i]) * dt + value[i])
    dense = clip["m_DenseClip"]
    if dense["m_CurveCount"]:
        frames = np.asarray(dense["m_SampleArray"]).reshape(
            dense["m_FrameCount"], dense["m_CurveCount"]
        )
        indices = dense["m_BeginTime"] + np.arange(len(frames)) / dense["m_SampleRate"]
        columns.extend(np.interp(times, indices, col) for col in frames.T)
    columns.extend(np.full(len(times), v) for v in clip["m_ConstantClip"]["data"])
    return np.column_stack(columns)


def glb_clips(file):
    with file.open("rb") as stream:
        stream.seek(12)
        length, kind = struct.unpack("<II", stream.read(8))
        require(kind == 0x4E4F534A, "invalid GLB")
        data = json.loads(stream.read(length))
    return {
        a["name"]: max(data["accessors"][s["input"]]["max"][0] for s in a["samplers"])
        for a in data.get("animations", [])
        if "cut" in a["name"].lower()
    }


def file_lookup(env):
    cabs = {asset.name.lower(): asset for asset in env.assets}

    def resolve(f, ptr):
        file_id = ptr["m_FileID"]
        if file_id:
            f = cabs.get(f.externals[file_id - 1].path.split("/")[-1].lower())
        return f.objects.get(pointer(ptr)) if f else None

    return resolve


def timeline_pair(asset, resolve, clips):
    f = asset.assets_file
    entries = []

    def visit(obj):
        track = obj.read_typetree()
        if track.get("m_Muted"):
            return
        for c in track.get("m_Clips", []):
            slot = resolve(f, c["m_Asset"])
            if not slot:
                continue
            settings = slot.read_typetree()
            ref = settings.get("m_Clip")
            anim = resolve(f, ref) if ref else None
            if anim and anim.type.name == "AnimationClip":
                name = anim.peek_name()
                entries.append((name, anim, c, track, settings))
        for child in track.get("m_Children", []):
            visit(resolve(f, child))

    for ref in asset.read_typetree()["m_Tracks"]:
        visit(resolve(f, ref))
    bodies = [
        (entry, label)
        for entry in entries
        for label in clips
        if entry[0].lower().endswith("_" + label.lower())
    ]
    cameras = [
        e for e in entries if re.search(r"(?:^|_)cam(?:era)?(?:_|\d|$)", e[0], re.I)
    ]
    require(
        len(bodies) == len(cameras) == 1,
        "requires additional or unavailable timeline tracks",
    )
    (body, label), camera = bodies[0], cameras[0]
    for _, _, c, track, settings in (body, camera):
        require(
            c["m_TimeScale"] == 1
            and c["m_ClipIn"] == 0
            and c["m_Start"] == 0
            and c.get("m_EaseInDuration", 0) == c.get("m_EaseOutDuration", 0) == 0,
            "clip offsets or blends",
        )
        for owner in (track, settings):
            require(
                not any(
                    abs(x) > 1e-5
                    for prop in ("m_Position", "m_EulerAngles")
                    for x in owner.get(prop, {}).values()
                ),
                "authored track offset",
            )
    duration = body[2]["m_Duration"]
    require(
        abs(camera[2]["m_Duration"] - duration) < 0.001
        and abs(clips[label] - duration) < 0.002,
        "studio action differs in duration",
    )
    return camera[1], label, duration


def mix_rotations(left, right, weight):
    """Shortest-arc slerp of local XYZW orientations for parallel pose samples."""
    source = Rotation.from_quat(left)
    offset = source.inv() * Rotation.from_quat(right)
    return (
        source * Rotation.from_rotvec(offset.as_rotvec() * weight[:, None])
    ).as_quat()


def camera_rig(
    prefab, clip, duration, times=None, include_planes=False, crossfade=None
):
    f = prefab.assets_file
    names, transforms, components, paths = {}, {}, {}, {}

    def visit(go, parent=(), parent_id=None):
        g = go.read_typetree()
        path = (*parent, g["m_Name"])
        comps = [f.objects[pointer(x["component"])] for x in g["m_Component"]]
        tr = next(x for x in comps if x.type.name == "Transform")
        tree = tr.read_typetree()
        names[tr.path_id] = (path, parent_id)
        paths[path] = tr.path_id
        components[tr.path_id] = {x.type.name: x for x in comps}
        transforms[tr.path_id] = tree
        for ptr in tree["m_Children"]:
            child = f.objects[pointer(ptr)].read_typetree()
            visit(f.objects[pointer(child["m_GameObject"])], path, tr.path_id)

    visit(prefab)
    t = clip.read_typetree()
    mu = t["m_MuscleClip"]
    bindings = t["m_ClipBindingConstant"]["genericBindings"]
    bound_paths = {b["path"] for b in bindings if b["typeID"] in (4, 20, 1183024399)}
    crc = lambda path: zlib.crc32("/".join(path).encode())
    lens_paths = {
        b["path"] for b in bindings if b["typeID"] == 20 and b["attribute"] == FOV
    }
    candidates = []
    for cam, comps in components.items():
        if "Camera" not in comps:
            continue
        path = names[cam][0]
        for level in range(1, len(path) + 1):
            root = path[:level]
            ids = {crc(p[level:]): i for p, i in paths.items() if p[:level] == root}
            cam_path = crc(path[level:])
            if cam_path not in bound_paths or (
                lens_paths and cam_path not in lens_paths
            ):
                continue
            matches = len(bound_paths & ids.keys())
            if bound_paths <= ids.keys() or (lens_paths and cam_path and matches >= 2):
                candidates.append((matches, cam, ids))
    best = max((score for score, _, _ in candidates), default=0)
    best_matches = [(cam, ids) for score, cam, ids in candidates if score == best]
    require(len(best_matches) == 1, "ambiguous or missing camera rig")
    cam, ids = best_matches[0]
    lens = components[cam]["Camera"].read_typetree()
    require(
        not lens["orthographic"]
        and lens.get("m_projectionMatrixMode") == 1
        and not any(lens.get("m_LensShift", {}).values()),
        "physical or orthographic lens",
    )
    near, far = lens["near clip plane"], lens["far clip plane"]
    constraint = components[cam].get("LookAtConstraint")
    constraint = constraint.read_typetree() if constraint else {}
    target = None
    if constraint.get("m_Active") and constraint.get("m_Enabled"):
        sources = constraint["m_Sources"]
        require(
            constraint["m_Weight"] == 1
            and not constraint["m_UseUpObject"]
            and len(sources) == 1
            and sources[0]["weight"] == 1
            and not any(constraint["m_RotationOffset"].values()),
            "complex camera constraint",
        )
        target = pointer(sources[0]["sourceTransform"])
    if times is None:
        require(
            mu["m_StartTime"] == 0 and abs(mu["m_StopTime"] - duration) < 0.002,
            "trimmed camera",
        )
        times = np.minimum(np.arange(round(duration * FPS) + 1) / FPS, duration)
    samples = sample_curves(mu["m_Clip"]["data"], times)
    if crossfade is not None:
        incoming, incoming_times, weight = crossfade
        other = incoming.read_typetree()
        # Verified JP camera blends use the same Transform and Camera channel layout.
        require(
            bindings == other["m_ClipBindingConstant"]["genericBindings"],
            "incompatible camera blend rigs",
        )
        additional = sample_curves(
            other["m_MuscleClip"]["m_Clip"]["data"], incoming_times
        )
        samples = np.concatenate((samples, additional))
    channels = {}
    index = 0
    for b in bindings:
        kind, attr = b["typeID"], b["attribute"]
        width = (
            4 if (kind, attr) == (4, 2) else 3 if kind == 4 and attr in (1, 3, 4) else 1
        )
        require(kind != 4 or attr in (1, 2, 3, 4), "unknown transform property")
        if kind == 20 and attr in BACKGROUND:
            index += width
            continue
        if kind in (20, 1183024399):
            require(
                (kind, attr) in ((20, FOV), (1183024399, ROLL))
                or (include_planes and kind == 20 and attr in (NEAR, FAR)),
                "additional camera property",
            )
        if kind in (4, 20, 1183024399) and b["path"] in ids:
            values = samples[:, index : index + width]
            if (kind, attr) == (4, 4):
                values = binding_euler_rotation(b, values).as_quat()
            channels[ids[b["path"]], kind, attr] = values
        index += width
    require(index == samples.shape[1], "curve layout mismatch")

    def mix(values, rotation=False):
        if crossfade is None:
            return values
        left, right = np.split(values, 2)
        if rotation:
            return mix_rotations(left, right, weight)
        return left + (right - left) * weight[:, None]

    def prop(node, kind, attr, default):
        values = channels.get((node, kind, attr))
        if values is None:
            return np.broadcast_to(default, (len(times), len(default)))
        return mix(values, rotation=(kind, attr) == (4, 2))

    def world(node):
        tr = transforms[node]
        p = prop(node, 4, 1, vec(tr["m_LocalPosition"]))
        q = prop(node, 4, 2, vec(tr["m_LocalRotation"], "xyzw"))
        scale = prop(node, 4, 3, vec(tr["m_LocalScale"]))
        if (node, 4, 4) in channels:
            require((node, 4, 2) not in channels, "mixed rotation")
            rot = Rotation.from_quat(mix(channels[node, 4, 4], rotation=True))
        else:
            rot = Rotation.from_quat(q)
        mat = np.tile(np.eye(4), (len(times), 1, 1))
        mat[:, :3, 3] = p
        mat[:, :3, :3] = rot.as_matrix() * scale[:, None, :]
        parent = names[node][1]
        return world(parent) @ mat if parent else mat

    m = world(cam)
    pos = m[:, :3, 3]
    if target:
        direction = world(target)[:, :3, 3] - pos
        up = np.tile([0.0, 1.0, 0.0], (len(times), 1))
    else:
        direction = m[:, :3, 2].copy()
        up = m[:, :3, 1].copy()

    def unit(v):
        norm = np.linalg.norm(v, axis=1, keepdims=True)
        require(np.all(norm > 1e-8), "degenerate camera basis")
        return v / norm

    reflect = np.array([-1, 1, 1])
    back = unit(-direction * reflect)
    right = unit(np.cross(up * reflect, back))
    rot = Rotation.from_matrix(np.stack((right, np.cross(back, right), back), axis=2))
    if target:
        # Unity LookAtConstraint roll has the opposite sign around the Three camera's local Z.
        roll = prop(cam, 1183024399, ROLL, [constraint["m_Roll"]])[:, 0]
        rot = rot * Rotation.from_euler("z", -roll[:, None], degrees=True)
    fov = prop(cam, 20, FOV, [lens["field of view"]])
    values = np.column_stack((pos * reflect, rot.as_quat(), fov))
    require(
        np.isfinite(values).all() and np.all((fov > 0) & (fov < 180)),
        "invalid lens sample",
    )
    if include_planes:
        n = prop(cam, 20, NEAR, [near])
        f = prop(cam, 20, FAR, [far])
        require(np.all((n > 0) & (f > n)), "invalid camera clipping")
        values = np.column_stack((values, n, f))
    return values.astype("<f4").tobytes(), near, far


# Studio files use the Wiki's costume labels while the JP index uses SchaleDB's.
def studio_name(name):
    aliases = {
        "Cycling": "Riding",
        "Small": "Kid",
        "Bunny": "Bunny Girl",
        "Cheer Squad": "Cheerleader",
        "Track": "Sportswear",
        "Camp": "Camping",
        "Armed": "Battle",
        "Pop Idol": "Idol",
        "Pajamas": "Pajama",
        "School": "School Uniform",
    }
    name = re.sub(r"^Aris(?= |$)", "Arisu", name)
    return re.sub(r"\(([^()]*)\)", lambda m: "(" + aliases.get(m[1], m[1]) + ")", name)


def extract(row, directory, models):
    name = row[3] if (models / (row[3] + ".glb")).is_file() else studio_name(row[3])
    model = models / (name + ".glb")
    require(model.is_file(), "model unavailable")
    clips = glb_clips(model)
    require(clips, "no cut-in action in studio GLB")
    paths = [
        p
        for p in row[7].split(" | ")
        if "/Timeline/" not in p and p.endswith(".playable")
    ]
    require(len(paths) == 1, "multiple or missing cut-in directors")
    path = paths[0]
    group = path.split("/")[-2].lower()
    files = [
        *directory.glob("character-" + group + "-_mxload-*"),
        *directory.glob(
            "assets-_mx-characters-" + group + "-_mxdependency-animationclips-*"
        ),
    ]
    env = UnityPy.load(*map(str, files))
    resolve = file_lookup(env)
    tl = prefab = None
    for f in env.assets:
        for key, ptr in f.container.items():
            obj = f.objects.get(ptr.path_id)
            if obj is None:
                continue
            if (
                key.lower() == path.lower()
                and obj.type.name == "MonoBehaviour"
                and "m_Tracks" in obj.read_typetree()
            ):
                tl = obj
            if (
                key.lower() == path.lower().rsplit("/", 1)[0] + "/" + group + ".prefab"
                and obj.type.name == "GameObject"
            ):
                prefab = obj
    require(tl and prefab, "missing director or character prefab")
    anim, label, duration = timeline_pair(tl, resolve, clips)
    data, near, far = camera_rig(prefab, anim, duration)
    return (
        name,
        label,
        data,
        {"id": row[0], "duration": duration, "near": near, "far": far, "fps": FPS},
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ["index", "bundles", "models", "output", "manifest", "report"]:
        parser.add_argument("--" + arg, type=Path, required=True)
    parser.add_argument("--only")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    manifest, report = {}, {}
    with args.index.open(encoding="utf-8-sig") as stream:
        rows = list(csv.reader(stream, delimiter="\t"))[1:]
    for row in rows:
        if args.only and args.only != row[3]:
            continue
        try:
            model_name, label, data, meta = extract(row, args.bundles, args.models)
            (args.output / (meta["id"] + ".bin")).write_bytes(data)
            manifest[model_name] = {label: meta}
            report[row[3]] = "camera"
        except (ValueError, KeyError, IndexError, StopIteration) as exc:
            report[row[3]] = str(exc) or type(exc).__name__
    args.manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n")
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(manifest)} camera packs for {len(report)} entries")


if __name__ == "__main__":
    main()
