"""Compile deterministic single-burst particle layers from the JP Timeline control inventory.

Requires UnityPy, SciPy, Pillow and the same JP bundles used for the camera bake.
The output report records unsupported emitters separately from playable layers.
"""

import argparse
import hashlib
import io
import json
import math
import re
import struct
import tempfile
from collections import Counter
from functools import lru_cache
from pathlib import Path

import numpy as np
from jp_ex_sources import Sources, asset, reference
from PIL import Image
from scipy.spatial.transform import Rotation
from UnityPy.helpers import CompressionHelper


def publish_bytes(path, data, immutable=False):
    if immutable and path.is_file() and path.stat().st_size == len(data):
        return
    with tempfile.NamedTemporaryFile(
        dir=path.parent, prefix=path.name + ".", delete=False
    ) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(data)
            stream.flush()
            temporary.chmod(0o644)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


class Unsupported(ValueError):
    pass


def require(value, why):
    if not value:
        raise Unsupported(why)


def linear_channel(value):
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def linear_uniforms(properties, uniforms):
    # Linear-player Color uniforms are decoded before upload. HDR colors and
    # ordinary Vector uniforms are already shader values. Alpha remains linear.
    for p in properties:
        v = uniforms.get(p.m_Name)
        if p.m_Type == 0 and not p.m_Flags & 16 and isinstance(v, list):
            uniforms[p.m_Name] = [*(linear_channel(x) for x in v[:3]), v[3]]
        elif p.m_Type in (2, 3) and p.m_Flags & 32 and isinstance(v, (int, float)):
            uniforms[p.m_Name] = linear_channel(v)


def values(data):
    return list(data.values())


def constant(curve):
    require(curve["minMaxState"] == 0, "nonconstant initial value")
    return curve["scalar"]


def matrix(tr):
    m = np.eye(4)
    m[:3, :3] = Rotation.from_quat(values(tr["m_LocalRotation"])).as_matrix() * values(
        tr["m_LocalScale"]
    )
    m[:3, 3] = values(tr["m_LocalPosition"])
    return m


def gradient(ps):
    if not ps["ColorModule"]["enabled"]:
        return [[0, 1, 1, 1]], [[0, 1]]
    g = ps["ColorModule"]["gradient"]
    require(g["minMaxState"] == 1, "random color gradient")
    data = g["maxGradient"]
    require(data.get("m_Mode", 0) == 0, "nonlinear gradient")
    return (
        [
            [data[f"ctime{i}"] / 65535, *values(data[f"key{i}"])[:3]]
            for i in range(data["m_NumColorKeys"])
        ],
        [
            [data[f"atime{i}"] / 65535, data[f"key{i}"]["a"]]
            for i in range(data["m_NumAlphaKeys"])
        ],
    )


