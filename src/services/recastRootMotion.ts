import raw from '../data/recastRootMotion.json' with {type:'json'}

type Descriptor=[kind:number,path:number,applyRoot:0|1|null,travel:number|null,hipTravel:number|null,loopGap:number|null,vertical:number|null]
const clips=raw.clips as unknown as Readonly<Record<string,Descriptor>>
/** Root and hip are different channels; never integrate an extracted travel twice. */
export function sourceRootMotion(id:number) {
  const row=clips[id];if(!row)return
  const [kind,anchor,apply,rootTravel,hipTravel,loopPositionGap,verticalTravel]=row
  const [anchorKind,path]=raw.anchors[anchor]
  return {clip:id,kind:raw.classes[kind],anchorKind,path,
    originalApplyRoot:apply===null?null:apply===1,rootTravel,hipTravel,loopPositionGap,verticalTravel}
}
