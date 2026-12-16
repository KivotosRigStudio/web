"""Resolve the local Director hierarchy behind a recast, independently of actor rigs."""
from collections import defaultdict
import re
import zlib

import numpy as np
from scipy.spatial.transform import Rotation

from build_ex_lighting import infinite_root_offset
from extract_ex_camera import binding_euler_rotation, sample_curves, vec
from jp_ex_sources import Sources, asset
from recast_story import OUTTAKES

FPS = 60
EPS = 1e-6


def key(obj):
    return obj.assets_file.name.lower(), obj.path_id


def window(t, start, duration):
    return (t >= start - EPS) & (t < start + duration - EPS)


def intervals(mask):
    return np.flatnonzero(np.diff(np.r_[False, mask, False])).reshape(-1, 2).tolist()


def fields(clip, time):
    """Yield position/rotation/scale and visibility lanes, preserving stream order."""
    tree = clip.read_typetree()
    if not any(b["typeID"] in (1, 4, 23, 108) for b in tree["m_ClipBindingConstant"]["genericBindings"]):
        return
    muscle = tree["m_MuscleClip"]
    sample = np.clip(time + muscle["m_StartTime"], muscle["m_StartTime"], muscle["m_StopTime"])
    values = sample_curves(muscle["m_Clip"]["data"], sample)
    start = 0
    for b in tree["m_ClipBindingConstant"]["genericBindings"]:
        kind, attr = b["typeID"], b["attribute"]
        width = (4 if attr == 2 else 3) if kind == 4 else 1
        field = values[:, start:start + width]
        start += width
        if kind == 4 and attr == 4:
            field = binding_euler_rotation(b, field).as_quat()
            attr = 2
        if kind == 4 and attr in (1, 2, 3):
            yield b["path"], attr, field
        elif kind == 108:
            for prop in ("m_Intensity", "m_Range", "m_Color.r", "m_Color.g", "m_Color.b", "m_Enabled"):
                if attr == zlib.crc32(prop.encode()):
                    if prop == "m_Enabled":
                        yield b["path"], "enabled", field[:, 0] > .5
                    else:
                        yield b["path"], prop, field[:, 0]
        elif (kind, attr) in ((1, zlib.crc32(b"m_IsActive")), (23, zlib.crc32(b"m_Enabled"))):
            yield b["path"], 0, field[:, 0] > .5
    if start != values.shape[1]:
        raise ValueError(f"Unexpected clip layout for {clip.peek_name()}")


def matrix(tr, animation):
    p, q, s = (animation.get(i, np.asarray(vec(tr["m_Local" + name], axes))[None, :])
               for i, name, axes in ((1, "Position", "xyz"), (2, "Rotation", "xyzw"), (3, "Scale", "xyz")))
    result = np.tile(np.eye(4), (max(len(p), len(q), len(s)), 1, 1))
    result[:, :3, :3] = Rotation.from_quat(q).as_matrix() * s[:, None, :]
    result[:, :3, 3] = p
    return result


