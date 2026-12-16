"""Restore native texture sampling and color settings in published cut-in manifests."""

import argparse
import json
from functools import lru_cache
from pathlib import Path

from build_ex_particle_layers import Compiler, publish_bytes, texture_binding_key
from jp_ex_sources import Sources, asset, reference


def run(bundles, out):
    src = Sources(bundles)
    compiler = Compiler(src, out)

    @lru_cache(maxsize=16384)
    def source_maps(key):
        cab, pid = key.split(":")
        file = asset(src.files[cab])
        obj = file.objects[int(pid)]
        return {name: reference(file, value["m_Texture"]) for name, value
                in obj.read_typetree()["m_SavedProperties"]["m_TexEnvs"]}

    paths = set()
    for suffix in ("-native.json", "-scene.json", "-particles.json", "-materials.json"):
        paths.update(out.glob("*" + suffix))
    count = 0
    for path in sorted(paths):
        data = json.loads(path.read_bytes())
        if not data.get("materials"):
            continue
        textures = {}
        for ref, mat in data["materials"].items():
            maps = source_maps(ref)
            for name, key in mat["textures"].items():
                value = data["textures"][key].copy()
                cab, pid = maps.get(name, ("", 0))
                if pid:
                    value.update(compiler.texture_sampler(cab, pid))
                else:
                    value["mipCount"] = 1
                binding = texture_binding_key(value)
                mat["textures"][name] = binding
                textures[binding] = value
        data["textures"] = textures
        payload = json.dumps(data, separators=(",", ":")).encode()
        if path.read_bytes() != payload:
            publish_bytes(path, payload)
            count += 1
    print(count, "updated manifests")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("bundles", type=Path)
    p.add_argument("output", type=Path)
    a = p.parse_args()
    run(a.bundles, a.output)
