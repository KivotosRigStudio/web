"""Publish the JP character surface programs and masks referenced by studio model materials."""

import argparse
import hashlib
import json
import re
import struct
from functools import lru_cache
from itertools import chain
from pathlib import Path

from build_ex_particle_layers import (
    Compiler,
    publish_bytes,
    linear_uniforms,
    forward_shader,
    render_state,
)
from jp_ex_sources import Sources, asset, reference


@lru_cache(maxsize=96)
def source(path, pid, keywords, pass_name=None):
    shader = asset(path).objects[pid].read()
    parsed = shader.m_ParsedForm
    family = parsed.m_Name
    character = family.startswith((
        "MX/C-General/", "MX/C-Hair", "MX/C-Halo/", "MX/C-Face", "MX/C-Weapon",
        "MX/C-Eyebrow", "MX/C-EyesMouth", "MX/C-Simple", "MX/C-Transparent-ST",
    ))
    prop = family in {
        "FX/General Unlit", "FX/General Unlit Texture", "Unlit/Texture", "Unlit/TexColorHDR",
        "MX/Unlit Outline", "ProjectMX/WeaponTest1Damage", "MX/E-Standard",
        "DSFX/FX_SHADER_AlphaBlend_Add", "DSFX/FX_SHADER_AlphaBlend_0", "DSFX/FX_SHADER_Matcap",
        "DSFX/FX_SHADER_Additive_0",
        "DSFX/FX_SHADER_AlphaBlend_Add_Distort_0", "DSFX/FX_SHADER_AlphaBlend_Add_Distort_1a",
        "MX/E-Water-V2", "MX/C-Terror",
    }
    if not (character or prop) or 9 not in shader.platforms:
        return
    if pass_name and not any(p.m_State.m_Name == pass_name for p in parsed.m_SubShaders[0].m_Passes):
        return
    stages, state, _, _, _ = forward_shader(path, pid, keywords, pass_name)
    props = {}
    for p in parsed.m_PropInfo.m_Props:
        if p.m_Type == 4:
            props[p.m_Name] = p.m_DefTexture.m_DefaultName
        elif p.m_Type in (0, 1):
            props[p.m_Name] = [getattr(p, f"m_DefValue_{i}_") for i in range(4)]
        else:
            props[p.m_Name] = p.m_DefValue_0_
    return (
        family,
        [stages["vertex"], stages["fragment"]],
        props,
        parsed,
        state,
    )


def profile(info, m, f, compiler, out, programs, *, native_diffuse=False):
    if not info:
        return
    family, stages, defaults, parsed, state = info
    prog = hashlib.sha256("".join(stages).encode()).hexdigest()[:16]
    if prog not in programs:
        publish_bytes(
            out / (prog + ".json"),
            json.dumps(stages, separators=(",", ":")).encode(),
            immutable=True,
        )
        programs[prog] = 1
    uniforms = dict(defaults)
    p = m["m_SavedProperties"]
    uniforms.update(dict(p["m_Floats"]))
    uniforms.update((k, list(v.values())) for k, v in p["m_Colors"])
    linear_uniforms(parsed.m_PropInfo.m_Props, uniforms)
    atlas = [
        uniforms.get("_MouthTileCols", 1),
        uniforms.get("_MouthTileRows", 1),
    ]
    declared = set(re.findall(r"\b(_\w+)\s*(?:;|\[)", stages[0] + stages[1]))
    uniforms = {
        k: v
        for k, v in uniforms.items()
        if k in declared and not isinstance(v, str)
    }
    samplers = {}
    main_sampler = None
    valid = True
    for k, v in p["m_TexEnvs"]:
        if k not in declared:
            continue
        if k + "_ST" in declared:
            uniforms[k + "_ST"] = list(v["m_Scale"].values()) + list(
                v["m_Offset"].values()
            )
        cab, pid = reference(f, v["m_Texture"])
        if k == "_MouthTileTex" and not pid and m["m_Name"] == "NP0269_EyeMouth":
            # Kei's prototype defines the shared Character_Mouth UVs but leaves the texture slot empty.
            cab, pid = "cab-ca4647707fbc5f385b4b732947de9c75", 6943113984227578831
        if k == "_MainTex" and pid and not native_diffuse:
            main_sampler = compiler.texture_sampler(cab, pid)
            continue  # The GLB supplies its diffuse atlas in the same UV layout.
        try:
            _key, meta = compiler.texture(cab, pid, defaults.get(k, "white"))
            samplers[k] = meta
        except (KeyError, ValueError):
            valid = False
            break
    if valid and "_MainTex" in declared and "_MainTex" not in dict(p["m_TexEnvs"]):
        _, samplers["_MainTex"] = compiler.texture("", 0, defaults.get("_MainTex", "white"))
    if valid:
        casts_shadow = "SHADOWCASTER" not in {name.upper() for name in m.get("disabledShaderPasses", [])} and any(
            p.m_State.m_Name == "ShadowCaster" for p in parsed.m_SubShaders[0].m_Passes
        )
        return {
            **({} if casts_shadow else {"castsShadow": False}),
            "shader": prog,
            "family": family,
            "state": render_state(m, parsed, state),
            "values": uniforms,
            "maps": samplers,
            **({"mainSampler": main_sampler} if main_sampler else {}),
            **({"mouthGrid": atlas} if "_MouthTileTex_ST" in uniforms else {}),
        }



