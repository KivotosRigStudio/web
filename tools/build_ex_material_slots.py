"""Bake Unity Renderer material-slot PPtr curves against the original JP model primitives."""
import argparse
import csv
import json
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np

from build_ex_actor_visibility import paths_in_model
from build_ex_character_materials import profile, source
from build_ex_lighting import Compiler, FPS, HASH, Sources, lighting, rig_candidates
from build_ex_particle_layers import publish_bytes
from jp_ex_sources import reference


class MaterialSlots:
    def __init__(self, src, compiler, model, programs):
        self.src = src
        self.compiler = compiler
        self.output = compiler.output
        self.programs = programs
        with model.open('rb') as stream:
            stream.seek(12)
            size, _ = struct.unpack('<II', stream.read(8))
            self.model = json.loads(stream.read(size))
        self.paths = paths_in_model(model)
        self.rig = next(path[0] for path in self.paths if len(path) == 1)
        self.nodes = defaultdict(list)
        for path, index in self.paths.items():
            if index is not None and 'mesh' in self.model['nodes'][index]:
                for first in range(len(path) + 1):
                    self.nodes[HASH('/'.join(path[first:]))].append((path[:first], path, index))
        self.profiles = {}
        self.tracks = {}
        self.shot = ''
        self.diagnostics = []

    def variant(self, material):
        cab, pid = material.assets_file.name.lower(), material.path_id
        key = f'{cab}:{pid}'
        if key not in self.profiles:
            tree = material.read_typetree()
            shader = self.src.get(material.assets_file, tree['m_Shader'])
            args = self.src.files[shader.assets_file.name.lower()], shader.path_id, tuple(sorted(tree.get('m_ValidKeywords', [])))
            out = self.output / 'characters'
            primary = profile(source(*args), tree, material.assets_file, self.compiler, out, self.programs, native_diffuse=True)
            if primary and 'Outline' not in tree.get('disabledShaderPasses', []):
                outline = profile(source(*args, 'Outline'), tree, material.assets_file, self.compiler, out, self.programs, native_diffuse=True)
                if outline:
                    primary['outline'] = outline
            self.profiles[key] = {'name':tree['m_Name'], **primary} if primary else None
            if not primary:
                self.diagnostics.append([self.shot, 'unsupported shader', tree['m_Name'], shader.read().m_ParsedForm.m_Name])
        return key if self.profiles[key] else None

    def add(self, rig_file, mount, binding, clip_file, refs, mask, values):
        matches = [r for r in self.nodes[binding['path']] if not mount or r[0] == mount]
        if len(matches) != 1:
            self.diagnostics.append([self.shot, 'unbound renderer', mount, binding['path'], binding['attribute']])
            return
        _, path, index = matches[0]
        slot = binding['attribute']
        primitive_ids = []
        document = self.model
        primitives = document['meshes'][document['nodes'][index]['mesh']]['primitives']
        for obj in rig_file.objects.values():
            if obj.type.value != binding['typeID']:
                continue
            data = obj.read_typetree()
            go = self.src.get(rig_file, data['m_GameObject'])
            if self.src.object_path(rig_file.name.lower(), go.path_id) != path:
                continue
            if not 0 <= slot < len(data['m_Materials']):
                break
            rest = reference(rig_file, data['m_Materials'][slot])
            meshref = data.get('m_Mesh')
            if meshref is None:
                for ptr in go.read_typetree()['m_Component']:
                    component = self.src.get(rig_file, ptr['component'])
                    if component and component.type.name == 'MeshFilter':
                        meshref = component.read_typetree()['m_Mesh']
                        break
            mesh = self.src.get(rig_file, meshref).read() if meshref else None
            if mesh is None:
                break
            slots = [min(i, len(data['m_Materials'])-1) for i, sub in enumerate(mesh.m_SubMeshes) if sub.indexCount]
            if len(slots) != len(primitives):
                self.diagnostics.append([self.shot, 'primitive count', path, len(slots), len(primitives)])
                return
            for i, mat_slot in enumerate(slots):
                if mat_slot != slot:
                    continue
                original = document['materials'][primitives[i]['material']]['extras']['jpMaterial']
                if (original[0].lower(), int(original[1])) != rest:
                    self.diagnostics.append([self.shot, 'base material mismatch', path, slot, original, rest])
                    continue
                primitive_ids.append(i)
            break
        if not primitive_ids:
            self.diagnostics.append([self.shot, 'no primitive', path, slot])
            return
        choices = np.rint(values).astype(int)
        if np.max(abs(values - choices)) > 1e-5 or np.min(choices) < 0 or np.max(choices) >= len(refs):
            raise ValueError(f'Invalid material pointer index for {self.shot} {path}')
        for choice in np.unique(choices):
            ptr = refs[choice]
            if reference(clip_file, ptr) == rest:
                key = None
            elif not ptr['m_PathID']:
                key = 'hidden'
            else:
                material = self.src.get(clip_file, ptr)
                if material is None or material.type.name != 'Material':
                    self.diagnostics.append([self.shot, 'unresolved material', reference(clip_file, ptr)])
                    continue
                key = self.variant(material)
            if key is None:
                continue
            selected = np.flatnonzero(mask)[choices == choice]
            spans = [[int(g[0]),int(g[-1])+1,key] for g in np.split(selected, np.flatnonzero(np.diff(selected)>1)+1)]
            for primitive in primitive_ids:
                self.tracks.setdefault((index, primitive), []).extend(spans)


def build(args):
    src = Sources(args.bundles)
    compiler = Compiler(src, args.output)
    programs = {}
    roster = json.loads(args.roster.read_bytes())
    controls = json.loads(args.tracks.read_bytes())
    with args.index.open(encoding='utf-8-sig') as stream:
        rows = {r[0]:r for r in csv.reader(stream,delimiter='\t')}
    manifest = json.loads(args.manifest.read_bytes()) if args.ids and args.manifest.exists() else {}
    for actor in roster:
        aid = actor['id']
        if args.ids and aid not in args.ids:
            continue
        rigs = rig_candidates(src, rows[aid], actor)
        slots = MaterialSlots(src, compiler, args.models/(aid+'.glb'), programs)
        shots = {}
        for phase, track in zip(actor['cutins'], controls[aid], strict=True):
            if not phase.get('shot') or not track['uri']:
                continue
            slots.shot = phase['shot']['id']
            slots.tracks = {}
            lighting(src,phase,track,rigs,compiler,material_slots=slots)
            if slots.tracks:
                shots[slots.shot] = [[*slot,sorted(spans)] for slot,spans in sorted(slots.tracks.items())]
        if shots:
            pack = {'shots':shots,'profiles':{k:v for k,v in slots.profiles.items() if v}}
            publish_bytes(args.output/'characters'/('slots-'+aid+'.json'),json.dumps(pack,separators=(',',':'),allow_nan=False).encode())
            manifest[slots.rig] = aid
        else:
            manifest.pop(slots.rig, None)
        print(aid, 'tracks',sum(map(len,shots.values())), 'profiles', len(slots.profiles), 'unresolved',json.dumps(slots.diagnostics),flush=True)
    publish_bytes(args.manifest,(json.dumps(manifest,sort_keys=True,separators=(',',':'))+'\n').encode())


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('bundles','roster','index','tracks','models','output','manifest'):
        parser.add_argument(name,type=Path)
    parser.add_argument('ids',nargs='*')
    build(parser.parse_args())
