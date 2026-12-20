import type { SceneManager } from './SceneManager'
import type { StoryAudio } from './RecastTrack'
import type { SoundTrack } from './NativeSoundPlayer'
import { musicGain, nativeMixCues, type MixCue } from './NativeStageSound'
import {
  clipTiming,
  cropRect,
  exportFps,
  gifDurationCs,
  gifPaletteFrames,
  outputSize,
  type ClipWindow,
  type ExportFormat,
  type ExportProgress,
  type ExportSettings,
  type Viewport,
  type WorkerReply,
} from './exportSpec'
import type { StageSettings } from '../store/useStudioStore'
import { createMp4Writer, mp4Size } from './mp4'
import { createWebmWriter } from './webm'

export interface CaptureInput {
  settings: ExportSettings
  timeline: ClipWindow & { loop: boolean }
  stage: StageSettings
  theme: 'light' | 'dark'
  viewport: Viewport
  springs: boolean
  audio?: StoryAudio
  nativeSound?: SoundTrack
  extraAudio?: MixCue[]
  stillTime?: number
}
export type CaptureScene = Pick<SceneManager, 'canvas' | 'beginCapture' | 'sampleDeterministic' | 'resetCapturePose'> &
  Partial<Pick<SceneManager, 'sampleDeterministicAsync' | 'resetCapturePoseAsync' | 'capturePixels'>>
