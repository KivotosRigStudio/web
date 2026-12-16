"""Pack Unity BakeMesh and BakeTrailsMesh captures for random access in the browser."""

import argparse
import gzip
import hashlib
import json
import re
import struct
from functools import cache
from pathlib import Path

import numpy as np
from build_ex_particle_layers import Compiler, Unsupported, publish_bytes
from jp_ex_sources import Sources, asset


class Capture:
    def __init__(self, path):
        self.reader = path.open("rb")
        if self.reader.read(4) != b"EXFX" or self.i() != 1:
            raise ValueError("Unexpected EXFX file")
        self.fps, self.frame_count = self.i(), self.i()

    def i(self):
        return struct.unpack("<i", self.reader.read(4))[0]

    def text(self):
        size, shift = 0, 0
        while True:
            byte = self.reader.read(1)[0]
            size |= (byte & 127) << shift
            if byte < 128:
                return self.reader.read(size).decode()
            shift += 7

    def mesh(self):
        count = self.i()
        if count == 0:
            return None
        attrs = [struct.unpack("<5i", self.reader.read(20)) for _ in range(self.i())]
        streams = []
        for _ in range(self.i()):
            stride = self.i()
            streams.append((stride, self.reader.read(self.i())))
        vertex = {}
        for attr, fmt, dim, stream, off in attrs:
            if attr > 7:
                continue
            stride, buf = streams[stream]
            dtype = {
                0: "<f4",
                1: "<f2",
                2: "u1",
                3: "i1",
                4: "<u2",
                5: "<i2",
                6: "u1",
                7: "i1",
                8: "<u2",
                9: "<i2",
                10: "<u4",
                11: "<i4",
            }.get(fmt)
            if dtype is None:
                raise ValueError(f"Unsupported vertex format {fmt}")
            data = np.ndarray(
                (count, dim),
                dtype=dtype,
                buffer=buf,
                offset=off,
                strides=(stride, np.dtype(dtype).itemsize),
            ).astype("f4")
            if fmt == 2:
                data /= 255
            if fmt == 3:
                data = np.maximum(data / 127, -1)
            if fmt == 4:
                data /= 65535
            if fmt == 5:
                data = np.maximum(data / 32767, -1)
            vertex[attr] = data
        subs = []
        for _ in range(self.i()):
            topology = self.i()
            indices = np.frombuffer(self.reader.read(4 * self.i()), dtype="<u4")
            if (
                topology != 0
                or len(indices) % 3
                or (len(indices) and indices.max() >= count)
            ):
                raise ValueError("Invalid triangle buffer")
            subs.append(indices)
        return vertex, subs

    def frames(self):
        for _ in range(self.frame_count):
            draws = []
            for _ in range(self.i()):
                name = self.text()
                order = self.i()
                fudge = struct.unpack("<f", self.reader.read(4))[0]
                materials = [self.text() for _ in range(self.i())]
                for trail in (False, True):
                    mesh = self.mesh()
                    if mesh:
                        draws.append((name, order, fudge, materials, trail, *mesh))
            yield draws
        if self.reader.read(1):
            raise ValueError("Unexpected trailing capture data")


