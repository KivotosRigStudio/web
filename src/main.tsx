import { createRoot } from 'react-dom/client'
import { App } from './App'
import { useStudioStore } from './store/useStudioStore'
import { preloadModel } from './services/modelCache'
import './index.css'

const portraitAtlas = new URL(import.meta.env.BASE_URL + 'student-portraits.webp', document.baseURI)
const initial = useStudioStore.getState()
const query = new URLSearchParams(location.search)
declare global {
  interface Window { kivotosRecast: () => Promise<typeof import('./services/recast').recast> }
}
window.kivotosRecast = async () => (await import('./services/recast')).recast
if (!query.has('jp') && !query.has('ex') && !query.has('recast')) {
  const actor = initial.models.find(model => model.id === initial.slots[0].actor)
  if (actor) void preloadModel(actor.url)
}
document.documentElement.lang = initial.language
document.documentElement.style.setProperty('--portrait-atlas', `url("${portraitAtlas.href}")`)

createRoot(document.getElementById('root')!).render(<App />)
