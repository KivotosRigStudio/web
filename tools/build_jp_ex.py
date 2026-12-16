"""Build on-demand skeletal GLBs and native camera tracks for the JP student index.

Pass the student TSV, official JP bundles directory, GLB output directory,
camera output directory, and JSON manifest path, followed by optional student IDs.
"""

import argparse
import csv
import gzip
import hashlib
import json
import os
import re
import struct
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import UnityPy
from extract_ex_camera import (
    FPS,
    NEAR,
    FAR,
    binding_euler_rotation,
    camera_rig,
    file_lookup,
    mix_rotations,
    sample_curves,
    studio_name,
    vec,
)

PUBLIC = Path(os.environ.get("JP_EX_FIXTURE_DIR", Path(__file__).resolve().parents[1] / "public")).resolve()
LEGACY_CAMERAS = PUBLIC / "ex-camera"
RATE = 60
CAM = re.compile(r"(?:^|_)(?:cam(?:era)?)(?:_|\d|$)", re.I)
CAST = re.compile(r"(?:^|_)(?:exs(?:_?\d+)?|ridingex\d+)$", re.I)
TRANSFORMS = {
    1: ("translation", 3),
    2: ("rotation", 4),
    3: ("scale", 3),
    4: ("rotation", 3),
}


def grid(duration, rate):
    end = np.float32(duration)
    times = np.arange(int(np.ceil(duration * rate)) + 1) / rate
    return np.r_[times[times.astype("<f4") < end], duration]


def glb(nodes, actions):
    data, views, accessors, animations, cached = bytearray(), [], [], [], {}

    def field(values):
        v = np.ascontiguousarray(values, dtype="<f4").reshape(len(values), -1)
        raw = v.tobytes()
        key = (v.shape, raw)
        if key in cached:
            return cached[key]
        i = len(views)
        views.append(dict(buffer=0, byteOffset=len(data), byteLength=len(raw)))
        data.extend(raw)
        a = dict(
            bufferView=i,
            componentType=5126,
            count=len(v),
            type={1: "SCALAR", 3: "VEC3", 4: "VEC4"}[v.shape[1]],
        )
        if v.shape[1] == 1:
            a.update(min=[float(v.min())], max=[float(v.max())])
        accessors.append(a)
        cached[key] = i
        return i

    for name, (times, tracks) in actions.items():
        samplers, channels = [], []
        for (node, prop), v in tracks.items():
            # Collapse constant runs, preserving the keys on both sides of each change.
            changes = np.any(np.abs(np.diff(v, axis=0)) > 1e-7, axis=1)
            keep = np.r_[True, changes] | np.r_[changes, True]
            if not np.isfinite(v).all():
                raise ValueError("nonfinite skeletal track")
            channels.append(
                dict(sampler=len(samplers), target=dict(node=node, path=prop))
            )
            samplers.append(dict(input=field(times[keep]), output=field(v[keep])))
        animations.append(dict(name=name, samplers=samplers, channels=channels))
    doc = dict(
        asset=dict(version="2.0"),
        scene=0,
        scenes=[dict(nodes=[0])],
        nodes=nodes,
        animations=animations,
        bufferViews=views,
        accessors=accessors,
        buffers=[dict(byteLength=len(data))],
    )
    meta = json.dumps(doc, separators=(",", ":")).encode()
    meta += b" " * (-len(meta) % 4)
    return (
        struct.pack(
            "<4sIIII", b"glTF", 2, 28 + len(meta) + len(data), len(meta), 0x4E4F534A
        )
        + meta
        + struct.pack("<II", len(data), 0x004E4942)
        + data
    )


