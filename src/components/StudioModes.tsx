import { Armchair, Box, Clapperboard, Coffee, PersonStanding, UsersRound, UserRound } from 'lucide-react'
import { useStudioStore as store, useText } from '../store/useStudioStore'
import './studioModes.css'
import { MusicButton } from './MusicPanel'

const modes = [
  ['studio', 'characters', UserRound], ['motion', 'navMotion', PersonStanding], ['ex', 'navEx', Clapperboard],
  ['multi', 'navMulti', UsersRound], ['cafe', 'cafe', Coffee], ['furniture', 'navProps', Armchair],
  ['timeline', 'navCinema', Box],
] as const

export const isStoryRoute = () => import.meta.env.LOCAL_PLAYER && /^#(timeline|field)(\/|$)/.test(location.hash)

export function openStudioMode(hash: string) {
  const mode = /^#(story|lobby)(\/|$)/.test(hash) ? 'studio' : hash.slice(1) || 'studio'
  if (!modes.some(([id]) => id === mode) || isStoryRoute()) return
  const s = store.getState()
  const recastBrowse = mode === 'motion' ? 'model' : mode === 'multi' ? 'lineup' :
    mode === 'ex' || mode === 'furniture' ? mode : undefined
  const left = recastBrowse ? 'recast' : mode === 'cafe' ? 'cafe' : 'characters'
  s.updateUI({left, recastBrowse, target: 'actor', leftOpen: true, clipsOpen: false, gizmo: 'off'})
}

export function StudioModes({active}: {active?: string}) {
  const t = useText()
  const left = store(s => s.ui.left)
  const browse = store(s => s.ui.recastBrowse)
  const current = active === 'field' ? 'timeline' : active ??
    (left === 'cafe' ? 'cafe' : left === 'jpLibrary' ? 'ex' : left === 'joint' ? 'multi' : left === 'props' ? 'furniture' :
      left !== 'recast' ? 'studio' : browse === 'performances' ? 'timeline' : browse === 'lineup' || browse === 'groups' ? 'multi' : browse === 'ex' || browse === 'furniture' ? browse : 'motion')
  return <nav className="studio-modes" aria-label={t('studioModes')}>
    {modes.map(([key,title,Icon]) =>
      <a href={'#'+key} key={key} title={t(title)} aria-label={t(title)} aria-current={key === current ? 'page' : undefined}
        onClick={e => {
          if (!active && key !== 'timeline' && (current === key || location.hash === '#'+key)) {
            e.preventDefault()
            if (current !== key) openStudioMode(location.hash)
            else store.getState().updateUI({leftOpen:true})
          }
        }}>
        <Icon size={16}/><span>{t(title)}</span>
      </a>)}
    <MusicButton/>
  </nav>
}