def rect_uv(ps):
    uv = np.array([[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]])
    sheet = ps["UVModule"]
    if sheet["enabled"]:
        require(
            sheet["mode"] == sheet["timeMode"] == sheet["animationType"] == 0,
            "animated sprites",
        )
        require(not sheet["flipU"] and not sheet["flipV"], "random UV flip")
        x, y = sheet["tilesX"], sheet["tilesY"]
        frame = math.floor(
            (constant(sheet["startFrame"]) + constant(sheet["frameOverTime"])) * x * y
        ) % (x * y)
        uv = (uv + [frame % x, y - 1 - frame // x]) / [x, y]
    return uv


@lru_cache(maxsize=8)
def forward_programs(path, pid, pass_name=None):
    """Index the GLES3 ForwardLit bytecode by its serialized pass and keyword set."""
    shader = asset(path).objects[pid].read()
    parsed = shader.m_ParsedForm
    passes = parsed.m_SubShaders[0].m_Passes
    # GLES builds combine the fragment and vertex stages in the vertex program.
    names = {
        "ForwardLit",
        "MXHairForwardPass",
        "Forward",
        "Universal Forward",
        "Base",
        "GrabPass",
        "E-Sea V2",
        "",
    }
    if pass_name is not None:
        names = {pass_name}
    forward = next((p for p in passes if p.m_State.m_Name in names), None)
    require(forward, f"No native forward draw in {parsed.m_Name}")
    require(9 in shader.platforms, f"No GLES3 shader for {parsed.m_Name}")
    index = shader.platforms.index(9)
    segments = [
        CompressionHelper.decompress_lz4(bytes(shader.compressedBlob[o : o + n]), size)
        for o, n, size in zip(
            shader.offsets[index],
            shader.compressedLengths[index],
            shader.decompressedLengths[index],
        )
    ]
    variants = {}
    for group in forward.progVertex.m_PlayerSubPrograms:
        for sub in group:
            if sub.m_GpuProgramType != 4:
                continue
            keywords = frozenset(parsed.m_KeywordNames[i] for i in sub.m_KeywordIndices)
            offset, size, segment = struct.unpack_from(
                "<III", segments[0], 4 + sub.m_BlobIndex * 12
            )
            variants[keywords] = (segment, offset, size)
    return (
        variants,
        segments,
        forward.m_State,
        {p.m_Name: p.m_DefTexture.m_DefaultName for p in parsed.m_PropInfo.m_Props},
    )


@lru_cache(maxsize=128)
def forward_shader(path, pid, keywords, pass_name=None):
    variants, segments, state, defaults = forward_programs(path, pid, pass_name)
    available = set().union(*variants)
    desired = (
        set(keywords) | {"_MAIN_LIGHT_SHADOWS", "_ADDITIONAL_LIGHTS"}
    ) & available
    # Unity strips incompatible combinations. Prefer the retained variant with
    # the most material features, without enabling unrelated effects.
    chosen = min(variants, key=lambda k: (len(k ^ desired), len(k - desired)))
    segment, offset, size = variants[chosen]
    match = re.search(
        rb"#ifdef VERTEX\n#version 300 es\n([^\0]+?)\n#endif\n+#ifdef FRAGMENT\n#version 300 es\n([^\0]+?\n\}\n)\n#endif",
        segments[segment][offset : offset + size],
    )
    require(match, "missing ForwardLit GLES3 stages")
    program = {
        stage: re.sub(
            r"(#define (?:HLSLCC_ENABLE_UNIFORM_BUFFERS|UNITY_SUPPORTS_UNIFORM_LOCATION)) 1",
            r"\1 0",
            code.decode(),
        ).strip()
        for stage, code in zip(("vertex", "fragment"), match.groups())
    }
    return program, state, defaults, sorted(chosen), sorted(desired ^ chosen)


def render_state(m, parsed, st):
    """Resolve ShaderLab pass settings against this material’s overrides."""
    floats = dict(m["m_SavedProperties"]["m_Floats"])

    def setting(n):
        return int(floats.get(n.name, n.val))

    result = {
        "sourceBlend": setting(st.rtBlend0.srcBlend),
        "destBlend": setting(st.rtBlend0.destBlend),
        "depthWrite": bool(setting(st.zWrite)),
        "depthTest": setting(st.zTest),
        "cull": setting(st.culling),
        "blendOp": setting(st.rtBlend0.blendOp),
    }
    queue = m.get("m_CustomRenderQueue", -1)
    if queue < 0:
        tags = {k.lower(): v for k, v in parsed.m_SubShaders[0].m_Tags.tags}
        match = re.fullmatch(
            r"(Background|Geometry|AlphaTest|Transparent|Overlay)([+-]\d+)?",
            tags.get("queue", "Geometry"),
            re.IGNORECASE,
        )
        ranks = {
            "background": 1000,
            "geometry": 2000,
            "alphatest": 2450,
            "transparent": 3000,
            "overlay": 4000,
        }
        queue = ranks[match[1].lower()] + int(match[2] or 0) if match else 2000
    result.update(
        renderQueue=queue,
        sourceBlendAlpha=setting(st.rtBlend0.srcBlendAlpha),
        destBlendAlpha=setting(st.rtBlend0.destBlendAlpha),
        blendOpAlpha=setting(st.rtBlend0.blendOpAlpha),
    )
    return result


def texture_binding_key(info):
    # Identical top-level pixels can carry different mip chains or sampling states.
    data = json.dumps(info, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(data).hexdigest()[:24]


class Compiler:
    def __init__(self, sources, output):
        self.sources = sources
        self.output = output
        self.texture_dir = output / "textures"
        self.texture_dir.mkdir(parents=True, exist_ok=True)
        self.texture = lru_cache(maxsize=2048)(self.texture)
        self.material = lru_cache(maxsize=2048)(self.material)

    @lru_cache(maxsize=8192)
    def texture_sampler(self, cab, pid):
        tex = asset(self.sources.files[cab]).objects[pid].read()
        settings = tex.m_TextureSettings
        result = dict(wrapU=settings.m_WrapU, wrapV=settings.m_WrapV, filter=settings.m_FilterMode,
                      srgb=tex.m_ColorSpace == 1, mipCount=tex.m_MipCount, aniso=settings.m_Aniso)
        if tex.m_MipCount > 1:
            # Unity's ASTC chain consists of independently encoded, block-aligned levels.
            from UnityPy.export.Texture2DConverter import parse_image_data
            blocks = (4, 5, 6, 8, 10, 12)
            fmt = int(tex.m_TextureFormat)
            if not (48 <= fmt <= 59 or fmt == 4):
                return result
            block = blocks[(fmt - 48) % 6] if fmt != 4 else 1
            data = tex.get_image_data()
            offset = 0
            levels = []
            for level in range(tex.m_MipCount):
                width, height = max(1, tex.m_Width >> level), max(1, tex.m_Height >> level)
                bytes_per_block = 4 if fmt == 4 else 16
                size = ((width + block - 1) // block) * ((height + block - 1) // block) * bytes_per_block
                if level:
                    image = parse_image_data(data[offset:offset+size], width, height, fmt,
                                             tex.object_reader.version, tex.object_reader.platform,
                                             tex.m_PlatformBlob, True)
                    stream = io.BytesIO()
                    image.save(stream, format="PNG")
                    encoded = stream.getvalue()
                    name = hashlib.sha256(encoded).hexdigest()[:24] + ".png"
                    publish_bytes(self.texture_dir / name, encoded, immutable=True)
                    levels.append("textures/" + name)
                offset += size
            require(offset == len(data), "incomplete or padded mip chain")
            result["mipFiles"] = levels
        return result

    def texture(self, cab, pid, default):
        if pid:
            obj = asset(self.sources.files[cab]).objects[pid]
            require(obj.type.name == "Texture2D", "requires a runtime render target")
            t = obj.read()
            srgb = t.m_ColorSpace == 1
            im, settings = t.image, t.m_TextureSettings
            wrap_u, wrap_v, filt = (
                settings.m_WrapU,
                settings.m_WrapV,
                settings.m_FilterMode,
            )
        else:
            builtin = {
                "white": "white",
                "black": "black",
                "gray": (127, 127, 127, 127),
                "defaulttexture": (128, 128, 128, 128),
                "grey": (127, 127, 127, 127),
                "bump": (128, 128, 255, 255),
                "red": "red",
                "linearGrey": (128, 128, 128, 128),
            }
            require(default in builtin, f"unsupported built-in texture {default!r}")
            srgb = default in ("gray", "grey", "defaulttexture")
            default = builtin[default]
            im = Image.new("RGBA", (1, 1), default)
            wrap_u = wrap_v = 0
            filt = 1
        stream = io.BytesIO()
        im.save(stream, format="PNG")
        content = stream.getvalue()
        key = hashlib.sha256(content).hexdigest()[:24]
        path = self.texture_dir / (key + ".png")
        publish_bytes(path, content, immutable=True)
        info = {
            "srgb": srgb,
            "file": "textures/" + path.name,
            "wrapU": wrap_u,
            "wrapV": wrap_v,
            "filter": filt,
            **(self.texture_sampler(cab, pid) if pid else {"mipCount": 1}),
        }

        return texture_binding_key(info), info

    def material(self, cab, pid):
        require(cab in self.sources.files and pid, "missing material")
        f = asset(self.sources.files[cab])
        obj = f.objects[pid]
        m = obj.read_typetree()
        sh = self.sources.get(f, m["m_Shader"])
        require(sh, "missing shader")
        parsed = sh.read().m_ParsedForm
        environment = parsed.m_Name in (
            "MX/E-Standard",
            "MX/E-Obstacle",
            "MX/E-TexBlend",
            "MX/E-Standard-FX",
        )
        urp = parsed.m_Name in (
            "Universal Render Pipeline/Lit",
            "Universal Render Pipeline/Particles/Simple Lit",
        )
        forward = environment or urp
        program, st, defaults, selected, stripped = forward_shader(
            self.sources.files[sh.assets_file.name.lower()],
            sh.path_id,
            tuple(sorted(m.get("m_ValidKeywords", []))),
        )
        prop = m["m_SavedProperties"]
        floats = dict(prop["m_Floats"])

        result = {
            "program": program,
            "floats": floats,
            "vectors": {k: values(v) for k, v in prop["m_Colors"]},
            "textures": {},
            **render_state(m, parsed, st),
        }
        full_source = program["vertex"] + "\n" + program["fragment"]
        if "_MxCharLight" in full_source and (
            parsed.m_Name.startswith("MX/C-")
            or parsed.m_Name == "ProjectMX/WeaponTest1Damage"
        ):
            result["shading"] = "character"
        for uniform in parsed.m_PropInfo.m_Props:
            if uniform.m_Name not in full_source:
                continue
            if uniform.m_Type in (0, 1):
                result["floats"].pop(uniform.m_Name, None)
                result["vectors"].setdefault(
                    uniform.m_Name,
                    [getattr(uniform, f"m_DefValue_{i}_") for i in range(4)],
                )
            elif uniform.m_Type in (2, 3):
                result["vectors"].pop(uniform.m_Name, None)
                result["floats"].setdefault(uniform.m_Name, uniform.m_DefValue_0_)
        linear_uniforms(parsed.m_PropInfo.m_Props, result["vectors"])
        linear_uniforms(parsed.m_PropInfo.m_Props, result["floats"])
        samplers = set(re.findall(r"\bsampler2D\s+(\w+)\s*;", full_source))
        textures = {}
        for k, v in prop["m_TexEnvs"]:
            if k in ("_CameraDepthTexture", "_CameraOpaqueTexture"):
                continue
            # A shader variant may use the texture's UV transform without sampling
            # the texture itself. Unity stores both under the same texture property.
            if k + "_ST" in full_source:
                result["vectors"][k + "_ST"] = values(v["m_Scale"]) + values(v["m_Offset"])
            if k not in samplers:
                continue
            key = reference(f, v["m_Texture"])
            require(not key[1] or key[0] in self.sources.files, "missing texture")
            texture_object = self.sources.get(f, v["m_Texture"])
            if texture_object and texture_object.type.name == "RenderTexture":
                result.setdefault("renderTargets", {})[k] = texture_object.peek_name()
                continue
            name, meta = self.texture(*key, defaults.get(k, ""))
            textures[name] = meta
            result["textures"][k] = name
        result["shader"] = parsed.m_Name
        result["variant"] = selected
        if stripped:
            result["variantDifference"] = stripped
        if forward:
            result["shading"] = "scene-forward"
        source = program["vertex"] + program["fragment"]
        used = set(re.findall(r"\b\w+\b", source))
        for group in ("floats", "vectors"):
            result[group] = {k: v for k, v in result[group].items() if k in used}
        try:
            json.dumps(result, allow_nan=False)
        except ValueError:
            raise Unsupported("nonfinite shader uniform")
        return result, textures

    def layer(self, go, cs, transform, local, ctl, camera):
        ps = cs["ParticleSystem"]
        r = cs["ParticleSystemRenderer"]
        require(
            r["m_Enabled"] and ps["EmissionModule"]["enabled"],
            "inactive renderer or emission",
        )
        require(
            r["m_RenderMode"] == 0 and r["m_RenderAlignment"] in (0, 2),
            "non-billboard renderer",
        )
        require(
            not ps["looping"] and ps["simulationSpeed"] == 1 and not ps["prewarm"],
            "loop or simulation rate",
        )
        mods = [
            k
            for k, v in ps.items()
            if isinstance(v, dict) and v.get("enabled") and k.endswith("Module")
        ]
        for mod in mods:
            require(
                mod in {"InitialModule", "EmissionModule", "ColorModule", "UVModule"},
                mod,
            )
        em = ps["EmissionModule"]
        require(
            constant(em["rateOverTime"]) == constant(em["rateOverDistance"]) == 0
            and len(em["m_Bursts"]) == 1,
            "continuous or multiple bursts",
        )
        b = em["m_Bursts"][0]
        require(
            constant(b["countCurve"]) == 1
            and b["cycleCount"] == 1
            and b["probability"] == 1,
            "multiple or random particles",
        )
        ini = ps["InitialModule"]
        require(
            constant(ini["startSpeed"]) == constant(ini["gravityModifier"]) == 0,
            "moving particle",
        )
        require(
            not ini["rotation3D"] and not ini["randomizeRotationDirection"],
            "random or 3D rotation",
        )
        require(ini["startColor"]["minMaxState"] == 0, "random initial color")
        age_start = constant(ps["startDelay"]) + b["time"]
        speed = ctl["speed"]
        require(speed > 0, "reverse control")
        start = ctl["start"] + (age_start - ctl["clipIn"]) / speed
        life = constant(ini["startLifetime"]) / speed
        require(life > 0, "zero lifetime")
        sx = constant(ini["startSize"])
        sy = constant(ini["startSizeY"]) if ini["size3D"] else sx
        quad = np.array(
            [[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]]
        ) + values(r["m_Pivot"])
        quad *= [sx, sy, 1.0]
        quad = Rotation.from_euler("z", -constant(ini["startRotation"])).apply(quad)
        scal = (
            np.linalg.norm(transform[:3, :3], axis=0)
            if ps["scalingMode"] == 0
            else np.linalg.norm(local[:3, :3], axis=0)
            if ps["scalingMode"] == 1
            else np.ones(3)
        )
        quad *= scal
        viewAligned = r["m_RenderAlignment"] == 0
        if not viewAligned:
            basis = transform[:3, :3]
            quad = quad @ (basis / np.linalg.norm(basis, axis=0)).T
        rgb, alpha = gradient(ps)
        ref = reference(go.assets_file, r["m_Materials"][0])
        mat, tex = self.material(*ref)
        matkey = ":".join(map(str, ref))
        center = transform[:3, 3]
        source = {
            "prefab": ctl["prefab"],
            "name": go.peek_name(),
            "material": matkey,
            "start": start,
            "life": life,
            "clipStart": ctl["start"],
            "clipEnd": ctl["start"] + ctl["duration"],
            "rgb": rgb,
            "alpha": alpha,
            "color": values(ini["startColor"]["maxColor"]),
            "positions": (quad + center).round(7).ravel().tolist(),
            "indices": [0, 1, 2, 0, 2, 3],
            "uv": rect_uv(ps).ravel().tolist(),
            "sort": r["m_SortingFudge"],
            "order": r["m_SortingOrder"],
        }
        if not camera:
            source["space"] = "donor"
            if viewAligned:
                source["billboardCenter"] = center.tolist()
        require(
            np.isfinite(
                [start, life, *source["positions"], *source["color"], *source["uv"]]
            ).all(),
            "nonfinite emitter parameter",
        )
        try:
            json.dumps(source, allow_nan=False)
        except ValueError:
            raise Unsupported("nonfinite particle data")
        return source, matkey, mat, tex

    def pack(self, cut, mounts):
        layers, materials, textures, skipped = [], {}, {}, Counter()
        for c in cut["controls"]:
            if len(c["anchors"]) != 1 or not c["particles"]:
                skipped["unknown attachment or disabled particle control"] += 1
                continue
            mount = c["anchors"][0]
            camera = mount == "Camera001"
            if not camera and mount not in mounts:
                skipped["unsampled attachment"] += 1
                continue
            cab, pid = c["ref"]
            if cab not in self.sources.files:
                skipped["missing prefab"] += 1
                continue
            f = asset(self.sources.files[cab])

            def visit(go, parent, c=c, camera=camera):
                tree = go.read_typetree()
                if not tree["m_IsActive"]:
                    return
                comps = [
                    self.sources.get(go.assets_file, v["component"])
                    for v in tree["m_Component"]
                ]
                cs = {
                    o.type.name: o.read_typetree()
                    for o in comps
                    if o
                    and o.type.name
                    in ("Transform", "ParticleSystem", "ParticleSystemRenderer")
                }
                tr = cs.get("Transform")
                if not tr:
                    return
                local = matrix(tr)
                world = parent @ local
                if "ParticleSystemRenderer" in cs and "ParticleSystem" in cs:
                    try:
                        layer, name, mat, tex = self.layer(
                            go, cs, world, local, c, camera
                        )
                        layers.append(layer)
                        materials[name] = mat
                        textures.update(tex)
                    except Unsupported as ex:
                        skipped[str(ex)] += 1
                for child in tr["m_Children"]:
                    transform = self.sources.get(go.assets_file, child)
                    if transform:
                        visit(
                            self.sources.get(
                                transform.assets_file,
                                transform.read_typetree()["m_GameObject"],
                            ),
                            world,
                        )

            visit(f.objects[pid], np.eye(4) if camera else mounts[mount])
        return {"layers": layers, "materials": materials, "textures": textures}, skipped


def static_mounts(student, cut, body_dir):
    """Accept unit stage roots verified against the donor hierarchy and animated channels."""
    import gzip
    import struct

    blob = gzip.decompress((body_dir / student["file"]).read_bytes())
    doc = json.loads(blob[20 : 20 + struct.unpack_from("<I", blob, 12)[0]])
    nodes = doc["nodes"]
    names = {"FX_Local_DM", "EX_Root", "Ex_Root", "LocalDM"}
    parents = {child: i for i, n in enumerate(nodes) for child in n.get("children", [])}
    clip = next((a for a in doc["animations"] if a["name"] == cut["name"]), None)
    if not clip:
        return {}
    animated = {ch["target"]["node"] for ch in clip["channels"]}
    result = {}
    for i, node in enumerate(nodes):
        name = node["name"]
        if name not in names or sum(n["name"] == name for n in nodes) != 1:
            continue
        chain = []
        while True:
            chain.append(i)
            if i not in parents:
                break
            i = parents[i]
        if animated.intersection(chain):
            continue
        m = np.eye(4)
        for j in reversed(chain):
            n = nodes[j]
            tr = np.eye(4)
            tr[:3, :3] = Rotation.from_quat(n["rotation"]).as_matrix() * n["scale"]
            tr[:3, 3] = n["translation"]
            m = m @ tr
        reflection = np.diag([-1, 1, 1, 1])
        result[name] = reflection @ m @ reflection
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("bundles", "controls", "manifest", "bodies", "output", "report"):
        parser.add_argument(name, type=Path)
    parser.add_argument("ids", nargs="*")
    args = parser.parse_args()
    tracks = json.loads(args.controls.read_text())
    build = Compiler(Sources(args.bundles), args.output)
    report = {}
    for student in json.loads(args.manifest.read_text()):
        ident = student["id"]
        if args.ids and ident not in args.ids:
            continue
        cuts = {c["source"]: c for c in student["cutins"]}
        for track in tracks[ident]:
            shot = track["shot"]
            if not shot:
                continue
            cut = cuts[track["source"]]
            pack, skipped = build.pack(track, static_mounts(student, cut, args.bodies))
            # Aru has a separate pack for its animated meshes. Keep its existing layers.
            if shot == "10000":
                old = json.loads((args.output / "10000-layers.json").read_text())
                seen = {l["name"] for l in old["layers"]}
                pack["layers"] = [l for l in pack["layers"] if l["name"] not in seen]
            if pack["layers"]:
                path = args.output / (shot + "-particles.json")
                path.write_text(
                    json.dumps(pack, separators=(",", ":"), allow_nan=False)
                )
            report[shot] = {
                "id": ident,
                "layers": len(pack["layers"]),
                "omissions": skipped,
            }
        print(ident, flush=True)
    args.report.write_text(json.dumps(report, indent=1, ensure_ascii=False))
    if not args.ids:
        index = [shot for shot, entry in report.items() if entry["layers"]]
        (args.manifest.parent / "jpExParticles.json").write_text(
            json.dumps(index, indent=1) + "\n"
        )


if __name__ == "__main__":
    main()
