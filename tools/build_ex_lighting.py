"""Sample native Unity EX light bindings and post-processing tracks on the donor's clock."""

import argparse
import csv
import json
import math
import re
import struct
import zlib
from pathlib import Path

import numpy as np
from ex_renderer_properties import RendererPropertyCurves
from ex_renderer_events import RendererEvents
from extract_ex_camera import binding_euler_rotation, sample_curves
from jp_ex_sources import Sources, asset, reference
from build_ex_particle_layers import Compiler
from scipy.spatial.transform import Rotation

FPS = 60


def HASH(text):
    return zlib.crc32(text.encode())


LIGHT_PROPS = {
    HASH(k): k
    for k in (
        "m_Intensity",
        "m_Range",
        "m_SpotAngle",
        "m_InnerSpotAngle",
        "m_Enabled",
        "m_Shadows.m_Strength",
        "m_Color.r",
        "m_Color.g",
        "m_Color.b",
    )
}
# The realtime forward pass consumes RGB and has no baked indirect-light update.
INDIRECT_OR_UNUSED_LIGHT = {HASH("m_Color.a"), HASH("m_BounceIntensity")}
SHADOW_NEAR_PLANE = HASH("m_Shadows.m_NearPlane")

POST = {
    "DepthOfFieldBehaviourPlayableAsset": "dof",
    "MXChromaticAberrationBehaviourPlayableAsset": "mxChromatic",
    "MXThresholdBehaviourPlayableAsset": "mxThreshold",
    "MXBlurEffectBehaviourPlayableAsset": "mxBlur",
    "MXGlitchBehaviourPlayableAsset": "mxGlitch",
    "MXInverseBehaviourPlayableAsset": "mxInverse",
    "LensDistortionBehaviourPlayableAsset": "distortion",
    "MXVignetteBehaviourPlayableAsset": "mxVignette",
    "ColorAdjustmentsBehaviourPlayableAsset": "color",
    "MXShadowSettingOverrideBehaviourPlayableAsset": "shadow",
}


def rgb(color):
    return [color[k] for k in "rgb"]


def container_timeline(src, track):
    f = asset(src.directory / track["bundle"])
    for uri, ptr in f.container.items():
        if uri == track["uri"]:
            o = src.get(f, {"m_FileID": ptr.file_id, "m_PathID": ptr.path_id})
            if o and o.type.name == "MonoBehaviour" and "m_Tracks" in o.read_typetree():
                return o
    raise ValueError(track["uri"])


def children(src, obj):
    d = obj.read_typetree()
    if d.get("m_Muted"):
        return
    yield obj, d
    for p in d.get("m_Children", []):
        yield from children(src, src.get(obj.assets_file, p))


def game_object(src, f, ptr):
    o = src.get(f, ptr)
    if o and o.type.name != "GameObject":
        ptr = o.read_typetree().get("m_GameObject")
        return src.get(o.assets_file, ptr) if ptr else None
    return o


def rig_candidates(src, row, student):
    names = {
        row[4].lower(),
        *(Path(p).parent.name.lower() for p in row[-2].split(" | ")),
    }
    names.update(
        re.split(r"_exs", x["source"], flags=re.IGNORECASE)[0].lower()
        for x in student["battles"]
    )
    files = {src.directory / x for x in row[-1].split(" | ")}
    for n in names:
        if n in ("", "timeline"):
            continue
        files.update(src.directory.glob(f"character-{n}-_mxload-prefabs-*"))
        files.update(src.directory.glob(f"prolog*-{n}-_mxprolog-*"))
        files.update(
            src.directory.glob(f"assets-_mx-characters-{n}-_mxdependency-prefabs-*")
        )
    choices = []
    for path in sorted(files):
        if not path.exists():
            continue
        f = asset(path)
        bindings = {}
        lights = []
        environments = []
        volumes = []
        binding_sets = []
        for o in f.objects.values():
            if o.type.name == "Light":
                lights.append(o)
                continue
            if o.type.name not in ("MonoBehaviour", "PlayableDirector"):
                continue
            d = o.read_typetree()
            if (
                d.get("m_IsGlobal")
                and "weight" in d
                and d.get("sharedProfile", {}).get("m_PathID")
            ):
                volumes.append(o)
            if "TimelineCharLight" in d and d["TimelineLight"]["m_PathID"]:
                environments.append(d)
            refs = [
                (r["key"]["m_PathID"], r["value"]) for r in d.get("m_SceneBindings", [])
            ]
            for entry in d.get("exSkillCutInBindingData", []):
                sequence = []
                for record in entry["valueList"]:
                    target = src.get(f, record["binding"])
                    if target is None:
                        break
                    target_go = game_object(src, f, record["binding"])
                    if target_go is None:
                        break
                    sequence.append(
                        (
                            target.type.name,
                            src.object_path(
                                target_go.assets_file.name.lower(), target_go.path_id
                            ),
                        )
                    )
                else:
                    indices = entry["keyList"]
                    if sequence and len(sequence) == len(indices):
                        binding_sets.append(list(zip(indices, sequence, strict=True)))
                refs.extend((r["localId"], r["binding"]) for r in entry["valueList"])
            for key, ptr in refs:
                go = game_object(src, f, ptr)
                if go:
                    bindings.setdefault(key, []).append(
                        src.object_path(go.assets_file.name.lower(), go.path_id)
                    )
        for env in environments:
            go = game_object(src, f, env["m_GameObject"])
            root = src.object_path(go.assets_file.name.lower(), go.path_id)
            if len(root) < 2:
                continue
            main = src.get(f, env["TimelineLight"])
            if not main:
                continue
            choices.append(
                (root, main, env, lights, bindings, f, names, volumes, binding_sets)
            )
    return choices


