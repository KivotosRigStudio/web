"""Build source-rig actor GLBs outside the studio repo, retaining the existing JP motion clips."""

import argparse
import gzip
import hashlib
import io
import json
import struct
from pathlib import Path
import numpy as np
from UnityPy.helpers.MeshHelper import MeshHandler
from jp_ex_sources import Sources, asset, reference


def vec(values):
    return [values.x, values.y, values.z]


def reflected(points, tangent=False):
    a = np.asarray(points, dtype=np.float32).copy()
    a[:, 0] *= -1
    if tangent:
        a[:, 3] *= -1
    return a


def vertex_colors(mesh, values):
    colors = np.asarray(values)
    # MeshHandler returns raw integer channel values for GPU-normalized streams.
    # Compressed FloatColors and legacy Color32 are already unpacked to floats.
    if np.issubdtype(colors.dtype, np.integer):
        channel = mesh.m_VertexData.m_Channels[3]
        scale = {2: 255, 4: 65535}.get(channel.format)
        if scale is None:
            raise ValueError(f"Unsupported integer color format {channel.format}")
        colors = colors.astype(np.float32) / scale
    colors = colors.astype(np.float32, copy=False)
    if np.any(colors < 0) or np.any(colors > 1):
        raise ValueError("Vertex color outside the glTF normalized range")
    return colors


def key(obj):
    return obj.assets_file.name, obj.path_id


def skin_attributes(mesh, h, bone_count):
    n = len(h.m_Vertices)
    # glTF requires four influences even for rigid and two-weight Unity streams.
    joints4 = np.zeros((n, 4), dtype=np.uint16)
    weights4 = np.zeros((n, 4), dtype=np.float32)
    if h.m_BoneIndices:
        bi = np.asarray(h.m_BoneIndices)
        if h.m_BoneWeights:
            bw = np.array(h.m_BoneWeights, dtype=np.float32)
            # Unity stores three 5-bit weights; the fourth is the remaining
            # fraction of 31. Some UnityPy versions return 1 - integerSum.
            if mesh.m_CompressedMesh.m_Weights.m_NumItems and bw.shape[1] == 4:
                implicit = (bw.sum(axis=1) < 0.999) & (
                    bw[:, :3].sum(axis=1) > 0
                )
                bw[implicit, 3] = 1 - bw[implicit, :3].sum(axis=1)
        elif bi.shape == (n, 1):
            # A one-influence stream omits weights, keeping its joint index.
            bw = np.ones((n, 1), dtype=np.float32)
        else:
            raise ValueError(f"{mesh.m_Name}: missing joint weight stream")
        if (
            bi.shape != bw.shape
            or bi.ndim != 2
            or bi.shape[0] != n
            or bi.shape[1] > 4
            or not np.isfinite(bw).all()
            or np.any(bw < -1e-6)
            or np.any(((bi < 0) | (bi >= bone_count)) & (bw > 0))
        ):
            raise ValueError(f"{mesh.m_Name}: invalid bone weights")
        joints4[:, : bi.shape[1]] = np.where(bw > 0, bi, 0)
        weights4[:, : bw.shape[1]] = bw
    elif bone_count != 1:
        raise ValueError(
            f"{mesh.m_Name}: missing skin streams for {bone_count} bones"
        )
    weights4[weights4.sum(axis=1) == 0, 0] = 1
    weights4 /= weights4.sum(axis=1, keepdims=True)
    return joints4, weights4


