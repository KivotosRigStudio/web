"""Resolve JP animation events to the renderer or GameObject touched by the client."""
from collections import defaultdict
import math
import zlib

import numpy as np


class RendererEvents:
    switches = {"AniEvt_EnableChildRenderer": True, "AniEvt_DisableChildRenderer": False}
    shadows = {"AniEvt_EnableShadows": True, "AniEvt_DisableShadows": False}
    methods = set(switches) | set(shadows) | {"LoadPresetIndex"}

    def __init__(self, src, rig_file, rig_root):
        self.src = src
        self.file = rig_file
        self.rig_root = rig_root
        self.actor_paths = None
        self.receivers = {}
        self.defaults = {}
        self.events = defaultdict(list)
        self.order = 0
        self.shadow_receivers = {}

    def unbound_body(self, data):
        # Some JP directors leave the output Animator empty. Match the clip to the
        # actor by the same minimum of five distinct skeleton paths as the motion exporter.
        if self.actor_paths is None:
            self.actor_paths = set()
            for obj in self.file.objects.values():
                if obj.type.name != "GameObject":
                    continue
                path = self.src.object_path(self.file.name.lower(), obj.path_id)
                if path and path[0] == self.rig_root[0] and path[:len(self.rig_root)] != self.rig_root:
                    self.actor_paths.add(zlib.crc32("/".join(path[1:]).encode()))
        paths = {b["path"] for b in data["m_ClipBindingConstant"]["genericBindings"] if b["typeID"] == 4 and b["path"]}
        return (self.rig_root[0],) if len(paths & self.actor_paths) >= 5 else None

    def receiver(self, mount):
        if mount not in self.receivers:
            children, presets = [], []
            for obj in self.file.objects.values():
                if obj.type.name != "MonoBehaviour":
                    continue
                d = obj.read_typetree()
                script = self.src.get(self.file, d["m_Script"])
                name = script.peek_name() if script else ""
                if not (name.startswith("AnimationEventReceiver") or name == "ObjectTogglePresetSwitcher"):
                    continue
                go = self.src.get(self.file, d["m_GameObject"])
                if self.src.object_path(self.file.name.lower(), go.path_id) != mount:
                    continue
                if name == "ObjectTogglePresetSwitcher":
                    presets = d["presets"]
                else:
                    for ptr in go.read_typetree()["m_Component"]:
                        transform = self.src.get(self.file, ptr["component"])
                        if transform and transform.type.name == "Transform":
                            children = [self.src.get(self.file, r) for r in transform.read_typetree()["m_Children"]]
                            break
            self.receivers[mount] = children, presets
        return self.receivers[mount]

    def emit(self, go, frame, kind, enabled):
        if go is None:
            return
        data = go.read_typetree()
        path = self.src.object_path(self.file.name.lower(), go.path_id)
        key = path, kind
        if key not in self.defaults:
            if kind == "object":
                self.defaults[key] = bool(data["m_IsActive"])
            else:
                components = (self.src.get(self.file, r["component"]) for r in data["m_Component"])
                renderer = next((o for o in components if o and o.type.name.endswith("Renderer")), None)
                if renderer is None:
                    return
                source = renderer.read_typetree()
                self.defaults[key] = bool(source["m_CastShadows"] if kind == "shadow" else source["m_Enabled"])
        self.events[key].append((frame, self.order, enabled))
        self.order += 1

    def cached_shadow_receivers(self, mount):
        if mount not in self.shadow_receivers:
            inactive = set()
            for obj in self.file.objects.values():
                if obj.type.name == "GameObject" and not obj.read_typetree()["m_IsActive"]:
                    inactive.add(self.src.object_path(self.file.name.lower(), obj.path_id))
            nodes = []
            for obj in self.file.objects.values():
                if obj.type.name not in ("SkinnedMeshRenderer", "MeshRenderer"):
                    continue
                go = self.src.get(self.file, obj.read_typetree()["m_GameObject"])
                path = self.src.object_path(self.file.name.lower(), go.path_id)
                if (path[:len(mount)] != mount or path[:len(self.rig_root)] == self.rig_root
                        or any(path[:i] in inactive for i in range(len(mount) + 1, len(path) + 1))):
                    continue
                nodes.append(go)
            self.shadow_receivers[mount] = nodes
        return self.shadow_receivers[mount]

    def add(self, events, mount, start, duration, offset, speed, fps):
        if not mount or speed <= 0:
            return
        for event in events:
            method = event["functionName"]
            if method not in self.methods:
                continue
            time = start + (event["time"] - offset) / speed
            if time < start - 1e-6 or time > start + duration + 1e-6:
                continue
            frame = max(0, math.ceil((time - 1e-6) * fps))
            children, presets = self.receiver(mount)
            index = event["intParameter"]
            if method in self.switches:
                if 0 <= index < len(children) and children[index]:
                    go = self.src.get(self.file, children[index].read_typetree()["m_GameObject"])
                    self.emit(go, frame, "renderer", self.switches[method])
            elif method in self.shadows and children:
                for go in self.cached_shadow_receivers(mount):
                    self.emit(go, frame, "shadow", self.shadows[method])
            elif method == "LoadPresetIndex" and 0 <= index < len(presets):
                preset = presets[index]
                for field, state in (("EnableObjects", True), ("DisableObjects", False)):
                    for ptr in preset[field]:
                        go = self.src.get(self.file, ptr)
                        self.emit(go, frame, "object", state)
                        if state and preset.get("AssureRendererOnEnable"):
                            self.emit(go, frame, "renderer", True)

    def apply(self, tracks, frames):
        existing = {(path, kind): values for path, kind, values in tracks}
        for key, changes in self.events.items():
            if key not in existing:
                values = np.full(frames, self.defaults[key], dtype=bool)
                tracks.append((*key, values))
            else:
                values = existing[key]
                # Changes to the same target from an animation track still take effect.
                changes = [(int(i), -1, bool(values[i])) for i in np.flatnonzero(np.diff(values)) + 1] + changes
            for frame, _, enabled in sorted(changes):
                values[frame:] = enabled
