"""Refresh native material programs without resampling or replacing the geometry chunks."""

import argparse
import json
from pathlib import Path

from build_ex_particle_layers import Compiler, publish_bytes
from jp_ex_sources import Sources


def update(bundles, output):
    compiler = Compiler(Sources(bundles), output)
    total = 0
    for path in sorted(output.glob("*-native.json")):
        pack = json.loads(path.read_bytes())
        textures = {}
        for ref in pack["materials"]:
            cab, pid = ref.split(":")
            material, used = compiler.material(cab, int(pid))
            pack["materials"][ref] = material
            textures.update(used)
        pack["textures"] = textures
        publish_bytes(
            path, json.dumps(pack, separators=(",", ":"), allow_nan=False).encode()
        )
        total += len(pack["materials"])
    print(f"{total} material bindings updated")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundles", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    update(args.bundles, args.output)
