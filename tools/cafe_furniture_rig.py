"""Export Unity furniture skinning and animation to GLB alongside the café catalog."""
import re
import zlib

import numpy as np
from UnityPy.helpers.MeshHelper import MeshHandler
from build_jp_ex import animation, grid

REFLECT=np.diag([-1,1,1,1])
WIDTH={"translation":3,"scale":3,"rotation":4}

def coords(obj, axes):
    return [getattr(obj,k) for k in axes]

def lookup(ref, obj, library):
    if not ref or not ref.get("m_PathID"): return None
    owner=obj.assets_file
    if ref["m_FileID"]:
        owner=library.get(owner.externals[ref["m_FileID"]-1].name.lower())
    return owner.objects.get(ref["m_PathID"]) if owner else None

def compile_tracks(timeline, bindings, library):
    out=[]
    def walk(o,group):
        if not o:return
        d=o.read_typetree()
        label=d.get("m_Name","")
        if label=="Object_Idle" or label.endswith("Track") or "Track_" in label:
            group=label
        target=bindings.get(o.path_id)
        if (target and "m_TrackOffset" in d and not d.get("m_Muted")
                and not re.fullmatch(r"\d+(?:_\d+)?",label)):
            parts=[]
            for c in d.get("m_Clips",[]):
                obj=lookup(c["m_Asset"],o,library)
                clip=lookup(obj.read_typetree().get("m_Clip"),obj,library) if obj else None
                if clip and clip.type.name=="AnimationClip":parts.append((c,clip))
            if parts:out.append((group,label,target,sorted(parts,key=lambda t:t[0]["m_Start"])))
        for child in d.get("m_Tracks",[])+d.get("m_Children",[]):
            walk(lookup(child,o,library),group)
    walk(timeline,"")
    return out

class CafeSkinBindingError(Exception):
    """A visible Unity skin must not be published as a static mesh."""