class Stages(Sources):
    def __init__(self, directory):
        super().__init__(directory)
        self.components = {}
        self.light_paths = {}
        self.directors = {}
        self.takes = defaultdict(list)
        self.roots = {}
        self.controls = {}
        self.transforms = {}
        self.paths = {}
        # Parent prefabs supply the map and train anchors. They are in the
        # load bundles, separate from the actors and the inner timelines.
        for path in sorted(self.files.values()):
            if "-prodresources-" not in path.name and not path.name.startswith("sccutscene-"):
                continue
            if "-prefabs-" not in path.name and "-timelines-" not in path.name:
                continue
            f = asset(path)
            for obj in f.objects.values():
                kind = obj.type.name
                if kind == "PlayableDirector":
                    tree = obj.read_typetree()
                    tl = self.get(f, tree["m_PlayableAsset"])
                    if tl:
                        self.directors[key(tl)] = self.get(f, tree["m_GameObject"])
                elif kind == "MonoBehaviour" and "-timelines-" in path.name:
                    if obj.read_typetree().get("m_Tracks"):
                        self.takes[obj.peek_name()].append(obj)
                elif kind == "Transform":
                    tr = obj.read_typetree()
                    target = self.get(f, tr["m_GameObject"])
                    self.transforms[key(target)] = tr
                    if not tr["m_Father"]["m_PathID"]:
                        self.roots[target.peek_name()] = target

    def parts(self, go):
        uid = key(go)
        if uid not in self.components:
            self.components[uid] = {
                obj.type.name: obj for ref in go.read_typetree()["m_Component"]
                if (obj := self.get(go.assets_file, ref["component"]))
            }
        return self.components[uid]

    def children(self, go):
        for p in self.transforms[key(go)]["m_Children"]:
            tr = self.get(go.assets_file, p)
            yield self.get(tr.assets_file, tr.read_typetree()["m_GameObject"])

    def paths_under(self, go):
        uid = key(go)
        if uid not in self.paths:
            paths = {}

            def visit(node, path):
                paths[zlib.crc32("/".join(path).encode())] = node
                for child in self.children(node):
                    visit(child, (*path, child.peek_name()))

            visit(go, ())
            self.paths[uid] = paths
        return self.paths[uid]

    def cues(self, tl):
        uid = key(tl)
        if uid not in self.controls:
            self.controls[uid] = self.tracks(tl, [], include_existing=True)
        return self.controls[uid]

    def target(self, cue):
        cab, pid = cue["ref"]
        return asset(self.files[cab]).objects[pid] if cab in self.files else None

    def animation(self, director, times, insert_time=None):
        """Evaluate nested activation and transform tracks in the Director's own time."""
        animation = defaultdict(dict)
        if not director:
            return animation
        f = director.assets_file

        def apply_clip(anchor, clip, active, local, offset=None):
            if not clip or not active.any() or clip.type.name != "AnimationClip":
                return
            paths = self.paths_under(anchor)
            for crc, attr, values in fields(clip, local[active]):
                go = paths.get(crc)
                if not go:
                    continue
                if crc == 0 and offset:
                    pos, rotation = offset
                    if attr == 1:
                        values = rotation.apply(values) + pos
                    elif attr == 2:
                        values = (rotation * Rotation.from_quat(values)).as_quat()
                uid = key(go)
                lanes = animation[uid]
                if attr not in lanes:
                    if isinstance(attr, str):
                        light = self.parts(go).get("Light")
                        if not light:
                            continue
                        tree = light.read_typetree()
                        base = (tree["m_Color"][attr[-1]] if attr.startswith("m_Color.")
                                else bool(tree["m_Enabled"]) if attr == "enabled" else float(tree[attr]))
                        lanes[attr] = np.full(len(times), base)
                    elif attr == 0:
                        lanes[0] = np.full(len(times), bool(go.read_typetree()["m_IsActive"]))
                    else:
                        tr = self.transforms[uid]
                        component = ("", "Position", "Rotation", "Scale")[attr]
                        base = vec(tr["m_Local" + component], "xyzw" if attr == 2 else "xyz")
                        lanes[attr] = np.tile(np.array(base, float), (len(times), 1))
                lanes[attr][active] = values

        for b in director.read_typetree()["m_SceneBindings"]:
            track, target = self.get(f, b["key"]), self.get(f, b["value"])
            if not track or not target:
                continue
            tr = track.read_typetree()
            if tr.get("m_Muted"):
                continue
            clips = tr.get("m_Clips", [])
            if target.type.name == "GameObject" and "m_PostPlaybackState" in tr:
                active = np.zeros(len(times), bool)
                for segment in clips:
                    active |= window(times, segment["m_Start"], segment["m_Duration"])
                animation[key(target)][0] = active
            if target.type.name != "Animator":
                continue
            anchor = self.get(target.assets_file, target.read_typetree()["m_GameObject"])
            if not anchor:
                continue
            ptr = tr.get("m_InfiniteClip")
            if ptr and not clips:
                clip = self.get(track.assets_file, ptr)
                offset = infinite_root_offset(tr) if clip and clip.read_typetree().get("m_HasGenericRootTransform") else None
                apply_clip(anchor, clip, np.ones(len(times), bool),
                           times + tr.get("m_InfiniteClipTimeOffset", 0), offset)
            for segment in clips:
                binding = self.get(track.assets_file, segment["m_Asset"])
                ptr = binding and binding.read_typetree().get("m_Clip")
                if not isinstance(ptr, dict):
                    continue
                clip = self.get(binding.assets_file, ptr)
                active = window(times, segment["m_Start"], segment["m_Duration"])
                local = (times - segment["m_Start"]) * segment["m_TimeScale"] + segment["m_ClipIn"]
                if insert_time is not None and prop_rig(anchor.peek_name()):
                    # The omitted leading shot has separate eye and net clips.
                    # Its sibling's first shot supplies the same rig bindings.
                    if not clip or not clip.peek_name().endswith("_02"):
                        continue
                    name = clip.peek_name()[:-2] + "01"
                    clip = next(obj for obj in clip.assets_file.objects.values()
                                if obj.type.name == "AnimationClip" and obj.peek_name() == name)
                    active = np.ones(len(times), bool)
                    local = insert_time
                if prop_rig(anchor.peek_name()):
                    if (anchor.peek_name().startswith("ScCutScene_CH0336") and
                            clip and clip.peek_name() == "B01_00_Cutin_CH0336" and
                            segment.get("m_PreExtrapolationMode") == 1):
                        active |= window(times, 0, segment["m_Start"])
                        local = np.maximum(local, segment["m_ClipIn"])
                    animation[key(anchor)].setdefault("windows", np.zeros(len(times), bool))[:] |= active
                apply_clip(anchor, clip, active, local)
        return animation