class Actor:
    def __init__(self, source, rig):
        self.source = source
        raw = gzip.decompress(rig.read_bytes())
        size = struct.unpack_from("<I", raw, 12)[0]
        self.gltf = json.loads(raw[20 : 20 + size])
        self.blob = bytearray(raw[28 + size :][: self.gltf["buffers"][0]["byteLength"]])
        for k in ("materials", "meshes", "skins", "images", "textures", "samplers"):
            self.gltf[k] = []
        self.gltf["extensionsUsed"] = ["KHR_materials_unlit"]
        self.materials = {}
        self.textures = {}
        self.transforms = {}
        self.renderers = []

    def view(self, data):
        self.blob.extend(b"\0" * (-len(self.blob) % 4))
        views = self.gltf["bufferViews"]
        views.append(
            {"buffer": 0, "byteOffset": len(self.blob), "byteLength": len(data)}
        )
        self.blob.extend(data)
        return len(views) - 1

    def attribute(self, data, dtype="<f4", bounds=False):
        a = np.ascontiguousarray(data, dtype=dtype).reshape(len(data), -1)
        if not np.isfinite(a).all():
            raise ValueError("nonfinite source mesh data")
        item = dict(
            bufferView=self.view(a.tobytes()),
            count=len(a),
            componentType={"<f4": 5126, "<u2": 5123, "<u4": 5125}[dtype],
            type={1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}[a.shape[1]],
        )
        if bounds:
            item.update(min=a.min(axis=0).tolist(), max=a.max(axis=0).tolist())
        self.gltf["accessors"].append(item)
        return len(self.gltf["accessors"]) - 1

    def texture(self, obj):
        if key(obj) not in self.textures:
            tex = obj.read()
            buf = io.BytesIO()
            tex.image.save(buf, format="PNG", compress_level=3)
            ix = len(self.gltf["images"])
            self.gltf["images"].append(
                dict(
                    name=tex.m_Name,
                    bufferView=self.view(buf.getvalue()),
                    mimeType="image/png",
                )
            )
            settings = tex.m_TextureSettings
            wrap = [10497, 33071, 33648, 33648]
            sampler = dict(wrapS=wrap[settings.m_WrapU], wrapT=wrap[settings.m_WrapV])
            self.gltf["samplers"].append(sampler)
            self.gltf["textures"].append(dict(source=ix, sampler=ix))
            self.textures[key(obj)] = ix
        return self.textures[key(obj)]

    def material(self, obj):
        if key(obj) not in self.materials:
            mat = obj.read_typetree()
            name = mat["m_Name"]
            props = mat["m_SavedProperties"]
            textures = dict(props["m_TexEnvs"])
            pbr = {"metallicFactor": 0, "roughnessFactor": 1}
            for k in ("_MainTex", "_BaseMap", "_BaseColorMap"):
                ref = textures.get(k, {}).get("m_Texture")
                if ref and ref["m_PathID"]:
                    tex = self.source.get(obj.assets_file, ref)
                    if tex is None:
                        raise ValueError(f"{name}: missing diffuse texture")
                    pbr["baseColorTexture"] = {"index": self.texture(tex)}
                    break
            m = dict(
                name=name,
                pbrMetallicRoughness=pbr,
                extensions={"KHR_materials_unlit": {}},
                extras={"jpMaterial": [obj.assets_file.name, str(obj.path_id)]},
            )
            # Preserve cutout textures in the normal studio before native lighting is active.
            floats = dict(props["m_Floats"])
            if any(t in name.lower() for t in ("alpha", "eyebrow", "eyemouth", "halo")):
                m.update(
                    alphaMode="MASK",
                    alphaCutoff=max(0.001, float(floats.get("_Cutoff", 0.01))),
                )
            if floats.get("_Cull") == 0:
                m["doubleSided"] = True
            self.materials[key(obj)] = len(self.gltf["materials"])
            self.gltf["materials"].append(m)
        return self.materials[key(obj)]

    def visit(self, go, index):
        f = go.assets_file
        d = go.read_typetree()
        node = self.gltf["nodes"][index]
        if node["name"] != d["m_Name"]:
            raise ValueError(f"motion/prefab hierarchy mismatch at {node['name']}")
        if not d["m_IsActive"]:
            node.setdefault("extras", {})["jpActiveSelf"] = False
        components = [
            v for p in d["m_Component"] if (v := self.source.get(f, p["component"]))
        ]
        tr = next(o for o in components if o.type.name == "Transform")
        self.transforms[key(tr)] = index
        render = next(
            (
                o
                for o in components
                if o.type.name in ("MeshRenderer", "SkinnedMeshRenderer")
            ),
            None,
        )
        mesh_filter = next((o for o in components if o.type.name == "MeshFilter"), None)
        if render:
            rd = render.read_typetree()
            owner = render if render.type.name == "SkinnedMeshRenderer" else mesh_filter
            if owner:
                pointer = owner.read_typetree()["m_Mesh"]
                mesh = self.source.get(owner.assets_file, pointer)
                if not mesh:
                    library, ident = reference(owner.assets_file, pointer)
                    if library == "unity default resources" and all(
                        self.source.get(render.assets_file, m) for m in rd["m_Materials"]
                    ):
                        builtin = self.source.directory / library
                        if builtin.exists():
                            mesh = asset(builtin).objects.get(ident)
                if mesh:
                    self.renderers.append((index, render, rd, mesh))
        trd = tr.read_typetree()
        for child_index, ptr in zip(
            node.get("children", []), trd["m_Children"], strict=True
        ):
            child = self.source.get(tr.assets_file, ptr)
            self.visit(
                self.source.get(
                    child.assets_file, child.read_typetree()["m_GameObject"]
                ),
                child_index,
            )

    def mesh(self, index, renderer, d, obj):
        mesh = obj.read()
        h = MeshHandler(mesh)
        h.process()
        if not h.m_Vertices:
            return
        n = len(h.m_Vertices)
        values = {"POSITION": self.attribute(reflected(h.m_Vertices), bounds=True)}
        if h.m_Normals:
            values["NORMAL"] = self.attribute(reflected(h.m_Normals))
        if h.m_Tangents:
            values["TANGENT"] = self.attribute(reflected(h.m_Tangents, tangent=True))
        for i, uvs in enumerate([h.m_UV0, h.m_UV1, h.m_UV2]):
            if uvs:
                uv = np.asarray(uvs)[:, :2].copy()
                uv[:, 1] = 1 - uv[:, 1]
                values[f"TEXCOORD_{i}"] = self.attribute(uv)
        if h.m_Colors:
            values["COLOR_0"] = self.attribute(vertex_colors(mesh, h.m_Colors))
        node = self.gltf["nodes"][index]
        refs = d.get("m_Bones", [])
        if refs:
            joints = []
            for ref in refs:
                bone = self.source.get(renderer.assets_file, ref)
                joints.append(self.transforms[key(bone)] if bone else index)
            if len(mesh.m_BindPose) != len(joints):
                raise ValueError(f"{mesh.m_Name}: inconsistent bind matrices")
            reflect = np.diag([-1, 1, 1, 1])
            ibm = []
            for m in mesh.m_BindPose:
                matrix = np.array(
                    [[getattr(m, f"e{a}{b}") for b in range(4)] for a in range(4)]
                )
                ibm.append((reflect @ matrix @ reflect).T.ravel())
            node["skin"] = len(self.gltf["skins"])
            self.gltf["skins"].append(
                dict(joints=joints, inverseBindMatrices=self.attribute(ibm))
            )
            joints4, weights4 = skin_attributes(mesh, h, len(joints))
            values["JOINTS_0"] = self.attribute(joints4, "<u2")
            values["WEIGHTS_0"] = self.attribute(weights4)
        triangles = h.get_triangles()
        materials = [
            self.source.get(renderer.assets_file, p) for p in d.get("m_Materials", [])
        ]
        prim = []
        for i, tris in enumerate(triangles):
            if not tris:
                continue
            if not materials or not materials[min(i, len(materials) - 1)]:
                raise ValueError(f"{mesh.m_Name}: missing material")
            inds = np.asarray(tris).reshape(-1, 3)[:, [0, 2, 1]].ravel() + (
                mesh.m_SubMeshes[i].baseVertex or 0
            )
            if inds.min() < 0 or inds.max() >= n:
                raise ValueError(f"{mesh.m_Name}: index outside vertex stream")
            prim.append(
                dict(
                    attributes=values,
                    indices=self.attribute(inds, "<u4" if n > 65535 else "<u2"),
                    material=self.material(materials[min(i, len(materials) - 1)]),
                )
            )
        if not prim:
            return
        out = dict(name=mesh.m_Name, primitives=prim)
        if mesh.m_Shapes and mesh.m_Shapes.channels:
            names = []
            targets = []
            for channel in mesh.m_Shapes.channels:
                if channel.frameCount != 1:
                    raise ValueError(f"{mesh.m_Name}: multi-frame morph {channel.name}")
                sh = mesh.m_Shapes.shapes[channel.frameIndex]
                verts = mesh.m_Shapes.vertices[
                    sh.firstVertex : sh.firstVertex + sh.vertexCount
                ]
                delta = np.zeros((n, 3), np.float32)
                for v in verts:
                    delta[v.index] = vec(v.vertex)
                target = {"POSITION": self.attribute(reflected(delta), bounds=True)}
                if sh.hasNormals and "NORMAL" in values:
                    normal_delta = np.zeros((n, 3), np.float32)
                    for v in verts:
                        normal_delta[v.index] = vec(v.normal)
                    target["NORMAL"] = self.attribute(reflected(normal_delta))
                targets.append(target)
                names.append(channel.name)
            out["extras"] = {"targetNames": names}
            for pr in prim:
                pr["targets"] = targets
            weights = d.get("m_BlendShapeWeights", [])
            if len(weights) == len(names):
                node["weights"] = [v / 100 for v in weights]
        node["mesh"] = len(self.gltf["meshes"])
        self.gltf["meshes"].append(out)
        if not d["m_Enabled"]:
            node.setdefault("extras", {})["jpRendererEnabled"] = False
        if not d["m_CastShadows"]:
            node.setdefault("extras", {})["jpCastShadows"] = False

    def save(self, filename):
        for args in self.renderers:
            self.mesh(*args)
        if not self.gltf["skins"]:
            raise ValueError("No skinned actor in original prefab")
        self.gltf["buffers"][0]["byteLength"] = len(self.blob)
        js = json.dumps(self.gltf, separators=(",", ":"), allow_nan=False).encode()
        js += b" " * (-len(js) % 4)
        self.blob.extend(b"\0" * (-len(self.blob) % 4))
        output = (
            struct.pack("<4sII", b"glTF", 2, 28 + len(js) + len(self.blob))
            + struct.pack("<I4s", len(js), b"JSON")
            + js
            + struct.pack("<I4s", len(self.blob), b"BIN\0")
            + self.blob
        )
        tmp = filename.with_suffix(".glb.tmp")
        tmp.write_bytes(output)
        tmp.replace(filename)


