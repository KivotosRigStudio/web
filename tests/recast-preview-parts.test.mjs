import test from 'node:test'
import assert from 'node:assert/strict'
import { createSlot, donorsReady, pendingChosenDonor } from '../src/store/useStudioStore.ts'

const base = createSlot(1, 'Aru')
const c = (source, donor) => ({source, donor})
const both = {...base, weapon:c('donorC','Mika'),halo:c('donorC','Hina')}
test('selected pending part holds the playhead until that exact model resolves',()=>{
  assert.equal(pendingChosenDonor(base),false)
  assert.equal(pendingChosenDonor(both),true)
  assert.equal(pendingChosenDonor(both,{loadedWeapon:'Mika',loadedHalo:'Aru'}),true)
  assert.equal(pendingChosenDonor(both,{loadedWeapon:'Mika',loadedHalo:'Hina'}),false)
})
test('missing/failed choices do not deadlock interactive play or qualify for export',()=>{
  assert.equal(pendingChosenDonor({...base,weapon:c('donorC',undefined)}),false)
  assert.equal(donorsReady({...base,weapon:c('donorC',undefined)}),false)
  const bad={donorError:true,haloDonorError:true}
  assert.equal(pendingChosenDonor(both,bad),false)
  assert.equal(donorsReady(both,bad),false)
  assert.equal(pendingChosenDonor(both,{donorError:true}),true)
  assert.equal(pendingChosenDonor(both,{haloDonorError:true}),true)
})