def prop_rig(name):
    # These rigs combine actors with the cockpit, the second machine, or
    # moving scenery. Only the renderer allow-list in Pack.rig is exported.
    return re.fullmatch(r"ScCutScene_CH0336_Cutin(?:_Mesh)?|EN0012NPC0001|ScCutScene_EN0012|"
                        r"Haunted_Cutin_(?:(?:Net0[1-3]|Tentacle)_)?Mesh(?:_[A-D])?", name)


# Never emit a second copy of an actor from the set. Adjacent scenery nodes in
# these prefabs (including objects under EX_Root) still need their transforms.
def scenery_node(name):
    return not re.search(
        r"^(?:ScCutScene_(?:CH\d|NP\d|Hina|EN\d)|EN0012NPC|CH\d+_Cutin_Mesh|"
        r"Bip001|HaloRoot|.*(?:_Cam(?:era)?|_Halo|_Body|_Weapon|_Outline)$|Camera\d|"
        r"Haunted_Cutin|FX_Mirror|DOF_|PPV_)", name, re.I)


def scenic_cue(name):
    if not name:
        return False
    return bool(re.search(
        r"^FX_(?:ScCutScene|Rakshir).*?(?:_Extra|_train|_BGPorp_01|_BG_Ani|"
        r"_BG\w*?_(?:Destroy_)?Prop_\d+|_BGProp_\d+|_BG03(?:_Aura_Start)?|"
        r"_BG_?\d+(?:_\d+)?|_BG_Mesh_\d+|_Sky(?:box)?(?:_\d+)?|_BG_Back_\d+|_BG10_Controlstation_01|"
        r"_BG_Prop|_BG_Light_\d+|_Cam_BG03_DarkEye|_B01_(?:Small)?Screen_0[123])$", name, re.I))


