"""Rebuild the ten legacy tower NPC rigs in the studio actors' right-handed glTF coordinates."""

import argparse
import json
import struct
from pathlib import Path

import numpy as np


# These three exports omitted normals and already used the reflected winding.
NORMAL_SOURCES = {
    "SukebanSMG": "schoolgirl01_sukeban_smg",
    "SukebanHMG": "schoolgirl03_sukeban_hmg",
    "HelmetAR": "soldier_helmet_ar",
}
ACTORS = [*NORMAL_SOURCES, "FuukiAR", "FuukiMG", "FuukiSG", "FuukiSR", "OnsenDevSG", "OnsenDevGL", "OnsenDevRL"]
COMPONENTS = {5126: "<f4", 5123: "<u2", 5125: "<u4"}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def load_meshes(bundles, actor):
    if actor not in NORMAL_SOURCES:
        return {}
    import UnityPy

    files = sorted(bundles.glob("*" + NORMAL_SOURCES[actor] + "*.bundle"))
    if not files:
        raise FileNotFoundError(f"No original mesh bundle for {actor} in {bundles}")
    meshes = {}
    for obj in UnityPy.load(*(str(file) for file in files)).objects:
        if obj.type.name == "Mesh":
            mesh = obj.read()
            meshes[mesh.m_Name] = mesh
    return meshes


def source_normals(mesh, positions, indices):
    from UnityPy.helpers.MeshHelper import MeshHandler

    native = MeshHandler(mesh)
    native.process()
    np.testing.assert_allclose(positions, native.m_Vertices, rtol=0, atol=1e-6)
    triangles = np.concatenate([np.asarray(part).reshape(-1, 3) for part in native.get_triangles()])
    np.testing.assert_array_equal(indices, triangles[:, ::-1])
    normals = np.array(native.m_Normals, dtype="<f4")
    if normals.shape != positions.shape:
        raise ValueError(f"{mesh.m_Name} has no matching normal for every vertex")
    normals[:, 0] *= -1
    return normals


def rebuild(original, bundles, output, actor):
    raw = original.read_bytes()
    header, version, length, json_length, tag = struct.unpack_from("<4sIII4s", raw)
    if (header, version, length, tag) != (b"glTF", 2, len(raw), b"JSON"):
        raise ValueError(f"Invalid GLB header in {original}")
    document = json.loads(raw[20 : 20 + json_length])
    if document["asset"]["generator"] != "Fuuka Tower local character converter":
        raise ValueError(f"{actor} is not an original tower export")
    blob = bytearray(raw[28 + json_length :])

    def values(index):
        accessor = document["accessors"][index]
        view = document["bufferViews"][accessor["bufferView"]]
        if "byteStride" in view or "sparse" in accessor:
            raise ValueError(f"Unexpected accessor format for {actor}")
        width = WIDTH[accessor["type"]]
        return np.frombuffer(
            blob,
            dtype=COMPONENTS[accessor["componentType"]],
            count=accessor["count"] * width,
            offset=view.get("byteOffset", 0) + accessor.get("byteOffset", 0),
        ).reshape(-1, width)

    meshes = load_meshes(bundles, actor)
    new_normals = []
    for mesh in document["meshes"]:
        if len(mesh["primitives"]) != 1:
            raise ValueError(f"Unexpected number of primitives in {mesh['name']}")
        primitive = mesh["primitives"][0]
        attributes = primitive["attributes"]
        position_index = attributes["POSITION"]
        positions = values(position_index).copy()
        if "NORMAL" in attributes:
            values(attributes["NORMAL"])[:, 0] *= -1
            triangles = values(primitive["indices"]).reshape(-1, 3)
            triangles[:, [1, 2]] = triangles[:, [2, 1]]
            del triangles
        else:
            normals = source_normals(meshes[mesh["name"]], positions, values(primitive["indices"]).reshape(-1, 3))
            new_normals.append((attributes, normals))
        positions[:, 0] *= -1
        values(position_index)[:] = positions
        document["accessors"][position_index].update(min=positions.min(0).tolist(), max=positions.max(0).tolist())

    for node in document["nodes"]:
        if "matrix" in node:
            raise ValueError(f"Unexpected matrix node in {actor}")
        if "translation" in node:
            node["translation"][0] *= -1
        if "rotation" in node:
            node["rotation"][1] *= -1
            node["rotation"][2] *= -1

    # Conjugate both mesh-space and bone-space coordinates of each inverse bind.
    sign = np.array([-1, 1, 1, 1])
    for skin in document["skins"]:
        values(skin["inverseBindMatrices"]).reshape(-1, 4, 4)[:] *= sign[:, None] * sign[None, :]
    transformed = set()
    for clip in document["animations"]:
        for channel in clip["channels"]:
            index = clip["samplers"][channel["sampler"]]["output"]
            if index in transformed:
                continue
            transformed.add(index)
            prop = channel["target"]["path"]
            if prop == "translation":
                values(index)[:, 0] *= -1
            elif prop == "rotation":
                values(index)[:, 1:3] *= -1

    for attributes, normals in new_normals:
        blob.extend(bytes(-len(blob) % 4))
        attributes["NORMAL"] = len(document["accessors"])
        document["accessors"].append({
            "bufferView": len(document["bufferViews"]), "componentType": 5126, "count": len(normals), "type": "VEC3",
        })
        document["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": normals.nbytes, "target": 34962})
        blob.extend(normals.tobytes())
    document["asset"]["generator"] = "Kivotos Rig Studio story actor converter"
    document["buffers"][0]["byteLength"] = len(blob)
    encoded = json.dumps(document, separators=(",", ":"), ensure_ascii=False).encode()
    encoded += b" " * (-len(encoded) % 4)
    blob.extend(bytes(-len(blob) % 4))
    result = (struct.pack("<4sII", b"glTF", 2, 28 + len(encoded) + len(blob))
              + struct.pack("<I4s", len(encoded), b"JSON") + encoded
              + struct.pack("<I4s", len(blob), b"BIN\x00") + blob)
    output.write_bytes(result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("originals", type=Path, help="Tower models directory containing the original GLBs")
    parser.add_argument("bundles", type=Path, help="JP NPC source bundles for the three missing normal streams")
    parser.add_argument("output", type=Path, help="Separate output directory for the studio's GLBs")
    parser.add_argument("--actors", nargs="+", choices=ACTORS, default=ACTORS)
    args = parser.parse_args()
    if args.originals.resolve() == args.output.resolve():
        parser.error("Choose an output directory separate from the original models")
    args.output.mkdir(parents=True, exist_ok=True)
    for actor in args.actors:
        name = actor + ".glb"
        rebuild(args.originals / name, args.bundles, args.output / name, actor)


if __name__ == "__main__":
    main()
