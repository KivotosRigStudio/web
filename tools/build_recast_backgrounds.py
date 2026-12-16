"""Bake the referenced story environments from a local JP patch into the recast library."""
import argparse
import gzip
import io
import json
from pathlib import Path
import re
import struct

import numpy as np
from scipy.spatial.transform import Rotation
from UnityPy.helpers.MeshHelper import MeshHandler

from build_recast_library import asset, json_bytes
from build_jp_ex_actor import skin_attributes
from jp_ex_sources import asset as bundle_asset
from recast_scenery import Stages, Timeline, key, intervals, matrix, EPS, FPS


def palette(name):
    # Approximate distant atmospheric scattering behind the actual set. No
    # studio background should show through glass, sky or open doorways.
    if "Rakshir" in name:
        return ["#4192ce", "#ffe8ca", "#876875"]
    if "90002000" in name:
        return ["#705a81", "#ffc581", "#7f4a43"]
    if "52000_03" in name:
        return ["#100f27", "#50314e", "#211326"]
    if "52000" in name:
        return ["#7465af", "#ffb77e", "#854951"]
    return ["#151c4c", "#747cc8", "#30274b"]


def row(v):
    return [round(x, 6) for x in v.values()]


def decode(obj, bones=0):
    mesh = obj.read()
    h = MeshHandler(mesh)
    h.process()
    pos = np.asarray(h.m_Vertices)[:, :3].copy()
    pos[:, 0] *= -1
    uv = np.asarray(h.m_UV0)[:, :2] if h.m_UV0 else np.zeros((len(pos), 2))
    uv1 = np.asarray(h.m_UV1)[:, :2] if h.m_UV1 else None
    triangles = [np.asarray(tris, int).reshape(-1, 3)[:, [0, 2, 1]].ravel() +
                 (mesh.m_SubMeshes[i].baseVertex or 0) for i, tris in enumerate(h.get_triangles())]
    if mesh.m_Name == "sb_ch0258_destroyedcontrolstation_monitors":
        # The display material samples one white texel of the station atlas.
        # Recover planar UVs on its separate six-vertex screens so the source
        # glow plate can be drawn without blowing out the whole monitor wall.
        uv = uv.copy()
        for panel in triangles[0].reshape(-1, 12):
            ii = np.unique(panel)
            face = pos[ii]
            axes = np.argsort(np.ptp(face, axis=0))[-2:][::-1]
            xy = face[:, axes]
            uv[ii] = (xy - xy.min(0)) / np.maximum(np.ptp(xy, axis=0), 1e-6)
    skin = skin_attributes(mesh, h, bones) if bones else None
    return pos, uv, uv1, triangles, skin


def quad():
    return (np.array([[.5, -.5, 0], [-.5, -.5, 0], [.5, .5, 0], [-.5, .5, 0]]),
            np.array([[0, 0], [1, 0], [0, 1], [1, 1]]), None, [np.array([0, 1, 2, 2, 1, 3])], None)