function workerChannel(worker: Worker, signal: AbortSignal) {
  let resolve: ((reply: WorkerReply) => void) | undefined
  let reject: ((error: Error) => void) | undefined
  let failed = false
  const stop = () => {
    worker.terminate()
    failed = true
    reject?.(signal.aborted ? signal.reason : Error('exportFailed'))
  }
  signal.addEventListener('abort', stop, { once: true })
  worker.onerror = worker.onmessageerror = stop
  worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
    if (data.type === 'error') stop()
    else resolve?.(data)
  }
  return {
    send(data: unknown, transfer: Transferable[] = []) {
      signal.throwIfAborted()
      if (failed) throw Error('exportFailed')
      return new Promise<WorkerReply>((ok, fail) => {
        resolve = ok
        reject = fail
        worker.postMessage(data, transfer)
      })
    },
    close() {
      signal.removeEventListener('abort', stop)
      worker.terminate()
    },
  }
}
// Native canvas and recorder promises do not accept AbortSignal. Release the
// capture lease immediately even when the browser is still finishing a blob.
function interruptible<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
function canvasPng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('exportFailed'))), 'image/png'),
  )
}
export async function muxStoryAudio(video: Blob, story: StoryAudio | undefined, start: number, duration: number,
  speed: number, signal: AbortSignal, native?:SoundTrack, extra?:MixCue[]) {
  signal.throwIfAborted()
  const { Input, BlobSource, MP4, WEBM, Output, BufferTarget, Mp4OutputFormat, WebMOutputFormat,
    EncodedVideoPacketSource, EncodedPacketSink, AudioBufferSource, canEncodeAudio } = await import('mediabunny')
  const mp4 = video.type === 'video/mp4'
  const cues=nativeMixCues(native,start,duration,speed)
  if(extra)cues.push(...extra)
  for(const part of story?.parts??[]){
    const from=Math.max(start,part.at),until=Math.min(start+duration*speed,part.at+part.span)
    if(from>=until||part.speed<=0)continue
    cues.push({url:story!.url,at:(from-start)/speed,until:(until-start)/speed,
      offset:part.offset+(from-part.at)*part.speed,rate:speed*part.speed,gain:story?.gain??1})
  }
  // No covered source audio means a genuinely silent video (no spurious track).
  if(!cues.length)return video
  const context=new OfflineAudioContext(2,Math.max(1,Math.round(duration*48000)),48000)
  const buffers=new Map<string,AudioBuffer>(),sources:AudioBufferSourceNode[]=[]
  const disconnect=()=>{for(const src of sources){try{src.stop()}catch{/* not yet scheduled */}src.disconnect()}}
  signal.addEventListener('abort',disconnect,{once:true})
  let mix:AudioBuffer
  try {
    for(const cue of cues){
      signal.throwIfAborted()
      let buffer=buffers.get(cue.url)
      if(!buffer){
        const response=await fetch(cue.url,{signal})
        if(!response.ok)throw Error('recast_http_'+response.status)
        buffer=await interruptible(context.decodeAudioData(await response.arrayBuffer()),signal)
        buffers.set(cue.url,buffer)
      }
      if(cue.offset>=buffer.duration)continue
      const src=context.createBufferSource(),gain=context.createGain()
      src.buffer=buffer;src.playbackRate.value=cue.rate;gain.gain.value=cue.gain
      if(cue.envelope){
        gain.gain.setValueAtTime(cue.gain,cue.at)
        for(const [at,level] of cue.envelope)gain.gain.linearRampToValueAtTime(level,at)
      }
      if(cue.fade!==undefined){
        gain.gain.setValueAtTime(cue.gain*musicGain(cue.offset,cue.fade),cue.at)
        const end=cue.offset+(cue.until-cue.at)*cue.rate
        for(const age of [.314,cue.fade,cue.fade+.314,end]){
          if(age>cue.offset&&age<=end)
            gain.gain.linearRampToValueAtTime(cue.gain*musicGain(age,cue.fade),cue.at+(age-cue.offset)/cue.rate)
        }
      }
      src.connect(gain).connect(context.destination);sources.push(src)
      src.start(cue.at,cue.offset);src.stop(cue.until)
    }
    if(!sources.length)return video
    mix=await interruptible(context.startRendering(),signal)
  } finally {signal.removeEventListener('abort',disconnect);disconnect();buffers.clear()}
  signal.throwIfAborted()
  const input = new Input({ formats: [mp4 ? MP4 : WEBM], source: new BlobSource(video) })
  const target = new BufferTarget()
  const output = new Output({ format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), target })
  try {
    const track = await input.getPrimaryVideoTrack()
    const codec = await track?.getCodec()
    if (!track || !codec) throw Error('exportFailed')
    const picture = new EncodedVideoPacketSource(codec)
    output.addVideoTrack(picture, { decoderConfig: await track.getDecoderConfig() ?? undefined,
      canBeTransparent: await track.canBeTransparent() })
    const codecAudio=mp4 && await canEncodeAudio('aac',{sampleRate:48000,numberOfChannels:2})?'aac':'opus'
    // Warm the AAC encoder before t=0. An AAC stream beginning mid-transient
    // otherwise loses the first overlap window on Windows; the pre-roll has
    // negative timestamps and must not shift the video or its first real sample.
    const prime=codecAudio==='aac'?context.createBuffer(2,2048,48000):undefined
    const audio=new AudioBufferSource({codec:codecAudio,bitrate:160000},
      {startTimestamp:prime?-prime.duration:0})
    output.addAudioTrack(audio)
    await output.start()
    // Copy compressed frames and WebM alpha packets without a second video encode.
    const copy = async () => {
      for await (const packet of new EncodedPacketSink(track).packets()) {
        signal.throwIfAborted()
        await picture.add(packet)
      }
      picture.close()
    }
    const writeAudio=async()=>{if(prime)await audio.add(prime);signal.throwIfAborted();await audio.add(mix);audio.close()}
    await Promise.all([copy(),writeAudio()])
    await output.finalize()
    if (!target.buffer) throw Error('exportFailed')
    return new Blob([target.buffer], { type: video.type })
  } finally {
    if (output.state === 'started') await output.cancel()
    input.dispose()
  }
}

