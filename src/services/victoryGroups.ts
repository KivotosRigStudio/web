import manifest from '../data/victoryPlayback.json' with {type:'json'}
import type { RecastPart } from '../engine/RecastTrack'

export interface VictoryPhase {
  id: string
  name: string
  duration: number
  original: number
  loop: boolean
  mouth: RecastPart['mouth']
  legacy?: string
  legacyFile?: string
}
export interface VictorySeat {
  rig: string
  actor: string
  costume: number
  model: number
  anchor: number
  position: number
  recastSafe: boolean
  // Centered Web preview, not an in-game camera transform. Multiple authored
  // actors may share an anchor and animate their relative positions internally.
  stageMark: readonly [x:number, z:number, degrees:number, mirror:boolean]
  phases: readonly [VictoryPhase,VictoryPhase]
}
export interface VictoryGroup {
  id: number
  source: string
  extension: boolean
  seats: readonly VictorySeat[]
}
export const victoryManifest = manifest as unknown as {
  source: string
  timeline: {startEnd:[number,number];endingWindow:[number,number];outgoing:readonly number[][]}
  anchors: Record<string,{name:string;root:number;glbLocal:number[]}>
  groups: readonly VictoryGroup[]
}
const byId = new Map(victoryManifest.groups.map(group => ['combo/'+group.id,group]))
const byScene = new Map(victoryManifest.groups.filter(g => g.source.startsWith('group/') && g.id !== 19)
  .map(g => [g.source,g]))

export function victoryAliases(source: string) {
  const aliases = victoryManifest.groups.filter(g => g.source === source && 'combo/'+g.id !== source)
    .map(g => 'combo/'+g.id)
  return aliases.length ? aliases : undefined
}

export function victorySelection(id: string): VictoryGroup | undefined {
  const numeric = byId.get(id)
  if (numeric) return numeric
  const group = byScene.get(id)
  if (id !== 'group/magical' || !group) return group
  // The public named ID keeps its historical screen position / role indices.
  // The numeric #21 still exposes exact source seats 1/2/3.
  return {...group,seats:[group.seats[0],group.seats[2],group.seats[1]]}
}
