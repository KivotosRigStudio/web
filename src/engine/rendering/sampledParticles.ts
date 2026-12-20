import { fetchRuntime } from '../../services/webRuntime'
import {Box3,BufferAttribute,BufferGeometry,DynamicDrawUsage,Mesh,Sphere} from 'three'
import {readAsset} from './library'
import type {RendererSlot} from './material'

type Sample=[frame:number,start:number,count:number,seed:number,time:number]
export interface RecordedEmitter {
  index:number
  renderer:number
  source:number
  root:number
  material:number
  path:string
  layer:number
  sort:number
  sortLayer:number
  fudge:number
  stateOffset:number
  samples?:Sample[]
  capacity:number
  vertices:number
  indices:number
  topologies:number[]
  choices?:number
  layout?:Record<string,[number,number,'vertex'|'particle'|'static']>
}

export interface ParticleRecording {
  id:number
  fps:number
  frames:number
  fields:Record<string,number>
  emitters:RecordedEmitter[]
  live:number[]
}

export async function unpack(path:string) {
  const res=await fetchRuntime(path)
  if(!res.ok) throw Error(path+' HTTP '+res.status)
  return new Response(res.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

// BakeMesh preserves renderer alignment, projected stretch, pivot, flipped triangles and packed TEXCOORDs.
// Each track has its own sorting key. Unused capacity is excluded from bounds and the draw range.
function meshTrack(t:RecordedEmitter,bytes:ArrayBuffer) {
  const g=new BufferGeometry()
  const object=new Mesh(g)
  object.name=t.path
  object.visible=false
  object.matrixAutoUpdate=false
  g.boundingSphere=new Sphere()
  const box=new Box3()
  const rows=new Map(t.samples!.map(r=>[r[0],r]))
  const {vertices,indices,capacity}=t
  const triangles=t.topologies.map(offset=>new Uint32Array(bytes,offset,indices))
  const choices=t.choices!==undefined?new Uint32Array(bytes,t.choices):null
  const index=new Uint32Array(indices*capacity)
  const slots=new Int32Array(capacity).fill(-1)
  const elements=new BufferAttribute(index,1)
  g.setIndex(elements)
  if(choices) elements.setUsage(DynamicDrawUsage)
  function topology(start:number,count:number){
    let dirty=false
    for(let i=0;i<count;i++){
      const choice=choices?.[start+i]??0
      if(slots[i]===choice)continue
      slots[i]=choice
      const src=triangles[choice]
      for(let k=0;k<indices;k++)index[i*indices+k]=src[k]+i*vertices
      dirty=true
    }
    if(dirty)elements.needsUpdate=true
  }
  if(!choices)topology(0,capacity)
  const uploads:((first:number,n:number)=>void)[]=[]
  for(const [name,[offset,size,mode]] of Object.entries(t.layout!)){
    const Type=name==='color'?Uint8Array:Float32Array
    const src=new Type(bytes,offset)
    const stride=vertices*size
    const values=new Type(capacity*stride)
    const attr=new BufferAttribute(values,size,name==='color')
    g.setAttribute(name,attr)
    if(mode==='static'){
      for(let i=0;i<capacity;i++) values.set(src.subarray(0,stride),i*stride)
      continue
    }
    attr.setUsage(DynamicDrawUsage)
    uploads.push((first,n)=>{
      if(mode==='vertex')values.set(src.subarray(first*stride,(first+n)*stride))
      else for(let i=0;i<n;i++){
        const base=(first+i)*size,end=(i+1)*stride
        for(let j=i*stride;j<end;j+=size)for(let k=0;k<size;k++)values[j+k]=src[base+k]
      }
      attr.needsUpdate=true
    })
  }
  const slot:RendererSlot={object,material:t.material,renderer:t.renderer,layer:t.layer,sort:t.sort,
    fudge:t.fudge,baked:true,track:t.index}
  let last=-1
  function sample(frame:number){
    if(last===frame)return
    last=frame
    const row=rows.get(frame)
    object.visible=!!row
    object.userData.sample=row
    if(!row){g.setDrawRange(0,0);return}
    const [,start,n]=row
    if(choices)topology(start,n)
    for(const upload of uploads)upload(start,n)
    g.setDrawRange(0,n*indices)
    const xyz=g.getAttribute('position').array
    box.setFromArray(xyz.subarray(0,n*vertices*3)).getBoundingSphere(g.boundingSphere!)
  }
  return {slot,sample}
}

export async function recordedParticles(id:number,base='/render-data/calibration/') {
  const [data,bytes]=await Promise.all([readAsset<ParticleRecording>(base+id+'.json'),unpack(base+id+'.bin')])
  const tracks=data.emitters.filter(t=>t.layout).map(t=>meshTrack(t,bytes))
  const slots=tracks.map(t=>t.slot)
  return {data,slots,sample(seconds:number){
    const tick=Math.min(data.frames-1,Math.max(0,Math.floor(seconds*data.fps+1e-6)))
    for(const t of tracks)t.sample(tick)
  },dispose(){
    for(const s of slots)s.object.geometry.dispose()
  }}
}