class Timeline:
    """Resolve outer map, inner directors and their nested scenery in local space."""

    def __init__(self, sources, scene, sink):
        self.src = sources
        self.sink = sink
        self.name = scene["name"]
        count = round(scene["duration"] * FPS) + 1
        # The last sample holds the final picture, even for a non-looping seek.
        self.time = np.minimum(np.arange(count) / FPS, scene["duration"] - 2 * EPS)
        self.all = np.ones(count, bool)
        self.identity = np.eye(4)[None, :, :]

    def visit(self, go, t, visible, origin, depth=0, root=True):
        src = self.src
        if depth > 5 or not visible.any():
            return
        parts = src.parts(go)
        director = parts.get("PlayableDirector")
        tree = director and director.read_typetree()
        tl = tree and src.get(director.assets_file, tree["m_PlayableAsset"])
        insert = self.time if depth == 0 and self.name == "ScCutScene_52000_03_B_03_01" else None
        animation = src.animation(director, t, insert)
        anchors = {}
        targets = {}
        if tl:
            for marker, ptr in tree["m_ExposedReferences"]["m_References"]:
                obj = src.get(go.assets_file, ptr)
                if obj:
                    targets[key(obj)] = True
                    anchors[marker] = key(obj)
            # A single pre-placed set may appear in several disjoint cuts.
            # Union all those windows, including the nested Director's local
            # offset, before visiting any of its meshes or attachment points.
            activation = {}
            for cue in src.cues(tl):
                uid = anchors.get(cue["exposed"])
                if not uid or cue["ref"][1]:
                    continue
                activation.setdefault(uid, np.zeros_like(visible))[:] |= window(t, cue["start"], cue["duration"])
            for uid, active in activation.items():
                animation[uid][0] = active & animation[uid].get(0, True)

        screen = bool(re.search(r"_B01_(?:Small)?Screen_0[123]$", go.peek_name()))

        # Camera rigs and actor roots can carry light tracks even though we
        # must never export their meshes as scenery. Traverse only those
        # branches which actually lead to a light.
        def light_path(node):
            uid = key(node)
            if uid not in src.light_paths:
                src.light_paths[uid] = "Light" in src.parts(node) or any(light_path(c) for c in src.children(node))
            return src.light_paths[uid]

        def lights(node, parent, mask):
            if not light_path(node):
                return
            uid = key(node)
            lanes = animation.get(uid, {})
            mask = mask & lanes.get(0, bool(node.read_typetree()["m_IsActive"]))
            if not mask.any():
                return
            world = parent @ matrix(src.transforms[uid], lanes)
            light = src.parts(node).get("Light")
            if light:
                self.sink.effects.light(light, world, mask, lanes)
            for child in src.children(node):
                lights(child, world, mask)

        lights(go, origin, visible)

        # Collect sockets independently of the scenery renderer allow-list.
        cameras = set()
        bindings = {}
        roles = [role["key"] for role in self.sink.scene["roles"]]
        def sockets(node, parent, mask, role=None):
            uid = key(node)
            lanes = animation.get(uid, {})
            mask = mask & lanes.get(0, bool(node.read_typetree()["m_IsActive"]))
            if not mask.any():
                return
            world = parent @ matrix(src.transforms[uid], lanes)
            name = node.peek_name().lower().removeprefix("sccutscene_")
            role = next((k for k in roles if name == k or name.startswith(k + "_")), role)
            if uid in targets:
                targets[uid] = (world, mask)
                if role and name.startswith("bip001"):
                    bindings[uid] = (role, node.peek_name())
                if node.peek_name().startswith("Camera"):
                    cameras.add(uid)
            if node.peek_name().startswith(("PPV", "DOF")):
                volume = src.parts(node).get("MonoBehaviour")
                if volume:
                    self.sink.effects.volume(volume, mask)
            for child in src.children(node):
                sockets(child, world, mask, role)
        sockets(go, origin, visible)
        def walk(node, parent, mask, first=False, socket=False):
            uid = key(node)
            rig = prop_rig(node.peek_name())
            if not first and not rig and not screen and not scenery_node(node.peek_name()):
                return
            lanes = animation.get(uid, {})
            active = lanes.get(0, first or bool(node.read_typetree()["m_IsActive"]))
            mask = mask & (lanes.get("windows", False) if rig else active)
            if not mask.any():
                return
            world = parent @ matrix(src.transforms[uid], lanes)
            if rig:
                active = mask & lanes.get(0, True)
                self.sink.rig(node, world, active, animation)
                # The screens are child sockets on the cockpit. Retain their
                # transforms for the timeline without exporting actor meshes.
                for child in src.children(node):
                    if child.peek_name() in ("BigScreen_Pos", "SmallScreen_Pos"):
                        walk(child, world, active, socket=True)
                return
            if uid in targets:
                targets[uid] = (world, mask)
            if socket:
                for child in src.children(node):
                    walk(child, world, mask, socket=True)
                return
            comp = src.parts(node)
            if "MeshRenderer" in comp and "MeshFilter" in comp:
                self.sink.mesh(node, comp, world, mask)
            if "ParticleSystemRenderer" in comp:
                if screen:
                    plane = None if "_SmallScreen_" in go.peek_name() else origin
                    self.sink.screen(node, comp, world, mask, t, plane)
                else:
                    self.sink.picture(node, comp, world, mask, t)
                    if re.search(r"_BG_Light_|_Aura|_BG\d+$", go.peek_name(), re.I):
                        self.sink.effects.particles(comp, world, mask, t)
            for child in src.children(node):
                walk(child, world, mask)

        walk(go, origin, visible, True)
        if not tl:
            return
        for cue in src.cues(tl):
            if not (cue["prefab"] or "").startswith("FX_"):
                continue
            anchor = targets.get(anchors.get(cue["exposed"]), (origin, visible))
            if anchor is True:
                continue
            world, mask = anchor
            mask = mask & window(t, cue["start"], cue["duration"])
            if not mask.any():
                continue
            if cue["prefab"].endswith("_Cam_BG03_DarkEye"):
                self.sink.transition(mask)
                continue
            child = src.target(cue)
            local = (t - cue["start"]) * cue["speed"] + cue["clipIn"]
            if scenic_cue(cue["prefab"]):
                self.visit(child, local, mask, world, depth + 1, False)
            elif anchors.get(cue["exposed"]) in targets:
                fx = self.sink.effects
                fx.camera = anchors[cue["exposed"]] in cameras
                fx.socket = bindings.get(anchors[cue["exposed"]])
                if fx.socket:
                    fx.origins[fx.socket] = world
                fx.prefab(child, self.identity if fx.camera else world, mask, local)
                fx.socket = None
                fx.camera = False

    def build(self):
        src = self.src
        if "Rakshir" in self.name:
            go = next(v for n, v in src.roots.items() if "hyakkiyakomoviestreet" in n)
            self.visit(go, self.time, self.all, self.identity)
            # This take stores its camera attachment in the timeline track name.
            for tl in src.takes[self.name]:
                for cue in src.cues(tl):
                    if not any("[Camera001]" in n for n in cue["track"]):
                        continue
                    mask = window(self.time, cue["start"], cue["duration"])
                    if mask.any():
                        fx = self.sink.effects
                        fx.camera = True
                        fx.prefab(src.target(cue), self.identity, mask,
                                  (self.time - cue["start"]) * cue["speed"] + cue["clipIn"])
                        fx.camera = False
            return
        name = re.sub(r"_(Original|Orginal)$", "", self.name, flags=re.I)
        # Some full takes have only lenses and actors. Parent timelines mount
        # the set once and schedule one or more child performance directors.
        master = re.fullmatch(r"(ScCutScene_13000_0[123])([ab]?)", name)
        if master:
            root, part = master.groups()
            parent = src.roots[root]
            director = src.parts(parent)["PlayableDirector"]
            tl = src.get(parent.assets_file, director.read_typetree()["m_PlayableAsset"])
            segments = [c for c in src.cues(tl) if (c["prefab"] or "").startswith(root)]
            if not segments:
                raise ValueError(f"No subordinate timeline for {name}")
            cut = next((q for q in segments if q["prefab"] == name), segments[0])
            time = self.time + cut["start"]
            if root.endswith("_03") and part != "a":
                time = self.match_camera_cuts(self.name, segments[0]["prefab"], time)
            self.visit(parent, time, self.all, self.identity)
            for cue in segments:
                local = time - cue["start"]
                self.visit(src.target(cue), local, window(time, cue["start"], cue["duration"]), self.identity)
            return
        if name.startswith("ScCutScene_52000_03_B_"):
            root, first, end = OUTTAKES[name[-5:]]
            t = np.minimum(self.time + first / FPS, (end - 1) / FPS)
            self.visit(src.roots["ScCutScene_52000_03_" + root], t, self.all, self.identity)
            return
        if name.startswith("ScCutScene_52000_03_"):
            variant = name if name.endswith((".5", "a")) else name + "a"
            go = src.roots[variant]
            t = self.match_camera_cuts(self.name, name if variant.endswith("_01a") else variant, self.time)
        else:
            # A container and its playable take can use identical display names.
            tl = max((q for q in src.takes[self.name] if key(q) in src.directors),
                     key=lambda q: len(src.cues(q)))
            go = src.directors[key(tl)]
            t = self.time
        self.visit(go, t, self.all, self.identity)

    def match_camera_cuts(self, source, target, default):
        if source == target:
            return default
        from build_recast_scenes import read_tracks

        def lenses(name):
            for tl in self.src.takes[name]:
                for _, clip, segment in read_tracks(tl, self.src.get):
                    if "cam" in clip.peek_name().lower():
                        yield key(clip), segment

        dest = dict(lenses(target))
        result = default.copy()
        for uid, segment in lenses(source):
            if uid not in dest:
                continue
            out = dest[uid]
            mask = window(self.time, segment["m_Start"], segment["m_Duration"])
            local = (self.time[mask] - segment["m_Start"]) * segment["m_TimeScale"] + segment["m_ClipIn"]
            span = max(0, out["m_Duration"] - 2 * EPS)
            result[mask] = out["m_Start"] + np.clip((local - out["m_ClipIn"]) / out["m_TimeScale"], 0, span)
        return result
