/** Keep three independent failures apart: JS import, renderer/context, and scene setup. */
export type ViewportBootIssue = 'viewportModuleError' | 'webglError' | 'viewportSceneError'

class RendererStartError extends Error {}
export function createViewportRenderer<T>(factory: () => T): T {
  try { return factory() }
  catch (cause) { throw new RendererStartError('viewport_renderer_start_failed', { cause }) }
}
export function viewportBootIssue(moduleLoaded: boolean, error: unknown): ViewportBootIssue {
  if (!moduleLoaded) return 'viewportModuleError'
  return error instanceof RendererStartError ? 'webglError' : 'viewportSceneError'
}
