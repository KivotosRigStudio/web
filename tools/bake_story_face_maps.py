"""Bake the JP EyesMouth shader's default mouth into a glTF fallback color map."""

import argparse
import hashlib
import io
import json
import struct
from pathlib import Path

from PIL import Image
from jp_ex_sources import Sources, asset


def read_glb(path):
    data = path.read_bytes()
    magic, version, size, length, kind = struct.unpack_from("<4sIII4s", data)
    if (magic, version, size, kind) != (b"glTF", 2, len(data), b"JSON"):
        raise ValueError(f"Invalid GLB: {path}")
    return json.loads(data[20:20 + length]), data[28 + length:]


def color_map(document, binary, material):
    surface = material["pbrMetallicRoughness"].get("baseColorTexture")
    if surface is None:
        # Mouth-only materials use the shader's white default for the unused eye region.
        return Image.new("RGBA", (4, 4), "white")
    texture = document["textures"][surface["index"]]
    image = document["images"][texture["source"]]
    view = document["bufferViews"][image["bufferView"]]
    start = view.get("byteOffset", 0)
    return Image.open(io.BytesIO(binary[start:start + view["byteLength"]])).convert("RGBA")


def bake_map(base, atlas, uv):
    # MX/C-EyesMouth selects the atlas only where both Unity UV coordinates are
    # <= 0.25. glTF and the extracted PNGs use top-down image coordinates.
    sx, sy = uv["m_Scale"]["x"], uv["m_Scale"]["y"]
    ox, oy = uv["m_Offset"]["x"], uv["m_Offset"]["y"]
    left, right = sorted((round(atlas.width * ox), round(atlas.width * (ox + sx / 4))))
    top, bottom = sorted((round(atlas.height * (1 - oy - sy / 4)), round(atlas.height * (1 - oy))))
    tile = atlas.crop((left, top, max(left + 1, right), max(top + 1, bottom)))
    if sx < 0:
        tile = tile.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if sy < 0:
        tile = tile.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    size = max(base.width, 4 * tile.width), max(base.height, 4 * tile.height)
    image = base.resize(size, Image.Resampling.BILINEAR)
    tile = tile.resize((size[0] // 4, size[1] // 4), Image.Resampling.BILINEAR)
    image.paste(tile, (0, size[1] - tile.height))
    encoded = io.BytesIO()
    image.save(encoded, format="WEBP", lossless=True, method=5, exact=True)
    return encoded.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--actors", type=Path, nargs="+", required=True)
    parser.add_argument("--bundles", type=Path, nargs="+", required=True)
    parser.add_argument("--output", type=Path, required=True, help="public/story-faces directory")
    parser.add_argument("--manifest", type=Path, required=True, help="src/data/storyFaceMaps.json")
    args = parser.parse_args()
    sources = Sources(args.bundles[0])
    for directory in args.bundles[1:]:
        sources.files.update(Sources(directory).files)
    profiles = {}
    args.output.mkdir(parents=True, exist_ok=True)
    for path in args.actors:
        doc, binary = read_glb(path)
        for mat in doc.get("materials", []):
            ref = mat.get("extras", {}).get("jpMaterial")
            if not ref or "mouth" not in mat["name"].lower():
                continue
            cab, pid = ref
            obj = asset(sources.files[cab.lower()]).objects[int(pid)]
            source = obj.read_typetree()
            slots = dict(source["m_SavedProperties"]["m_TexEnvs"])
            uv = slots.get("_MouthTileTex")
            if not uv or not uv["m_Texture"]["m_PathID"]:
                continue
            shader = sources.get(obj.assets_file, source["m_Shader"])
            if shader.read_typetree()["m_ParsedForm"]["m_Name"] != "MX/C-EyesMouth":
                continue
            texture = sources.get(obj.assets_file, uv["m_Texture"])
            if texture is None:
                raise ValueError(f"Missing mouth atlas for {mat['name']}")
            encoded = bake_map(color_map(doc, binary, mat), texture.read().image.convert("RGBA"), uv)
            name = hashlib.sha256(encoded).hexdigest()[:16] + ".webp"
            key = ":".join(ref)
            if key in profiles and profiles[key] != name:
                raise ValueError(f"Conflicting source map for {mat['name']}")
            (args.output / name).write_bytes(encoded)
            profiles[key] = name
    if not profiles:
        raise ValueError("No EyesMouth materials found in the input actors")
    args.manifest.write_text(json.dumps(profiles, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