class Rig:
    def __init__(self,builder,prefab):
        self.b=builder
        self.nodes={}
        self.renderers={}
        self.by_animator={}
        self.node_paths={}
        self.parent={}
        self._load(prefab,[],None)
        self.b.scene_roots=[0]

    def _load(self,gptr,path,parent):
        go=gptr.read()
        comp={p.component.type.name:p.component for p in go.m_Component}
        t=comp.get("Transform")
        if not t:return
        src=t.read()
        x,y,z=coords(src.m_LocalPosition,"xyz")
        qx,qy,qz,qw=coords(src.m_LocalRotation,"xyzw")
        if parent is None:
            # The café places the prefab root on a grid cell at runtime. The serialized
            # authoring position is not part of a standalone furniture interaction.
            x=y=z=0.0
        n=self.b.add("nodes",dict(name=go.m_Name,translation=[-x,y,z],
                     rotation=[qx,-qy,-qz,qw],scale=coords(src.m_LocalScale,"xyz")))
        self.nodes[t.path_id]=n
        p=path+[go.m_Name]
        self.node_paths[n]=p
        self.parent[n]=parent
        if parent is not None:self.b.doc["nodes"][parent].setdefault("children",[]).append(n)
        if "Animator" in comp:self.by_animator[comp["Animator"].path_id]=n
        renderer=comp.get("SkinnedMeshRenderer") or comp.get("MeshRenderer")
        if renderer and go.m_IsActive:self.renderers.setdefault(go.m_Name,[]).append((n,renderer,comp.get("MeshFilter")))
        for child in src.m_Children:
            self._load(child.read().m_GameObject,p,n)

    def mesh(self,part):
        opts=self.renderers.get(part["name"],[])
        if not opts:return self.b.part(part)
        n,ref,filt=opts.pop(0)
        renderer=ref.read()
        mesh=getattr(renderer,"m_Mesh",None) or filt.read().m_Mesh
        material_data=[]
        for ptr in renderer.m_Materials:
            try:
                m=ptr.read(); f=dict(m.m_SavedProperties.m_Floats)
                kw=str(getattr(m,"m_ShaderKeywords",""))+" "+str(getattr(m,"m_ValidKeywords",[]))
                material_data.append(("_ALPHATEST_ON" in kw or f.get("_AlphaClip",0)>0 or f.get("_Mode",0)==1))
            except Exception:material_data.append(False)
        attributes={}
        bones=getattr(renderer,"m_Bones",[]) or []
        skin=None
        if bones:
            raw=mesh.read()
            handler=MeshHandler(raw);handler.process()
            if handler.m_BoneIndices:
                indices=np.asarray(handler.m_BoneIndices)
                count=len(handler.m_Vertices)
                raw_weights=handler.m_BoneWeights
                weights=np.asarray([] if raw_weights is None else raw_weights,dtype=np.float32)
                if not weights.size and indices.shape==(count,1):
                    weights=np.ones((count,1),dtype=np.float32)
                if (indices.ndim==2 and 1<=indices.shape[1]<=4 and indices.shape==weights.shape
                        and len(indices)==count and len(raw.m_BindPose)==len(bones)
                        and all(p.path_id in self.nodes for p in bones)):
                    # Some UnityPy versions understate the compressed implicit fourth weight.
                    if raw.m_CompressedMesh.m_Weights.m_NumItems and weights.shape[1]==4:
                        implicit=(weights.sum(axis=1)<.999)&(weights[:,:3].sum(axis=1)>0)
                        weights[implicit,3]=1-weights[implicit,:3].sum(axis=1)
                    denom=weights.sum(axis=1,keepdims=True)
                    if (not np.isfinite(weights).all() or (weights<0).any()
                            or (denom<=0).any() or (indices[weights>0]<0).any()
                            or (indices[weights>0]>=len(bones)).any()):
                        raise ValueError("invalid unity bone index or weight")
                    # Unity supports one/two influence streams. Pad them for glTF
                    # rather than silently dropping their moving furniture parts.
                    w=indices.shape[1]
                    indices=np.pad(np.where(weights>0,indices,0),((0,0),(0,4-w)))
                    weights=np.pad(weights/denom,((0,0),(0,4-w)))
                    mat=lambda v: REFLECT @ np.array([[getattr(v,f"e{j}{k}") for k in range(4)] for j in range(4)]) @ REFLECT
                    inverses=np.array([mat(a).T.ravel() for a in raw.m_BindPose],dtype=np.float32)
                    iv=self.b.field(inverses.ravel(),16)
                    attributes={"JOINTS_0":self.b.field(indices.ravel(),4,short=True),
                                "WEIGHTS_0":self.b.field(weights.ravel(),4)}
                    skin=self.b.add("skins",dict(joints=[self.nodes[p.path_id] for p in bones], inverseBindMatrices=iv))
        # A depth mask or untextured shader-driven glow quad cannot be
        # displayed with a fallback flat material (e.g. a blue square over the Ice Pool).
        def control_surface(m):
            return (m.get("sourceShader")=="-8245771139842610876" or
                    (m.get("sourceShader")=="3898777625326355543" and not m.get("texturePath")))
        if part["materials"] and all(control_surface(m) for m in part["materials"]):
            return
        mats=[dict(m,alphaTest=material_data[i] if i<len(material_data) else False) for i,m in enumerate(part["materials"])]
        self.b.part(dict(part,materials=mats),node=n,attributes=attributes)
        if "mesh" in self.b.doc["nodes"][n] and bones:
            if skin is None:
                raise CafeSkinBindingError(f"Missing skin on {part['name']} ({len(bones)} joints)")
            self.b.doc["nodes"][n]["skin"]=skin

    def track(self,animator,obj,times):
        root=self.by_animator.get(animator)
        if root is None:return {}
        start=len(self.node_paths[root])
        pref=self.node_paths[root]
        hashes={zlib.crc32("/".join(p[start:]).encode()):n for n,p in self.node_paths.items() if p[:start]==pref}
        return animation(obj,times,hashes)

    def timeline(self, tracks, motion, name):
        t=grid(motion["duration"],24)
        absolute=t+motion["start"]
        data={}
        group=motion["track"]
        for kind,label,target,parts in sorted(tracks,key=lambda v:v[0]!="Object_Idle"):
            if kind not in ("Object_Idle",group):continue
            suffix=re.fullmatch(r"furniturecontrol_(\d+)",label,re.I)
            role=re.fullmatch(r"\d+_(\d+)",motion["role"])
            if suffix and role and suffix[1]!=role[1]:continue
            if suffix and not role:
                # A multi-actor group may have parallel furniture variants. Use the active segment only.
                compatible=[v for v in parts if v[0]["m_Start"] <= motion["start"]+.04
                            < v[0]["m_Start"]+v[0]["m_Duration"]]
                if not compatible:continue
            for k,(c,obj) in enumerate(parts):
                st=c["m_Start"]; et=st+c["m_Duration"]
                pre=c.get("m_PreExtrapolationTime",0) if c.get("m_PreExtrapolationMode")==1 else 0
                post=c.get("m_PostExtrapolationTime",0) if c.get("m_PostExtrapolationMode")==1 else 0
                # Unity can use a one-frame pose for the whole interaction (for example
                # opening the mirror curtains). Do not snap it back at the second frame.
                after=et+max(0,post)
                if k+1<len(parts):after=min(after,parts[k+1][0]["m_Start"])
                select=(absolute>=st-max(0,pre)-1e-6)&(absolute<after-1e-6 if k+1<len(parts) else absolute<=after+1e-6)
                if kind=="Object_Idle": select=np.full(len(t),True)
                if not select.any():continue
                at=np.clip(absolute[select]-st,0,c["m_Duration"])*c["m_TimeScale"]+c["m_ClipIn"]
                # Idle clips provide zero/rest-scale keys too, important for hidden interaction pieces.
                try:
                    sampled=self.track(target,obj,at)
                except ValueError:
                    continue
                for key,v in sampled.items():
                    n,prop=key
                    rest=self.b.doc["nodes"][n][prop]
                    values=data.setdefault(key,np.tile(rest,(len(t),1)))
                    values[select]=v
        if not data:return False
        samplers=[];channels=[]
        for (node,prop),v in data.items():
            if not np.isfinite(v).all():continue
            changed=np.any(np.abs(np.diff(v,axis=0))>1e-7,axis=1)
            keep=np.r_[True,changed]|np.r_[changed,True]
            i=len(samplers)
            samplers.append(dict(input=self.b.field(t[keep],1,bounds=True),
                            output=self.b.field(v[keep].ravel(),WIDTH[prop])))
            channels.append(dict(sampler=i,target=dict(node=node,path=prop)))
        if not channels:return False
        self.b.add("animations",dict(name=name,samplers=samplers,channels=channels))
        return True
