import test from 'node:test'
import assert from 'node:assert/strict'
import { AnimationClip, InterpolateDiscrete, Object3D, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three'
import { ClipPlayer } from '../src/engine/ClipPlayer.ts'
import { victoryClip, victoryMouth, victoryWeight } from '../src/engine/VictoryBlend.ts'
import { victoryManifest, victorySelection, victoryAliases } from '../src/services/victoryGroups.ts'

test('all configured original seats are traceable without duplicating cards or raw clips', () => {
  const {groups,anchors,timeline} = victoryManifest
  assert.deepEqual(groups.map(g=>g.id),Array.from({length:21},(_,i)=>i+1))
  assert.equal(new Set(groups.map(g=>g.source)).size,19)
  assert.equal(groups.reduce((n,g)=>n+g.seats.length,0),50)
  const clips = groups.flatMap(g=>g.seats.flatMap(s=>s.phases.map(p=>p.original)))
  assert.equal(clips.length,100)
  assert.equal(new Set(clips).size,86)
  assert.deepEqual(groups.filter(g=>g.extension).map(g=>g.id),[19])
  assert.equal(anchors[victorySelection('combo/18').seats[0].anchor].name,'Leader')
  assert.equal(anchors[victorySelection('combo/19').seats[0].anchor].name,'Sixth')
  assert.deepEqual(victoryAliases('group/swimsuit'),['combo/18','combo/19'])
  assert.deepEqual(victoryAliases('combo/1'),['combo/2'])
  assert.equal(victorySelection('combo/constructor'),undefined)
  assert.deepEqual(timeline.startEnd,[0,3])
  assert.deepEqual(timeline.endingWindow,[2.5,8])
  assert.deepEqual(timeline.outgoing,[[0,1,0,0],[1,0,0,0]])
  assert.deepEqual(groups.flatMap(g=>g.seats.filter(s=>!s.recastSafe)).map(s=>s.actor),
    ['Seia (Swimsuit)','Mika (Swimsuit)'])
})
test('numeric magic-group slots retain source order while public named ID retains role order', () => {
  const actors = id=>victorySelection(id).seats.map(s=>s.rig)
  assert.deepEqual(actors('combo/21'),['ch0325','ch0326','ch0327'])
  assert.deepEqual(actors('group/magical'),['ch0325','ch0327','ch0326'])
  assert.equal(victorySelection('combo/12').seats[1].phases[0].original,2624910)
  assert.equal(victorySelection('combo/21').seats[1].phases[0].original,2624912)
})
const make = () => {
  const root=new Object3D(), hip=new Object3D(), sparse=new Object3D()
  hip.name='Driver';sparse.name='Hand';sparse.position.set(0,1,0);root.add(hip,sparse)
  const values = [0,0,0,1, ...new Quaternion().setFromAxisAngle(new Vector3(0,1,0),Math.PI/2).toArray()]
  const a = new AnimationClip('before',3,[
    new VectorKeyframeTrack('Driver.position',[0,3],[0,0,0, 3,0,0]),
    new QuaternionKeyframeTrack('Driver.quaternion',[0,3],[0,0,0,1,0,0,0,1]),
    new VectorKeyframeTrack('Hand.position',[0,3],[0,1,0,0,1,0]),
  ])
  const b = new AnimationClip('after',2,[
    new VectorKeyframeTrack('Driver.position',[0,2],[10,0,0,12,0,0]),
    new QuaternionKeyframeTrack('Driver.quaternion',[0,2],values),
    new VectorKeyframeTrack('Hand.scale',[0,2],[2,2,2,3,3,3],InterpolateDiscrete),
  ])
  return {root,hip,sparse,a,b,clip:victoryClip({root,clip:a},{root,clip:b},true)}
}
function close(a,b,eps=1e-6){assert.ok(Math.abs(a-b)<eps,`${a} differs from ${b}`)}
test('live Three mixer samples actual weighted phases, sparse bind tracks and reverse seeks', () => {
  const {root,hip,sparse,a,b,clip}=make()
  const player=new ClipPlayer(root)
  const path=[0,2.499,2.5,2.625,2.75,2.875,3,3.001,4.51,8,2.625]
  assert.deepEqual(path.slice(2,7).map(victoryWeight),[0,.15625,.5,.84375,1])
  for(const t of path){
    player.sample(clip,t)
    assert.equal(clip.duration,8)
    const mix=victoryWeight(t), l=Math.min(t,3), r=Math.max(0,t-2.5)%2
    close(hip.position.x,l*(1-mix)+(10+r)*mix)
    close(sparse.scale.x,1+mix)
    close(sparse.position.y,1)
    const angle = 2*Math.acos(hip.quaternion.w)
    close(angle,r/2*Math.PI/2*mix,2e-5)
  }
  player.dispose()
  assert.deepEqual(Array.from(a.tracks[0].times),[0,3])
  assert.deepEqual(Array.from(b.tracks[0].times),[0,2])
})
test('atlas transitions are discrete, repeat raw end when authorized and never hide an unanimated channel by accident', () => {
  const cue = victoryMouth([[0,111],[2.71,112],[2.8,113]],[[0,211],[.5,212]],2,true)
  assert.deepEqual(cue,[[0,111],[2.71,112],[2.75,211],[3,212],[4.5,211],[5,212],[6.5,211],[7,212]])
  assert.deepEqual(victoryMouth([[0,111]],undefined,2,false),[[0,111],[2.75,null]])
  assert.equal(victoryMouth(undefined,undefined,2,false),undefined)
})
