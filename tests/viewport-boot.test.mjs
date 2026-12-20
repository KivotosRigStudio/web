import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createViewportRenderer, viewportBootIssue } from '../src/services/viewportBoot.ts'
test('viewport boot errors identify the actual failed stage rather than blaming WebGL for every exception', () => {
  assert.equal(viewportBootIssue(false, new SyntaxError('duplicate module identifier')), 'viewportModuleError')
  assert.equal(viewportBootIssue(true, new TypeError('constructor failure')), 'viewportSceneError')
  assert.equal(createViewportRenderer(() => 42), 42)
  const source = new Error('no context')
  try { createViewportRenderer(() => { throw source }); assert.fail('must throw') }
  catch (e) { assert.equal(e.cause, source); assert.equal(viewportBootIssue(true, e), 'webglError') }
})
