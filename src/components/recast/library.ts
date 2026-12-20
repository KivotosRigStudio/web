import type { Language } from '../../i18n/types'
import { modelLabel, normalizeSearch } from '../../services/catalogSearch'
import { loadRecastCatalog, missingTwinsActor } from '../../services/recastCatalog'
import { motionLabel } from '../../i18n/nativeActuation'
import { listRecasts, type RecastEntry } from '../../services/recastIndex'
import { rides } from '../../services/recastExisting'
import type { CatalogModel } from '../../services/wikiCatalog'
import type { CastEquipment } from '../../services/recastStage'
import { faceSelection } from '../../engine/RigDefinition'
import type { Slot } from '../../store/useStudioStore'
import { textFor, type Label } from './labels'
import { actionLabel, exPhase } from './motionLabels'
import { marks, screenOrder } from './positions'
import { sceneInfo, storyRoles } from './sceneLabels'
import directors from '../../data/storyDirectors.json' with { type: 'json' }

export const soloGroups = ['takes', 'joint', 'formation', 'idle', 'character', 'game', 'gesture',
  'field', 'undercover', 'npc', 'lobby', 'cafe'] as const
export const sections = {
  story: ['performances', 'cutins', 'takes', 'aliases'],
  victory: ['groups', 'joint'],
  actions: ['formation', 'idle', 'character', 'game', 'gesture', 'field', 'undercover', 'npc',
    'lobby', 'cafe', 'furniture', 'ride', 'ex', 'battle', 'model',
    ...(import.meta.env?.LOCAL_PLAYER ? ['nativeCutins'] as const : [])],
} as const satisfies Record<string, readonly Label[]>
export type Section = keyof typeof sections
export type Category = typeof sections[Section][number]
export const sectionFor = (category: Category): Section =>
  (Object.keys(sections) as Section[]).find(s => (sections[s] as readonly string[]).includes(category))!

const directedClips = new Set(directors.flatMap(d => d.clips))
function isCutin(id: string) {
  return directedClips.has(id) || /^character\/.*senario\d+-op/i.test(id) ||
    (/^(npc|field|undercover)\//.test(id) &&
      /cut-?in|timeline|-(op|ed)(-|$)|phase(change|transition)|epilogue|finishready|battleready/i.test(id))
}

export function isModelCutin(name: string) {
  return /cut_?in/i.test(name) && (/exs|(?:^|_)ridingex\d|^JP (?:fx_)?ch\d+.*_cutin/i.test(name) || name === 'Cutin')
}

function modelCategory(id: string, clip?: { name: string; story?: string }): Category {
  if (clip?.story) return 'aliases'
  if (isCutin(id)) return 'cutins'
  const name = clip?.name ?? ''
  if (import.meta.env?.LOCAL_PLAYER && isModelCutin(name)) return 'nativeCutins'
  return 'model'
}

/** Only query the source being browsed. In particular, browsing scenes must
 * work offline without touching the EX, cafe or model clip catalogs. */
