import atlasEvents from '../data/jpExMouthEvents.json' with { type: 'json' }

type Cue = readonly [number, number | null, number]
const byShot = atlasEvents as unknown as Record<string, Cue[]>

export function exMouthTile(shot: string, time: number): number | null {
  return sampleExMouth(byShot[shot], time)
}

export function sampleExMouth(events: readonly Cue[] | undefined, time: number): number | null {
  if (!events) return null
  let lo = 0, hi = events.length
  while (lo < hi) {
    const middle = (lo + hi) >>> 1
    if (events[middle][0] <= time) lo = middle + 1
    else hi = middle
  }
  // Allow float32 noise at nominal ticks, but never skip an adjacent clip boundary.
  if (lo < events.length && events[lo][0] <= time + 1e-6 &&
      (!lo || events[lo][0] - events[lo - 1][0] > 1e-6)) ++lo
  if (!lo) return null
  const [, tile, flip] = events[lo - 1]
  return flip && tile !== null ? -tile : tile
}