def rounded_rows(data):
    a = np.round(data, 6)
    inds = np.flatnonzero(np.r_[True, np.any(a[1:] != a[:-1], axis=1)])
    # Repeat the last frame of a held value before interpolating to a new key.
    inds = np.unique(np.r_[inds, np.maximum(0, inds - 1)])
    return [[int(i), *a[i].tolist()] for i in inds]


def curve_keys(curve):
    return [[k["time"], k["value"],
             k["inSlope"] if math.isfinite(k["inSlope"]) else None,
             k["outSlope"] if math.isfinite(k["outSlope"]) else None,
             k["weightedMode"], k["inWeight"], k["outWeight"]] for k in curve.get("m_Curve", [])]


def post_parameter(v, owner, compiler):
    if "texture" in v:
        cab, pid = reference(owner, v["texture"])
        if not pid:
            return {"v": "", "keys": []}
        binding, info = compiler.texture(cab, pid, "white")
        return {"v": binding, "keys": [], "sampler": info}
    if "rawValue" in v:
        if not v["screenCoordinate"]:
            raise ValueError("A world-space post-processing center needs the animated camera")
        raw = {axis: v["rawValue"][axis] for axis in "xy"}
    else:
        raw = v["value"]
    value = {"v": raw, "keys": []}
    if not v.get("curve"):
        return value
    if "valueGradient" in v:
        g = v["valueGradient"]
        if g["m_Mode"] not in (0, 1) or g["m_ColorSpace"] != -1:
            raise ValueError("Unsupported post-process gradient mode or color space")
        channels = {}
        for channel in "rgba":
            alpha = channel == "a"
            count = g["m_NumAlphaKeys" if alpha else "m_NumColorKeys"]
            pairs = [[g[f"{'a' if alpha else 'c'}time{i}"] / 65535, g[f"key{i}"][channel]]
                     for i in range(count)]
            channels[channel] = {"points": pairs, "fixed": g["m_Mode"] == 1}
        value["channels"] = channels
    elif "valueCurveX" in v or "valueCurveMin" in v:
        suffixes = ("X", "Y") if "valueCurveX" in v else ("Min", "Max")
        value["channels"] = {axis: {"keys": curve_keys(v["valueCurve" + suffix])}
                             for axis, suffix in zip("xy", suffixes)}
    else:
        value["keys"] = curve_keys(v["valueCurve"])
        if "min" in v or "max" in v:
            value["limits"] = [v.get("min"), v.get("max")]
    return value


def read_post(src, tracks, compiler):
    result = []
    for o, d in tracks:
        for c in d.get("m_Clips", []):
            a = src.get(o.assets_file, c["m_Asset"])
            if not a or a.type.name != "MonoBehaviour":
                continue
            ad = a.read_typetree()
            if "behaviour" not in ad:
                continue
            script = src.get(a.assets_file, ad["m_Script"])
            kind = POST.get(script.peek_name() if script else "")
            if kind is None:
                continue
            params = {name: post_parameter(v, a.assets_file, compiler)
                      for name, v in ad["behaviour"].items()
                      if isinstance(v, dict) and v.get("overrideState")}
            fades = {}
            for side in ("In", "Out"):
                duration = c.get("m_Blend" + side + "Duration", -1)
                if duration < 0:
                    duration = c.get("m_Ease" + side + "Duration", 0)
                if duration > 1e-5:
                    fades["fade" + side] = {"duration": duration, "keys": curve_keys(c["m_Mix" + side + "Curve"])}
            result.append(
                {
                    "kind": kind,
                    "start": c["m_Start"],
                    "duration": c["m_Duration"],
                    "in": c["m_ClipIn"],
                    "rate": c["m_TimeScale"],
                    "params": params,
                    **fades,
                }
            )
    return result


def indexed_timeline_outputs(src, timeline):
    """Follow TimelineAsset.GetOutputTracks, including marker and nested group tracks."""
    data = timeline.read_typetree()
    roots = [src.get(timeline.assets_file, ref) for ref in
             [data.get("m_MarkerTrack", {"m_FileID": 0, "m_PathID": 0}), *data["m_Tracks"]]]
    roots = [obj for obj in roots if obj is not None]
    flattened = []

    def append_level(objects, parent_type=None):
        level = []
        for obj in objects:
            row = obj.read_typetree()
            script = src.get(obj.assets_file, row["m_Script"])
            kind = script.peek_name() if script else None
            if kind != "GroupTrack" and kind != parent_type:
                flattened.append((obj.path_id, kind))
            level.append((obj, row, kind))
        for obj, row, kind in level:
            children = [src.get(obj.assets_file, ref) for ref in row.get("m_Children", [])]
            append_level([child for child in children if child is not None], kind)

    append_level(roots)
    return flattened


def indexed_scene_bindings(src, timeline, root, binding_sets):
    outputs = indexed_timeline_outputs(src, timeline)
    expected = {"AnimationTrack": "Animator", "ActivationTrack": "GameObject"}
    candidates = set()
    fully_bound = set()
    for sequence in binding_sets:
        pairs = []
        for index, (target_type, path) in sequence:
            if not 0 <= index < len(outputs) or path[0] != root[0]:
                break
            track_id, track_type = outputs[index]
            if track_type in expected and target_type != expected[track_type]:
                break
            if track_type in expected:
                pairs.append((track_id, path))
        else:
            if pairs:
                mapping = tuple(sorted(pairs))
                candidates.add(mapping)
                if len(pairs) == len(sequence):
                    fully_bound.add(mapping)
    # A prefab may contain bindings for several cut-ins. A ControlTrack cannot take
    # a generic scene binding. Prefer the set whose indices all accept their targets.
    choices = fully_bound or candidates
    if not choices:
        return {}
    shared = set.intersection(*(set(mapping) for mapping in choices))
    return dict(shared)