export async function loadEntries(category: Category, composing = false): Promise<RecastEntry[]> {
  switch (category) {
    case 'performances': return (await listRecasts({ source: 'scene', kind: 'story' }))
      .filter(r=>!import.meta.env?.LOCAL_PLAYER || sceneInfo.has(r.id))
    case 'cutins': {
      const [motions, models, catalog] = await Promise.all([
        listRecasts({ source: 'motion' }), listRecasts({ source: 'model' }), loadRecastCatalog(),
      ])
      const clips = motions.filter(m => isCutin(m.id))
      const byId = new Map(clips.map(c => [c.id, c]))
      for (const scene of catalog.scenes) {
        if (scene.kind !== 'story') continue
        for (const role of scene.roles) for (const part of role.parts) {
          const entry = byId.get(part.action)
          if (!entry || part.hold || entry.directors?.some(d => d.stage === scene.id)) continue
          entry.directors ??= []
          entry.directors.push({ name: scene.name, duration: scene.duration, stage: scene.id, rig: role.key })
        }
      }
      return clips.concat(models.filter(m => modelCategory(m.id, m) === 'cutins'))
        .filter(m=>!import.meta.env?.LOCAL_PLAYER || !missingTwinsActor(m.id,m.actors[0]))
    }
    case 'takes':
    case 'aliases': {
      const [entries, catalog] = await Promise.all([
        category === 'takes' ? listRecasts({ source: 'motion', kind: 'story' }) : listRecasts({ source: 'model' }),
        loadRecastCatalog(),
      ])
      const extra = new Set(catalog.scenes.filter(s => s.supplemental).map(s => s.id))
      const takes = new Map(catalog.actions.filter(a => a.kind === 'story').map(a => [a.id, a]))
      return entries.filter(m => category === 'takes' || m.story).map(m => {
        const take = m.story ? takes.get(m.story) : m
        const stage = take?.stage
        return { ...m, stage, rig: take?.rig, supplemental: !!stage && extra.has(stage) }
      })
    }
    case 'groups': {
      const [named,combos]=await Promise.all([
        listRecasts({source:'scene',kind:'joint'}),listRecasts({source:'combo',kind:'joint'}),
      ])
      const aliases=new Set(named.flatMap(s=>s.alternateIds??[]))
      return named.concat(combos.filter(c=>!aliases.has(c.id)))
    }
    case 'nativeCutins':
    case 'model': {
      const entries = await listRecasts({ source: 'model' })
      // The clip drawer lists the whole model. Cut-ins and story aliases also have dedicated filters.
      if (category === 'model' && import.meta.env?.LOCAL_PLAYER) return entries
      return entries.filter(m => modelCategory(m.id, m) === category)
    }
    case 'formation':
    case 'idle': return (await listRecasts({ source: 'motion', kind: 'formation' }))
      .filter(m => /pickup$/i.test(m.name) === (category === 'formation'))
    case 'ride': return listRecasts({ source: 'combo', kind: 'ride' })
    case 'furniture':
    case 'ex':
    case 'battle': return listRecasts({ source: category })
    default: {
      const rows = await listRecasts({ source: 'motion', kind: category })
      return composing ? rows : rows.filter(m => !isCutin(m.id))
    }
  }
}

export function categoryFor(slot?: Slot): Category {
  const track = slot?.recast
  if (!track) return 'performances'
  if (track.scene.startsWith('model/')) return modelCategory(track.scene, track.nativeClip)
  if (isCutin(track.scene)) return 'cutins'
  const [type, key] = track.scene.split('/')
  switch (type) {
    case 'scene': return 'performances'
    case 'story': return 'takes'
    case 'group': return 'groups'
    case 'combo': return rides.some(ride => ride === key) ? 'ride' : 'groups'
    case 'formation': return track.scene.endsWith('-pickup') ? 'formation' : 'idle'
    default: return Object.values(sections).some(list => (list as readonly string[]).includes(type))
      ? type as Category : 'performances'
  }
}

export interface Card extends RecastEntry {
  title: string
  subtitle: string
  search: string
  names: string[]
  preview?: number
  missingActor?: boolean
}

function clipNumber(name: string) {
  return (name.match(/^([AB]\d+_\d+)_CutIn/i)?.[1] ??
    name.match(/_CutIn_([AB]_[\d_]+)$/i)?.[1] ?? name.split('_').at(-1)!).replaceAll('_', '·')
}

function clipTitle(row: RecastEntry, category: Category, lang: Language, cast: string) {
  const info = sceneInfo.get(row.stage ?? row.id)
  if (info) return info.title[lang] + (row.stage ? ' · ' + clipNumber(row.name) : '')
  if (import.meta.env?.LOCAL_PLAYER && lang==='zh' && category==='ex') {
    const phase=exPhase.get(row.id)??1
    return cast.split(' / ')[0]+(phase>1?' · 演出 '+phase:'')
  }
  if (category === 'ex' || category === 'battle') {
    const n = category === 'ex' ? exPhase.get(row.id) ?? 1 : Number(row.id.split('/').at(-1)) + 1
    return cast.split(' / ')[0] + ' · ' + textFor(lang, category) + ' ' + n
  }
  if (category === 'idle' || category === 'formation') return cast
  if (category === 'furniture') return row.name.split(' · ')[0]
  if (row.kind === 'joint' && row.source !== 'motion') return row.name
  return actionLabel(row.name, lang)
}