def hierarchy(prefab, resolve):
    nodes, paths = [], []

    def visit(obj, prefix):
        f = obj.assets_file
        go = obj.read_typetree()
        tr = next(
            t
            for c in go["m_Component"]
            if (t := resolve(f, c["component"])) and t.type.name == "Transform"
        )
        tr = tr.read_typetree()
        path = (*prefix, go["m_Name"])
        paths.append(path)
        i = len(nodes)
        p, q = vec(tr["m_LocalPosition"]), vec(tr["m_LocalRotation"], "xyzw")
        n = dict(
            name=path[-1],
            translation=[-p[0], *p[1:]],
            rotation=[q[0], -q[1], -q[2], q[3]],
            scale=vec(tr["m_LocalScale"]),
        )
        nodes.append(n)
        children = []
        for ref in tr["m_Children"]:
            child = resolve(f, ref)
            if child:
                children.append(
                    visit(
                        resolve(
                            child.assets_file, child.read_typetree()["m_GameObject"]
                        ),
                        path,
                    )
                )
        if children:
            n["children"] = children
        return i

    visit(prefab, ())
    # Animation clips bind paths relative to their Animator, usually the prefab root.
    maps = []
    for i, p in enumerate(paths):
        if i and not any(
            c.lower() in ("bip001", "bone_root")
            for c in [x[-1] for x in paths if len(x) == len(p) + 1 and x[:-1] == p]
        ):
            continue
        maps.append(
            {
                zlib.crc32("/".join(q[len(p) :]).encode()): j
                for j, q in enumerate(paths)
                if q[: len(p)] == p
            }
        )
    return nodes, paths, maps


def animation(obj, times, pathmap):
    t = obj.read_typetree()
    mu = t["m_MuscleClip"]
    local = np.clip(times, mu["m_StartTime"], mu["m_StopTime"])
    samples = sample_curves(mu["m_Clip"]["data"], local)
    index = 0
    out = {}
    for b in t["m_ClipBindingConstant"]["genericBindings"]:
        typ, attr = b["typeID"], b["attribute"]
        prop, width = TRANSFORMS.get(attr, (None, 1)) if typ == 4 else (None, 1)
        node = pathmap.get(b["path"])
        if prop and node is not None:
            v = samples[:, index : index + width].copy()
            if attr == 4:
                v = binding_euler_rotation(b, v).as_quat()
            if prop == "translation":
                v[:, 0] *= -1
            if prop == "rotation":
                v[:, 1:3] *= -1
                norms = np.linalg.norm(v, axis=1)
                if np.any(norms < 1e-7):
                    raise ValueError("invalid rotation")
                v /= norms[:, None]
            out[node, prop] = v
        index += width
    if index != samples.shape[1]:
        raise ValueError("binding count")
    return out


def schedule(track, times):
    parts = sorted(track, key=lambda x: x[1]["m_Start"])
    for i, (obj, c) in enumerate(parts):
        lo = 0 if i == 0 else c["m_Start"]
        hi = parts[i + 1][1]["m_Start"] if i + 1 < len(parts) else np.inf
        idx = np.where((times >= lo - 1e-7) & (times < hi - 1e-7))[0]
        loc = (
            np.clip(times[idx] - c["m_Start"], 0, c["m_Duration"]) * c["m_TimeScale"]
            + c["m_ClipIn"]
        )
        if len(idx):
            yield obj, idx, loc


def curve_weight(keys, phase, incoming):
    """Unity Timeline defaults to EaseInOut when the serialized curve is empty."""
    u = np.clip(phase, 0, 1)
    if not keys:
        smooth = u * u * (3 - 2 * u)
        return smooth if incoming else 1 - smooth
    result = np.interp(u, [k["time"] for k in keys], [k["value"] for k in keys])
    for a, b in zip(keys, keys[1:]):
        span = b["time"] - a["time"]
        active = (u >= a["time"]) & (u < b["time"])
        if span <= 0 or not active.any():
            continue
        if a.get("weightedMode", 0) & 2 or b.get("weightedMode", 0) & 1:
            raise ValueError("weighted Timeline blend tangent")
        f = (u[active] - a["time"]) / span
        if not np.isfinite(a["outSlope"]) or not np.isfinite(b["inSlope"]):
            result[active] = a["value"]
            continue
        result[active] = (
            ((2 * f - 3) * f * f + 1) * a["value"]
            + (f - 1) ** 2 * f * span * a["outSlope"]
            + (3 - 2 * f) * f * f * b["value"]
            + (f - 1) * f * f * span * b["inSlope"]
        )
    return np.clip(result, 0, 1)


