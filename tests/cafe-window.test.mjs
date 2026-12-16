import assert from 'node:assert/strict'
import test from 'node:test'
import { AnimationClip, InterpolateDiscrete, NumberKeyframeTrack } from 'three'
import { cafeWindowFor, registerCafeWindow, sliceCafeMotion, joinCafeMotions, cafeBodyName } from '../src/engine/CafeMotionWindow.ts'

test('the official café student uses the same segment length as its furniture', () => {
  const takes = new AnimationClip('chair', 5, [new NumberKeyframeTrack('joint.position', [0,2,5],[0,4,10])])
  const source = new File(['clip'], 'chair.glb')
  registerCafeWindow(source, {name:'chair',inPoint:1,duration:3})
  const sliced = cafeWindowFor(source,[takes])
  assert.equal(sliced.duration,3)
  assert.deepEqual([...sliced.tracks[0].times], [0,1,3])
  assert.deepEqual([...sliced.tracks[0].values], [2,4,8])
  assert.equal(takes.duration,5)
  assert.equal(cafeWindowFor(new File(['clip'],'chair.glb'),[takes]),undefined)
})

test('holds the final source pose if Unity extends a clip', () => {
  const take = new AnimationClip('prop',3,[new NumberKeyframeTrack('prop.visible',[0,2,3],[0,1,1],InterpolateDiscrete)])
  const sliced = sliceCafeMotion(take,1,4)
  assert.deepEqual([...sliced.tracks[0].values], [0,1,1,1])
  assert.equal(sliced.tracks[0].getInterpolation(),InterpolateDiscrete)
})

test('ice pool remaps the swimming skeleton without losing its animation bindings', () => {
  assert.equal(cafeBodyName('Bip003_Head.quaternion','Bip003'), 'Bip001_Head.quaternion')
  assert.equal(cafeBodyName('Bip001.position','Bip003'), 'Bip003.position')
  assert.equal(cafeBodyName('Bip002_Head.quaternion','Bip003'), 'Bip002_Head.quaternion')
})

test('a partner crossfades into its next segment on the shared clock and holds its last pose', () => {
  const pose = (name, value) => new AnimationClip(name, 3, [
    new NumberKeyframeTrack('joint.position', [0, 1, 2, 3], Array(4).fill(value)),
  ])
  const clip = joinCafeMotions('duet', 6, [
    { clip: pose('first', 0), at: 0, inPoint: 0, duration: 3 },
    { clip: pose('second', 10), at: 1, inPoint: 0, duration: 3 },
  ])
  assert.equal(clip.duration, 6)
  assert.deepEqual([...clip.tracks[0].times], [0, 1, 2, 3, 4, 6])
  assert.deepEqual([...clip.tracks[0].values], [0, 0, 5, 10, 10, 10])
})
