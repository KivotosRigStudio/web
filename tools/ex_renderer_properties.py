"""Resolve Unity renderer material curves in EX animation clips against their bound renderers."""

from collections import defaultdict
import zlib

import numpy as np


class RendererPropertyCurves:
    def __init__(self, src, scene_file, scene_root, frames):
        self.src = src
        self.scene_file = scene_file
        self.scene_root = scene_root
        self.users = defaultdict(set)
        self.frames = frames
        self.paths = None
        self.properties = {}
        self.variant_targets = set()
        self.shader_properties = {}
        self.values = {}
        self.renderers = {}

    def index_renderers(self):
        paths = defaultdict(list)
        for obj in self.scene_file.objects.values():
            if obj.type.name not in ("SkinnedMeshRenderer", "MeshRenderer"):
                continue
            data = obj.read_typetree()
            go = self.src.get(self.scene_file, data["m_GameObject"])
            path = self.src.object_path(self.scene_file.name.lower(), go.path_id)
            if not path or path[0] != self.scene_root[0]:
                continue
            if path[:len(self.scene_root)] != self.scene_root:
                for ref in data["m_Materials"]:
                    material = self.src.get(self.scene_file, ref)
                    if material:
                        self.users[material.peek_name().lower()].add(path)
            for first in range(len(path) + 1):
                relative = "/".join(path[first:])
                paths[zlib.crc32(relative.encode())].append((path, first, data["m_Materials"]))
        return paths

    def material_properties(self, ref, file):
        key = file.name, ref["m_FileID"], ref["m_PathID"]
        if key not in self.properties:
            props = {}
            mat = self.src.get(file, ref)
            if mat is not None:
                data = mat.read_typetree()
                saved = data["m_SavedProperties"]
                names = {name for kind in ("m_Colors", "m_Floats", "m_Ints") for name, _ in saved.get(kind, [])}
                names.update(name + "_ST" for name, _ in saved.get("m_TexEnvs", []))
                shader = self.src.get(mat.assets_file, data["m_Shader"])
                if shader is not None:
                    shader_key = shader.assets_file.name, shader.path_id
                    if shader_key not in self.shader_properties:
                        parsed = shader.read().m_ParsedForm
                        self.shader_properties[shader_key] = {p.m_Name for p in parsed.m_PropInfo.m_Props}
                    names.update(self.shader_properties[shader_key])
                name = data["m_Name"].lower()
                props = {zlib.crc32(prop.encode()) & 0x0fffffff: (name, prop) for prop in names}
            self.properties[key] = props
        return self.properties[key]

    def bindings(self, binding, mount, replacements=(), file=None):
        if self.paths is None:
            self.paths = self.index_renderers()
        candidates = self.paths[binding["path"]]
        if mount:
            candidates = [r for r in candidates if r[0][:r[1]] == mount]
        if len(candidates) != 1:
            return []
        attribute = binding["attribute"]
        selector = attribute >> 28
        if selector > 8:
            return []
        # 0..3 select XYZW, 4..7 select RGBA, and 8 addresses a float.
        keys = set()
        refs = replacements if file is not None else candidates[0][2]
        for ref in refs:
            prop = self.material_properties(ref, file or self.scene_file).get(attribute & 0x0fffffff)
            if prop:
                keys.add((candidates[0][0], *prop, selector))
        return sorted(keys)

    def set_samples(self, key, mask, rows):
        path, *channel = key
        channel = tuple(channel)
        self.values.setdefault(channel, np.full(self.frames, np.nan))[mask] = rows
        self.renderers.setdefault(path, {}).setdefault(channel, np.full(self.frames, np.nan))[mask] = rows

    def actor_tracks(self, rounded_rows):
        rows = self.tracks(rounded_rows)
        shared = {r["target"] for r in rows if len(self.users[r["target"]]) > 1}
        if not shared:
            return rows
        output = [r for r in rows if r["target"] not in shared]
        for path in self.renderers:
            for row in self.tracks(rounded_rows, path):
                if row["target"] in shared:
                    output.append({**row, "renderer": "/".join(path)})
        return output

    def tracks(self, rounded_rows, path=None):
        output = []
        tracks = self.values if path is None else self.renderers.get(path, {})
        for (target, prop, selector), values in sorted(tracks.items()):
            valid = np.flatnonzero(np.isfinite(values))
            if not len(valid):
                continue
            runs = np.split(valid, np.flatnonzero(np.diff(valid) > 1) + 1)
            filled = np.interp(np.arange(self.frames), valid, values[valid])
            if 4 <= selector < 7:
                # The animation system writes a color property block even for an HDR material field.
                rgb = np.maximum(0, filled)
                filled = np.where(filled <= .04045, filled / 12.92,
                                  np.where(rgb < 1, ((rgb + .055) / 1.055) ** 2.4, rgb ** 2.2))
            track = {"target": target, "property": prop, "active": [[int(r[0]), int(r[-1])+1] for r in runs],
                     "keys": rounded_rows(filled[:, None])}
            if target in self.variant_targets:
                track["exact"] = True
            if selector < 8:
                track["channel"] = selector % 4
            output.append(track)
        return output