class Library:
    def __init__(self, directory, output):
        self.src = Stages(directory)
        self.output = output
        self.textures = {}
        self.meshes = {}
        self.materials = {}

    def find(self, bundle, kind, name):
        for path in sorted(self.src.files.values()):
            if bundle not in path.name:
                continue
            for obj in bundle_asset(path).objects.values():
                if obj.type.name == kind and obj.peek_name() == name:
                    return obj
        return None

    def image(self, tex, alpha=False):
        if not tex:
            return None
        uid = (key(tex), alpha)
        if uid not in self.textures:
            image = tex.read().image
            # Opaque materials often pack a specular mask into texture alpha.
            # Browsers discard RGB at alpha zero when decoding into a canvas.
            if not alpha:
                image = image.convert("RGB")
            buf = io.BytesIO()
            image.save(buf, "WEBP", quality=93, method=4, exact=True)
            self.textures[uid] = asset(self.output, buf.getvalue(), ".webp")
        return self.textures[uid]

    def texture(self, mat, ref, alpha=False):
        tex = self.src.get(mat.assets_file, ref["m_Texture"])
        if not tex:
            return None
        return [self.image(tex, alpha), *row(ref["m_Scale"]), *row(ref["m_Offset"])]

    def sky_texture(self, name):
        # The train sky is an authored matte. The other sets use packed
        # particles and gradients, sampled as distant layers by the sky shader.
        if "13000" in name:
            tag, bundle, texture = "panorama", "skillcut-ch0258-", "sb_ch0258_train_bg"
        elif "52000_03" in name:
            tag, bundle, texture = "haze", "sccutscene_52000_03-", "FX_TEX_Noise_45"
        elif "90002000" in name:
            tag, bundle, texture = "distance", "sccutscene_90002000_02-", "FX_TEX_Screen_Building"
        else:
            return {}
        image = self.find(bundle + "_mxdependency-textures", "Texture2D", texture)
        return {tag: self.image(image, alpha=tag == "distance")} if image else {}

    def material(self, mat):
        uid = key(mat)
        if uid in self.materials:
            return self.materials[uid]
        name = mat.peek_name()
        tr = mat.read_typetree()
        props = tr["m_SavedProperties"]
        textures = dict(props["m_TexEnvs"])
        colors, floats = dict(props["m_Colors"]), dict(props["m_Floats"])
        keywords = tr.get("m_ValidKeywords", [])
        color = row(colors["_Color"]) if "_Color" in colors else [1, 1, 1, 1]
        # Queue 2950 includes depth-writing consoles and walls with gloss in
        # alpha. The actual blend state distinguishes them from the AO cards.
        transparent = ("_SURFACE_TYPE_TRANSPARENT" in keywords or "_ENV_ALPHA_MODE" in keywords or
                       (floats.get("_DstBlend", 0) != 0 and not floats.get("_ZWrite", 0)))
        cutoff = floats.get("_Cutoff", .5) if "_ALPHATEST_ON" in keywords else 0
        if re.search(r"(_ao|reflection|shadow|_light_|Img_ScCutScene_52000_01_)", name, re.I):
            transparent = True
        base = next((textures[k] for k in ("_MainTex", "_BaseMap", "_Texture", "_Tex_Main", "_Main_TexRGBA")
                     if k in textures and textures[k]["m_Texture"]["m_PathID"]), None)
        main = base and self.texture(mat, base, transparent or bool(cutoff))
        light = textures.get("_PrefabLightmapTex")
        lightmap = light and "_BAKED_PREFAB" in keywords and self.texture(mat, light)
        info = dict(color=color[:3], opacity=color[3] if transparent else 1,
                    alphaTest=round(cutoff, 4), blend=transparent,
                    double=floats.get("_Cull", 2) == 0 or transparent)
        if name == "sb_ch0258_controlstation_e_display":
            panel = self.find("sccutscene_13000_01-_mxdependency-textures", "Texture2D", "FX_TEX_Rect_Glow_08")
            if panel:
                main = [self.image(panel), 1, 1, 0, 0]
            info.update(color=[.24, .5, .7], display=True)
        if main:
            info["map"] = main
        if lightmap:
            info["light"] = lightmap
        self.materials[uid] = info
        return info


def screen_curve(curve, age):
    """Deterministic constant or keyed values from a display emitter."""
    value = curve["scalar"]
    if curve["minMaxState"] != 1:
        return np.full_like(age, value)
    keys = curve["maxCurve"]["m_Curve"]
    return value * np.interp(age, [k["time"] for k in keys], [k["value"] for k in keys])