export function cardsFor(rows: RecastEntry[], category: Category, models: readonly CatalogModel[], lang: Language) {
  const byId = new Map(models.map(m => [m.id.normalize('NFKC'), m]))
  const cards = rows.map((row): Card => {
    const source = row.actors.map(id => id ? byId.get(id.normalize('NFKC')) : undefined)
    const names = row.roles.map((key, i) => {
      const model = source[i]
      const role = storyRoles.get(row.rig ?? key)
      return role?.[lang] ?? (model ? modelLabel(model, lang) : row.actors[i]) ?? textFor(lang, 'actorFallback')
    })
    const preview = sceneInfo.get(row.stage ?? row.id)?.index
    const cast = screenOrder(row.id, row.roles, k => k).map(k => {
      const i = row.roles.indexOf(k)
      return marks.has(row.id) ? source[i]?.names[lang] ?? names[i] : names[i]
    }).join(' / ')
    let title = clipTitle(row, category, lang, cast)
    let subtitle = cast
    const missingActor = missingTwinsActor(row.id, row.actors[0])
    if (missingActor) subtitle = textFor(lang, 'missingTwins')
    else if (category === 'cutins' && !row.actors[0]) subtitle = textFor(lang, 'motionOnly')
    if (category === 'idle' || category === 'formation') subtitle = textFor(lang, category)
    else if (import.meta.env?.LOCAL_PLAYER && lang==='zh' && category==='ex')
      subtitle = row.roles.length>1 ? '多人演出 · '+row.roles.length+' 席' : '单人演出'
    else if (import.meta.env?.LOCAL_PLAYER && lang==='zh' && category==='battle') subtitle = '战斗衔接动作'
    else if (category === 'ex' || category === 'battle') subtitle = row.roles.length > 1
      ? textFor(lang, 'copy') + ' × ' + (row.roles.length - 1) : row.name
    if (category === 'ex' && row.roles.some(key=>key.startsWith('partner') || key==='rider'))
      subtitle = row.roles.includes('rider') ? textFor(lang,'ride') + ' · ' + cast : cast
    if (row.supplemental) subtitle = textFor(lang, 'supplemental') + ' · ' + subtitle
    if (row.suggested) subtitle = textFor(lang, 'suggested') + ' · ' + subtitle
    if (row.nativeScope) subtitle = motionLabel(lang, row.nativeScope) + ' · ' + subtitle
    const linked = category === 'cutins' ? [...(row.directors ?? [])] : undefined
    if (linked) for (const d of directors) {
      if (d.clips.includes(row.id) && !linked.some(item => item.name === d.name)) linked.push(d)
    }
    if (import.meta.env?.LOCAL_PLAYER && linked?.length===1)
      title=actionLabel(linked[0].name,lang)
    const aliases = linked || category === 'performances' ? cutinAliases(row.name) : ''
    const search = normalizeSearch([title, subtitle, aliases, linked?.map(d => d.name).join(' '), row.name, decodeURIComponent(row.id), ...(row.alternateIds ?? []), row.stage,
      ...row.actors, ...source.map(m => m?.search), ...row.roles].join(' '))
    return { ...row, title, subtitle, missingActor, names, preview, search, directors: linked }
  })
  // Different versions may have the same localized name and duration.
  // Number collisions in stable manifest order before filtering or sorting.
  const counts = new Map<string, number>()
  const next = new Map<string, number>()
  const identity = (c: Card) => category === 'furniture' ? c.title : c.title + '\n' + c.subtitle
  for (const c of cards) counts.set(identity(c), (counts.get(identity(c)) ?? 0) + 1)
  for (const c of cards) {
    const key = identity(c)
    if (counts.get(key)! <= 1) continue
    const number = (next.get(key) ?? 0) + 1
    next.set(key, number)
    c.title = String(number).padStart(2, '0') + ' · ' + c.title
    c.search += ' ' + normalizeSearch(c.title)
  }
  if (category === 'takes' || category === 'aliases') {
    cards.sort((a, b) => (a.preview ?? Infinity) - (b.preview ?? Infinity) ||
      clipNumber(a.name).localeCompare(clipNumber(b.name), 'en', { numeric: true }))
  }
  if (category === 'ex' || category === 'furniture') cards.sort((a, b) => b.roles.length - a.roles.length)
  return cards
}

