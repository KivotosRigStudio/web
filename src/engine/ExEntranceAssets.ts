import roles from '../data/jpExEntrances.json' with { type: 'json' }

const shots = new Map<string, string>([
  ...roles.striker.map(id => [id, 'entry-striker'] as const),
  ...roles.support.map(id => [id, 'entry-support'] as const),
])
export const exEntranceForShot = (shot: string) => shots.get(shot)
export const isExEntrance = (id: string) => id === 'entry-striker' || id === 'entry-support'