def pack(input_dir, bundle_dir, out, shot, *, excluded_paths=()):
    """Deduplicate immutable vertex streams and index buffers across all frames."""
    sources = Sources(bundle_dir)
    # Standalone source performers replace the regular model while these draws are visible.
    actor_file = input_dir / "cinematic-actor-paths.txt"
    cinematic_actor = {}
    if actor_file.exists():
        for line in actor_file.read_text().splitlines():
            role, path = line.split("\t", 1)
            if role not in ("primary", "copy"):
                raise ValueError(f"Invalid cinematic performer role: {role}")
            cinematic_actor[path] = role
    compiler = Compiler(sources, out)
    materials = {}
    for path in sorted((input_dir / "Bundles").glob("*.bundle")):
        f = asset(path)
        for obj in f.objects.values():
            if obj.type.name == "Material":
                materials.setdefault(obj.peek_name(), []).append(
                    (f.name.lower(), obj.path_id)
                )
    by_path = {}
    shadow_modes = {}

    def visit(go, path):
        tree = go.read_typetree()
        f = go.assets_file
        for item in tree["m_Component"]:
            component = sources.get(f, item["component"])
            if not component:
                continue
            if component.type.name in (
                "ParticleSystemRenderer",
                "MeshRenderer",
                "SkinnedMeshRenderer",
                "TrailRenderer",
            ):
                renderer = component.read_typetree()
                mat_refs = renderer["m_Materials"]
                renderer_path = (
                    path
                    if component.type.name == "ParticleSystemRenderer"
                    else path + "/@Mesh"
                )
                if component.type.name == "TrailRenderer":
                    renderer_path = path + "/@TrailRenderer"
                if component.type.name in ("MeshRenderer", "SkinnedMeshRenderer"):
                    shadow_modes[renderer_path] = renderer["m_CastShadows"]
                by_path[renderer_path] = [
                    (m.assets_file.name.lower(), m.path_id)
                    if (m := sources.get(component.assets_file, r))
                    else None
                    for r in mat_refs
                ]
            if component.type.name == "Transform":
                for i, ref in enumerate(component.read_typetree()["m_Children"]):
                    child = sources.get(component.assets_file, ref)
                    if child:
                        node = sources.get(
                            child.assets_file, child.read_typetree()["m_GameObject"]
                        )
                        visit(node, path + "/" + node.peek_name() + f"[{i}]")

    prefab_refs = {}
    for file in (input_dir / "Bundles").glob("*.bundle"):
        f = asset(file)
        for path, ptr in f.container.items():
            if path.lower().endswith(".prefab"):
                ref = (f.name.lower(), ptr.path_id)
                prefab_refs.setdefault(Path(path).stem, set()).add(ref)

    direct = {}
    for clip in json.loads((input_dir / "capture.json").read_bytes()).get("clips", []):
        if "ref" in clip:
            direct.setdefault(clip["name"], set()).add(tuple(clip["ref"]))

    @cache
    def index_prefab(name):
        refs = direct.get(name) or prefab_refs.get(name, set())
        if len(refs) == 1:
            cab, pid = next(iter(refs))
            node = asset(sources.files[cab]).objects.get(pid)
            if node and node.type.name == "GameObject":
                visit(node, name)

    @cache
    def renderer_path(name, material, slot):
        parts = name.strip("/").split("/")
        # Nested ControlPlayables append " [Timeline]" when they instantiate a prefab.
        for i in range(len(parts) - 1, -1, -1):
            base = re.sub(r"\[\d+\]$", "", parts[i]).removesuffix(" [Timeline]")
            if base not in prefab_refs:
                continue
            index_prefab(base)
            path = "/".join([base, *parts[i + 1 :]])
            refs = by_path.get(path, [])
            if (
                refs
                and -len(refs) <= slot < len(refs)
                and refs[slot] in materials.get(material, [])
            ):
                return path
        return None

    @cache
    def binding(name, material, slot):
        path = renderer_path(name, material, slot)
        if path is not None:
            return by_path[path][slot]
        refs = materials.get(material, [])
        return refs[0] if len(refs) == 1 else None

    def shadow_casting(name, material, slot):
        return shadow_modes.get(renderer_path(name, material, slot))

    return pack_capture(input_dir, out, shot, binding, compiler,
                        excluded_paths=excluded_paths, shadow_casting=shadow_casting,
                        cinematic_actor=cinematic_actor)