def infinite_root_offset(track):
    # AnimationPlayableAsset creates an AnimationOffsetPlayable inside the track offset.
    # Both rotations are serialized as Unity Euler angles (Z, X, Y application order).
    if track.get("m_TrackOffset") != 0:
        return None
    def vector(key):
        return np.array([track[key][axis] for axis in "xyz"])
    position = vector("m_InfiniteClipOffsetPosition")
    euler = vector("m_InfiniteClipOffsetEulerAngles")
    track_position = vector("m_Position")
    track_euler = vector("m_EulerAngles")
    if not any(np.any(v) for v in (position, euler, track_position, track_euler)):
        return None
    def rotation(angles):
        return Rotation.from_euler("zxy", angles[[2, 0, 1]], degrees=True)
    parent = rotation(track_euler)
    return parent.apply(position) + track_position, parent * rotation(euler)


def scene_control_clips(src, owner, timeline, root, tracks):
    """Resolve ControlPlayableAssets that switch an existing object on the donor."""
    controls = []
    for obj, track in tracks:
        script = src.get(obj.assets_file, track["m_Script"])
        if not script or script.peek_name() != "ControlTrack":
            continue
        for clip in track.get("m_Clips", []):
            playable = src.get(obj.assets_file, clip["m_Asset"])
            if not playable or playable.type.name != "MonoBehaviour":
                continue
            data = playable.read_typetree()
            prefab = data.get("prefabGameObject")
            if prefab and not prefab["m_PathID"] and data.get("active"):
                controls.append((playable.assets_file, data["sourceGameObject"], clip))
    if not controls:
        return []

    keys = {source["exposedName"] for _, source, _ in controls}
    bound, fallback = {}, {}
    for obj in owner.objects.values():
        if obj.type.name != "PlayableDirector":
            continue
        director = obj.read_typetree()
        same_timeline = reference(owner, director["m_PlayableAsset"]) == (
            timeline.assets_file.name.lower(), timeline.path_id
        )
        for key, ptr in director["m_ExposedReferences"]["m_References"]:
            if key not in keys:
                continue
            target = game_object(src, owner, ptr)
            if target:
                path = src.object_path(target.assets_file.name.lower(), target.path_id)
                if path[0] == root[0]:
                    (bound if same_timeline else fallback).setdefault(key, set()).add(path)

    result = []
    for source_file, source, clip in controls:
        key = source["exposedName"]
        paths = bound.get(key) or fallback.get(key)
        if not paths:
            target = game_object(src, source_file, source["defaultValue"])
            if target:
                path = src.object_path(target.assets_file.name.lower(), target.path_id)
                paths = {path} if path[0] == root[0] else None
        if paths and len(paths) == 1:
            result.append((key, next(iter(paths)), clip))
    return result


def rig_rank(rig, track_ids):
    root, _, _, _, bindings, _, names, _, _ = rig
    mapped = sum(any(path[0] == root[0] for path in bindings.get(i, [])) for i in track_ids)
    return mapped, root[0].lower() in names, not root[0].lower().startswith("cafe")


