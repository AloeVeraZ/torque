'use strict';
// The web lab runs this inside the normal clearance, telemetry and stop handlers.
// A relaxed limit controls escalation only. Report the actual errors separately.
async function headingFinish(gains,run,random,start,minimum,includeBaseline=false,validation=false){
  if(!(minimum>0&&minimum<=.25))throw Error('Load the four measured wheel starts before comparing pivots.');
  const rounds=[],bias=[0,0];
  let problem='';
  async function pair(lab,angle,top,learn=false){
    const leads=lab===1?[2.7,2.7]:bias.slice();
    const profile={minRolling:minimum,leftLead:leads[0],rightLead:leads[1],lab,decel:760,coastTime:validation?.042:.036};
    const {turns,problem:issue}=await run(angle,top,.25,rounds.length+1,profile);
    rounds.push({angle,top,turns,...profile,learn});
    if(issue||turns.length!==2||turns.some((t,i)=>!t.quiet||t.stalled||Math.abs(t.target-(i?-angle:angle))>.01||
        ![t.error,t.motion,t.off,t.speed,t.peakPower,t.cutRate,t.overshoot,t.release,t.target].every(Number.isFinite)||
        t.off<=0||t.motion<=0||Math.abs(t.error)>6||t.overshoot>6)){
      problem=issue||'Stopped the comparison after an incomplete, stalled or inaccurate turn.';
      return false;
    }
    if(learn)turns.forEach((t,i)=>bias[i]=Math.max(-2,Math.min(4,bias[i]+.35*t.error*Math.sign(t.target))));
    return true;
  }
  // Replay the measured 60% profile without fitting on the validation targets.
  if(validation){
    // This robot had extra coast after longer accelerations and on left turns.
    // Keep these fitted values isolated from normal calibration.
    for(const angle of [45,75,30,60,90,75,45,90,60,30]){
      const extra=Math.max(0,(angle-75)/15);
      bias[0]=.35+.75*extra;
      bias[1]=-.25+1.25*extra;
      if(!await pair(2,angle,.6))break;
      if(rounds.at(-1).turns.some(t=>Math.abs(t.error)>3||t.overshoot>4)){
        problem='Validation exceeded the comparison limit.';break;
      }
    }
    return {rounds,problem};
  }
  // Optional matched baseline. Once measured, avoid repeating a known miss.
  if(includeBaseline){
    for(const angle of [30,60,90])if(!await pair(1,angle,.6))break;
  }
  if(!problem&&await pair(2,60,.6,true)){
    for(const top of [.6,.8,1]){
      for(const angle of [30,60,90])if(!await pair(2,angle,top))break;
      if(problem)break;
      if(rounds.slice(-3).some(p=>p.turns.some(t=>Math.abs(t.error)>3||t.overshoot>4))){
        problem='Held the power cap after a miss. Review the travel errors.';break;
      }
    }
    if(!problem)for(const angle of [45,75,45,75,90])if(!await pair(2,angle,1))break;
  }
  return {rounds,problem};
}
function labLines(r){
  const fmt=t=>[t.motion,t.error*Math.sign(t.target),t.off,t.peakPower,t.speed,t.cutRate,t.overshoot,t.release].map(n=>Number.isFinite(n)?Number(n.toFixed(3)):"?").join(' ');
  return ['Left / right · motion (s), error (°), cutoff (s), peak command, peak and cutoff rate (°/s), overshoot and release (°)',
    ...r.rounds.map(p=>(p.learn?'Fit':p.lab===1?'Base':'Rate')+' '+p.angle+'° '+Math.round(p.top*100)+'% · '+p.turns.map(fmt).join(' / ')),
    r.problem||'Comparison complete. No calibration saved.'];
}
module.exports={headingFinish,labLines};
