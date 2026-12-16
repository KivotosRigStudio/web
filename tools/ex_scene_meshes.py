"""Export meshes embedded in a cut-in camera rig and animate each renderer independently."""

import numpy as np
from UnityPy.helpers.MeshHelper import MeshHandler

from build_jp_ex_actor import vertex_colors
from jp_ex_sources import reference


class SceneMeshes:
    renderer_types = {"MeshRenderer"}
    main_mask = -1

    def __init__(self, compiler, rounded_rows, fps):
        self.compiler = compiler
        self.rows = rounded_rows
        self.pack = {"layers": [], "materials": {}, "textures": {}}
        self.fps = fps
        self.inventory = []

    def geometry(self, go):
        src, file = self.compiler.sources, go.assets_file
        for component in go.read_typetree()["m_Component"]:
            obj = src.get(file, component["component"])
            if obj and obj.type.name == "MeshFilter":
                ref = obj.read_typetree()["m_Mesh"]
                if reference(file, ref) == ("unity default resources", 10210):
                    # Resources.GetBuiltinResource<Mesh>("Quad.fbx") in the JP editor version.
                    return ({"positions": [-.5,-.5,0, .5,-.5,0, -.5,.5,0, .5,.5,0],
                             "uv": [0,0, 1,0, 0,1, 1,1]}, [[0,3,1,3,0,2]])
                mesh = src.get(file, ref).read()
                h = MeshHandler(mesh)
                h.process()
                geom = {"positions": np.asarray(h.m_Vertices).flatten().tolist(),
                        "uv": np.asarray(h.m_UV0)[:, :2].flatten().tolist()}
                for channel, stream in enumerate((h.m_UV1, h.m_UV2), start=1):
                    if stream:
                        values = np.asarray(stream)
                        geom[f"uv{channel}"] = {"width": values.shape[1], "values": values.flatten().tolist()}
                if h.m_Colors:
                    geom["vertexColors"] = vertex_colors(mesh, h.m_Colors).flatten().tolist()
                return geom, [np.asarray(part).flatten().tolist() for part in h.get_triangles()]
        raise ValueError(f"Missing mesh filter on {go.peek_name()}")

    def add(self, path, go, data, visible, matrices, camera_space, tracks):
        starts = np.flatnonzero(visible & ~np.r_[False, visible[:-1]])
        ends = np.flatnonzero(visible & ~np.r_[visible[1:], False]) + 1
        active = [[int(i), int(j)] for i, j in zip(starts, ends)]
        self.inventory.append({"path": "/".join(path), "active": active, "channels": len(tracks)})
        self.pack["mainMask"] = self.main_mask
        if not active:
            return
        geometry, indices = self.geometry(go)
        for sub, ref in enumerate(data["m_Materials"]):
            pointer = reference(go.assets_file, ref)
            material, textures = self.compiler.material(*pointer)
            matkey = ":".join(map(str, pointer))
            name = self.compiler.sources.get(go.assets_file, ref).peek_name().lower()
            self.pack["textures"].update(textures)
            self.pack["materials"][matkey] = material
            self.pack["layers"].append({
                **geometry, "indices": indices[min(sub, len(indices)-1)], "material": matkey,
                "name": "/".join(path[1:]), "sort": 0, "order": data["m_SortingOrder"],
                "layer": go.read_typetree()["m_Layer"], "space": "donor",
                "shadowCasting": data["m_CastShadows"],
                "scene": {"fps": self.fps, "camera": camera_space, "active": active,
                          "matrices": self.rows(matrices.transpose(0,2,1).reshape(-1,16)),
                          "properties": [t for t in tracks if t["target"] == name]},
            })