class Pack:
    """Store little-endian arrays once per geometry, independent of instance count."""
    def __init__(self, lib, scene):
        self.lib, self.scene = lib, scene
        self.buf = bytearray()
        self.meshes, self.materials, self.items = [], [], []
        self.models, self.styles = {}, {}
        self.skipped = set()
        self.levers = {}
        from recast_effects import Atmosphere
        self.effects = Atmosphere(self)
        self.sky = lib.sky_texture(scene["name"])

    def transition(self, mask):
        if "haze" in self.sky:
            self.sky["iris"] = intervals(mask)

    def array(self, values, dtype="<f4"):
        offset = len(self.buf) // 4
        a = np.ascontiguousarray(values, dtype=dtype)
        if not np.isfinite(a).all():
            raise ValueError("Invalid scenery attribute")
        self.buf.extend(a.tobytes())
        return [offset, a.size]

    def geometry(self, obj, bones=0):
        uid = (key(obj), bones) if obj else "quad"
        if uid not in self.models:
            if uid not in self.lib.meshes:
                self.lib.meshes[uid] = decode(obj, bones) if obj else quad()
            pos, uv, uv1, triangles, skin = self.lib.meshes[uid]
            data = dict(position=self.array(pos), uv=self.array(uv),
                        index=self.array(np.concatenate(triangles), "<u4"),
                        groups=[a.size for a in triangles])
            if skin:
                data.update(bones=bones, skinIndex=self.array(skin[0], "<u4"), skinWeight=self.array(skin[1]))
            if uv1 is not None:
                data["uv1"] = self.array(uv1)
            self.models[uid] = len(self.meshes)
            self.meshes.append(data)
        return self.models[uid]

    def style(self, mat):
        uid = key(mat)
        if uid not in self.styles:
            self.styles[uid] = len(self.materials)
            self.materials.append(self.lib.material(mat))
        return self.styles[uid]

    def add(self, go, mesh, materials, world, mask):
        if not mask.any() or not materials or not all(materials):
            return
        gid = self.geometry(mesh, world.shape[1] if world.ndim == 4 else 0)
        styles = [self.style(materials[min(i, len(materials) - 1)])
                  for i in range(len(self.meshes[gid]["groups"]))]
        self.place(go.peek_name(), gid, styles, world, mask)

    def place(self, name, gid, styles, world, mask):
        # Unity and the studio differ by reflection across X. Both vertices
        # and local transforms must use the same basis as extract_ex_camera.
        pose = world.copy()
        # Both sunset backdrops trade visibility one tick before the close-up.
        # Hold the outgoing board through the last frame of the wide shot.
        if self.scene["name"] == "ScCutScene_52000_01_01_Original":
            cut = 2506
            if cut in self.scene["camera"]["cuts"] and mask[cut - 2] != mask[cut - 1] == mask[cut]:
                mask = mask.copy()
                mask[cut - 1] = mask[cut - 2]
                if len(pose) > 1:
                    pose[cut - 1] = pose[cut - 2]
        pose[..., 0, :] *= -1
        pose[..., :, 0] *= -1
        frames = pose.swapaxes(-1, -2).reshape(len(pose), -1)
        if len(frames) > 1:
            frames[~mask] = 0
            frames = np.round(frames, 6)
        if len(frames) > 1 and np.allclose(frames, frames[0], rtol=0, atol=1e-6):
            frames = frames[:1]
        if name.lower() in ("sb_ch0258_lever_01", "sb_ch0258_lever_02"):
            self.levers[name[-2:]] = (len(self.items), mask)
        self.items.append(dict(mesh=gid, materials=styles, active=intervals(mask),
                               matrices=self.array(frames)))

    def rig(self, anchor, world, mask, animation):
        """Bake only set pieces. The active cast still owns all actor geometry."""
        if not mask.any():
            return
        src = self.lib.src
        cache = {key(anchor): world}

        def bone_world(tr):
            node = src.get(tr.assets_file, tr.read_typetree()["m_GameObject"])
            uid = key(node)
            if uid not in cache:
                base = src.transforms[uid]
                parent = src.get(node.assets_file, base["m_Father"])
                if not parent:
                    raise ValueError(f"Bone outside scenery rig: {node.peek_name()}")
                cache[uid] = bone_world(parent) @ matrix(base, animation.get(uid, {}))
            return cache[uid]

        for go in src.children(anchor):
            if not re.fullmatch(r"Haunted_Cutin_(?:(?:Net0[1-3]|Tentacle)_)?Body|"
                                r"CH0336_cockpit(?:_coin(?:cap)?|_joystick)?|CH0336_controller|"
                                r"Cinematic_R88_NPC0001_(?:Outline|Arm_Mesh)", go.peek_name()):
                continue
            renderer = src.parts(go).get("SkinnedMeshRenderer")
            if not renderer:
                continue
            rd = renderer.read_typetree()
            active = mask & animation.get(key(go), {}).get(0, bool(go.read_typetree()["m_IsActive"]))
            if not rd["m_Enabled"] or not active.any():
                continue
            mesh = src.get(go.assets_file, rd["m_Mesh"])
            materials = [src.get(go.assets_file, p) for p in rd["m_Materials"]]
            if not mesh or not all(materials):
                self.skipped.add(go.peek_name())
                continue
            bind = mesh.read().m_BindPose
            if len(bind) != len(rd["m_Bones"]) or not bind:
                raise ValueError(f"Bad bind matrices: {go.peek_name()}")
            matrices = []
            for p, m in zip(rd["m_Bones"], bind):
                inverse = np.array([[getattr(m, f"e{i}{j}") for j in range(4)] for i in range(4)])
                matrices.append(bone_world(src.get(go.assets_file, p)) @ inverse)
            self.add(go, mesh, materials, np.stack(np.broadcast_arrays(*matrices), axis=1), active)

    def mesh(self, go, parts, world, mask):
        renderer = parts["MeshRenderer"].read_typetree()
        if not renderer["m_Enabled"] or renderer.get("m_CastShadows") == 3:
            return
        name = go.peek_name()
        if re.match(r"^Cloud(?: |$)|^Cube(?: |$)|^Plane$|^water|^Mirror_RT", name):
            return
        ref = parts["MeshFilter"].read_typetree()["m_Mesh"]
        if not ref["m_PathID"]:
            return  # Empty holders in the movie street prefab.
        mesh = self.lib.src.get(go.assets_file, ref)
        materials = [self.lib.src.get(go.assets_file, p) for p in renderer["m_Materials"]]
        if not mesh and name in {"sb_NPC0001_ground_02", "Ground01", "Ground01_1"}:
            # A sibling ground plane carries the same UVs when the optional
            # mesh-only dependency is absent. Keep the shot's own material.
            mesh = self.lib.find("skillcut-npc0001-_mxdependency-meshes", "Mesh", "sb_NPC0001_ground_01")
        if not mesh:
            self.skipped.add(name)
            return
        self.add(go, mesh, materials, world, mask)

    def screen(self, go, parts, world, mask, times, panel):
        """Bake the cockpit's installation sequence, battle display and side panels."""
        rd = parts["ParticleSystemRenderer"].read_typetree()
        if not rd["m_Enabled"] or not rd["m_Materials"] or rd["m_RenderAlignment"] != 2:
            return
        get = self.lib.src.get
        mat = get(go.assets_file, rd["m_Materials"][0])
        ps = parts["ParticleSystem"].read_typetree()
        bursts = ps["EmissionModule"]["m_Bursts"]
        if not mat or not bursts or ps["ShapeModule"]["enabled"]:
            return
        refs = dict(mat.read_typetree()["m_SavedProperties"]["m_TexEnvs"])
        tex = next((get(mat.assets_file, refs[k]["m_Texture"]) for k in ("_Tex_Main", "_Texture")
                    if k in refs and refs[k]["m_Texture"]["m_PathID"]), None)
        if not tex or not tex.peek_name().startswith(("FX_TEX_Screen_", "FX_TEX_Daath_", "FX_TEX_Arcade_")):
            return
        init = ps["InitialModule"]
        elapsed = times - ps["startDelay"]["scalar"] - bursts[0]["time"]
        age = elapsed / init["startLifetime"]["scalar"]
        active = mask & (age >= -EPS) & (age < 1 - EPS)
        age = np.clip(age, 0, 1)
        if ps["ColorModule"]["enabled"]:
            gradient = ps["ColorModule"]["gradient"]["maxGradient"]
            keys = range(gradient["m_NumAlphaKeys"])
            if keys:
                active &= np.interp(age, [gradient[f"atime{i}"] / 65535 for i in keys],
                                    [gradient[f"key{i}"]["a"] for i in keys]) > .12
        name = go.peek_name()
        if re.fullmatch(r"Bar_\d+", name):
            # Approximate the shader's progress wipe on the ten individual bars.
            active &= age >= (int(name[-2:]) - 1) / 12
        if not active.any():
            return

        size, flip = ps["SizeModule"], rd["m_Flip"]
        local = np.broadcast_to(np.eye(4), (len(age), 4, 4)).copy()
        for i, axis in enumerate("xyz"):
            suffix = axis.upper() if i and init["size3D"] else ""
            local[:, i, i] = init["startSize" + suffix]["scalar"]
            if size["enabled"]:
                field = axis if i and size["separateAxes"] else "curve"
                local[:, i, i] *= screen_curve(size[field], age)
        rot = Rotation.from_euler("z", init["startRotation"]["scalar"])
        local[:, :3, :3] = rot.as_matrix() @ local[:, :3, :3]
        pivot = [rd["m_Pivot"][k] * (1 - 2 * flip[k]) for k in "xyz"]
        local[:, :3, 3] = local[:, :3, :3] @ pivot
        pose = world @ local
        if panel is not None:
            # The main display sprites use a depth-independent Unity shader.
            # Project them onto the glass using the socket's local Y normal
            # and separate the layers slightly so the bezel still occludes them.
            normal = panel[:, :3, 1]
            normal = normal / np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), EPS)
            center = panel[:, :3, 3]
            layer = rd["m_SortingOrder"] * .0004 - np.clip(rd["m_SortingFudge"], -50, 80) * .000004
            delta = pose[:, :3, 3] - center
            pose[:, :3, 3] = center + .92 * (delta - normal * (delta * normal).sum(axis=1, keepdims=True))
            pose[:, :3, 3] += normal * (layer + .0005)
            basis = pose[:, :3, :2]
            basis[:] = .92 * (basis - normal[:, :, None] * (normal[:, :, None] * basis).sum(axis=1, keepdims=True))
        if np.allclose(pose, pose[0], rtol=0, atol=1e-7):
            pose = pose[:1]

        # Split changes of atlas cell into visibility intervals. All fragments
        # use the same quad and texture and remain deterministic on reverse seek.
        uv = ps["UVModule"]
        cols, rows = (uv["tilesX"], uv["tilesY"]) if uv["enabled"] else (1, 1)
        clock = screen_curve(uv["frameOverTime"], age) + uv["startFrame"]["scalar"]
        tiles = np.floor(clock * cols * rows).astype(int) % (cols * rows)
        image = self.lib.image(tex, True)
        sx, sy = int(flip["x"]), int(flip["y"])
        alpha = init["startColor"]["maxColor"]["a"]
        for tile in np.unique(tiles[active]):
            y, x = divmod(int(tile), cols)
            spec = [image, (1 - 2 * sx) / cols, (1 - 2 * sy) / rows, (x + sx) / cols, (rows - 1 - y + sy) / rows]
            uid = ("display", alpha, *spec)
            if uid not in self.styles:
                self.styles[uid] = len(self.materials)
                self.materials.append(dict(color=[1, 1, 1], opacity=alpha, alphaTest=.25,
                                           blend=False, double=True, map=spec))
            self.place(name, self.geometry(None), [self.styles[uid]], pose, active & (tiles == tile))

    def picture(self, go, parts, world, mask, times):
        # A few environments were authored as stationary local-space particles:
        # the room plates, tiles and distant city blocks. Ignore transient FX.
        name = go.peek_name()
        if not re.match(r"^(BG_0[13]$|Building_|Ground_(Tile|BG)_|BG_A[12]_|Img_House|bonsai_|partition_|prop_tree|prop_mountain_)", name, re.I):
            return
        rd = parts["ParticleSystemRenderer"].read_typetree()
        if not rd["m_Enabled"] or rd["m_RenderAlignment"] != 2 or not rd["m_Materials"]:
            return
        get = self.lib.src.get
        mat = get(go.assets_file, rd["m_Materials"][0])
        if not mat or not re.search(r"(Img_BG|Img_ScCutScene_52000_01_|Building_01$|Rakshir_Part1_02_BG|MAT_BG_01$|sb_CH0222_(?:bonsai|partition))", mat.peek_name()):
            return
        mesh = get(go.assets_file, rd["m_Mesh"]) if rd["m_RenderMode"] == 4 else None
        if rd["m_RenderMode"] != 0 and not mesh:
            return
        ps = parts["ParticleSystem"].read_typetree()
        init, size = ps["InitialModule"], ps["SizeModule"]
        if ps["ShapeModule"]["enabled"] or init["startSpeed"]["scalar"]:
            return
        scale = np.array([init["startSize" + (axis if init["size3D"] else "")]["scalar"]
                          for axis in ("", "Y", "Z")])
        if size["enabled"]:
            scale *= [size[k if size["separateAxes"] else "curve"]["scalar"] for k in ("curve", "y", "z")]
        angles = [init["startRotation" + axis]["scalar"] for axis in ("", "X", "Y")]
        if not init["rotation3D"]:
            angles[1:] = [0, 0]
        local = np.eye(4)
        local[:3, :3] = Rotation.from_euler("zxy", angles).as_matrix() * scale
        elapsed = times - ps["startDelay"]["scalar"]
        active = mask & (elapsed >= -1e-6)
        if not ps["looping"]:
            active &= elapsed < init["startLifetime"]["scalar"]
        self.add(go, mesh, [mat], world @ local, active)

    def bake(self):
        Timeline(self.lib.src, self.scene, self).build()
        # The FX prefab replaces the station's static lever at the close-up.
        if "01" in self.levers and "02" in self.levers:
            original, active = self.levers["01"]
            self.items[original]["active"] = intervals(active & ~self.levers["02"][1])
        if not self.items:
            raise ValueError(f"Empty background for {self.scene['name']}")
        header = json_bytes(dict(version=1, fps=FPS, frames=round(self.scene["duration"] * FPS) + 1,
                                 sky=palette(self.scene["name"]), geometry=self.meshes,
                                 materials=self.materials, items=self.items, **self.effects.finish(), **self.sky))
        header += b" " * (-len(header) % 4)
        payload = struct.pack("<I", len(header)) + header + self.buf
        return asset(self.lib.output, gzip.compress(payload, compresslevel=5, mtime=0), ".bg.gz")


def bake_backgrounds(directory, output, scenes):
    lib = Library(directory, output)
    for scene in scenes:
        if scene["kind"] != "story":
            continue
        pack = Pack(lib, scene)
        scene["background"] = pack.bake()
        print(scene["name"], len(pack.items), "instances,", len(pack.meshes), "meshes",
              "missing: " + ", ".join(sorted(pack.skipped)) if pack.skipped else "", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundles", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    path = args.output / "index.json"
    data = json.loads(path.read_bytes())
    from recast_story import link_story_sets
    bake_backgrounds(args.bundles, args.output, data["scenes"])
    link_story_sets(data["actions"], data["scenes"])
    temp = path.with_suffix(".tmp")
    temp.write_bytes(json_bytes(data))
    temp.replace(path)


if __name__ == "__main__":
    main()
