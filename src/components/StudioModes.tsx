import { useLayoutEffect } from 'react'
import { useCompactMenu } from './shared'
import { Armchair, Box, Clapperboard, Coffee, LayoutGrid, PersonStanding, UsersRound, UserRound, X } from 'lucide-react'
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
  const { ref: nav, more, setMore } = useCompactMenu()
  const language = store(s => s.language)
  useLayoutEffect(() => {
    const row = nav.current!
    const reveal = () => {
      const selected = row.querySelector<HTMLElement>('[aria-current]')
      if (selected && row.scrollWidth > row.clientWidth)
        selected.scrollIntoView({ block: 'nearest', inline: 'center' })
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    reveal()
    return () => observer.disconnect()
  }, [current, language])
  return <nav ref={nav} className="studio-modes" aria-label={t('studioModes')} data-expanded={more}
    onClick={e => { if (!(e.target as Element).closest('.mode-more')) setMore(false) }}>
    {modes.map(([key,title,Icon], i) =>
      <a href={'#'+key} key={key} className={i >= 4 ? 'extra-mode' : undefined}
        title={t(title)} aria-label={t(title)} aria-current={key === current ? 'page' : undefined}
        onClick={e => {
          if (!active && key !== 'timeline' && (current === key || location.hash === '#'+key)) {
            e.preventDefault()
            if (current !== key) openStudioMode(location.hash)
            else store.getState().updateUI({leftOpen:true})
          }
        }}>
        <Icon size={16}/><span>{t(title)}</span>
        {key === 'studio' && <span className="mode-short">{t('navCastShort')}</span>}
      </a>)}
    <MusicButton/>
    <button className="mode-more" aria-label={t('more') + ' · ' + t('studioModes')}
      aria-expanded={more} onClick={() => setMore(!more)}>
      {more ? <X size={19}/> : <LayoutGrid size={19}/>}
      <span>{t(more ? 'collapse' : 'more')}</span>
    </button>
  </nav>
}
