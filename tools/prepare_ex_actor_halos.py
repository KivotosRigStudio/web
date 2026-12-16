"""Resolve the particles which are active under each JP actor's halo, and their exact renderer bindings."""

import argparse
import json
from pathlib import Path
from jp_ex_sources import Sources, asset, reference
from build_ex_particle_layers import Compiler


def build(bundles, roster, folders, output):
    src = Sources(bundles)
    compiler = Compiler(src, output)
    entries = json.loads(roster.read_bytes())
    work = []
    for entry in entries:
        # Actor GLBs record the exact source prefab. Include its name even if the roster uses a shorter alias.
        candidates = list(bundles.glob("character-" + entry["dev"].lower() + "-_mxload-prefabs-*"))
        if not candidates:
            candidates = list(bundles.glob("character-" + entry["dev"].lower() + "_original-_mxload-prefabs-*"))
        for owner in candidates:
            f = asset(owner)
            paths = [(uri, ptr) for uri, ptr in f.container.items() if uri.lower().endswith(".prefab")
                     and Path(uri).stem.lower() in (entry["dev"].lower(), entry["dev"].lower()+"_original")]
            if len(paths) != 1:
                continue
            uri, ptr = paths[0]
            root = f.objects[ptr.path_id]
            emitters = {}
            dependencies = {owner}
            mats, textures = {}, {}

            def walk(go, parts, active):
                tree = go.read_typetree()
                path = [*parts, tree["m_Name"]]
                visible = active and tree["m_IsActive"]
                if not visible:
                    return
                for comp in tree["m_Component"]:
                    obj = src.get(go.assets_file, comp["component"])
                    if obj is None:
                        continue
                    if obj.type.name == "Transform":
                        for child in obj.read_typetree()["m_Children"]:
                            tr = src.get(obj.assets_file, child)
                            walk(src.get(tr.assets_file, tr.read_typetree()["m_GameObject"]), path, visible)
                    if obj.type.name != "ParticleSystemRenderer" or "HaloRoot" not in path:
                        continue
                    data = obj.read_typetree()
                    if not data["m_Enabled"] or data["m_RenderMode"] == 5:
                        continue
                    relative = "/".join(path[path.index("HaloRoot")+1:])
                    refs = []
                    for k, value in data.items():
                        if k.startswith("m_Mesh") and isinstance(value,dict) and value.get("m_PathID"):
                            dependencies.add(src.files[reference(obj.assets_file,value)[0]])
                    for ref in data["m_Materials"]:
                        material = src.get(obj.assets_file, ref)
                        if not material:
                            raise ValueError(f"Missing halo material {path}")
                        cab, pid = reference(obj.assets_file, ref)
                        key = f"{cab}:{pid}"
                        program, tex = compiler.material(cab,pid)
                        mats[key] = program
                        textures.update(tex)
                        dependencies.add(src.files[cab])
                        md = material.read_typetree()
                        dependencies.add(src.files[reference(material.assets_file,md["m_Shader"])[0]])
                        for _, slot in md["m_SavedProperties"]["m_TexEnvs"]:
                            tex_ref = slot["m_Texture"]
                            if tex_ref["m_PathID"]:
                                dependencies.add(src.files[reference(material.assets_file,tex_ref)[0]])
                        refs.append([material.peek_name(),key])
                    if relative in emitters:
                        raise ValueError(f"Ambiguous emitter path {relative}")
                    emitters[relative] = refs
            walk(root, [], True)
            if not emitters:
                continue
            ident = entry["id"]
            directory = folders / ident
            directory.mkdir(parents=True, exist_ok=True)
            config = {"actor":ident,"prefab":uri,"owner":str(owner.resolve()),
                      "bundles":sorted(str(p.resolve()) for p in dependencies),"emitters":sorted(emitters)}
            (directory/"actor.json").write_text(json.dumps(config))
            (directory/"bindings.json").write_text(json.dumps(emitters))
            (output/("halo-"+ident+"-materials.json")).write_text(json.dumps({"materials":mats,"textures":textures},separators=(",",":")))
            work.append({"actor":ident,"paths":len(emitters),"model":root.peek_name()})
            print(ident,root.peek_name(),len(emitters),len(mats),flush=True)
    (folders/"actors.json").write_text(json.dumps(work,indent=2)+"\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ["bundles","roster","folders","output"]:
        parser.add_argument(name,type=Path)
    args=parser.parse_args()
    build(args.bundles,args.roster,args.folders,args.output)