def lighting(src, phase, track, rigs, compiler, scene_meshes=None, actor_switches=None, material_slots=None, actor_morphs=None):
    timeline = container_timeline(src, track)
    tracks = [
        (o, d)
        for p in timeline.read_typetree()["m_Tracks"]
        for o, d in children(src, src.get(timeline.assets_file, p))
    ]
    pp = read_post(src, tracks, compiler)
    if not rigs:
        return {"fps": FPS, "lights": [], "post": pp}
    track_ids = {o.path_id for o, d in tracks}

    root, main, env, raw_lights, bindings, f, _names, volumes, binding_sets = max(
        rigs, key=lambda rig: rig_rank(rig, track_ids)
    )
    bindings = {**bindings}
    indexed = indexed_scene_bindings(src, timeline, root, binding_sets)
    for track_id, path in indexed.items():
        bindings.setdefault(track_id, [path])
    if not indexed:
        output_tracks = []
        for ref in timeline.read_typetree()["m_Tracks"]:
            output = src.get(timeline.assets_file, ref)
            d = output.read_typetree()
            script = src.get(output.assets_file, d["m_Script"])
            typ = {"AnimationTrack": "Animator", "ActivationTrack": "GameObject"}.get(
                script.peek_name() if script else ""
            )
            if typ:
                output_tracks.append((output.path_id, typ))
        expected = [typ for _, typ in output_tracks]
        matching = {
            tuple(path for _, path in seq)
            for entries in binding_sets
            for seq in [[target for _, target in entries]]
            if [typ for typ, _ in seq] == expected
            and all(path[0] == root[0] for _, path in seq)
        }
        if len(matching) == 1:
            for (key, _), path in zip(output_tracks, next(iter(matching)), strict=True):
                bindings.setdefault(key, [path])
    frames = round(phase["duration"] * FPS) + 1
    clock = np.arange(frames) / FPS
    camera = src.get(f, env["TimelineCamera"])
    if camera is None:
        candidates = []
        for obj in f.objects.values():
            if obj.type.name != "Camera":
                continue
            go = src.get(f, obj.read_typetree()["m_GameObject"])
            path = src.object_path(f.name.lower(), go.path_id)
            if path[:len(root)] == root:
                candidates.append(obj)
        if len(candidates) == 1:
            camera = candidates[0]
    cam_data = camera.read_typetree() if camera else None
    cam_go = src.get(camera.assets_file, cam_data["m_GameObject"]) if camera else None
    cam_path = (
        src.object_path(cam_go.assets_file.name.lower(), cam_go.path_id)
        if cam_go
        else ()
    )
    background = {HASH("m_BackGroundColor." + k): "background." + k for k in "rgba"}
    nodes = {}
    lightmap = {}
    volume_map = {}
    material_scripts = {}
    pipeline_configs = {}
    for obj in f.objects.values():
        if obj.type.name != "MonoBehaviour":
            continue
        v = obj.read_typetree()
        if v.get("pipelineConfigData", {}).get("m_PathID"):
            config = src.get(f, v["pipelineConfigData"])
            if config and config.read_typetree().get("SetShadowDistance"):
                pipeline_configs[obj.path_id] = (obj, config.read_typetree()["ShadowDistance"])
        if not v.get("PropertyName") or not v.get("Renderer", {}).get("m_PathID"):
            continue
        script = src.get(f, v["m_Script"])
        if script and script.peek_name() in ("FxMaterialAnimateColor", "FxMaterialAnimateFloat"):
            material_scripts[obj.path_id] = obj
    material_map = {}
    fields = {HASH("Color." + k): "Color." + k for k in "rgba"}
    fields.update({HASH("Float"): "Float", HASH("m_Enabled"): "componentEnabled"})
    renderer_types = set(scene_meshes.renderer_types) if scene_meshes is not None else set()
    if actor_switches is not None:
        renderer_types.update(("SkinnedMeshRenderer", "MeshRenderer"))
    renderers = [o for o in f.objects.values() if o.type.name in renderer_types]
    actor_renderers = {}
    scene_renderers = {}
    # CharacterLight uploads its own transform's negative forward axis. Some
    # cut-ins animate it independently of the visible directional light.
    character = src.get(f, env["TimelineCharLight"])
    char_path = None
    owners = [*raw_lights, *volumes, *material_scripts.values(), *renderers,
              *(obj for obj, _ in pipeline_configs.values())]
    shadow_loaders = {}
    if character and character.read_typetree()["m_Enabled"]:
        owners.append(character)
    for o in owners:
        d = o.read_typetree()
        go = game_object(src, o.assets_file, d["m_GameObject"])
        path = src.object_path(go.assets_file.name.lower(), go.path_id)
        is_material = o.path_id in material_scripts and o.assets_file == f
        is_actor = (actor_switches is not None and o.type.name in renderer_types and path and
                    path[0] == root[0] and path[:len(root)] != root)
        if path[: len(root)] != root and o != main and not is_actor and not (is_material and path[0] == root[0]):
            continue
        if o.type.name in ("MeshRenderer", "SkinnedMeshRenderer", "ParticleSystemRenderer"):
            if is_actor:
                actor_renderers[path] = d
            else:
                scene_renderers[path] = (go, d)
        elif is_material:
            renderer = src.get(f, d["Renderer"])
            refs = renderer.read_typetree()["m_Materials"]
            if not 0 <= d["MaterialIndex"] < len(refs):
                continue
            material = src.get(renderer.assets_file, refs[d["MaterialIndex"]])
            if material is None:
                continue
            material_map.setdefault(path, []).append((d, material.peek_name()))
        elif o.path_id in pipeline_configs and o.assets_file == f:
            shadow_loaders[path] = (d, pipeline_configs[o.path_id][1])
        elif o == character:
            char_path = path
        elif o.type.name == "Light":
            lightmap[path] = (o, d)
        else:
            volume_map[path] = (o, d)
        while go and path not in nodes:
            gd = go.read_typetree()
            tr = next(
                v
                for r in gd["m_Component"]
                if (v := src.get(go.assets_file, r["component"]))
                and v.type.name == "Transform"
            )
            td = tr.read_typetree()
            nodes[path] = {
                "p": list(td["m_LocalPosition"].values()),
                "q": list(td["m_LocalRotation"].values()),
                "s": list(td["m_LocalScale"].values()),
                "on": float(gd["m_IsActive"]),
            }
            parent = src.get(tr.assets_file, td["m_Father"])
            go = (
                game_object(
                    src, parent.assets_file, parent.read_typetree()["m_GameObject"]
                )
                if parent
                else None
            )
            path = path[:-1]
    suffix = {}
    for path in nodes:
        for i in range(len(path) + 1):
            suffix.setdefault(HASH("/".join(path[i:])), []).append(path)
    if cam_path and cam_path not in nodes:
        for i in range(len(cam_path) + 1):
            suffix.setdefault(HASH("/".join(cam_path[i:])), []).append(cam_path)
    curves = {}
    morph_defaults = {}
    unknown = set()
    renderer_events = RendererEvents(src, f, root) if actor_switches is not None else None
    renderer_curves = RendererPropertyCurves(src, f, root, frames)
    parent_bind = {}
    for o, tr in tracks:
        binding = [v for v in bindings.get(o.path_id, []) if v[0] == root[0]]
        mount = (
            binding[0]
            if binding and len(set(binding)) == 1
            else parent_bind.get(tr.get("m_Parent", {}).get("m_PathID"))
        )
        parent_bind[o.path_id] = mount
        segments = []
        infinite = tr.get("m_InfiniteClip")
        if infinite and infinite["m_PathID"]:
            segments.append(
                (
                    src.get(o.assets_file, infinite),
                    0,
                    phase["duration"] + 1,
                    tr.get("m_InfiniteClipTimeOffset", 0),
                    1,
                    None,
                )
            )
        for c in tr.get("m_Clips", []):
            if not mount and renderer_events is None:
                continue
            a = src.get(o.assets_file, c["m_Asset"])
            if a:
                ref = a.read_typetree().get("m_Clip")
                if ref:
                    segments.append(
                        (
                            src.get(a.assets_file, ref),
                            c["m_Start"],
                            c["m_Duration"],
                            c["m_ClipIn"],
                            c["m_TimeScale"],
                            c,
                        )
                    )
        for clip, start, duration, offset, speed, timeline_clip in segments:
            if not clip or clip.type.name != "AnimationClip":
                continue
            data = clip.read_typetree()
            if renderer_events is not None and any(e["functionName"] in renderer_events.methods for e in data.get("m_Events", [])):
                receiver = mount or renderer_events.unbound_body(data)
                renderer_events.add(data["m_Events"], receiver, start, duration, offset, speed, FPS)
            if not mount and not (infinite and clip.path_id == infinite["m_PathID"]):
                continue
            bs = data["m_ClipBindingConstant"]["genericBindings"]
            selected = []
            pointer_channels = []
            property_bindings = []
            material_channels = []
            column = 0
            for b in bs:
                ty, a, h = b["typeID"], b["attribute"], b["path"]
                width = (
                    4 if ty == 4 and a == 2 else 3 if ty == 4 and a in (1, 3, 4) else 1
                )
                if ty in (23, 137) and b["customType"] == 21 and b["isPPtrCurve"]:
                    pointer_channels.append((b, column))
                if ty in (23, 137) and b["customType"] == 22:
                    property_bindings.append((b, column))
                    material_channels.extend((key, column) for key in renderer_curves.bindings(b, mount))
                path = (*mount,) if h == 0 and mount else None
                if h:
                    paths = suffix.get(h, [])
                    if mount:
                        paths = [
                            x
                            for x in paths
                            if x[: len(mount)] == mount
                            and HASH("/".join(x[len(mount) :])) == h
                        ]
                    if len(paths) == 1:
                        path = paths[0]
                if path in nodes or (path == cam_path and ty == 20):
                    prop = (
                        {1: "p", 2: "q", 3: "s", 4: "e"}.get(a)
                        if ty == 4
                        else LIGHT_PROPS.get(a)
                        if ty == 108
                        else fields.get(a)
                        if ty == 114 and (path in material_map or path in shadow_loaders)
                        else background.get(a)
                        if ty == 20
                        else "rendererEnabled"
                        if ty in (23, 137, 199) and (path in scene_renderers or path in actor_renderers) and a == HASH("m_Enabled")
                        else "on"
                        if ty == 1 and a == HASH("m_IsActive")
                        else None
                    )
                    if ty == 114 and path in volume_map and a in (HASH("weight"), HASH("m_Enabled")):
                        # The track and the prefab may contain separate copies of the same MonoScript.
                        script = src.get(clip.assets_file, b["script"])
                        script_data = script.read_typetree() if script else {}
                        if (script_data.get("m_Namespace"), script_data.get("m_ClassName")) == ("UnityEngine.Rendering", "Volume"):
                            prop = "volumeWeight" if a == HASH("weight") else "volumeEnabled"
                    if actor_morphs is not None and ty == 137 and b["customType"] == 20 and path in actor_renderers:
                        renderer = actor_renderers[path]
                        mesh = src.get(f, renderer["m_Mesh"])
                        if mesh:
                            weights = renderer["m_BlendShapeWeights"]
                            for i, channel in enumerate(mesh.read().m_Shapes.channels):
                                if channel.nameHash == a:
                                    prop = "blendShape." + channel.name
                                    morph_defaults[path, prop] = weights[i] if i < len(weights) else 0
                                    break
                    if prop:
                        selected.append((path, prop, column, width, b))
                    elif ty == 108 and a not in INDIRECT_OR_UNUSED_LIGHT:
                        # A shadow clip distance cannot affect a light that never casts shadows.
                        no_shadow = path in lightmap and not lightmap[path][1]["m_Shadows"]["m_Type"]
                        if a != SHADOW_NEAR_PLANE or not no_shadow:
                            unknown.add(a)
                column += width
            if not selected and not material_channels and not (pointer_channels and (material_slots or property_bindings)):
                continue
            mask = (clock >= start - 1e-6) & (clock <= start + duration + 1e-6)
            if not np.any(mask):
                continue
            mu = data["m_MuscleClip"]
            times = np.clip(
                (clock[mask] - start) * speed + offset,
                mu["m_StartTime"],
                mu["m_StopTime"],
            )
            samples = sample_curves(mu["m_Clip"]["data"], times)
            if samples.shape[1] != column:
                continue
            for binding, at in pointer_channels:
                refs = data["m_ClipBindingConstant"]["pptrCurveMapping"]
                if material_slots is not None:
                    material_slots.add(f, mount, binding, clip.assets_file, refs, mask, samples[:, at])
                # An animated renderer property block is also read by a temporarily
                # assigned material, including properties absent from the mesh's bind material.
                matches = [(prop, col) for prop, col in property_bindings if prop["path"] == binding["path"]]
                if matches:
                    changed = [refs[i] for i in np.unique(np.rint(samples[:, at]).astype(int))]
                    for prop, col in matches:
                        original = set(renderer_curves.bindings(prop, mount))
                        keys = renderer_curves.bindings(prop, mount, changed, clip.assets_file)
                        for key in set(keys) - original:
                            renderer_curves.variant_targets.add(key[1])
                            material_channels.append((key, col))
            for key, at in material_channels:
                renderer_curves.set_samples(key, mask, samples[:, at])
            offset_pose = (infinite_root_offset(tr) if infinite and clip.path_id == infinite["m_PathID"]
                           and data.get("m_HasGenericRootTransform") else None)
            for path, prop, at, width, binding in selected:
                values = samples[:, at : at + width]
                if prop == "e":
                    values = binding_euler_rotation(binding, values).as_quat()
                    prop, width = "q", 4
                if offset_pose is not None and path == mount:
                    offset_position, offset_rotation = offset_pose
                    if prop == "p":
                        values = offset_rotation.apply(values) + offset_position
                    elif prop == "q":
                        values = (offset_rotation * Rotation.from_quat(values)).as_quat()
                arr = curves.setdefault((path, prop), np.full((frames, width), np.nan))
                arr[mask] = values
                if prop in ("volumeWeight", "volumeEnabled") and timeline_clip:
                    # The authored pre/post extrapolation intervals stop at the neighbouring clips.
                    for side, boundary, endpoint, direction in (
                        ("Pre", start, offset, -1),
                        ("Post", start + duration, offset + duration * speed, 1),
                    ):
                        if timeline_clip.get(f"m_{side}ExtrapolationMode") != 1:  # TimelineClip.Hold
                            continue
                        distance = direction * (clock - boundary)
                        hold = (distance > 1e-6) & (distance <= timeline_clip[f"m_{side}ExtrapolationTime"] + 1e-6)
                        if hold.any():
                            at_endpoint = np.clip([endpoint], mu["m_StartTime"], mu["m_StopTime"])
                            arr[hold] = sample_curves(mu["m_Clip"]["data"], at_endpoint)[0, at:at+width]

    def sample(path, prop, base):
        val = (
            np.broadcast_to(np.atleast_1d(base), (frames, len(np.atleast_1d(base))))
            .copy()
            .astype(float)
        )
        if (arr := curves.get((path, prop))) is not None:
            np.copyto(val, arr, where=np.isfinite(arr))
        return val

    worlds = {}
    camera_children = {}
    active = {}
    for path in sorted(nodes, key=len):
        node = nodes[path]
        q = sample(path, "q", node["q"])
        q /= np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-10)
        r = Rotation.from_quat(q).as_matrix()
        m = np.broadcast_to(np.eye(4), (frames, 4, 4)).copy()
        m[:, :3, :3] = r * sample(path, "s", node["s"])[:, None, :]
        m[:, :3, 3] = sample(path, "p", node["p"])
        worlds[path] = worlds[path[:-1]] @ m if path[:-1] in worlds else m
        if scene_meshes is not None and cam_path and path[:len(cam_path)] == cam_path:
            if path == cam_path:
                camera_children[path] = np.broadcast_to(np.eye(4), m.shape).copy()
                for axis in range(3):
                    camera_children[path][:, axis, axis] = np.linalg.norm(worlds[path][:, :3, axis], axis=1)
            else:
                camera_children[path] = camera_children[path[:-1]] @ m
        active[path] = sample(path, "on", node["on"])[:, 0] > 0.5
        if path[:-1] in active:
            active[path] &= active[path[:-1]]
    # The engine enables EX_Root for the cut-in. Child activation follows its animated hierarchy.
    activations = {}
    # Unity Timeline's DiscreteTime uses integer picosecond ticks and exclusive ends.
    tick = 1e-12
    control_time = np.minimum((clock / tick + 0.5).astype(np.int64),
                              int(phase["duration"] / tick + 0.5) - 1)
    for _, path, clip in scene_control_clips(src, f, timeline, root, tracks):
        start = clip["m_Start"]
        first = int(start / tick + 0.5)
        end = int((start + clip["m_Duration"]) / tick + 0.5)
        on = (control_time >= first) & (control_time < end)
        if path in activations:
            activations[path] |= on
        else:
            activations[path] = on
    for o, tr in tracks:
        path = parent_bind.get(o.path_id)
        script = src.get(o.assets_file, tr["m_Script"])
        if path and script and script.peek_name() == "ActivationTrack":
            spans = tr.get("m_Clips", [])
            activations[path] = (
                np.logical_or.reduce(
                    [
                        (control_time >= int(x["m_Start"] / tick + 0.5))
                        & (control_time < int((x["m_Start"] + x["m_Duration"]) / tick + 0.5))
                        for x in spans
                    ],
                    axis=0,
                )
                if spans
                else np.zeros(frames, bool)
            )

    def active_under_root(path):
        enabled = np.ones(frames, bool)
        first = len(root) + 1 if path[:len(root)] == root else 2
        for i in range(first, len(path) + 1):
            sub = path[:i]
            if sub in nodes:
                # TimelineEnvironment turns on the original camera rig before the director plays.
                default = True if cam_path[:i] == sub else nodes[sub]["on"]
                enabled &= activations.get(sub, sample(sub, "on", default)[:, 0] > 0.5)
        return enabled

    if actor_morphs is not None:
        for (path, prop), rest in morph_defaults.items():
            weights = sample(path, prop, rest) / 100
            actor_morphs.append((path, prop.removeprefix("blendShape."), rounded_rows(weights)))
    if actor_switches is not None:
        ancestors = {path[:end] for path in actor_renderers for end in range(2, len(path) + 1)}
        for path in sorted(ancestors):
            if path in activations or (path, "on") in curves:
                enabled = activations.get(path, sample(path, "on", nodes[path]["on"])[:, 0] > .5)
                actor_switches.append((path, "object", enabled))
            if path in actor_renderers and (path, "rendererEnabled") in curves:
                enabled = sample(path, "rendererEnabled", actor_renderers[path]["m_Enabled"])[:, 0] > .5
                actor_switches.append((path, "renderer", enabled))
        renderer_events.apply(actor_switches, frames)
    if scene_meshes is not None:
        if cam_data:
            scene_meshes.main_mask = cam_data["m_CullingMask"]["m_Bits"]
        for path, (go, data) in scene_renderers.items():
            visible = active_under_root(path) & (sample(path, "rendererEnabled", data["m_Enabled"])[:, 0] > .5)
            scene_meshes.add(path, go, data, visible, camera_children.get(path, worlds[path]),
                             path in camera_children, renderer_curves.tracks(rounded_rows, path))

    profiles = []
    kinds = {
        "DepthOfField": "dof",
        "ChromaticAberration": "chromatic",
        "LensDistortion": "distortion",
        "Vignette": "vignette",
        "ColorAdjustments": "color",
        "Bloom": "bloom",
        "MotionBlur": "motion",
        "FilmGrain": "grain",
        "PaniniProjection": "panini",
        "SplitToning": "split",
        "ShadowsMidtonesHighlights": "ranges",
        "ChannelMixer": "mixer",
        "ColorCurves": "curves",
        **{key.removesuffix("BehaviourPlayableAsset"): kind for key, kind in POST.items() if kind.startswith("mx")},
    }
    for path, (o, d) in sorted(
        volume_map.items(), key=lambda item: item[1][1]["priority"]
    ):
        enabled = active_under_root(path) & (sample(path, "volumeEnabled", d["m_Enabled"])[:, 0] > 0.5)
        weights = np.clip(sample(path, "volumeWeight", d["weight"])[:, 0], 0, 1)
        if not np.any(enabled):
            continue
        profile = src.get(o.assets_file, d["sharedProfile"])
        if profile is None:
            continue
        spans = np.flatnonzero(np.diff(np.r_[False, enabled, False])).reshape(-1, 2)
        for ref in profile.read_typetree().get("components", []):
            component = src.get(profile.assets_file, ref)
            if component is None:
                continue
            cd = component.read_typetree()
            kind = kinds.get(component.peek_name())
            if not kind or not cd.get("active"):
                continue
            params = {
                k: post_parameter({"texture": v["m_Value"]}, component.assets_file, compiler) if k == "maskTexture"
                else {"v": json.dumps({"keys": curve_keys(v["m_Value"]["m_Curve"]),
                                       "zero": v["m_Value"]["m_ZeroValue"]}, separators=(",", ":")), "keys": []}
                if kind == "curves" else {"v": v["m_Value"], "keys": []}
                for k, v in cd.items()
                if isinstance(v, dict)
                and v.get("m_OverrideState")
                and "m_Value" in v
                and not (isinstance(v["m_Value"], dict) and "m_PathID" in v["m_Value"])
            }
            if not params:
                continue
            for start, end in spans:
                local_weights = weights[start:end]
                if not np.any(local_weights):
                    continue
                weight_keys = rounded_rows(local_weights[:, None]) if np.ptp(local_weights) > 1e-6 else []
                profiles.append(
                    {
                        "kind": kind,
                        "start": start / FPS,
                        "duration": (end - start) / FPS,
                        "in": 0,
                        "rate": 1,
                        "params": params,
                        "profile": profile.peek_name(),
                        "weight": round(float(local_weights[0]), 6),
                        **({"weightKeys": [[round((start + frame) / FPS, 6), value] for frame, value in weight_keys]}
                           if weight_keys else {}),
                    }
                )
    pp = profiles + pp
    lights = []
    main_active = None
    directional_powers = []
    for path, (o, d) in lightmap.items():
        m = worlds[path]
        pos = m[:, :3, 3] * [-1, 1, 1]
        direction = m[:, :3, 2] * [-1, 1, 1]
        direction /= np.maximum(np.linalg.norm(direction, axis=1, keepdims=True), 1e-9)
        col = np.column_stack(
            [sample(path, "m_Color." + k, d["m_Color"][k]) for k in "rgb"]
        )
        power = sample(path, "m_Intensity", d["m_Intensity"])[:, 0]
        # TimelineEnvironment.OnPlayed enables its bound TimelineLight when it
        # replaces the battle scene's main light. Authored enable curves still apply.
        initial_enabled = 1 if o.path_id == main.path_id else d["m_Enabled"]
        enabled = sample(path, "m_Enabled", initial_enabled)[:, 0] > 0.5
        active = enabled & active_under_root(path)
        power *= active
        if o.path_id == main.path_id:
            main_active = active
        elif d["m_Type"] == 1 and np.any(power > 0):
            directional_powers.append((path[-1], power))
        if not np.any(power > 0) and o.path_id != main.path_id:
            continue
        light_options = {}
        go = game_object(src, f, d["m_GameObject"])
        for component in go.read_typetree()["m_Component"]:
            behaviour = src.get(f, component["component"])
            if not behaviour or behaviour.type.name != "MonoBehaviour":
                continue
            options = behaviour.read_typetree()
            if "m_SoftShadowQuality" in options and "m_UsePipelineSettings" in options:
                light_options["softShadowQuality"] = options["m_SoftShadowQuality"]
                if not options["m_UsePipelineSettings"]:
                    light_options["ownShadowBias"] = True
                break
        sh = d["m_Shadows"]
        body = np.column_stack(
            (
                pos,
                direction,
                col,
                power,
                sample(path, "m_Range", d["m_Range"]),
                sample(path, "m_SpotAngle", d["m_SpotAngle"]),
                sample(path, "m_InnerSpotAngle", d["m_InnerSpotAngle"]),
                sample(path, "m_Shadows.m_Strength", sh["m_Strength"]),
            )
        )
        lights.append(
            {
                "name": path[-1],
                "type": d["m_Type"],
                "main": o.path_id == main.path_id,
                "shadows": sh["m_Type"],
                "bias": sh["m_Bias"],
                "normalBias": sh["m_NormalBias"],
                **light_options,
                "keys": rounded_rows(body),
            }
        )
    result = {
        "fps": FPS,
        "lights": lights,
        "post": pp,
        "unknownLightAttributes": sorted(unknown),
    }
    shadow_distances = []
    for path, (loader, distance) in shadow_loaders.items():
        on = active_under_root(path) & (sample(path, "componentEnabled", loader["m_Enabled"])[:, 0] > 0.5)
        starts = np.flatnonzero(on & ~np.r_[False, on[:-1]])
        ends = np.flatnonzero(on & ~np.r_[on[1:], False]) + 1
        shadow_distances.extend([int(start), int(end), distance] for start, end in zip(starts, ends))
    if shadow_distances:
        result["shadowDistances"] = sorted(shadow_distances)
    if main_active is not None and directional_powers:
        # ForwardLights selects the brightest visible directional light if the sun is inactive.
        names, powers = zip(*directional_powers)
        powers = np.stack(powers)
        strongest = np.where(~main_active & (powers.max(axis=0) > 0), powers.argmax(axis=0), -1)
        bounds = np.r_[0, np.flatnonzero(np.diff(strongest)) + 1, len(strongest)]
        overrides = [[int(a), int(b), names[strongest[a]]] for a, b in zip(bounds[:-1], bounds[1:])
                     if strongest[a] >= 0]
        if overrides:
            result["mainLightOverrides"] = overrides
    if char_path:
        main_path = next(path for path, (lamp, _) in lightmap.items() if lamp == main)
        if char_path != main_path:
            # Inactive CharacterLight does not write a direction uniform.
            direction = worlds[char_path][:, :3, 2] * [-1, 1, 1]
            main_direction = worlds[main_path][:, :3, 2] * [-1, 1, 1]
            on = active_under_root(char_path)
            if np.any(on) and not np.allclose(direction[on], main_direction[on], atol=1e-5):
                result["characterLightDirection"] = rounded_rows(np.column_stack((direction, on)))
    actor_materials = []
    for path, writers in material_map.items():
        for data, target in writers:
            on = active_under_root(path) & (sample(path, "componentEnabled", data["m_Enabled"])[:, 0] > 0.5)
            if not np.any(on):
                continue
            starts = np.flatnonzero(on & ~np.r_[False, on[:-1]])
            stops = np.flatnonzero(on & ~np.r_[on[1:], False]) + 1
            values = (np.column_stack([sample(path, "Color." + k, data["Color"][k])[:, 0] for k in "rgba"])
                      if "Color" in data else sample(path, "Float", data["Float"]))
            actor_materials.append({
                "target": target.lower(), "property": data["PropertyName"],
                "active": [[int(i), int(j)] for i, j in zip(starts, stops)],
                "keys": rounded_rows(values),
            })
    actor_materials.extend(renderer_curves.actor_tracks(rounded_rows))
    if actor_materials:
        result["actorMaterials"] = actor_materials
    if cam_data:
        result["cullingMask"] = cam_data["m_CullingMask"]["m_Bits"]
    # The EX environment has no skybox material. URP clears these base cameras
    # with the camera color for either Skybox or SolidColor clear flags.
    if cam_data and cam_data["m_ClearFlags"] in (1, 2):
        result["background"] = rounded_rows(
            np.column_stack(
                [
                    sample(
                        cam_path, "background." + k, cam_data["m_BackGroundColor"][k]
                    )
                    for k in "rgba"
                ]
            )
        )
    return result