def authored_blends(track, times):
    """Two neighboring clips crossfade only when their native tracks declare a blend."""
    parts = sorted(track, key=lambda part: part[1]["m_Start"])
    for (left, a), (right, b) in zip(parts, parts[1:]):
        out_span = a.get("m_BlendOutDuration", -1)
        in_span = b.get("m_BlendInDuration", -1)
        if out_span <= 0 or in_span <= 0:
            continue
        stop = a["m_Start"] + a["m_Duration"]
        idx = np.flatnonzero((times >= b["m_Start"] - 1e-7) & (times < stop - 1e-7))
        if not idx.size:
            continue
        t = times[idx]
        w1 = curve_weight(
            a["m_MixOutCurve"]["m_Curve"], (t - stop + out_span) / out_span, False
        )
        w2 = curve_weight(
            b["m_MixInCurve"]["m_Curve"], (t - b["m_Start"]) / in_span, True
        )
        total = w1 + w2
        if np.any(total <= 0):
            raise ValueError("empty Timeline blend")

        def local(c):
            return (
                np.clip(t - c["m_Start"], 0, c["m_Duration"]) * c["m_TimeScale"]
                + c["m_ClipIn"]
            )

        yield idx, left, local(a), right, local(b), w2 / total


def mouth_events(body):
    keys = []
    for clip, segment in body:
        for event in clip.read_typetree().get("m_Events", []):
            method = event["functionName"]
            if method not in (
                "SetMouthTile",
                "SetHorizontallyFlippedMouthTile",
                "SetMouthTileToDefault",
            ):
                continue
            time = (
                segment["m_Start"]
                + (event["time"] - segment["m_ClipIn"]) / segment["m_TimeScale"]
            )
            if (
                segment["m_Start"] - 1e-6
                <= time
                <= segment["m_Start"] + segment["m_Duration"] + 1e-6
            ):
                tile = event["intParameter"]
                if method == "SetMouthTileToDefault":
                    tile = None
                elif method == "SetHorizontallyFlippedMouthTile":
                    tile = -abs(tile)
                keys.append([round(time, 6), tile])
    return sorted(keys, key=lambda event: event[0])


