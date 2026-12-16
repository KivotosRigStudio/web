import atlasEvents from '../data/jpExMouthEvents.json' with { type: 'json' }

const byShot: Record<string, (number | null)[][]> = atlasEvents

export function exMouthTile(shot: string, time: number): number | null {
  const events = byShot[shot]
  if (!events) return null
  let lo = 0, hi = events.length
  while (lo < hi) {
    const middle = (lo + hi) >>> 1
    if (events[middle][0]! <= time + 1e-6) lo = middle + 1
    else hi = middle
  }
  return lo ? events[lo - 1][1] : null
}