def add_mika_recorded_meteor(frame_draws, frame60):
    """Rebuild the extra opening streak seen in three gameplay recordings.

    The first sky shot has the authored trail and tip materials in the r98 prefab,
    but its offline simulation omits this emission. Its world-space position and
    velocity are calibrated against four frames of z-eil_oXo1M. Geometry, UVs,
    custom streams, lifetime color and draw order come from the blue particle in
    starline_slow_5. Other emissions, including the following pink/blue pair,
    keep their original vertices. Units are Unity world coordinates at 60 Hz.
    """
    if not 280 <= frame60 <= 344:
        return frame_draws
    root = "/FX_CH0294_Ex01_Motion_Cam_BG_Cut_02/starline_slow_5"
    parts = {}
    for i, (name, _, _, _, trail, attrs, subs) in enumerate(frame_draws):
        path = re.sub(r"\[\d+\]", "", name)
        if trail or not (path.endswith(root) or path.endswith(root + "/starline_5")):
            continue
        if len(attrs[0]) < 8 or len(subs) != 1 or len(subs[0]) < 12:
            raise ValueError("Recorded meteor requires the paired four-vertex particle meshes")
        parts[path.endswith("/starline_5")] = i
    if len(parts) != 2:
        raise ValueError("Missing native meteor head or tail in the opening sky")
    source_tip = frame_draws[parts[True]][5][0][4:8].mean(axis=0)
    tip = np.array([-4.12521808, 19.88966430, -46.37957001])
    tip += np.array([-0.31707930, -0.47008941, 0.0]) * (frame60 - 298)
    result = list(frame_draws)
    for is_tip, i in parts.items():
        name, order, fudge, materials, trail, attrs, subs = frame_draws[i]
        extra = {k:values[4:8].copy() for k, values in attrs.items()}
        mesh = extra[0] - source_tip
        if is_tip:
            mesh *= 1.1
        else:
            axis = mesh[2:4].mean(axis=0) - mesh[:2].mean(axis=0)
            axis /= np.linalg.norm(axis)
            along = np.outer(mesh @ axis, axis)
            mesh = .95 * along + 1.1 * (mesh - along)
        extra[0] = (mesh + tip).astype("<f4")
        streams = {k:np.concatenate((v, extra[k])) for k, v in attrs.items()}
        new_indices = subs[0][6:12] - 4 + len(attrs[0])
        result[i] = (name, order, fudge, materials, trail, streams,
                     [np.concatenate((subs[0], new_indices))])
    return result


def render_target_formats(sources, materials):
    result = {}
    for ref, material in materials.items():
        targets = material.get("renderTargets", {})
        if not targets:
            continue
        cab, pid = ref.split(":")
        file = asset(sources.files[cab])
        props = file.objects[int(pid)].read_typetree()["m_SavedProperties"]
        for field, binding in props["m_TexEnvs"]:
            if field not in targets:
                continue
            texture = sources.get(file, binding["m_Texture"]).read_typetree()
            result[targets[field]] = texture["m_ColorFormat"]
    return result


