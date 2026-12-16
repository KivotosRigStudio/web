export function mp4Size(width: number, height: number) {
  return { width: width + (width % 2), height: height + (height % 2) }
}

export async function canEncodeMp4(width: number, height: number, frameRate: number) {
  if (typeof VideoEncoder === 'undefined') return false
  try {
    const { canEncodeVideo } = await import('mediabunny')
    return await canEncodeVideo('avc', { ...mp4Size(width, height), frameRate })
  } catch {
    return false
  }
}

export async function createMp4Writer(canvas: HTMLCanvasElement, fps: number, matte: string) {
  if (!(await canEncodeMp4(canvas.width, canvas.height, fps))) throw Error('mp4Unavailable')
  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality } = await import('mediabunny')
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat(), target })
  const opaque = document.createElement('canvas')
  Object.assign(opaque, mp4Size(canvas.width, canvas.height))
  const ctx = opaque.getContext('2d', { alpha: false })
  if (!ctx) throw Error('exportFailed')
  ctx.fillStyle = matte
  const source = new CanvasSource(opaque, { codec: 'avc', quality: new Quality('high') })
  // A fixed track timebase rounds a shortened final frame to a full frame or zero.
  output.addVideoTrack(source)
  let frames = 0
  await output.start()
  return {
    async frame(duration: number) {
      ctx.fillRect(0, 0, opaque.width, opaque.height)
      ctx.drawImage(canvas, 0, 0)
      await source.add(frames / fps, duration)
      frames++
    },
    async finish(expected: number) {
      if (frames !== expected || !frames) throw Error('exportFailed')
      await output.finalize()
      if (!target.buffer?.byteLength) throw Error('exportFailed')
      return new Blob([target.buffer], { type: 'video/mp4' })
    },
    close() {
      if (output.state === 'started') void output.cancel().catch(() => {})
    },
  }
}