def build(args):
    source = Sources(args.bundles)
    roster = json.loads(args.roster.read_bytes())
    args.output.mkdir(parents=True, exist_ok=True)
    prefabs = {}
    failures = []
    roots_file = getattr(args, "skin_roots", None)
    roots = json.loads(roots_file.read_bytes()) if roots_file and roots_file.exists() and args.ids else {}
    for s in roster:
        if args.ids and s["id"] not in args.ids:
            continue
        filename = args.output / (s["id"] + ".glb")
        if filename.exists() and not args.refresh and not roots_file:
            continue
        try:
            actor = Actor(source, args.actions / s["file"])
            root = actor.gltf["nodes"][0]["name"]
            if root not in prefabs:
                names = {root.lower(), s["dev"].lower(), root.lower().split("_mesh")[0]}
                candidates = sorted(
                    args.bundles.glob("character-*-_mxload-prefabs-*.bundle"),
                    key=lambda f: not any(n in f.name for n in names),
                )
                for path in candidates:
                    f = asset(path)
                    for uri, ref in f.container.items():
                        if Path(uri).suffix.lower() == ".prefab":
                            prefabs.setdefault(
                                Path(uri).stem, (path, ref.file_id, ref.path_id)
                            )
                    if root in prefabs:
                        break
            if root not in prefabs:
                for path in [
                    *args.bundles.glob("prolog*" + root.lower() + "*.bundle"),
                    *args.bundles.glob("*" + s["dev"].lower() + "*prefab*.bundle"),
                ]:
                    f = asset(path)
                    for uri, ref in f.container.items():
                        if Path(uri).stem == root:
                            prefabs[root] = (path, ref.file_id, ref.path_id)
                            break
            path, fid, pid = prefabs[root]
            f = asset(path)
            go = source.get(f, {"m_FileID": fid, "m_PathID": pid})
            actor.visit(go, 0)
            if roots_file:
                render_roots = {}
                for index, renderer, data, _ in actor.renderers:
                    if renderer.type.name == "SkinnedMeshRenderer" and data["m_RootBone"]["m_PathID"]:
                        bone = source.get(renderer.assets_file, data["m_RootBone"])
                        if bone is None:
                            raise ValueError(f"{root}: missing renderer root on node {index}")
                        render_roots[str(index)] = actor.transforms[key(bone)]
                roots[root] = render_roots
            if not filename.exists() or args.refresh:
                actor.save(filename)
            print(s["id"], len(actor.renderers), filename.stat().st_size, flush=True)
        except Exception as e:
            failures.append(s["id"])
            print(s["id"], type(e).__name__, str(e)[:200], flush=True)
    if failures:
        raise SystemExit(
            f"Could not export {len(failures)} original actors: {', '.join(failures)}"
        )
    if roots_file:
        pending = roots_file.with_suffix(".tmp")
        pending.write_text(json.dumps(roots, sort_keys=True, separators=(",", ":")) + "\n")
        pending.replace(roots_file)
    if args.index:
        hashes = {
            s["id"]: hashlib.sha256(
                (args.output / (s["id"] + ".glb")).read_bytes()
            ).hexdigest()[:12]
            for s in roster
        }
        args.index.write_text(json.dumps(hashes, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    for name in ("bundles", "roster", "actions", "output"):
        ap.add_argument(name, type=Path)
    ap.add_argument("ids", nargs="*")
    ap.add_argument("--index", type=Path)
    ap.add_argument("--skin-roots", type=Path, help="Write skinned renderers’ original root-bone node indices")
    ap.add_argument("--refresh", action="store_true")
    build(ap.parse_args())