export async function exportClip(
  scene: CaptureScene,
  format: ExportFormat,
  input: CaptureInput,
  signal: AbortSignal,
  progress: (value: ExportProgress) => void,
) {
  signal.throwIfAborted()
  const { settings, timeline, stage, theme, viewport } = input
  const fps = exportFps(format, settings.fps)
  const { frames, start, step, duration } = clipTiming(timeline, fps, format)
  const crop = cropRect(viewport, settings.aspect)
  const canvas = scene.canvas
  if (
    !frames || viewport.width <= 0 || viewport.height <= 0 ||
    crop.width <= 0 || crop.height <= 0 || canvas.width <= 0 || canvas.height <= 0
  ) throw Error('stageUnavailable')
  const native = settings.resolution === 'original'
  let { width, height } = outputSize(crop, settings.resolution, viewport.dpr)
  if (native) {
    width = Math.min(canvas.width, width)
    height = Math.min(canvas.height, height)
  }
  const output = document.createElement('canvas')
  output.width = width
  output.height = height
  const ctx = output.getContext('2d', { willReadFrequently: format === 'gif' || format === 'webm' })
  if (!ctx) throw Error('exportFailed')
  ctx.imageSmoothingQuality = 'high'
  const background = settings.background === 'stage' ? stage.background : settings.background
  const transparent = background === 'transparent'
  ctx.imageSmoothingEnabled = !native
  // Reproduce CSS radial-gradient(ellipse farthest-corner at 50% 42%) in
  // viewport coordinates, then crop it with exactly the same transform as WebGL.
  if (background === 'studio') {
    ctx.save()
    ctx.scale(width / crop.width, height / crop.height)
    ctx.translate(viewport.width / 2 - crop.x, viewport.height * 0.42 - crop.y)
    ctx.scale(viewport.width * 0.5 * Math.SQRT2, viewport.height * 0.58 * Math.SQRT2)
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    gradient.addColorStop(0, theme === 'light' ? '#fafdfe' : '#182235')
    gradient.addColorStop(theme === 'light' ? 0.55 : 0.58, theme === 'light' ? '#eef4fc' : '#0f1624')
    gradient.addColorStop(1, theme === 'light' ? '#dfeafa' : '#090e18')
    // Canvas gradients use the transform at paint time. Bake once for the clip.
    ctx.fillStyle = gradient
    ctx.fillRect(-3, -3, 6, 6)
    ctx.restore()
  }
  const backdrop = background === 'studio' ? document.createElement('canvas') : undefined
  if (backdrop) {
    backdrop.width = width
    backdrop.height = height
    backdrop.getContext('2d')!.drawImage(output, 0, 0)
  }
  ctx.fillStyle =
    background === 'chroma'
      ? '#00ff00'
      : settings.background === 'solid'
        ? settings.solidColor
        : stage.solidColor
  function draw() {
    if (transparent) ctx!.clearRect(0, 0, width, height)
    else if (backdrop) ctx!.drawImage(backdrop, 0, 0)
    else ctx!.fillRect(0, 0, width, height)
    ctx!.drawImage(
      canvas,
      sourceX,
      sourceY,
      (native || compact) ? width : crop.width * sx,
      (native || compact) ? height : crop.height * sy,
      0,
      0,
      width,
      height,
    )
  }
  const sample = (time: number, dt: number) =>
    scene.sampleDeterministicAsync
      ? interruptible(scene.sampleDeterministicAsync(time, dt), signal)
      : scene.sampleDeterministic(time, dt)
  const ratio = settings.resolution !== 'original' && settings.resolution >= 1280 ? Math.max(width / crop.width, height / crop.height) : 0
  const restore = scene.beginCapture(background, ratio, {rect:crop,width,height})
  const compact = scene.capturePixels
  const sx = canvas.width / viewport.width,
    sy = canvas.height / viewport.height
  // Snap native captures to texel boundaries so fractional CSS crop coordinates cannot blur edges.
  const sourceX = compact ? compact.left : native ? Math.max(0, Math.min(canvas.width - width, Math.round(crop.x * sx))) : crop.x * sx
  const sourceY = compact ? compact.top : native ? Math.max(0, Math.min(canvas.height - height, Math.round(crop.y * sy))) : crop.y * sy
  // A replacement export can acquire the same scene before the aborted promise settles.
  let released = false
  const release = () => {
    if (released) return
    released = true
    restore()
  }
  signal.addEventListener('abort', release, { once: true })
  let channel: ReturnType<typeof workerChannel> | undefined
  let video: Awaited<ReturnType<typeof createWebmWriter | typeof createMp4Writer>> | undefined
  try {
    if (format === 'still') {
      const time=input.stillTime??start
      await sample(time,0)
      signal.throwIfAborted()
      draw()
      const blob=await interruptible(canvasPng(output),signal)
      return {blob,width,height,frames:1,format,fps}
    }
    if (format === 'gif' || format === 'png') {
      const worker =
        format === 'gif'
          ? new Worker(new URL('../workers/gif.worker.ts', import.meta.url), { type: 'module' })
          : new Worker(new URL('../workers/png.worker.ts', import.meta.url), { type: 'module' })
      channel = workerChannel(worker, signal)
      if (format === 'gif')
        await channel.send({
          type: 'init',
          width,
          height,
          total: frames,
          durationCs: gifDurationCs(duration),
          transparent,
          alphaCutoff: settings.alphaCutoff,
          quality: settings.quality,
          loop: timeline.loop,
        })
    } else video = format === 'mp4'
      ? await createMp4Writer(output, fps, settings.solidColor)
      : await createWebmWriter(output, fps, transparent)
    if (format === 'gif' && settings.quality === 'balanced') {
      const samples = gifPaletteFrames(frames)
      for (let i = 0; i < samples; i++) {
        signal.throwIfAborted()
        const frame = samples === 1 ? 0 : Math.round((i * (frames - 1)) / (samples - 1))
        const sampled = sample(start + frame * step, 0)
        if (sampled) await sampled
        signal.throwIfAborted()
        draw()
        const rgba = ctx.getImageData(0, 0, width, height).data
        await channel!.send({ type: 'sample', rgba }, [rgba.buffer])
      }
    }
    signal.throwIfAborted()
    if (scene.resetCapturePoseAsync) await interruptible(scene.resetCapturePoseAsync(start), signal)
    else if (input.springs || (format === 'gif' && settings.quality === 'balanced')) scene.resetCapturePose(start)
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted()
      const sampled = sample(start + i * step, i === 0 ? 0 : step)
      if (sampled) await sampled
      signal.throwIfAborted()
      draw()
      progress({
        phase: 'capturing',
        current: i + 1,
        total: frames,
        percent: (100 * (i + 0.5)) / (frames + 1),
      })
      if (video) await interruptible(video.frame(i === frames - 1 ? duration - i / fps : 1 / fps), signal)
      else if (format === 'gif') {
        const rgba = ctx.getImageData(0, 0, width, height).data
        const ack = await channel!.send({ type: 'frame', rgba }, [rgba.buffer])
        if (ack.type !== 'progress' || ack.progress.current !== i + 1) throw Error('exportFailed')
      } else {
        const bytes = await interruptible(
          canvasPng(output).then((blob) => blob.arrayBuffer()),
          signal,
        )
        const png = new Uint8Array(bytes)
        await channel!.send({ type: 'frame', png, total: frames }, [png.buffer])
      }
    }
    signal.throwIfAborted()
    progress({ phase: 'encoding', current: frames, total: frames, percent: (100 * frames) / (frames + 1) })
    let blob: Blob
    if (video) {
      blob = await interruptible(video.finish(frames, duration), signal)
      if (settings.audio!==false && (input.audio || input.nativeSound || input.extraAudio?.length))
        blob = await interruptible(muxStoryAudio(blob, input.audio, start, duration, timeline.speed, signal, input.nativeSound, input.extraAudio), signal)
    }
    else {
      const result = await channel!.send({ type: 'finish' })
      if (result.type !== 'done') throw Error('exportFailed')
      blob = new Blob([result.bytes], { type: format === 'gif' ? 'image/gif' : 'application/zip' })
    }
    signal.throwIfAborted()
    progress({ phase: 'encoding', current: frames, total: frames, percent: 100 })
    return { blob, ...(format === 'mp4' ? mp4Size(width, height) : { width, height }), frames, format, fps }
  } finally {
    try {
      channel?.close()
      video?.close()
    } finally {
      signal.removeEventListener('abort', release)
      release()
    }
  }
}
