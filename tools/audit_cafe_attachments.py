from pathlib import Path
import collections,json,sys
import UnityPy
from cafe_furniture_rig import lookup
from jp_ex_sources import cab_index
def inventory(source,destination,extra=()):
    env=UnityPy.load(*(str(x) for x in sorted((source/'bundles').glob('*timeline*.bundle'))))
    lib={x.assets_file.name.lower():x.assets_file for x in env.objects}
    paths=cab_index(source/'bundles')
    for f in extra:
        raw=json.loads(f.read_bytes())
        for k,v in raw.get('files',raw).items():
            p=Path(v)
            if k not in paths and p.is_file():paths[k]=p
    def prefab_kind(a,ref):
        owner=a.assets_file
        name=owner.externals[ref['m_FileID']-1].name.lower() if ref['m_FileID'] else owner.name.lower()
        if name not in lib and name in paths:
            tmp=UnityPy.load(str(paths[name]))
            lib.update({o.assets_file.name.lower():o.assets_file for o in tmp.objects})
        target=lookup(ref,a,lib)
        if not target or target.type.name!='GameObject':return 'unresolved',name
        found=set()
        def walk(g):
            for comp in g.m_Component:
                c=comp.component;kind=c.type.name;found.add(kind)
                if kind=='Transform':
                    for v in c.read().m_Children:walk(v.read().m_GameObject.read())
        try:
            g=target.read();walk(g)
            return ('mesh' if found & {'MeshRenderer','SkinnedMeshRenderer'} else
                    'particle' if found & {'ParticleSystem','ParticleSystemRenderer'} else 'control'),g.m_Name
        except (OSError,ValueError,AttributeError):return 'unresolved',name
    by_name={}
    for o in env.objects:
        if o.type.name!='MonoBehaviour':continue
        try:
            n=o.peek_name().lower()
            if n.startswith('my_') and 'm_Tracks' in o.read_typetree():by_name[n]=o
        except (AttributeError,ValueError):continue
    src=json.loads((source/'converted/catalog.json').read_text())
    out=[]
    for x in src['items']:
        obj=by_name.get(Path(x['sourcePrefab']).stem.lower())
        extra=[]
        def walk(t):
            if not t:return
            z=t.read_typetree()
            for v in z.get('m_Clips',[]):
                a=lookup(v['m_Asset'],t,lib)
                if not a:continue
                k=a.read_typetree()
                ref=k.get('prefabGameObject')
                if ref and ref.get('m_PathID'):
                    geometry,target=prefab_kind(a,ref)
                    extra.append(dict(geometry=geometry,target=target,track=z.get('m_Name'),clip=v.get('m_DisplayName'),id=ref['m_PathID'],
                                      kind='FX/audio/control' if any(q in (z.get('m_Name','')+' '+v.get('m_DisplayName','')).lower() for q in ('fx','effect','emotion','sound','audio')) else 'referenced prefab'))
            for c in z.get('m_Tracks',[])+z.get('m_Children',[]):walk(lookup(c,t,lib))
        walk(obj)
        out.append(dict(id=x['id'],name=x['name'],rendererParts=[p['name'] for p in x['parts']],external=extra))
    destination.write_text(json.dumps(out,ensure_ascii=False,indent=2))
    tally=collections.Counter(v['kind'] for x in out for v in x['external'])
    print('rows',len(out),'multi-part',sum(len(x['rendererParts'])>1 for x in out),
          'external furniture rows',sum(any(v['kind']=='referenced prefab' for v in x['external']) for x in out),
          'external clips',dict(tally))
if __name__=='__main__':inventory(Path(sys.argv[1]),Path(sys.argv[2]),list(map(Path,sys.argv[3:])))