function cutinAliases(name: string) {
  if (/TwinsTurret_highlander/i.test(name))
    return '海兰德 列车 火车 双子 双子炮塔 光＆望 橘光 橘希望 橘望 Hikari Nozomi ヒカリ ノゾミ CH0242 CH0243 10117 10118 7013003 7013013'
  if (/RabbitofCaerbannog/i.test(name)) return 'RABBIT FOX 小队 卡班诺格之兔'
  if (/NP0186_Appear_Cutin|ScCutScene_13000_04/i.test(name)) return '星野 日奈 Hoshino Hina ホシノ ヒナ 13000_04'
  if (/CH0263_Senario01_OP|EN0002_Scenario01_OP/i.test(name)) return '白子 恐怖 星野 Shiroko Hoshino'
  if (/3PhaseChange/i.test(name)) return '三阶段 转阶段'
  if (/Kaitenranger/i.test(name)) return '寿司战队 回转战队'
  if (/EN0006_/i.test(name)) return '黑影 Kurokage'
  if (/EN00(07|10)_/i.test(name)) return '格武拉 Geburah ゲブラ'
  if (/EN0015_/i.test(name)) return '玛尔扈特 Malkuth'
  if (/EN0020_/i.test(name)) return '神名十文字'
  if (/EN0021_/i.test(name)) return '千年小队 Millennium'
  return ''
}

export const motionGroups = ['all','motionCommon','motionBattle','motionDaily','motionSkill','motionOther'] as const
export type MotionGroup = typeof motionGroups[number]

export function motionGroup(name:string): MotionGroup {
  if (/(?:^|_)(?:exs?\d*|public\d*|skill\d*|tactical)(?:_|$)/i.test(name)) return 'motionSkill'
  if (/(?:^|_)(?:cafe|formation|fomation|nonweapon|victory|lobby|laugh|wave)(?:_|$)/i.test(name)) return 'motionDaily'
  if (/(?:^|_)(?:normal\d*|kneel|stand|move|vital|attack|damage|reload|walk|run|idle|death)(?:_|$)/i.test(name)) return 'motionBattle'
  return 'motionOther'
}

export function inMotionGroup(name:string, group:MotionGroup) {
  if (group==='all') return true
  if (group==='motionCommon') return /(?:^|_)(?:idle|walk|run|pick_?up|victory)(?:_|$)/i.test(name)
  return motionGroup(name)===group
}

export function matches(cards: Card[], query: string, director = '') {
  if (director) cards = cards.filter(c => director === '-' ? !c.directors?.length :
    c.directors?.some(d => d.name === director))
  // Pasted manifest IDs can contain numbers that also occur in the source
  // scene, character key or clip number. Prefer the exact identifier.
  const id = query.trim()
  if (id.includes('/')) {
    const row = cards.find(c => c.id === id || decodeURIComponent(c.id) === id || c.alternateIds?.includes(id))
    if (row) return [row]
  }
  const words = normalizeSearch(query).split(' ').filter(Boolean)
  return words.length ? cards.filter(card => words.every(word => card.search.includes(word))) : cards
}

/** EX roles belong to the destination shot. A former partner may now be the lead.
 * Other ensembles retain named parts and their authored screen order. */
export function carryCast(slots: Slot[], activeId: number, id: string, keys: string[], withParts = false) {
  const equipment: Record<string, CastEquipment> = {}
  const actors: Record<string, string> = {}, heads: Record<string, string> = {}
  const seats = screenOrder(id, keys, key => key)
  const ex = id.startsWith('ex/')
  const available = ex ? [...slots] : screenOrder(slots[0]?.recast?.scene ?? '', slots, slot => slot.recast?.role ?? '')
  function take(key: string, index: number) {
    if (index < 0 || index >= available.length) return
    const [slot] = available.splice(index, 1)
    actors[key] = slot.actor
    if (withParts) {
      const { weapon, halo, randomLocks, rig } = slot
      equipment[key] = { weapon, halo, randomLocks }
      if (rig.eyeSource !== 'actorA' || rig.mouthSource !== 'auto' || rig.faceDonor || rig.mouthDonor !== undefined || !rig.expressionSync)
        equipment[key].rig = faceSelection(rig)
    }
    if (slot.headActor) heads[key] = slot.headActor
  }
  if (seats.length === 1) take(seats[0], available.findIndex(s => s.id === activeId))
  else {
    if (!ex) for (const k of seats) take(k, available.findIndex(s => s.recast?.role === k))
    for (const k of seats) if (!Object.hasOwn(actors, k)) take(k, 0)
  }
  return { actors, heads, ...(withParts && { equipment }) }
}