def pack_capture(input_dir, out, shot, binding, compiler=None, shared=None, mount=None, *,
                 excluded_paths=(), shadow_casting=None, cinematic_actor=None):
    """Encode either a Timeline capture or an actor-owned Shuriken capture."""
    cinematic_actor = cinematic_actor or {}
    capture = Capture(input_dir / "particles.exfx")
    payload, views, seen = bytearray(), [], {}
    draws, tracks, frames, mats, textures, missing = {}, [], [], {}, {}, {}

    def add(array):
        data = array.tobytes()
        key = (array.dtype.str, array.shape[1:], hashlib.sha256(data).digest())
        if key not in seen:
            payload.extend(b"\0" * (-len(payload) % 4))
            seen[key] = len(views)
            views.append(
                [len(payload), len(data), array.shape[1] if array.ndim == 2 else 1]
            )
            payload.extend(data)
        return seen[key]

    chunks = []

    def flush():
        meta = json.dumps(
            {"views": views, "frames": frames}, separators=(",", ":")
        ).encode()
        meta += b" " * (-len(meta) % 4)
        blob = gzip.compress(
            struct.pack("<I", len(meta)) + meta + payload, compresslevel=5, mtime=0
        )
        file = shot + "-" + hashlib.sha256(blob).hexdigest()[:16] + ".fx.gz"
        publish_bytes(out / file, blob, immutable=True)
        start = chunks[-1]["end"] if chunks else 0
        chunks.append(
            {
                "file": file,
                "start": start,
                "end": start + len(frames),
                "bytes": len(blob),
            }
        )
        payload.clear()
        seen.clear()
        views.clear()
        frames.clear()

    for frame_number, draws_in_frame in enumerate(capture.frames()):
        if shot == "jp-10122-0":
            draws_in_frame = add_mika_recorded_meteor(draws_in_frame, frame_number * 60 / capture.fps)
        frame = []
        for name, order, fudge, names, trail, attrs, subs in draws_in_frame:
            if name in excluded_paths:
                continue
            for sub, idx in enumerate(subs):
                if not len(idx):
                    continue
                mat = names[-1] if trail else names[min(sub, len(names) - 1)]
                if not mat:
                    continue
                slot = -1 if trail else min(sub, len(names) - 1)
                ref = binding(name, mat, slot)
                key_mat = ":".join(map(str, ref)) if ref else mat
                if key_mat in missing:
                    continue
                if shared is not None and key_mat not in shared[1]:
                    raise ValueError(f"{shot}: unknown shared material {key_mat} on {name}")
                if shared is None and key_mat not in mats:
                    if not ref:
                        missing[key_mat] = "ambiguous or absent material reference"
                        continue
                    try:
                        data, tex = compiler.material(*ref)
                    except Unsupported as e:
                        missing[key_mat] = str(e)
                        continue
                    mats[key_mat] = data
                    textures.update(tex)
                key = (name, trail, sub, key_mat)
                if key not in draws:
                    draws[key] = len(tracks)
                    tracks.append(
                        {
                            "name": name + (" / trail" if trail else ""),
                            **({"cinematicActor": cinematic_actor[name]} if name in cinematic_actor else {}),
                            "material": key_mat,
                            "order": order,
                            "sort": fudge,
                            "vertices": 0,
                            "indices": 0,
                        }
                    )
                    if shadow_casting is not None:
                        mode = shadow_casting(name, mat, slot)
                        if mode is not None:
                            tracks[-1]["shadowCasting"] = mode
                tid = draws[key]
                tr = tracks[tid]
                tr["vertices"] = max(tr["vertices"], len(attrs[0]))
                tr["indices"] = max(tr["indices"], len(idx))
                selected = [
                    (k, add(v.astype("<f4")))
                    for k, v in attrs.items()
                    if k in (0, 1, 2, 3, 4, 5, 6, 7)
                ]
                frame.append(
                    [
                        tid,
                        add(idx.reshape(-1, 3)[:, [0, 2, 1]].astype("<u4")),
                        *[i for pair in selected for i in pair],
                    ]
                )
        frames.append(frame)
        if len(payload) >= 8 * 1024 * 1024 or len(frames) >= 120:
            flush()
    if frames:
        flush()
    capture.reader.close()
    if not tracks and shared is None:
        raise Unsupported(f"No drawable geometry; unresolved materials: {missing}")
    result = {
        "fps": capture.fps,
        "chunks": chunks,
        "tracks": tracks,
        "materials": mats,
        "textures": textures,
        "unresolvedMaterials": missing,
    }
    if shared is not None:
        result["sharedMaterials"] = shared[0]
    if mount is not None:
        result["mount"] = mount
    # This default-layer emitter is absent from Tsubaki's cut-in camera in the
    # authored rig. Two gameplay captures confirm the foreground beams are culled.
    if shot == "13009":
        path = "/Camera001[0]/FX_Tsubaki_Original_Ex01_Motion_Mesh_2[2]/fx_paritcle_up[3]"
        for draw in tracks:
            if draw["name"] == path:
                draw["layer"] = 0
    optics = input_dir / "offscreen.json"
    if optics.is_file():
        recorded = json.loads(optics.read_bytes())
        masks = {layer["path"]: layer["index"] for layer in recorded["layers"]}
        for draw in tracks:
            path = (
                draw["name"]
                .removesuffix(" / trail")
                .removesuffix("/@Mesh")
                .removesuffix("/@TrailRenderer")
            )
            if path in masks:
                draw["layer"] = masks[path]
        lighting_file = out / (shot + "-lighting.json")
        lighting = (
            json.loads(lighting_file.read_bytes()) if lighting_file.is_file() else {}
        )
        main_mask = lighting.get("cullingMask", recorded.get("mainMask"))
        if main_mask is None:
            raise ValueError(
                f"{shot}: build the camera lighting data before packing auxiliary cameras"
            )
        result["offscreen"] = {"views": recorded["views"], "mainMask": main_mask,
                               "formats": render_target_formats(compiler.sources, mats)}
    for mat in mats.values():
        for target in mat.get("renderTargets", {}).values():
            if not any(
                v["texture"] == target
                for v in result.get("offscreen", {}).get("views", [])
            ):
                raise Unsupported("Missing original camera for " + target)
    manifest = out / (shot + "-native.json")
    publish_bytes(
        manifest, json.dumps(result, separators=(",", ":"), allow_nan=False).encode()
    )
    print(
        "frames",
        capture.frame_count,
        "tracks",
        len(tracks),
        "bytes",
        sum(c["bytes"] for c in chunks),
        "unresolved materials",
        sorted(missing),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("input", "bundles", "out"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("shot")
    a = parser.parse_args()
    pack(a.input, a.bundles, a.out, a.shot)
