"""Resolve playable directors, per-actor windows and camera cuts from local bundles."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import re

import numpy as np
import UnityPy
from scipy.spatial.transform import Rotation

from build_jp_ex import schedule
from build_recast_library import asset, json_bytes, slug
from extract_ex_camera import file_lookup, camera_rig
from recast_rigs import model_documents
from recast_gestures import bake_gestures
from recast_story import OUTTAKES, link_native_stories, link_story_sets


def read_tracks(root, resolve):
    def visit(obj, ancestors):
        if not obj or obj.path_id in ancestors:
            return
        tree = obj.read_typetree()
        if tree.get("m_Muted"):
            return
        for segment in tree.get("m_Clips", []):
            playable = resolve(obj.assets_file, segment["m_Asset"])
            clip = playable and playable.read_typetree().get("m_Clip")
            if not clip or not isinstance(clip, dict):
                continue
            source = resolve(playable.assets_file, clip)
            if source and source.type.name == "AnimationClip":
                yield obj, source, segment
        for child in tree.get("m_Children", []):
            yield from visit(resolve(obj.assets_file, child), ancestors | {obj.path_id})
    for track in root.read_typetree()["m_Tracks"]:
        yield from visit(resolve(root.assets_file, track), set())


# Adjustments in local lens space, shared by both edits of the same shot.
# The city director targets a giant machine's torso. A student has a much
# larger head relative to that reference body. Dolly to preserve expressions,
# without changing the field of view, rotation, shot duration or actor marks.
# B_01_02 in the room otherwise points at a wall behind the first speaker.
RECAST_FRAMING = {
    "NP0229_Cutin_Cam_B_01_02": (.43, -.06, 1.33),
    # Restored inserts include extreme crops. The original binary remains
    # available when the viewer deliberately chooses the unmodified lens.
    "NP0229_Cutin_Cam_B_01_01": (0, -.24, .52),
    "NP0229_Cutin_Cam_B_02_10": (0, -.12, .54),
    "NP0229_Cutin_Cam_B_03_01": (0, -.28, 1.85),
    "NP0229_Cutin_Cam_B_03_09": (0, -.14, 1.16),
    "NP0229_Cutin_Cam_B_03_10": (.09, -.10, 1.06),
    "NP0229_Cutin_Cam_B_03_11": (-.1, -.1, .96),
    "NP0229_Cutin_Cam_B_03_12": (0, .08, 3.8),
    # Keep the iris within the 10 degree close-up in both edits.
    "NP0229_Cutin_Cam_B_03_03": (-.49, .30, 1.75),
    "A01_00_Cutin_EN0012_Cam": (0, 0, 3),
    # The second machine steps directly over the lens. Preserve the low
    # angle while keeping the passing foot from filling the entire crop.
    "A03_00_Cutin_EN0012_Cam": (0, 1, 9),
    "A05_00_Cutin_EN0012_Cam": (0, 0, 4),
    "A05_03_Cutin_EN0012_Cam": (0, 2.1, 6),
    "A05_05_Cutin_EN0012_Cam": (4, 8, 31),
    "A05_06_Cutin_EN0012_Cam": (0, 0, 6),
    "A07_00_Cutin_EN0012_Cam": (0, 7, 24),
    "A08_00_Cutin_EN0012_Cam": (0, 2.5, 29),
    "A09_00_Cutin_EN0012_Cam": (0, .65, 9),
    "A10_00_Cutin_EN0012_Cam": (0, 1.4, 11),
    "B03_00_Cutin_EN0012_Cam": (0, 1.6, 11),
    "B04_00_Cutin_EN0012_Cam": (0, 4, 1),
    # Allow room for the substituted head during the orbit behind the actor.
    "B08_01_Cutin_EN0012_Cam": (0, 3.4, 15),
    "B09_00_Cutin_EN0012_Cam": (0, 1.3, 6),
    "B10_00_Cutin_EN0012_Cam": (0, 1.8, 12),
    "B12_00_Cutin_EN0012_Cam": (0, 5, 18),
    "B14_00_Cutin_EN0012_Cam": (-6, 6, 10),
}


def camera_data(cameras, parts, duration, output, name):
    fps = 60
    times = np.arange(round(duration * fps) + 1) / fps
    values = np.empty((len(times), 10), dtype="<f4")
    cuts, moves = [], []
    # Match the actor and scenery tolerance for Unity's sub-microsecond
    # serialization noise. Preserve genuinely fractional edit points.
    aligned = []
    for source, segment in parts:
        start = segment["m_Start"]
        tick = round(start * fps) / fps
        if 1e-7 < start - tick <= 1e-6:
            segment = {**segment, "m_Start": tick}
        aligned.append((source, segment))
    for clip, index, local in schedule(aligned, times):
        muscle = clip.read_typetree()["m_MuscleClip"]
        local = np.clip(local + muscle["m_StartTime"], muscle["m_StartTime"], muscle["m_StopTime"])
        for root in cameras:
            try:
                raw, _, _ = camera_rig(root, clip, duration, times=local, include_planes=True)
            except ValueError:
                continue
            values[index] = np.frombuffer(raw, dtype="<f4").reshape(-1, 10)
            break
        else:
            raise ValueError("No matching lens for " + clip.peek_name())
        if index[0]:
            cuts.append(int(index[0]))
        if clip.peek_name() in RECAST_FRAMING:
            moves.append((index, RECAST_FRAMING[clip.peek_name()]))
    if not np.isfinite(values).all():
        raise ValueError("Invalid camera")
    original = asset(output, values.tobytes(), ".bin")
    if name == "ScCutScene_52000_03_B_02_09":
        # The unused insert looks at the sky, 13-16 m above both characters.
        # Keep its moving lens direction, but follow the action at stage level.
        values[:, :3] = [0, -.55, -.4] + Rotation.from_quat(values[:, 3:7]).apply([0, 0, 9.2])
    for index, move in moves:
        values[index, :3] += Rotation.from_quat(values[index, 3:7]).apply(move)
    if name == "ScCutScene_13000_03a" and cuts:
        # This take starts outside the train. The lens sits 4 cm from its
        # shell, with the two actors 2 m away. Clear only the near shell for
        # this camera cut, leaving the car intact for other views and edits.
        near = values[:cuts[0], 8]
        np.maximum(near, .8, out=near)
    adjusted = asset(output, values.tobytes(), ".bin")
    camera = dict(file=adjusted, fps=fps, cuts=cuts)
    if adjusted != original:
        camera["original"] = original
    return camera


def stories(directory, actions, output):
    files = sorted(p for p in directory.glob("*-prodresources-*.bundle")
                   if re.search("-(?:timelines|animationclips|prefabs)-", p.name))
    if not files:
        return []
    env = UnityPy.load(*map(str, files))
    resolve = file_lookup(env)
    cinema = {a["name"]: a for a in actions if a["kind"] == "story"}
    cameras, directors, timelines = [], {}, []
    loose_lenses = {}
    for obj in env.objects:
        if obj.type.name == "AnimationClip" and obj.peek_name().startswith("NP0229_Cutin_Cam_B_"):
            loose_lenses[obj.peek_name()] = obj
        if obj.type.name == "Animator":
            go = resolve(obj.assets_file, obj.read_typetree()["m_GameObject"])
            if go and "cam" in go.peek_name().lower():
                cameras.append(go)
        if obj.type.name == "PlayableDirector":
            tree = obj.read_typetree()
            source = resolve(obj.assets_file, tree["m_PlayableAsset"])
            if not source:
                continue
            for pair in tree["m_SceneBindings"]:
                track = resolve(obj.assets_file, pair["key"])
                actor = resolve(obj.assets_file, pair["value"])
                if not track or not actor or actor.type.name != "Animator":
                    continue
                go = resolve(actor.assets_file, actor.read_typetree()["m_GameObject"])
                if go:
                    directors[source.path_id, track.path_id] = go
        if obj.type.name == "MonoBehaviour" and obj.read_typetree().get("m_Tracks"):
            timelines.append(obj)

    scenes = []
    shots = {}
    for timeline in sorted(timelines, key=lambda t: t.peek_name()):
        name = timeline.peek_name()
        actors, lenses = defaultdict(list), []
        selected_camera = None
        for track, clip, part in read_tracks(timeline, resolve):
            action = cinema.get(clip.peek_name())
            if action:
                go = directors.get((timeline.path_id, track.path_id))
                key = action["rig"]
                actors[key].append((action, part, go))
            elif any(b.typeID == 20 for b in clip.read().m_ClipBindingConstant.genericBindings):
                camera = directors.get((timeline.path_id, track.path_id))
                # An inset render texture can share the main lens animation
                # format but has its own mount, clip planes and cut schedule.
                if camera and "rtcam" in camera.peek_name().lower():
                    continue
                lenses.append((clip, part))
                selected_camera = camera or selected_camera
        if not actors:
            continue
        duration = max(p["m_Start"] + p["m_Duration"] for p in
                       [p for chunk in actors.values() for _, p, _ in chunk] + [p for _, p in lenses])
        scene = dict(id="scene/" + slug(name), kind="story", name=name, duration=duration, roles=[])
        for key, sources in sorted(actors.items()):
            role = dict(key=key, parts=[])
            for action, part, go in sorted(sources, key=lambda s: s[1]["m_Start"]):
                motion = dict(action=action["id"], at=part["m_Start"], span=part["m_Duration"],
                              offset=part["m_ClipIn"], speed=part["m_TimeScale"])
                # Alternate material passes can reference the same rig and take.
                if motion in role["parts"]:
                    continue
                if (not role["parts"] and key == "ch0336_cutin" and motion["at"] > 0
                        and name.endswith("_B_01") and part.get("m_PreExtrapolationMode") == 1):
                    # The uninterrupted opening cockpit shot holds the first pose
                    # before its animation track begins.
                    role["parts"].append(dict(motion, at=0, span=motion["at"], hold=True))
                role["parts"].append(motion)
                if go:
                    tr = next(c for p in go.read_typetree()["m_Component"]
                              if (c := resolve(go.assets_file, p["component"])) and c.type.name == "Transform")
                    xyz = tr.read_typetree()["m_LocalPosition"]
                    if any(abs(v) > .00001 for v in xyz.values()):
                        role["position"] = [-xyz["x"], xyz["y"], xyz["z"]]
            scene["roles"].append(role)
        if lenses:
            options = ([selected_camera] if selected_camera else []) + sorted(
                cameras, key=lambda c: ("rtcam" in c.peek_name().lower(), c.peek_name(), c.path_id))
            scene["camera"] = camera_data(options, lenses, duration, output, name)
            shots[name] = lenses
        scenes.append(scene)
    complete_story_cuts(scenes, shots)
    used = {p["action"] for s in scenes for r in s["roles"] for p in r["parts"]}
    for suffix in OUTTAKES:
        pair = [cinema.get(rig + "_Cutin_B_" + suffix) for rig in ("CH0222", "NP0229")]
        lens = loose_lenses.get("NP0229_Cutin_Cam_B_" + suffix)
        if not lens or any(not a or a["id"] in used for a in pair):
            continue
        name = "ScCutScene_52000_03_B_" + suffix
        muscle = lens.read_typetree()["m_MuscleClip"]
        duration = muscle["m_StopTime"] - muscle["m_StartTime"]
        if any(abs(a["duration"] - duration) > .001 for a in pair):
            raise ValueError(f"Mismatched outtake durations for {name}")
        segment = dict(m_Start=0, m_ClipIn=0, m_TimeScale=1, m_Duration=duration)
        rigs = sorted(cameras, key=lambda c: (not c.peek_name().startswith("NP0229_Cutin_Cam_B_"),
                                              c.peek_name(), c.path_id))
        camera = camera_data(rigs, [(lens, segment)], duration, output, name)
        roles = [dict(key=a["rig"], parts=[dict(action=a["id"], at=0, span=duration, offset=0, speed=1)])
                 for a in pair]
        scenes.append(dict(id="scene/" + slug(name), kind="story", name=name, duration=duration,
                           roles=roles, camera=camera, supplemental=True))
    return scenes


def complete_story_cuts(scenes, shots):
    """The original edits omit some motion tracks present on the matching set.
    Copy only full uncovered shots with the very same camera asset and rig,
    preserving the original edit's trims and speed.
    """
    versions = {s["name"]: s for s in scenes}
    for scene in scenes:
        name = scene["name"]
        base = re.sub(r"_(Original|Orginal)$", "", name)
        if base == name or base not in versions:
            continue
        reference = versions[base]
        lenses = {(c.assets_file.name, c.path_id): seg for c, seg in shots.get(base, [])}
        for c, target in shots.get(name, []):
            src = lenses.get((c.assets_file.name, c.path_id))
            if not src:
                continue
            start, span = target["m_Start"], target["m_Duration"]
            time = src["m_Start"] + (target["m_ClipIn"] - src["m_ClipIn"]) / src["m_TimeScale"]
            speed = target["m_TimeScale"] / src["m_TimeScale"]
            for role in scene["roles"]:
                if any(p["at"] + p["span"] > start + 1e-5 and p["at"] < start + span - 1e-5
                       for p in role["parts"]):
                    continue
                ref = next((r for r in reference["roles"] if r["key"] == role["key"]), None)
                part = ref and next((p for p in ref["parts"] if p["at"] <= time + 1e-5 and
                                     p["at"] + p["span"] >= time + span * speed - 1e-5), None)
                if part:
                    offset = part["offset"] + max(0, time - part["at"]) * part["speed"]
                    role["parts"].append(dict(part, at=start, span=span, offset=offset, speed=speed * part["speed"]))
                    role["parts"].sort(key=lambda p: p["at"])


def groups(actions):
    # Slot order is part of the API. The two-person takes already animate both
    # roots in shared space, including the hand-off in the swimsuit scene.
    # In the trio align Shimiko's raised foot with Reisa's animated back.
    pairs = {
        "racing": [("ch0379", "", 0, 0), ("ch0380", "", 0, 0)],
        "swimsuit": [("ch0346", "", 0, 0), ("ch0347", "", 0, 0)],
        "magical": [("ch0325", "_02", -.46, 0), ("ch0327", "", .32, 0),
                    ("ch0326", "_02", -.27, -.045)],
    }
    by_name = {a["name"].lower(): a for a in actions if a["kind"] == "joint"}
    for name, roster in pairs.items():
        roles = []
        for member, suffix, x, z in roster:
            clips = [by_name.get(f"{member}_victory_{phase}_interaction{suffix}") for phase in ("start", "end")]
            if any(c is None for c in clips):
                break
            first, end = clips
            roles.append(dict(key=member, position=[x, 0, z], parts=[
                dict(action=first["id"], at=0, span=first["duration"], offset=0, speed=1),
                dict(action=end["id"], at=first["duration"], span=end["duration"], offset=0, speed=1),
            ]))
        if len(roles) == len(roster):
            yield dict(id="group/" + name, name=name, kind="joint", roles=roles, suggested=name == "magical",
                       duration=max(sum(p["span"] for p in r["parts"]) for r in roles))


# A missing independent eye surface rules out a head swap. The live
# HeadSwap additionally checks the skeleton and complete skin layers.
EYE_LAYER = re.compile(r"(?:^|_)eye(?:mout[hn](?:_cutin)?|s)?(?:_?\d+)?$", re.I)


def native_clips(directory):
    """Use animation indices, not names. Some actors contain multiple identically named takes."""
    for actor, doc in model_documents(directory):
        items = []
        for i, clip in enumerate(doc.get("animations", [])):
            duration = max((doc["accessors"][s["input"]].get("max", [0])[0]
                            for s in clip["samplers"]), default=0)
            if clip.get("channels") and clip.get("name") and duration > 0:
                items.append(dict(index=i, name=clip["name"], duration=duration))
        if items:
            entry = dict(actor=actor, clips=items)
            if not any(EYE_LAYER.search(m.get("name", "")) for m in doc.get("materials", [])):
                entry["combinedFace"] = True
            yield entry


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("bundles", type=Path)
    ap.add_argument("output", type=Path)
    ap.add_argument("--models", type=Path, help="Also index each GLB animation by its original index")
    ap.add_argument("--backgrounds", action="store_true", help="Also bake sets and animated scenery for each story")
    args = ap.parse_args()
    actions = json.loads((args.output / "actions.json").read_bytes())
    scenes = stories(args.bundles, actions, args.output) + list(groups(actions))
    if args.backgrounds:
        from build_recast_backgrounds import bake_backgrounds

        bake_backgrounds(args.bundles, args.output, scenes)
        link_story_sets(actions, scenes)
    gestures = bake_gestures(args.bundles, args.output, actions, asset, slug)
    print(len(gestures), "approximate non-human gestures")
    catalog = dict(version=1, actions=actions + gestures, scenes=scenes)
    if args.models:
        models = sorted(native_clips(args.models), key=lambda item: item["actor"])
        link_native_stories(models, actions)
        (args.output / "models.tmp").write_bytes(json_bytes(dict(version=1, models=models)))
        (args.output / "models.tmp").replace(args.output / "models.json")
        print(len(models), "native actors", sum(len(m["clips"]) for m in models), "clips")
    output = args.output / "index.json"
    temp = output.with_suffix(".tmp")
    temp.write_bytes(json_bytes(catalog))
    temp.replace(output)
    for s in scenes:
        print(s["id"], len(s["roles"]), round(s["duration"], 4), "camera" in s)


if __name__ == "__main__":
    main()
