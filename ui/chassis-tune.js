(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.DeckChassisTune=value;})(typeof globalThis==='object'?globalThis:this,()=>{
  'use strict';
  // Calibrate → General chassis tuning: the decisions, with nothing here that talks to a robot. The run itself is
  // DeckImuDriveCal.createRun with general: true (ui/imu-drive-cal.js). The page uses field-camera-auto.js in 'imu' mode.
  //
  // The phases, in order (PHASES), each a step in the page's list that ticks off as it passes:
  //   1. Checks: every drive motor draws current (the quiet presence check), the IMU gives live, steady readings at rest, and
  //      each motor alone at 20 %, then 50 %, then 80 % until it turns (wheelGrade), its own encoder counting (encoderFinding).
  //      An encoder that moves on another motor's port stops the run, and so does a motor that did not turn even at 80 %.
  //   2. Which wheel is which: the climb, the 16 patterns and the clockwise pattern (ui/imu-drive-cal.js), forward from it,
  //      one question (did it drive toward its front), then a slide to the right and one question about it (slideNext).
  //      Yaw cannot tell a front wheel from the back wheel on the same side: both turn the robot the same way. Swapped front
  //      and back motors on one side make a slide into the wheels fighting each other (the robot hardly moves, and does not
  //      spin); swapped on both sides, the robot slides the other way. Neither shows in the yaw, so the person says.
  //   3. Hub placement: the hub axis the turns were read about (pickAxis), and which way it counts once the person has said
  //      which way the front is, against Setup → Mechanisms' facing of the Control Hub (hubCheck). Only the facing can be
  //      measured: a gyro reads the same turn wherever it sits on the robot, so the hub's place is never checked.
  //   4. Sample moves: forward, backward, slide left and slide right, each of which should hardly turn the robot.
  //   5. Turn tuning: IMU tuning's tune job (Torque Debug's U line) on a real robot; on the simulated robot the same law
  //      (DeckChassisTeleop.turnStep) in JavaScript.
  //   6. X and Y: each move's speed and how fast it gets there, from the drive encoders (motionOf).
  //   7. Results: the chassis health score (healthScore) and the compensation (compensation) the exported code drives by.

  const finite=Number.isFinite;
  const pct=p=>`${Math.round(p*100)} %`;
  const median=l=>{const s=l.filter(finite).sort((a,b)=>a-b),n=s.length;return n?n%2?s[(n-1)/2]:(s[n/2-1]+s[n/2])/2:NaN;};
  const lower=s=>String(s||'').charAt(0).toLowerCase()+String(s||'').slice(1);
  const join=l=>l.length>1?`${l.slice(0,-1).join(', ')} and ${l.at(-1)}`:l[0]||'';

  const PHASES=[{id:'checks',label:'Checks'},{id:'wheels',label:'Which wheel is which'},{id:'hub',label:'Hub placement'},{id:'moves',label:'Sample moves'},
    {id:'turn',label:'Turn tuning'},{id:'xy',label:'X and Y'},{id:'results',label:'Results'}];
  // Whether a list of phase ids ran in PHASES' order (each at most once, none skipped before the last).
  function inOrder(ids){const order=PHASES.map(p=>p.id);return ids.every((id,i)=>order[i]===id);}

  const LIMITS={
    encTicks:20,     // an encoder that moved this far in a check pulse turned
    restRate:2,      // degrees a second: an IMU drifting faster than this at rest is not steady
    axisLead:2,      // the hub axis the turns were about has at least this many times the next axis's turning
    axisMinDeg:6,    // ... and at least this much in all
    stiffRatio:1.5,  // a motor needing this many times the others' least power is stiff (also motorHealth's two steps)
    ampsRatio:1.5,   // ... drawing this many times the others' current at the reference power costs battery
    driftShare:.15,  // a straight move that turns it more than this share of a test turn pulls to one side
    balanceSpread:.03, // wheels within this of each other's speed are left even
    balanceLeast:.75, // a wheel is never slowed below this share: one that cannot keep up (a stiff wheel at the power limit) is reported, not made up for by slowing the robot down
    deadband:.02     // a power this small is no power: compensation keeps 0 at 0
  };

  // ---------------------------------------------------------------- 1. checks
  // A check pulse on motor `self` (names in the run's order): which encoders moved, from each port's position before (e0)
  // and after (e1). -> {seen: 'own' | 'other' | 'none' | 'unknown', other (the name whose encoder moved instead)}
  function encoderFinding(names,self,e0,e1,ticks=LIMITS.encTicks){const d=names.map((n,i)=>finite(e0?.[i])&&finite(e1?.[i])?Math.abs(e1[i]-e0[i]):NaN);
    if(!finite(d[self]))return {seen:'unknown',other:null};
    if(d[self]>=ticks)return {seen:'own',other:null};
    const o=d.map((x,i)=>({x,i})).filter(y=>y.i!==self&&y.x>=ticks).sort((a,b)=>b.x-a.x)[0];
    return o?{seen:'other',other:names[o.i]}:{seen:'none',other:null};}
  // The sentence for an encoder on the wrong port, and the part the Debug pop-up points at.
  function encoderProblem(name,label,f){if(f?.seen!=='other')return null;
    return {text:`Torque powered the ${lower(label)} motor (${name}) and saw counts on the port of ${f.other}. Check which wheel moved and where each encoder and motor cable is plugged in.`,
      fault:{part:name,kind:'motor',fault:`The encoder on ${f.other}’s port counted when Torque powered this motor.`,check:'Check which wheel turns and follow the cables to their ports.'}};}
  // still: DeckImuDriveCal.stillOf over the readings at rest. -> sentence | null
  function imuProblem(still,{noisyDeg=1}={}){if(!still||still.n<5)return 'The IMU gives no reading. Check its name in Setup → Configure.';
    if(!(still.sd<=noisyDeg))return `The IMU wanders ${finite(still.sd)?still.sd.toFixed(1):'a lot'}° with the robot still. Check that the hub is screwed down and nothing touches the robot.`;
    if(Math.abs(still.rate)>LIMITS.restRate)return `The IMU drifts ${Math.abs(still.rate).toFixed(1)}° a second with the robot still. Keep the robot still while Torque reads it, or restart the robot so the IMU starts again.`;
    return null;}

  // ---------------------------------------------------------------- 3. which hub axis turned
  // An IMU's turning about each hub axis, added up as it goes (degrees, size only): feed(values, t) from Torque Debug's wx,
  // wy and wz. -> {feed, sums() -> {X, Y, Z}}
  // From the IMU's orientation (quatIn, from its yaw, pitch and roll), else its raw turn rates.
  function axisWatch(name){const sums={X:0,Y:0,Z:0};let last=null,lastQ=null;
    return {feed(v,t){const q=quatIn(v,name);if(q){if(lastQ)turnBetween(lastQ,q).forEach((d,i)=>{sums['XYZ'[i]]+=Math.abs(d);});lastQ=q;return;}lastQ=null;
      const r=['wx','wy','wz'].map(k=>v?.[`i:${name}:${k}`]);if(!r.every(finite)||!finite(t)){last=null;return;}if(last&&t>last.t){const dt=t-last.t;['X','Y','Z'].forEach((a,i)=>{sums[a]+=Math.abs((r[i]+last.r[i])/2)*dt;});}last={t,r};},
      sums:()=>({...sums})};}
  // The IMU's orientation as a unit quaternion [w, x, y, z] from Torque Debug's yaw, pitch and roll: the SDK's intrinsic Z, X, Y
  // angles of one fused reading (YawPitchRollAngles), so turned back into that rotation nothing is lost. | null
  const qmul=([aw,ax,ay,az],[bw,bx,by,bz])=>[aw*bw-ax*bx-ay*by-az*bz,aw*bx+ax*bw+ay*bz-az*by,aw*by-ax*bz+ay*bw+az*bx,aw*bz+ax*by-ay*bx+az*bw];
  function quatIn(v,name){const a=['yaw','pitch','roll'].map(k=>v?.[`i:${name}:${k}`]);if(!a.every(finite))return null;
    const [z,x,y]=a.map(d=>d*Math.PI/360);return qmul(qmul([Math.cos(z),0,0,Math.sin(z)],[Math.cos(x),Math.sin(x),0,0]),[Math.cos(y),0,Math.sin(y),0]);}
  // The turn from fused orientation a to b about each of the hub's own axes, in degrees [x, y, z], right-handed (a left turn
  // about an axis pointing up is positive). The fusion reads the gyro far faster than Torque Debug sends, so a motor's
  // vibration between readings adds nothing, as it would to raw turn rates added up.
  function turnBetween(a,b){const [aw,ax,ay,az]=a,[bw,bx,by,bz]=b;let w=aw*bw+ax*bx+ay*by+az*bz,x=aw*bx-ax*bw-ay*bz+az*by,y=aw*by+ax*bz-ay*bw-az*bx,z=aw*bz-ax*by+ay*bx-az*bw;
    if(w<0){w=-w;x=-x;y=-y;z=-z;}const s=Math.hypot(x,y,z);if(!(s>1e-12))return [0,0,0];const k=2*Math.atan2(s,w)*180/Math.PI/s;return [x*k,y*k,z*k];}
  // A wheel from the least power that turned it in Motor and encoder response (DeckImuDriveCal's LIMITS.ladder): 'free' at
  // the first, 'stiff' at the second, 'bad' at the last, 'dead' when nothing turned it.
  const wheelGrade=b=>!finite(b)?'dead':b<=.2+1e-9?'free':b<=.5+1e-9?'stiff':'bad';
  // The axis the robot turned about: one that clearly leads the others. -> {axis, clear}
  function pickAxis(sums){const l=['X','Y','Z'].map(a=>({a,v:finite(sums?.[a])?sums[a]:0})).sort((x,y)=>y.v-x.v);
    return {axis:l[0].a,clear:l[0].v>=LIMITS.axisMinDeg&&l[0].v>=LIMITS.axisLead*l[1].v};}
  // A facing of the Control Hub ({hubLogo, hubUsb}) with rec's hub axis pointing up its way (L.setupUp), as close to Setup's
  // (mount) as it can be: the turns only say which axis is up, and how the hub is turned about it does not change the heading.
  const DIRS=['up','down','forward','backward','left','right'];
  function facingFor(rec,mount,L){const fits=[];
    for(const hubLogo of DIRS)for(const hubUsb of DIRS){if(DIRS.indexOf(hubLogo)>>1===DIRS.indexOf(hubUsb)>>1)continue;const u=L.setupUp({hubLogo,hubUsb});if(u.axis===rec.axis&&u.sign===rec.sign)fits.push({hubLogo,hubUsb});}
    return fits.find(f=>f.hubUsb===(mount?.hubUsb||'forward'))||fits.find(f=>f.hubLogo===(mount?.hubLogo||'up'))||fits[0];}
  // The measured left turn (rec: {axis, sign, ...} as DeckLinks keeps it) against Setup's facing of the Control Hub (mount:
  // DeckSimConfig.hubMounting). L: DeckLinks. -> {agree, text, facing}: where they differ, Torque goes by the turns, and keepFound
  // puts facing in Setup → Mechanisms.
  // A side of the robot as Mechanisms names it (Top, Front...).
  const cube=d=>(globalThis.DeckSensorPlace||(typeof require==='function'?require('./sim-sensor-place.js'):null))?.cubeName?.(d)||d;
  function hubCheck(rec,mount,L){const up=L.setupUp(mount),agree=rec.axis===up.axis&&rec.sign===up.sign;if(agree)return {agree:true,text:''};
    const facing=rec.axis==='Z'?`its logo faces ${cube(rec.sign>0?'up':'down')}`:rec.axis==='Y'?`its USB ports face ${cube(rec.sign>0?'up':'down')}`:'its logo and its USB ports both face sideways';
    const setup=`Setup → Mechanisms had the Control Hub with its logo facing ${cube(mount?.hubLogo||'up')} and its USB ports facing ${cube(mount?.hubUsb||'forward')}`,f=facingFor(rec,mount,L);
    return {agree:false,facing:f,text:`${setup}, but the robot’s turns say ${facing}. Torque goes by the turns and sets the hub in Setup → Mechanisms to its logo facing ${cube(f.hubLogo)} and its USB ports facing ${cube(f.hubUsb)}.`};}

  // ---------------------------------------------------------------- 2. front and back, from a slide
  // The motors in the run's order (front left, front right, back left, back right) with the front and back of one side
  // swapped: 'left' swaps 0 and 2, 'right' 1 and 3. Works on any list in that order (names, signs).
  function swapSide(list,side){const o=list.slice();const [a,b]=side==='left'?[0,2]:[1,3];[o[a],o[b]]=[o[b],o[a]];return o;}
  // What to do after a slide to the right. state: {left, right (swapped so far), tries}; answer: 'right' (it slid right),
  // 'left' (it slid left), 'none' (it hardly moved). -> {state, swap: ['left'|'right', ...] to apply now, done?, fail?}
  // Slid left: front and back are swapped on both sides (or the rollers are mounted the other way round, which looks the same
  // and is put right the same way). Hardly moved: swapped on one side; the left side is tried first, then the right.
  function slideNext(state,answer){const s={left:!!state?.left,right:!!state?.right,tries:(state?.tries||0)+1};
    if(answer==='right')return {state:s,swap:[],done:true};
    if(s.tries>3)return {state:s,swap:[],fail:true};
    if(answer==='left'&&!s.left&&!s.right)return {state:{...s,left:true,right:true},swap:['left','right']};
    if(answer==='none'&&!s.left&&!s.right)return {state:{...s,left:true},swap:['left']};
    if(answer==='none'&&s.left&&!s.right)return {state:{...s,left:false,right:true},swap:['left','right']};
    return {state:s,swap:[],fail:true};}
  // The sentence for a slide that never went right.
  const SLIDE_FAIL='The robot still did not slide to its right after Torque tried the front and back motors both ways round. Check which motor is on each wheel in Calibrate → Electronics, and that each mecanum wheel’s rollers point toward the middle of the robot seen from above.';

  // ---------------------------------------------------------------- 7. health
  // m: motorHealth's motors ({name: {label, breakaway, ampsAtRef, vsOthers: {breakaway, ampsAtRef}, stiff}}); straight:
  // [{label, dYaw}] the sample moves; turnDeg: a test turn's size; turn: {ok, worst, tolerance} | null (the turn tuning).
  // -> {score 0..100, grade 'good'|'fair'|'poor', reasons: [sentence], parts: [{part, kind, fault, check}] (what the
  //    Debug pop-up may point at), still: sentence}
  function healthScore({motors={},straight=[],turnDeg=NaN,turn=null}={}){let score=100;const reasons=[],parts=[];
    for(const [name,h] of Object.entries(motors)){const label=lower(h.label||name);
      const r=h.vsOthers?.breakaway;if(h.stiff||finite(r)&&r>=LIMITS.stiffRatio){const pen=Math.min(30,Math.max(10,Math.round(20*((finite(r)?r:2)-1))));score-=pen;
        reasons.push(`The ${label} wheel needs ${finite(h.breakaway)?pct(h.breakaway):'more power'} to start turning, ${finite(r)?`${r.toFixed(1)} times`:'well over'} what the others need. Something there rubs or binds: a tight bevel gear, a worn bearing or a bent shaft.`);
        parts.push({part:name,kind:'motor',fault:`It needs ${finite(h.breakaway)?pct(h.breakaway):'much more power'} to start turning.`,check:'Turn the wheel by hand. Check the bevel gear mesh, the bearings and the shaft for rubbing.'});}
      const a=h.vsOthers?.ampsAtRef;if(finite(a)&&a>=LIMITS.ampsRatio){score-=8;reasons.push(`The ${label} motor draws ${a.toFixed(1)} times the current of the others at ${pct(h.refPower||.2)}. That costs battery over a match. Check it for rubbing.`);}}
    const most=Math.max(2,LIMITS.driftShare*(finite(turnDeg)?turnDeg:0));// 2°: the least a pulse's turn says anything (DeckImuDriveCal.LIMITS.floorDeg)
    for(const s of straight){if(!finite(s.dYaw)||Math.abs(s.dYaw)<=most)continue;score-=6;
      reasons.push(`${s.label} turned the robot ${Math.abs(s.dYaw).toFixed(1)}° to the ${s.dYaw>0?'left':'right'}.`);}
    if(turn&&!turn.ok){score-=10;reasons.push('Turn tuning could not make the robot stop inside its tolerance every time. It may slide on this floor, or a wheel drags.');}
    else if(turn&&finite(turn.worst)&&finite(turn.tolerance)&&turn.worst>turn.tolerance){score-=4;reasons.push(`The tuned turns stopped up to ${turn.worst.toFixed(1)}° off, a little more than the ${turn.tolerance}° allowed.`);}
    score=Math.max(0,Math.min(100,Math.round(score)));const grade=score>=85?'good':score>=60?'fair':'poor';
    const still=reasons.length?'This score reflects the responses seen in the chassis tests.':'The chassis tests found no large response differences.';
    return {score,grade,reasons,parts,still};}

  // ---------------------------------------------------------------- 7. compensation
  // motors: motorHealth's motors; speeds: {name: encoder ticks a second, every motor at one power in Drive forward} (optional).
  // kS: how much more power each motor needs to start than the freest one (its least power over the freest one's), so a
  // stiff wheel starts with the rest. balance: each wheel's power times this (1 or less), so the faster wheels slow to the
  // slowest one's speed and the robot drives straight. -> {kS: {name}, balance: {name}}
  function compensation(motors={},speeds=null){const names=Object.keys(motors),b=names.map(n=>motors[n].breakaway).filter(finite),least=b.length?Math.min(...b):NaN,kS={},balance={};
    for(const n of names){const x=motors[n].breakaway;kS[n]=finite(x)&&finite(least)?+Math.max(0,x-least).toFixed(3):0;balance[n]=1;}
    const v=names.map(n=>Math.abs(speeds?.[n])).filter(x=>finite(x)&&x>0);
    if(speeds&&v.length===names.length&&names.length){const lo=Math.min(...v),hi=Math.max(...v);if((hi-lo)/hi>LIMITS.balanceSpread)for(const n of names)balance[n]=+Math.max(LIMITS.balanceLeast,lo/Math.abs(speeds[n])).toFixed(3);}
    return {kS,balance};}
  // Whether compensation changes anything.
  const compensates=c=>!!c&&(Object.values(c.kS||{}).some(x=>x>0)||Object.values(c.balance||{}).some(x=>x!==1));

  // ---------------------------------------------------------------- 6. X and Y
  // trace: [{t seconds, pos: [ticks, one a motor]}] while a move was powered; signs: each motor's direction in it. -> {speed
  // (ticks a second, the mean of the motors' last half), accel (ticks a second², from rest to 63 % of that speed), each: [ticks a second]}
  function motionOf(trace,signs){const T=(trace||[]).filter(x=>finite(x?.t)&&Array.isArray(x.pos));if(T.length<4)return {speed:NaN,accel:NaN,each:[]};
    const n=T[0].pos.length,t0=T[0].t,t1=T.at(-1).t,mid=T.find(x=>x.t>=t0+(t1-t0)/2)||T[Math.floor(T.length/2)],each=[];
    for(let i=0;i<n;i++){const a=mid.pos[i],b=T.at(-1).pos[i];each.push(finite(a)&&finite(b)&&T.at(-1).t>mid.t?(b-a)/(T.at(-1).t-mid.t)*(signs?.[i]<0?-1:1):NaN);}
    const speed=median(each.map(Math.abs));if(!(speed>0))return {speed:NaN,accel:NaN,each};
    // How long the mean wheel took to reach 63 % of that speed.
    const meanAt=k=>{const s=T[k],p=T[k-1];return s.pos.reduce((acc,x,i)=>acc+Math.abs((x-p.pos[i])/(s.t-p.t||1)),0)/n;};
    let reach=NaN;for(let k=1;k<T.length;k++)if(meanAt(k)>=.63*speed){reach=T[k].t-t0;break;}
    return {speed,accel:finite(reach)&&reach>0?.63*speed/reach:NaN,each};}

  // ---------------------------------------------------------------- 5. the turn tuning's record
  // res: DeckChassisTeleop.turnResultOf's shape ({mode, least, tolerance, repeats, rounds, best, problem}) -> the standard
  // profile as Calibrate → Mechanisms → IMU tuning keeps it (ui/sim-chassis-cal.js takeTurnResult), with by.
  function turnProfile(res,{at=new Date().toISOString(),by='General chassis tuning'}={}){const b=res?.best,tol=finite(res?.tolerance)?res.tolerance:2;
    return b?{top:b.power,least:res.least,slowFrom:b.slowFrom,brake:b.brake,done:tol,rate:b.rate,coast:b.coast,worst:b.worst,seconds:b.seconds,repeats:res.repeats,rounds:res.rounds,at,by}
      :{done:tol,rounds:res?.rounds||[],repeats:res?.repeats,none:true,problem:res?.problem||'',at,by};}

  return {PHASES,LIMITS,inOrder,encoderFinding,encoderProblem,imuProblem,axisWatch,quatIn,turnBetween,wheelGrade,pickAxis,facingFor,hubCheck,swapSide,slideNext,SLIDE_FAIL,healthScore,compensation,compensates,motionOf,turnProfile,join};
});
