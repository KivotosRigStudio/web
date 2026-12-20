import { fetchExAsset } from './exAssetLoading'
import { jpAssets } from './jpAssets'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { loadDirectorCamera } from '../engine/ExCamera'
import { prepareExMotion } from '../engine/ExPerformance'
import { hasExLayers, loadExLayers } from '../engine/ExEffects'
import type { JpPhase, JpStudent } from '../engine/jpRoster'
import { useStudioStore } from '../store/useStudioStore'

export async function readMotion(url: string, name: string, signal: AbortSignal, shot?: JpPhase['shot']) {
  const response = await fetchExAsset(url, signal)
  if (!response.ok) throw Error('jpExLoadFailed')
  const bytes = await response.arrayBuffer()
  signal.throwIfAborted()
  // Hosts may send the compressed file with or without Content-Encoding.
  const compressed = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength))
  const buffer =
    compressed[0] === 31 && compressed[1] === 139
      ? await new Response(
          new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
        ).arrayBuffer()
      : bytes
  signal.throwIfAborted()
  const gltf = await new GLTFLoader().parseAsync(buffer, '')
  const clip = gltf.animations.find(a => a.name === name)
  if (!clip || (shot && Math.abs(shot.duration - clip.duration) >= 0.002)) throw Error('jpExLoadFailed')
  if (shot) await prepareExMotion(clip, shot.id, signal, shot.duration)
  return { buffer, clips: gltf.animations }
}

export async function selectJpEx(
  slotId: number,
  student: JpStudent,
  first: JpPhase,
  signal: AbortSignal,
  battle?: JpPhase,
) {
  const initial = useStudioStore.getState().slots.find((s) => s.id === slotId)
  if (!initial) return
  const currentSelection = () => {
    const state = useStudioStore.getState()
    const slot = state.slots.find((s) => s.id === slotId)
    return state.activeId === slotId && slot && initial.motion === slot.motion &&
      initial.clipSelectionRevision === slot.clipSelectionRevision && initial.externalClips === slot.externalClips
      ? slot : undefined
  }
  signal.throwIfAborted()
  const shot = first.shot
  const layers = shot && hasExLayers(shot.id) ? shot.id : undefined
  const [{ buffer, clips }] = await Promise.all([
    readMotion(jpAssets.motions + student.file, first.name, signal, shot),
    shot && loadDirectorCamera(shot, signal),
  ])
  if (battle && !clips.some((clip) => clip.name === battle.name && Math.abs(clip.duration - battle.duration) < 0.002))
    throw Error('jpExLoadFailed')
  signal.throwIfAborted()
  if (!currentSelection()) return
  if (layers) await loadExLayers(layers)
  signal.throwIfAborted()
  const slot = currentSelection()
  if (!slot) return
  const store = useStudioStore.getState()
  const aliases = [student.en, student.studio].map((name) => name.normalize('NFKC'))
  const model = store.models.find((m) => aliases.includes(m.id.normalize('NFKC')))
  const motion = model?.id ?? 'jp:' + student.id
  if (!model && !store.localFiles[motion]) {
    useStudioStore.setState((s) => ({
      localFiles: { ...s.localFiles, [motion]: new File([buffer], student.en + '.glb') },
    }))
  }
  store.leaveRecast(slotId)
  store.updateSlot(slotId, {
    motion,
    clip: first.name,
    jpEx: student.id,
    exBattle: battle?.name,
    exCamera: shot?.id,
    exEffects: layers,
    endClip: undefined,
    socket: undefined,
    embedded: {},
    externalClips: clips,
    weapon: { ...slot.weapon, source: model ? 'motionB' : 'actorA' },
    // The camera and vehicle sockets use the donor's authored world coordinates.
    rig: { ...slot.rig, rootMode: 'prop-locked', selectedBone: '', overrides: {}, secondaryClip: '' },
  })
  if (shot) {
    store.setStage({ background: 'studio' })
    store.setExport({ background: 'stage' })
  }
  store.setTimeline({ playing: true })
}