def fx_lights(file):
    def read(fmt):
        return struct.unpack(fmt, stream.read(struct.calcsize(fmt)))

    def name():
        n = 0
        shift = 0
        while True:
            b = stream.read(1)[0]
            n |= (b & 127) << shift
            if b < 128:
                break
            shift += 7
        return stream.read(n).decode()

    records = {}
    with file.open("rb") as stream:
        if stream.read(4) != b"EXLT":
            raise ValueError(file)
        version, fps, frames = read("<iii")
        if version != 1:
            raise ValueError(file)
        for t in range(frames):
            for _ in range(read("<i")[0]):
                key = name()
                ty, sh, bias, normal = read("<iiff")
                row = read("<14f")
                if key not in records:
                    data = np.tile(row, (frames, 1))
                    data[:, 9] = 0
                    records[key] = (
                        {
                            "name": key,
                            "type": ty,
                            "main": False,
                            "shadows": sh,
                            "bias": bias,
                            "normalBias": normal,
                            "fps": fps,
                            "prefab": True,
                        },
                        data,
                    )
                records[key][1][t] = row
        if stream.read(1):
            raise ValueError(file)
    return [dict(meta, keys=rounded_rows(data)) for meta, data in records.values()]


def run(args):
    src = Sources(args.bundles)
    roster = json.loads(args.roster.read_text())
    tracks = json.loads(args.tracks.read_text())
    rows = {
        r[0]: r
        for r in list(
            csv.reader(args.index.open(encoding="utf-8-sig"), delimiter="\t")
        )[1:]
    }
    args.output.mkdir(exist_ok=True)
    report = {}
    compiler = Compiler(src, args.output)
    measured_skins = json.loads(args.measured_skins.read_bytes()) if args.measured_skins else {}
    for st in roster:
        if args.ids and st["id"] not in args.ids:
            continue
        rigs = rig_candidates(src, rows[st["id"]], st)
        for phase, track in zip(st["cutins"], tracks[st["id"]], strict=True):
            if not phase.get("shot") or not track["uri"]:
                continue
            shot = phase["shot"]["id"]
            v = lighting(src, phase, track, rigs, compiler)
            if shot in measured_skins:
                v.setdefault("actorMaterials", []).extend(measured_skins[shot]["tracks"])
            if args.captures:
                file = args.captures / (shot + "/lights.exlights")
                if not file.is_file():
                    raise FileNotFoundError(file)
                v["lights"].extend(fx_lights(file))
            if v["lights"] or v["post"]:
                (args.output / (shot + "-lighting.json")).write_text(
                    json.dumps(v, separators=(",", ":"), allow_nan=False)
                )
            report[shot] = [len(v["lights"]), len(v["post"])]
        print(st["id"], flush=True)
    if args.casts and not args.ids:
        for file in args.casts.glob("*/lights.exlights"):
            lights = fx_lights(file)
            shot = file.parent.name
            if lights:
                (args.output / (shot + "-lighting.json")).write_text(
                    json.dumps(
                        {"fps": FPS, "lights": lights, "post": []},
                        separators=(",", ":"),
                        allow_nan=False,
                    )
                )
                report[shot] = [len(lights), 0]
    if args.manifest and not args.ids:
        args.manifest.write_text(
            json.dumps(
                sorted(k for k, (n, m) in report.items() if n or m),
                separators=(",", ":"),
            )
            + "\n"
        )
    print(
        "shots",
        len(report),
        "light",
        sum(n > 0 for n, _ in report.values()),
        "post",
        sum(n > 0 for _, n in report.values()),
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for n in ("bundles", "roster", "index", "tracks", "output"):
        p.add_argument(n, type=Path)
    p.add_argument("ids", nargs="*")
    p.add_argument("--manifest", type=Path)
    p.add_argument("--captures", type=Path)
    p.add_argument("--measured-skins", type=Path, help="Optional original-material tracks fitted to gameplay reference frames")
    p.add_argument("--casts", type=Path)
    run(p.parse_args())