def build(args, events_only=False):
    row, directory, output, cameras = args
    ident, zh, ja, en, dev, _, _, uris, bundles = row
    paths = uris.split(" | ")
    groups = {
        dev.lower(),
        *(
            p.split("/")[-2].lower()
            for p in paths
            if p.split("/")[-2].lower() != "timeline"
        ),
    }
    for path in paths:
        stem = re.match(r"(?:fx_)?(.+?)_(?:ex\d|exs_|cut_?in)", Path(path).stem, re.I)
        if stem:
            groups.add(stem[1].lower())
    groups.update(re.sub(r"_0[12]$", "", g) for g in list(groups))
    files = {directory / n for n in bundles.split(" | ") if (directory / n).exists()}
    for g in groups:
        for pattern in (
            "character-" + g + "-_mxload-*",
            "assets-_mx-characters-" + g + "-_mxdependency-animationclips-*",
            "assets-_mx-characters-" + g + "_cutin-_mxdependency-animationclips-*",
            "prolog*-" + g + "-_mxprolog-*",
            "assets-_mx-characters-" + g + "-_mxdependency-prefabs-*",
        ):
            files.update(directory.glob(pattern))
    for g in groups:
        for pattern in (
            "assets-_mx-characters-" + g + "-_mxdependency-assets-*",
            "assets-_mx-characters-" + g + "-_mxdependency-meshes-*",
            "assets-_mx-scenes-skillcut-" + g + "-_mxdependency-*",
            "fx_" + g + "*mxload-timelines*",
            "assets-_mx-characters-" + g + "-_mxdependency-timelines-*",
        ):
            files.update(directory.glob(pattern))
    for g in groups:
        for variant in directory.glob(g + "_new_ex*_cutin-_mxload-timelines*"):
            files.add(variant)
    env = UnityPy.load(*map(str, sorted(files)))
    resolve = file_lookup(env)
    objects = {}
    prefabs = []
    tls = {}
    diagnostics = []
    for f in env.assets:
        for path, ptr in f.container.items():
            obj = f.objects.get(ptr.path_id)
            if not obj:
                continue
            if obj.type.name == "GameObject" and path.lower().endswith(".prefab"):
                prefabs.append((path, obj))
            if obj.type.name == "AnimationClip":
                objects[obj.peek_name()] = obj
            if (
                obj.type.name == "MonoBehaviour"
                and path.lower().endswith(".playable")
                and "m_Tracks" in obj.read_typetree()
            ):
                tls[path.lower()] = obj
    candidates = []
    for path, prefab in prefabs:
        stem = Path(path).stem.lower()
        if (
            stem in groups
            or stem.endswith("_mesh")
            or (ident == "26017" and "ch0322" in stem)
        ):
            ns, ps, maps = hierarchy(prefab, resolve)
            if any(p[-1].lower() == "bip001" for p in ps):
                candidates.append(
                    (
                        stem not in groups,
                        stem != dev.lower(),
                        len(ps),
                        prefab,
                        ns,
                        ps,
                        maps,
                    )
                )
    if not candidates:
        raise ValueError("no playable student skeleton")
    _, _, _, prefab, nodes, ps, maps = min(candidates, key=lambda x: x[:3])
    info = {}

    def binding(obj):
        key = (obj.assets_file.name, obj.path_id)
        if key not in info:
            tree = obj.read_typetree()
            hashes = {
                b["path"]
                for b in tree["m_ClipBindingConstant"]["genericBindings"]
                if b["typeID"] == 4
            }
            mapping = max(maps, key=lambda m: len(hashes & m.keys()))
            count = sum(
                ps[mapping[h]][-1].lower().startswith("bip001")
                for h in hashes & mapping.keys()
            )
            info[key] = (count, mapping)
        return info[key]

    timelines = []
    children = {}
    by_ref = {}
    root_paths = {p.lower() for p in paths}
    for path, tl in tls.items():
        groups_of_clips = []
        nested = []
        by_ref[(tl.assets_file.name, tl.path_id)] = path

        def visit(ref):
            tr = resolve(tl.assets_file, ref).read_typetree()
            if tr.get("m_Muted"):
                # Animation override layers compile independently of the parent layer.
                # A muted GroupTrack instead excludes its whole subtree.
                if "m_InfiniteClip" in tr:
                    for child in tr.get("m_Children", []):
                        visit(child)
                return
            clips = []
            for c in tr.get("m_Clips", []):
                a = resolve(tl.assets_file, c["m_Asset"])
                if not a:
                    continue
                data = a.read_typetree()
                go_ref = data.get("prefabGameObject")
                go = (
                    resolve(a.assets_file, go_ref)
                    if go_ref and go_ref["m_PathID"] and data.get("updateDirector")
                    else None
                )
                if go and go.type.name == "GameObject":
                    for comp in go.read_typetree()["m_Component"]:
                        d = resolve(go.assets_file, comp["component"])
                        if d and d.type.name == "PlayableDirector":
                            target = resolve(
                                d.assets_file, d.read_typetree()["m_PlayableAsset"]
                            )
                            if target:
                                nested.append(
                                    ((target.assets_file.name, target.path_id), c)
                                )
                ref = data.get("m_Clip")
                obj = resolve(a.assets_file, ref) if ref else None
                if obj and obj.type.name == "AnimationClip":
                    clips.append((obj, c))
            ref = tr.get("m_InfiniteClip")
            inf = resolve(tl.assets_file, ref) if ref and ref["m_PathID"] else None
            if inf and not clips:
                length = inf.read_typetree()["m_MuscleClip"]["m_StopTime"]
                if length > 0:
                    clips.append(
                        (
                            inf,
                            dict(
                                m_Start=0, m_Duration=length, m_ClipIn=0, m_TimeScale=1
                            ),
                        )
                    )
            if clips:
                groups_of_clips.append(clips)
            for child in tr.get("m_Children", []):
                visit(child)

        for ref in tl.read_typetree()["m_Tracks"]:
            visit(ref)
        children[path] = nested
        timelines.append((path, groups_of_clips))

    def own(n):
        return any(n.lower().startswith(g + "_") for g in groups)

    def body_score(t):
        scores = [
            (int(own(o.peek_name())), binding(o)[0])
            for o, c in t
            if binding(o)[0] >= 5 and not CAM.search(o.peek_name())
        ]
        return max(scores, default=(-1, 0))

    def pick_body(ts):
        opts = [(body_score(t), t) for t in ts]
        return max(
            (x for x in opts if x[0][1] >= 5), default=(None, []), key=lambda x: x[0]
        )[1]

    actions = {}
    events = {}
    specs = []
    battles = []

    def bake(label, body, end):
        times = grid(end, RATE)
        tracks = {}
        for obj, idx, local in schedule(body, times):
            data = animation(obj, local, binding(obj)[1])
            for key, v in data.items():
                if key not in tracks:
                    tracks[key] = np.tile(nodes[key[0]][key[1]], (len(times), 1))
                tracks[key][idx] = v
        for idx, left, t1, right, t2, weight in authored_blends(body, times):
            first = animation(left, t1, binding(left)[1])
            second = animation(right, t2, binding(right)[1])
            for key in sorted(first.keys() | second.keys()):
                if key not in tracks:
                    tracks[key] = np.tile(nodes[key[0]][key[1]], (len(times), 1))
                rest = np.broadcast_to(
                    nodes[key[0]][key[1]], (len(idx), len(nodes[key[0]][key[1]]))
                )
                a, b = first.get(key, rest), second.get(key, rest)
                if key[1] == "rotation":
                    tracks[key][idx] = mix_rotations(a, b, weight)
                else:
                    tracks[key][idx] = a + (b - a) * weight[:, None]
        if not tracks:
            raise ValueError("empty skeletal tracks")
        actions[label] = (times, tracks)

    track_by_path = dict(timelines)

    def combined_body(path, seen=frozenset()):
        direct = pick_body(track_by_path.get(path, []))
        if direct or path in seen:
            return direct
        parts = []
        for ref, control in children.get(path, []):
            nested_path = by_ref.get(ref)
            if not nested_path:
                continue
            scale = control["m_TimeScale"]
            if scale <= 0:
                continue
            for obj, clip in combined_body(nested_path, seen | {path}):
                if not own(obj.peek_name()):
                    continue
                start = (
                    control["m_Start"] + (clip["m_Start"] - control["m_ClipIn"]) / scale
                )
                stop = min(
                    start + clip["m_Duration"] / scale,
                    control["m_Start"] + control["m_Duration"],
                )
                entry = max(start, control["m_Start"])
                if stop - entry < 0.00001:
                    continue
                parts.append(
                    (
                        obj,
                        {
                            **clip,
                            "m_Start": entry,
                            "m_Duration": stop - entry,
                            "m_TimeScale": scale * clip["m_TimeScale"],
                            "m_ClipIn": clip["m_ClipIn"]
                            + (entry - start) * scale * clip["m_TimeScale"],
                        },
                    )
                )
        return parts

    for path in track_by_path:
        if any(Path(path).stem.startswith(g + "_new_ex") for g in groups):
            root_paths.add(path)
    cuts = [
        (p, ts)
        for p, ts in timelines
        if p in root_paths and re.search(r"cut_?in", Path(p).stem, re.I)
    ]
    cuts.sort(
        key=lambda x: (
            bool(
                re.search(
                    r"(?:extra|_ui|_mesh|_droid|_cam|_bg|_effect)", Path(x[0]).stem
                )
            ),
            len(Path(x[0]).stem),
            x[0],
        )
    )
    for path, ts in cuts:
        body = combined_body(path)
        if not body:
            continue
        if body_score(body)[0] == 0 and any(
            body_score(pick_body(group))[0] == 1 for _, group in cuts
        ):
            continue
        name = Path(path).stem
        if any(s["source"] == name for s in specs):
            continue

        def camera_track(t):
            return any(
                CAM.search(o.peek_name())
                or any(
                    b["typeID"] == 20
                    for b in o.read_typetree()["m_ClipBindingConstant"][
                        "genericBindings"
                    ]
                )
                for o, c in t
            )

        cam = next(
            (t for t in ts if any(CAM.search(o.peek_name()) for o, c in t)), None
        )
        if cam is None:
            cam = next((t for t in ts if camera_track(t)), [])
        if not cam:
            for tr in ts:
                if tr is body or body_score(tr)[1] >= 5:
                    continue
                obj = tr[0][0]
                props = obj.read_typetree()["m_ClipBindingConstant"]["genericBindings"]
                if not any(b["typeID"] == 4 and b["path"] for b in props):
                    continue
                try:
                    camera_rig(prefab, obj, 0, np.array([0.0]))
                    cam = tr
                    break
                except (KeyError, ValueError, IndexError, StopIteration):
                    pass
        end = max(c["m_Start"] + c["m_Duration"] for _, c in body + cam)
        if end <= 0:
            continue
        label = "JP " + name
        if events_only:
            events[label] = mouth_events(body)
            specs.append(dict(source=name))
            continue
        bake(label, body, end)
        spec = dict(name=label, source=name, duration=end)
        if cam:
            try:
                ct = grid(end, FPS)
                if len(ct) != round(end * FPS) + 1:
                    ct = np.linspace(0, end, round(end * FPS) + 1)
                planes = any(
                    b["typeID"] == 20 and b["attribute"] in (NEAR, FAR)
                    for obj, c in cam
                    for b in obj.read_typetree()["m_ClipBindingConstant"][
                        "genericBindings"
                    ]
                )
                stride = 10 if planes else 8
                buf = np.empty((len(ct), stride), dtype="<f4")
                for obj, idx, local in schedule(cam, ct):
                    raw, near, far = camera_rig(
                        prefab, obj, end, local, include_planes=planes
                    )
                    buf[idx] = np.frombuffer(raw, dtype="<f4").reshape(-1, stride)
                has_blend = False
                for idx, left, t1, right, t2, weight in authored_blends(cam, ct):
                    has_blend = True
                    raw, _, _ = camera_rig(
                        prefab,
                        left,
                        end,
                        t1,
                        include_planes=planes,
                        crossfade=(right, t2, weight),
                    )
                    buf[idx] = np.frombuffer(raw, dtype="<f4").reshape(-1, stride)
                if not np.isfinite(buf).all():
                    raise ValueError("invalid camera")
                cid = f"jp-{ident}-{len(specs)}"
                raw = buf.tobytes()
                # Preserve existing numeric IDs, which other assets use for EX layers.
                legacy = LEGACY_CAMERAS / (ident + ".bin")
                if legacy.is_file() and legacy.read_bytes() == raw:
                    cid = ident
                elif has_blend:
                    cid += "-" + hashlib.sha256(raw).hexdigest()[:12]
                target = cameras / (cid + ".bin")
                if target.resolve() != legacy or not target.exists():
                    target.write_bytes(raw)
                spec["shot"] = dict(id=cid, duration=end, fps=FPS, near=near, far=far)
                if planes:
                    spec["shot"]["stride"] = stride
            except (ValueError, KeyError, IndexError, StopIteration) as err:
                diagnostics.append(str(err))
        specs.append(spec)
    # Standalone animation files cover support actors and prop-driven directors.
    needs_raw_cutins = not specs
    for name, obj in sorted(objects.items()):
        if not own(name) or CAM.search(name):
            continue
        if (
            re.match(r"ch\d+_0[12]$", dev, re.I)
            and re.match(r"ch\d+_0[12]_", name, re.I)
            and not name.lower().startswith(dev.lower() + "_")
        ):
            continue
        cast = CAST.search(name)
        if not cast and (not needs_raw_cutins or not re.search(r"cut_?in", name, re.I)):
            continue
        if binding(obj)[0] < 5:
            continue
        duration = obj.read_typetree()["m_MuscleClip"]["m_StopTime"]
        if duration <= 0:
            continue
        label = "JP " + name
        if label in actions:
            continue
        if events_only:
            if not cast:
                events[label] = mouth_events(
                    [
                        (
                            obj,
                            {
                                "m_Start": 0,
                                "m_ClipIn": 0,
                                "m_TimeScale": 1,
                                "m_Duration": duration,
                            },
                        )
                    ]
                )
            continue
        times = grid(duration, RATE)
        actions[label] = (times, animation(obj, times, binding(obj)[1]))
        (battles if cast else specs).append(
            dict(name=label, source=name, duration=duration)
        )
    if events_only:
        return events
    if not actions:
        raise ValueError("no skeletal EX")
    specs.sort(key=lambda s: s.get("shot") is None)
    raw = gzip.compress(glb(nodes, actions), compresslevel=5, mtime=0)
    file = ident + "-" + hashlib.sha256(raw).hexdigest()[:12] + ".glb.gz"
    (output / file).write_bytes(raw)
    return dict(
        id=ident,
        zh=zh,
        ja=ja,
        en=en,
        dev=dev,
        studio="Hoshino (Battle 01)" if en == "Hoshino (Armed)" and dev.endswith("_01") else {
            "Shiroko*Terror": "Shiroko\u002aTerror",
            "Shunling (Swimsuit)": "Shun (Kid) (Swimsuit)",
        }.get(en, studio_name(en)),
        file=file,
        cutins=specs,
        battles=battles,
    ), diagnostics