def main(args):
    src = Sources(args.bundles)
    compiler = Compiler(src, args.output)
    out = args.output / "characters"
    out.mkdir(exist_ok=True)
    needed = set()
    exact = {}
    meshes = [args.models, *args.additional_models]
    for path in chain.from_iterable(directory.glob("*.glb") for directory in meshes):
        with path.open("rb") as f:
            f.seek(12)
            size, kind = struct.unpack("<II", f.read(8))
            if kind == 0x4E4F534A:
                for material in json.loads(f.read(size)).get("materials", []):
                    name = material.get("name", "").lower()
                    needed.add(name)
                    binding = material.get("extras", {}).get("jpMaterial")
                    if binding:
                        exact.setdefault(name, set()).add((binding[0].lower(), int(binding[1])))
    index = {}
    variants = {}
    programs = {}
    # Prologue actors and shared props can reference materials outside character material bundles.
    bound_bundles = {src.files[cab] for refs in exact.values() for cab, _ in refs if cab in src.files}
    bundles = sorted(bound_bundles | set(args.bundles.glob("assets-_mx-characters-*-materials-*.bundle")))
    for file in bundles:
        f = asset(file)
        for o in f.objects.values():
            if o.type.name != "Material":
                continue
            name = o.peek_name().lower()
            if name not in needed or (name in index and len(exact.get(name, ())) <= 1):
                continue
            if name in exact and (f.name.lower(), o.path_id) not in exact[name]:
                continue
            m = o.read_typetree()
            sh = src.get(f, m["m_Shader"])
            if not sh:
                continue
            key = (src.files[sh.assets_file.name.lower()], sh.path_id, tuple(sorted(m.get("m_ValidKeywords", []))))
            primary = profile(source(*key), m, f, compiler, out, programs)
            if primary:
                if "Outline" not in m.get("disabledShaderPasses", []):
                    outline = profile(source(*key, "Outline"), m, f, compiler, out, programs)
                    if outline:
                        primary["outline"] = outline
                index.setdefault(name, primary)
                if len(exact.get(name, ())) > 1:
                    variants.setdefault(name, {})[f"{f.name.lower()}:{o.path_id}"] = primary
    for name, profiles in variants.items():
        base = index[name]
        alternatives = {key: candidate for key, candidate in profiles.items() if candidate != base}
        if alternatives:
            index[name] = {**base, "bindings": alternatives}
    # Match by the actor's material even when a different student supplies the animation.
    groups = {}
    for name, material in index.items():
        prefix = name.split("_")[0]
        groups.setdefault(prefix, {})[name] = material
    for group, records in groups.items():
        publish_bytes(out / (group + ".json"), json.dumps(records, separators=(",", ":")).encode())
    args.manifest.write_text(json.dumps(sorted(groups), separators=(",", ":")) + "\n")
    print(
        len(index),
        "materials",
        len(groups),
        "groups",
        len(programs),
        "programs",
        flush=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for n in ["bundles", "models", "output", "manifest"]:
        parser.add_argument(n, type=Path)
    parser.add_argument("--additional-models", nargs="*", default=[], type=Path)
    main(parser.parse_args())
