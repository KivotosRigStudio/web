import type { AnimationClip, BufferGeometry, Mesh } from 'three'
import type { StudioModel } from './ModelLoader'
import type { Slot } from '../store/useStudioStore'
import records from '../data/nativeMotionEvents.json' with { type: 'json' }

export type FaceKey = readonly [number, number | null, (1 | 2)?]
export type RenderKey = readonly [number, number]
export type RendererTrack = readonly [number, string, readonly RenderKey[]]
export type NativeEvents = readonly [name: string, seconds: number, mouth: readonly FaceKey[], renderers: readonly RendererTrack[]]
const origin = records as unknown as Record<string, Record<string, NativeEvents>>
const names = new Map<string, Map<string, NativeEvents[]>>()
/** Match the actual GLB animation object/ordinal rather than assuming a name or
 * checking the truthiness of externalClips (every new Slot starts with []). */
export function nativeOrdinal(slot:Pick<Slot,'jpEx'|'recast'>,model:StudioModel,clip?:AnimationClip){
  const stage=slot.recast
  if(!clip || slot.jpEx || stage && (!stage.nativeClip || stage.file || stage.parts || stage.worldSpace))return -1
  const expected=stage?.nativeClip
  if(expected?.name===clip.name && model.animations[expected.index]!==clip)return -1
  return model.animations.indexOf(clip)
}
/** Numeric ordinals never cross GLB ownership. A clip name/duration is also checked:
 * ambiguous duplicate names without an ordinal are left to their own baked animation. */
export function nativeEvents(actor: string, clip?: Pick<AnimationClip,'name'|'duration'>, ordinal?: number) {
  if (!clip || !Object.hasOwn(origin, actor)) return
  const matches = (e?: NativeEvents) => !!e && e[0] === clip.name && Math.abs(e[1] - clip.duration) < .001
  if (ordinal !== undefined) {
    const e = origin[actor][ordinal]
    return matches(e) ? e : undefined
  }
  let index=names.get(actor)
  if (!index) {
    index=new Map()
    for (const e of Object.values(origin[actor])) {
      const old=index.get(e[0])
      if (old) old.push(e); else index.set(e[0],[e])
    }
    names.set(actor,index)
  }
  const candidates=index.get(clip.name)
  if (!candidates || candidates.length!==1) return
  return matches(candidates[0]) ? candidates[0] : undefined
}

export function keyAt<T extends readonly [number,...unknown[]]>(keys:readonly T[], time:number) {
  let lo=0, hi=keys.length
  while (lo<hi) {
    const i=(lo+hi)>>>1
    if (keys[i][0] <= time + 1e-6) lo=i+1; else hi=i
  }
  return lo ? keys[lo-1] : undefined
}

/** undefined: no source evidence; null: the actor's own bind mouth; -0: flipped tile zero. */
export function nativeMouthAt(events: NativeEvents | undefined,time:number) {
  if (!events?.[2].length) return
  const e=keyAt(events[2],time)
  return e?.[2]===2 ? undefined : !e || e[1]===null ? null : e[2] ? -e[1] : e[1]
}

type Card={ mesh:Mesh, tile:number, flip:boolean, crop:boolean }
type Cards={ all:Card[], hidden:number }
const cards=new WeakMap<StudioModel,Cards>()
function mouthCards(model:StudioModel) {
  let result=cards.get(model)
  if (result) return result
  const all:Card[]=[]
  let hidden=0, total=0
  for (const mesh of model.mouthMeshes) {
    const weights=mesh.morphTargetInfluences, bind=model.restMouthWeights.get(mesh)
    if (!weights?.length || !bind?.length) continue
    const match=/mouth_(\d+)(_flipped)?(?:$|[_-])/i.exec(mesh.name) ??
      /mouth_(\d+)(_flipped)?(?:$|[_-])/i.exec(mesh.parent?.name ?? '')
    if (!match) continue
    // The studio converter exports a cropped texture PER cell. A combined
    // eye/mouth atlas has a different UV space and must never be mirrored here.
    const crop=model.materialNames(mesh).some(n=>/mouth_\d+/i.test(n))
    all.push({mesh,tile:Number(match[1]),flip:!!match[2],crop})
    for (const v of bind){total++; if(v>.5) hidden++}
  }
  result={all,hidden:hidden*2>=total?1:0};cards.set(model,result)
  return result
}
const flippedGeometries=new WeakMap<BufferGeometry,BufferGeometry>()
function mirrored(source:BufferGeometry) {
  let copy=flippedGeometries.get(source)
  if (copy) return copy
  const uv=source.getAttribute('uv')
  if (!uv) return
  copy=source.clone()
  const flipped=copy.getAttribute('uv')
  for(let i=0;i<flipped.count;i++) flipped.setX(i,1-uv.getX(i))
  flipped.needsUpdate=true
  flippedGeometries.set(source,copy)
  const release=()=>{source.removeEventListener('dispose',release);copy!.dispose();flippedGeometries.delete(source)}
  source.addEventListener('dispose',release)
  return copy
}
// Restore the preceding sample BEFORE running the animator. Do not leak an override
// into clips with no mouth track, held poses, another user selection or a new head.
const undo=new WeakMap<StudioModel, { card:Card, previous:number[], original:BufferGeometry }[]>()
export function releaseNativeMouth(model:StudioModel) {
  const pending=undo.get(model)
  if(!pending) return
  for(const {card,previous,original} of pending){
    card.mesh.geometry=original
    card.mesh.morphTargetInfluences?.splice(0,previous.length,...previous)
  }
  undo.delete(model)
}

/** Match both material tile and handedness; choose a pre-flipped card first.
 * A missing target tile restores the target bind, not an arbitrary neighbouring
 * cell (it may depict a different expression). A native original keeps its
 * own baked result if the conversion did not export the requested card. */
export function applyNativeMouth(model:StudioModel, cue:number|null|undefined, borrowed:boolean) {
  if (cue===undefined) return
  const {all,hidden}=mouthCards(model)
  if (!all.length)return
  const flip=cue!==null&&(cue<0||Object.is(cue,-0)), tile=Math.abs(cue??0)
  const choices=cue===null?[]:all.filter(c=>c.tile===tile)
  const authored=choices.filter(c=>c.flip===flip)
  const selected=authored.length?authored:choices.filter(c=>c.crop && !!c.mesh.geometry.getAttribute('uv'))
  if(!selected.length && cue!==null && !borrowed)return
  const picked=new Set(selected)
  undo.set(model,all.map(card=>({card,previous:[...card.mesh.morphTargetInfluences!],original:card.mesh.geometry})))
  for(const card of all){
    const weights=card.mesh.morphTargetInfluences!
    if(!selected.length) {
      const bind=model.restMouthWeights.get(card.mesh)!
      for(let i=0;i<weights.length;i++)weights[i]=bind[i]
    } else {
      weights.fill(picked.has(card)?1-hidden:hidden)
      if(picked.has(card)&&card.flip!==flip)card.mesh.geometry=mirrored(card.mesh.geometry)??card.mesh.geometry
    }
  }
}
