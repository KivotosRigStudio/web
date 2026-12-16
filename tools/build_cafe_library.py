"""Build the café catalog and lazy GLBs from an extracted JP furniture release.

Usage: python tools/build_cafe_library.py <source> <destination> [--names <locale-dir>]
The source contains bundled Timeline files and the converted/recovered furniture
geometry and student-motion index. Binary assets are published apart from Git.
"""
import argparse
import collections
import json
import math
import re
import shutil
import struct
from array import array
from pathlib import Path

import UnityPy
from cafe_furniture_rig import Rig, compile_tracks


def read(path):
    return json.loads(path.read_bytes())


def json_file(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


class FurnitureGLB:
    def __init__(self, base):
        self.base = base
        self.bin = bytearray()
        self.textures = {}
        self.scene_roots=None
        self.doc = dict(asset=dict(version="2.0"), buffers=[], bufferViews=[], accessors=[],
                        images=[], textures=[], materials=[], meshes=[], nodes=[], scenes=[], skins=[], animations=[], scene=0,
                        extensionsUsed=["KHR_materials_unlit", "KHR_texture_transform"])

    def view(self, raw, target=None):
        self.bin.extend(b"\0" * (-len(self.bin) % 4))
        v = dict(buffer=0, byteOffset=len(self.bin), byteLength=len(raw))
        if target:
            v["target"] = target
        self.bin.extend(raw)
        return self.add("bufferViews", v)

    def add(self, kind, item):
        self.doc[kind].append(item)
        return len(self.doc[kind]) - 1

    def field(self, values, components, index=False, bounds=False, short=False, vertex=False):
        data = array("I" if index else "H" if short else "f", values)
        typ = {1:"SCALAR", 2:"VEC2", 3:"VEC3", 4:"VEC4", 16:"MAT4"}[components]
        acc = dict(bufferView=self.view(data.tobytes(), 34963 if index else 34962 if vertex else None),
                   componentType=5125 if index else 5123 if short else 5126, type=typ, count=len(data)//components)
        if bounds:
            acc.update(min=[min(data[i::components]) for i in range(components)],
                       max=[max(data[i::components]) for i in range(components)])
        return self.add("accessors", acc)

    def material(self, m):
        rgba = m.get("color",[1,1,1,1])
        path = m.get("texturePath")
        c = dict(baseColorFactor=[min(1,max(0,x)) for x in rgba], metallicFactor=0, roughnessFactor=1)
        if path:
            if path not in self.textures:
                im = self.add("images", dict(mimeType="image/png", bufferView=self.view((self.base/path).read_bytes())))
                self.textures[path] = self.add("textures", dict(source=im))
            sx,sy = m.get("textureScale", [1,1])
            ox,oy = m.get("textureOffset", [0,0])
            c["baseColorTexture"] = dict(index=self.textures[path], extensions={
                "KHR_texture_transform": dict(scale=[sx,sy], offset=[ox,1-sy-oy])})
        item = dict(name=m.get("name",""), pbrMetallicRoughness=c,
                    extensions={"KHR_materials_unlit": {}}, doubleSided=m.get("cull")==0)
        if m.get("transparent"):
            item.update(alphaMode="BLEND")
        elif path and m.get("alphaTest",m.get("cutoff",0)>0):
            item.update(alphaMode="MASK", alphaCutoff=m["cutoff"])
        return self.add("materials",item)

    def part(self,p,node=None,attributes=None):
        m=read(self.base/p["meshJsonPath"])
        positions=[(-x if i%3==0 else x) for i,x in enumerate(m["vertices"])]
        attrs=dict(POSITION=self.field(positions,3,bounds=True,vertex=True),**(attributes or {}))
        if len(m["uv"])*3==len(positions)*2:
            attrs["TEXCOORD_0"]=self.field([1-x if i%2 else x for i,x in enumerate(m["uv"])],2)
        if len(m["normals"])==len(positions):
            n=[(-x if i%3==0 else x) for i,x in enumerate(m["normals"])]
            attrs["NORMAL"]=self.field(n,3)
        modes=[]
        for i,sub in enumerate(m["submeshes"]):
            triangles=sub["triangles"]
            if not triangles: continue
            idx=list(triangles)
            idx[1::3],idx[2::3]=idx[2::3],idx[1::3]
            if len(idx)%3 or min(idx)<0 or max(idx)>=len(positions)//3:
                raise ValueError("Invalid mesh indices")
            modes.append(dict(attributes=attrs,indices=self.field(idx,1,index=True),
                              material=self.material(p["materials"][min(i,len(p["materials"])-1)] if p["materials"] else {})))
        if not modes:
            return
        mesh=self.add("meshes",dict(primitives=modes))
        if node is not None:
            self.doc["nodes"][node]["mesh"]=mesh
            return
        x,y,z=p["position"]; qx,qy,qz,qw=p["rotation"]
        self.add("nodes",dict(name=p["name"],mesh=mesh,
                              translation=[-x,y,z],rotation=[qx,-qy,-qz,qw],scale=p["scale"]))

    def write(self,path):
        if not self.doc["meshes"]: raise ValueError("No renderable mesh")
        self.doc["buffers"]=[dict(byteLength=len(self.bin))]
        self.doc["scenes"]=[dict(nodes=self.scene_roots if self.scene_roots is not None else list(range(len(self.doc["nodes"]))))]
        header=json.dumps({k:v for k,v in self.doc.items() if v or k=="scene"},separators=(",",":")).encode()
        header+=b" "*(-len(header)%4)
        self.bin.extend(b"\0"*(-len(self.bin)%4))
        path.write_bytes(struct.pack("<4sIIII",b"glTF",2,28+len(header)+len(self.bin),len(header),0x4e4f534a)
                        +header+struct.pack("<II",len(self.bin),0x004e4942)+self.bin)


def read_timeline(obj, library, motion_by_pid):
    def lookup(ref, prev):
        if not ref or not ref["m_PathID"]: return None
        owner=prev.assets_file
        if ref["m_FileID"]:
            owner=library.get(owner.externals[ref["m_FileID"]-1].name.lower())
        return owner.objects.get(ref["m_PathID"]) if owner else None
    def vector(v):
        return [v.get(k,0) for k in "xyz"]
    def walk(o, group=""):
        if not o: return
        d=o.read_typetree()
        label=d.get("m_Name","")
        character=re.fullmatch(r"(\d+)(?:_\d+)?",label)
        if character:
            sid=int(character.group(1))
            for c in d.get("m_Clips",[]):
                a=lookup(c["m_Asset"],o)
                if not a: continue
                asset=a.read_typetree()
                clip=asset.get("m_Clip")
                data=(motion_by_pid.get((sid,clip["m_PathID"])) or motion_by_pid.get((None,clip["m_PathID"]))) if clip else None
                if data:
                    ax,ay,az=vector(asset.get("m_Position",{}))
                    tx,ty,tz=vector(d.get("m_Position",{}))
                    rx,ry,rz=vector(asset.get("m_EulerAngles",{}))
                    dx,dy,dz=vector(d.get("m_EulerAngles",{}))
                    yaw=dy+ry;rad=math.radians(dy)
                    yield dict(student=data["id"],clip=data["name"],file=data["file"],
                               role=label,offset=[round(v,6) for v in [-tx-ax*math.cos(rad)-az*math.sin(rad),ty+ay,tz-ax*math.sin(rad)+az*math.cos(rad)]],
                               yaw=round(-yaw,6),track=group,
                               start=c["m_Start"],duration=c["m_Duration"],clipIn=c["m_ClipIn"],
                               simple=not any(abs(v)>1e-4 for v in [rx,rz,dx,dz]))
        elif label.endswith("Track") or "Track_" in label:
            group=label
        for child in d.get("m_Tracks",[])+d.get("m_Children",[]):
            yield from walk(lookup(child,o), group)
    return list(walk(obj))


def build(root,out,names,only=None,extra=()):
    output=out/"models"
    output.mkdir(parents=True,exist_ok=True)
    dest=out/"motion"
    dest.mkdir(exist_ok=True)
    models={}
    for catalog in [root/"converted/catalog.json",*sorted(root.glob("recovered/*/catalog.json"))]:
        for item in read(catalog)["items"]:
            if item.get("available") or item["id"] not in models:
                models[item["id"]]=(catalog.parent,item)
    language={k:read(names/f"cafe-names-{k}.json") for k in ("jp","cn","kr")
              if names and (names/f"cafe-names-{k}.json").is_file()}
    moves={}
    by_pid=collections.defaultdict(list)
    for clip in read(root/"学生动作转换.json")["clips"]:
        sid,pid=clip["file"][:-4].split("-",1)
        moves[int(sid),int(pid)]=clip
        by_pid[int(pid)].append(clip)
    # A single authored role may switch between costume rigs. Resolve only an unambiguous exact Unity clip ID.
    moves.update({(None,pid):matches[0] for pid,matches in by_pid.items() if len(matches)==1})
    timelines=UnityPy.load(*(str(p) for p in sorted((root/"bundles").glob("*timeline*.bundle"))))
    model_sources={b for _,item in models.values() if not only or item["id"] in only
                   for b in item.get("sourceBundles",[]) if (root/"bundles"/b).is_file()}
    model_sources.update(p.name for p in (root/"bundles").glob("*-animationclips-*.bundle")
                         if not p.name.startswith("cafe-characteranimation"))
    builtin=Path("/Applications/Unity/Hub/Editor/6000.3.27f2/Unity.app/Contents/Resources/unity default resources")
    resolved={p:root/"bundles"/p for p in model_sources}
    wanted={b for _,item in models.values() if not only or item["id"] in only for b in item.get("sourceBundles",[])}
    for path in extra:
        mapping=read(path)
        for v in mapping.get("files",mapping).values():
            p=Path(v)
            if p.name in wanted and p.name not in resolved and p.is_file():resolved[p.name]=p
    env=UnityPy.load(*(str(p) for p in sorted(resolved.values())),*([str(builtin)] if builtin.exists() else []))
    library={o.assets_file.name.lower():o.assets_file for o in env.objects}
    library.update({o.assets_file.name.lower():o.assets_file for o in timelines.objects})
    prefabs={str(k).lower():p for k,p in env.container.items() if str(k).lower().endswith(".prefab")}
    by_name=collections.defaultdict(list)
    for o in timelines.objects:
        if o.type.name!="MonoBehaviour": continue
        try:
            name=o.peek_name()
            if name.lower().startswith("my_") and "m_Tracks" in o.read_typetree():
                by_name[name.lower()].append(o)
        except Exception:
            continue
    rows=[]
    for id,(base,item) in sorted(models.items(),key=lambda kv:int(kv[0])):
        if only and id not in only:continue
        name=item["name"]
        langs={lang:language.get(key,{}).get(id,{}).get("Name",name)
               for lang,key in [("zh","cn"),("ja","jp"),("ko","kr"),("en","en")]}
        entry=dict(id=id,names=langs,motions=[])
        rows.append(entry)
        if not item.get("available"):continue
        builder=FurnitureGLB(base)
        path=output/f"{id}.glb"
        entry["model"]=f"models/{path.name}"
        prefab=Path(item["sourcePrefab"]).stem.lower()
        possible=by_name.get(prefab,[])
        # Follow the prefab's actual Director rather than guessing a character or animation by title.
        match=prefabs.get(item["sourcePrefab"].lower())
        tracks=[]
        if match:
            for comp in match.read().m_Component:
                p=comp.component
                if p.type.name!="PlayableDirector":continue
                director=p.read_typetree()
                ref=director["m_PlayableAsset"]
                owner=p.assetsfile if not ref["m_FileID"] else library.get(p.assetsfile.externals[ref["m_FileID"]-1].name.lower())
                exact=owner.objects.get(ref["m_PathID"]) if owner else None
                if exact:possible=[exact]
                bindings={b["key"]["m_PathID"]:b["value"]["m_PathID"] for b in director.get("m_SceneBindings",[]) if b["value"]["m_PathID"]}
                if exact:tracks=compile_tracks(exact,bindings,library)
        rig=None
        if match:
            try:
                rig=Rig(builder,match)
                for part in item["parts"]:rig.mesh(part)
            except (ValueError,RuntimeError,AttributeError,TypeError,KeyError,OSError) as e:
                print("Static fallback",id,type(e).__name__,str(e)[:180],flush=True)
                rig=None
                builder=FurnitureGLB(base)
        if not rig:
            for part in item["parts"]:builder.part(part)
        unique={}
        for timeline in possible:
            for v in read_timeline(timeline,library,moves):
                if not v.pop("simple"):continue
                f=v["file"]
                if not (root/"student"/f).is_file():continue
                # Preserve separate shots/groups, but collapse identical selections.
                key=(v["student"],f,tuple(v["offset"]),v["yaw"],v["start"],v["clipIn"])
                unique.setdefault(key,v)
        for idx,v in enumerate(unique.values()):
            if rig and rig.timeline(tracks,v,tag := "Furniture_"+str(idx)):
                v["furnitureClip"]=tag
            f=v["file"]
            if not (dest/f).is_file():shutil.copyfile(root/"student"/f,dest/f)
            v["file"]="motion/"+f
        builder.write(path)
        entry["motions"]=sorted(unique.values(),key=lambda x:("idle" in x["clip"].lower(),x["student"],x["start"],x["clip"]))
    json_file(out/"index.json",dict(version=1,items=rows))
    print(dict(furniture=len(rows),models=sum("model" in x for x in rows),
               playable=sum(bool(x["motions"]) for x in rows),motions=sum(len(x["motions"]) for x in rows)))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--names",type=Path)
    parser.add_argument("--only",nargs="+")
    parser.add_argument("--extra-index",type=Path,action="append",default=[])
    a=parser.parse_args()
    build(a.source,a.out,a.names,a.only,a.extra_index)
