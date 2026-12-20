/** Cursor of a cancellable paused seek. The final pose is not ready until its
 * actual fine-cloth readback has settled, including the zero-dt remainder. */
export interface FixedSeekCursor {
  tick: number
  pending?: boolean
  done?: boolean
  remainderDone?: boolean
}
export function advanceFixedSeek(cursor:FixedSeekCursor, start:number, time:number, hz:number,
    sample:(at:number,dt:number)=>Promise<unknown>|void, valid:()=>boolean,
    fail:(reason:unknown)=>void, budgetMs=10) {
  if (cursor.done || cursor.pending || !valid()) return !!cursor.done
  const origin=Math.min(start,time)
  const last=Math.floor((time-origin)*hz+1e-7)
  const remainder=time-origin-last/hz
  const deadline=performance.now()+budgetMs
  function work() {
    while (valid()) {
      let at:number, dt:number
      if (cursor.tick<=last) {
        const tick=cursor.tick++
        at=origin+Math.max(0,tick)/hz
        dt=tick===0?0:1/hz
      } else if (!cursor.remainderDone && remainder>1e-9) {
        cursor.remainderDone=true; at=time; dt=0
      } else { cursor.done=true; return }
      let result:Promise<unknown>|void
      try { result=sample(at,dt) } catch(e) { if(valid())fail(e); return }
      if(result) {
        cursor.pending=true
        void result.then(()=>{
          cursor.pending=false
          if (valid() && performance.now()<deadline) work()
        },reason=>{cursor.pending=false;if(valid())fail(reason)})
        return
      }
      if(performance.now()>=deadline)return
    }
  }
  work()
  return !!cursor.done
}

/** Capture and paused replay share one origin and integer tick. Interpolating
 * between output-frame times can nudge a bone by 1e-14 and select a different
 * triangle in contact solving. A genuine off-grid display time stays exact. */
export interface FixedCaptureClock { origin:number; tick:number }
export function fixedCaptureStepRange(previous:FixedCaptureClock|undefined, time:number, dt:number, hz:number) {
  if (!(dt>0)) return {clock:{origin:time,tick:0}, first:1, last:0, displayOnly:true}
  const origin=previous?.origin??time-dt, was=previous?.tick??0
  const last=Math.max(was,Math.floor((time-origin)*hz+1e-7))
  return {clock:{origin,tick:last},first:was+1,last,displayOnly:time-(origin+last/hz)>1e-9}
}