def safe(args):
    try:
        return build(args)
    except Exception as e:
        return (dict(id=args[0][0], en=args[0][3], error=repr(e)), [])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("index", "bundles", "output", "cameras", "manifest"):
        parser.add_argument(key, type=Path)
    parser.add_argument("students", nargs="*")
    args = parser.parse_args()
    index, directory, output, cameras, manifest = (
        args.index,
        args.bundles,
        args.output,
        args.cameras,
        args.manifest,
    )
    output.mkdir(parents=True, exist_ok=True)
    cameras.mkdir(parents=True, exist_ok=True)
    with index.open(encoding="utf-8-sig") as f:
        rows = list(csv.reader(f, delimiter="\t"))[1:]
    if args.students:
        requested = set(args.students)
        missing = requested.difference(r[0] for r in rows)
        if missing:
            parser.error("unknown student IDs: " + ", ".join(sorted(missing)))
        rows = [r for r in rows if r[0] in requested]
    if not rows:
        parser.error("the JP index contains no student rows")
    with ProcessPoolExecutor(max_workers=5) as pool:
        results = list(
            pool.map(safe, [(r, directory, output, cameras) for r in rows], chunksize=1)
        )
    for r, notes in results:
        if r.get("error") or notes:
            print(r["id"], r["en"], r.get("error", ""), notes, flush=True)
    if any("error" in row for row, _ in results):
        raise SystemExit("EX extraction failed; see the student diagnostics above.")
    manifest.write_text(
        json.dumps([r for r, _ in results], ensure_ascii=False, separators=(",", ":"))
        + "\n"
    )
