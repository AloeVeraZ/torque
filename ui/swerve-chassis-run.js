'use strict';
// Calibrate → Robot → Automatic → Chassis tuning on a swerve: the chassis checks in order with one button, stopping only
// where a person must act (pointing the wheels straight, saying which way something turned). It drives the robot through
// Torque Debug's lines (C crservo power, S servo position, M motor power, Q a steering loop held on the hub, X stop all),
// re-sending every C and M power every 100 ms (Torque Debug drops a power after 300 ms), or the simulated pods
// (DeckSwervePairing.simPods) behind a link that speaks the same lines (simLink), so the whole run works offline.
// It writes the records Calibrate → Robot → Manual tuning → Chassis tuning keeps (ui/sim-chassis-cal.js):
//   calibration.chassis.steer {at, zero:{encoder: volts}, straight:{servo: position}}, pods[module] {sense, servoSense,
//   left, right, drive, enc, pid}, moves; and beside them pairing {at, pairs:{module:{encoder, moved, sure, g}}, problems}
//   and swerveRun {at, sim, rows:{id:{state, text}}, lines} (what the last run did, for the list and Results). Both keep the
//   drivetrain they were measured on.
// A swerve of continuous servos with encoders (measured) runs straight, pair, pod order, steering tune and verification, then wheel directions and combined checks. The others:
// Rows: pair (find each module's encoder), straight, directions, tune, wheels, together, results; rowsFor says which apply.
(function(root){
  const req=f=>{try{return typeof require==='function'?require(f):null;}catch{return null;}};
  const K=()=>root.DeckChassisCal||req('./sim-chassis-cal.js'),CF=()=>root.DeckSimConfig||req('./sim-config.js'),HW=()=>root.DeckHardware||req('./sim-hardware.js'),WR=()=>root.DeckWiring||req('./sim-wiring.js');
  const wrap=(x,span)=>{let t=x/span;t-=Math.round(t);return t*span;};
  const SWERVE_FAMILIES=['swerve','diffSwerve'];
  // ---- what the robot has: DeckWiring.swerveFeedback (spec contract 2), or the same read from the wiring until it lands ----
  // A position servo's travel: degrees from position 0 to 1 with the pulses the hub sends (the SDK sends 600–2400 µs and
  // Torque Debug sets no PWM range, so an Axon MAX rated 350° over 500–2500 µs turns 315°). DeckChassisTeleop.positionSteer
  // works it out for the exports; DeckActuators.perUnit is the same sum until it is there.
  function servoTravel(project,steer){try{const T=root.DeckChassisTeleop||req('./sim-chassis-teleop.js'),rows=WR()?.state(project)?.rows||[],got=T?.positionSteer?.(rows,HW())?.find(x=>x.servo===steer.name);if(Number.isFinite(got?.range)&&got.range>0)return got.range;}catch{}
    const A=root.DeckActuators||req('./sim-actuators.js'),model=steer.model||project?.robot?.wiring?.devices?.['robot.'+steer.key]?.model,v=A?.perUnit?.({model});return Number.isFinite(v)&&v>0?v:270;}
  function feedback(project){const f=feedbackOf(project);if(f)for(const m of f.modules)if(m.steer?.kind==='servo'&&!Number.isFinite(m.steer.range))m.steer={...m.steer,range:servoTravel(project,m.steer)};return f;}
  function feedbackOf(project){const W=WR();if(W?.swerveFeedback)return W.swerveFeedback(project);
    const r=project?.robot||{},key=r.drivetrain,C=CF(),H=HW(),f=C.familyOf(key);if(!SWERVE_FAMILIES.includes(f.family))return null;
    let rows=[];try{rows=W.state(project).rows||[];}catch{rows=[];}const row=k=>rows.find(x=>x.key==='robot.'+k);
    const sensors=(r.wiring?.sensors||[]).filter(s=>s.use==='position'&&H.SENSOR_MODELS[s.model]?.family==='analog');
    const enc=k=>{const s=sensors.find(x=>x.for==='robot.'+k);return s?{model:s.model,name:s.name,hub:s.hub,port:s.port,voltage:H.SENSOR_MODELS[s.model]?.voltage||3.3}:null;};
    const modules=C.modulesOf(key).map(m=>{const d=row(m.key),s=m.steer&&row(m.steer),b=m.second&&row(m.second);
      return {key:m.key,name:m.name,drive:{key:m.key,name:d?.name||r.devices?.[m.key]?.name||m.key},...(m.second?{second:{key:m.second,name:b?.name||r.devices?.[m.second]?.name||m.second}}:{}),...(m.steer?{steer:{key:m.steer,name:s?.name||r.devices?.[m.steer]?.name||m.steer,kind:s?.kind||'crservo',...(s?.model?{model:s.model}:{})}}:{}),encoder:enc(f.family==='swerve'?m.steer:m.key)};});
    return {family:f.family,modules,outputEncoder:modules.length>0&&modules.every(m=>!!m.encoder)};}
  const isSwerve=project=>SWERVE_FAMILIES.includes(CF()?.familyOf(project?.robot?.drivetrain).family);
  // A module's words: "the front module".
  const modWords=m=>`the ${String(m.name||m.key).toLowerCase()} module`,cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
  // ---- the rows of a run, in order, each with why it is skipped when it is ----
  const LABELS={verify:'Steering accuracy',order:'Confirm pod positions',pair:'Find each module’s encoder',straight:'Point the wheels straight',directions:'Steering directions',tune:'Tune the steering',wheels:'Wheel directions',together:'Wheels together',speed:'Drive speed and pod balance',results:'Results'};
  // The operator establishes physical forward, pod locations and direction.
  // With continuous servos and absolute encoders the remaining stand checks are automatic.
  const measured=fb=>fb?.family==='swerve'&&fb.modules.length>0&&fb.modules.every(m=>m.steer?.kind==='crservo'&&m.encoder);
  const MEASURED_NEEDS={straight:[],pair:[],order:['straight','pair'],wheels:['verify'],verify:['tune'],tune:['straight','pair','order'],together:['verify','wheels','tune'],speed:['verify','together','tune'],results:[]};
  function rowsFor(fb){if(!fb)return [];const m=fb.modules,diff=fb.family==='diffSwerve',enc=m.some(x=>x.encoder),pos=!diff&&m.some(x=>x.steer?.kind==='servo'),motor=!diff&&m.some(x=>x.steer?.kind==='dcmotor');
    const tuneSkip=diff?'':pos?'Position servos hold their own angle, so there is no steering loop to tune.':motor?'Torque’s steering tuner is built for continuous servos, so it can’t tune a steering motor yet.':!enc?'The steering loop closes on an encoder on each module, and this robot has none.':'';
    if(measured(fb))return ['straight','pair','order','tune','verify','wheels','together','speed','results'].map(id=>({id,label:LABELS[id],needs:MEASURED_NEEDS[id],...(['pair','tune','verify','together','speed'].includes(id)?{auto:true}:{})}));
    const out=[];if(enc)out.push({id:'pair',auto:true});out.push({id:'straight'},{id:'directions'},{id:'tune',auto:true,...(tuneSkip?{skip:tuneSkip}:{})},{id:'wheels'},{id:'together'},{id:'speed',auto:true},{id:'results'});
    // A differential module without an encoder knows how far it has turned only from its tune (ticksPerDeg): Wheels together waits for it.
    const bareDiff=diff&&m.some(x=>!x.encoder);
    return out.map(x=>({...x,label:LABELS[x.id],needs:x.id==='together'&&bareDiff?[...NEEDS.together,'tune']:NEEDS[x.id]}));}
  // Which rows a row needs done first.
  // The steps that hold a module with the hub's steering loop need its sign, which Find each module's encoder measures (withSigns): they
  // wait for it on a robot that has that row, so a loop is never started the wrong way round.
  const NEEDS={straight:[],pair:[],directions:['pair','straight'],tune:['pair','straight','directions'],wheels:['straight'],together:['pair','directions','wheels'],speed:['together','tune'],results:[]};
  // Why a row cannot run now ('' when it can): a row it needs (of those this robot has: ids) has not passed, or no module can
  // be used for it.
  function blocked(id,states,usable,ids=null,needs=NEEDS[id]){const need=(needs||[]).find(n=>(!ids||ids.includes(n))&&!['done','skipped'].includes(states[n]?.state));if(need)return `Finish ${LABELS[need]} first.`;
    if(['straight','directions','tune','together'].includes(id)&&usable&&!usable.length)return 'Torque could not find any module’s encoder, so it cannot steer the modules. Check the encoder cables, then run Find each module’s encoder again.';return '';}
  // The modules a step can use: those whose encoder pairing found (or that need none).
  const usableModules=(fb,pairs)=>fb.modules.filter(m=>!m.encoder||!pairs||pairs[m.key]?.encoder&&!/^ap:/.test(pairs[m.key].encoder));
  // ---- pairing: DeckSwervePairing (ui/swerve-pairing.js, spec contract 4) ----
  const DATE=d=>[d.getMonth()+1,d.getDate(),d.getFullYear()%100].map(n=>String(n).padStart(2,'0')).join('-');
  const pairingApi=()=>root.DeckSwervePairing||req('./swerve-pairing.js');
  // ---- a Torque-Debug-like link over the simulated pods: send / values / latest / running / listen / onEnd ----
  // The pods (DeckSwervePairing.simPods) take M, C, S and X with Torque Debug's 300 ms watchdog. On top of them: Q holds a
  // coaxial module at a reading: with the steering law's numbers (Q … S …) the law itself (DeckChassisCal.steerStep, the
  // reference TorqueDebug.java runs), else a plain proportional loop (the simulation is not the robot, so a plain loop's
  // gains are not used). Each drive motor rolls its wheel and counts (m:<motor>:pos); where opts.reversed
  // says the motor is mounted backward, the wheel rolls the other way (rolled) and the motor still counts its own way.
  // handTurn(key, degrees) is a person turning a module by hand (simulation only).
  function simLink(sim,fb,{tick=20,auto=true,reversed={}}={}){const clock=K().simClock();let t=0,timer=null,alive=true,hand=null;const listeners=new Set(),ends=new Set(),loops=new Map(),drives=new Map(),ticks={};
    const driveOf=name=>fb.modules.find(m=>m.drive?.name===name&&!m.second);
    // A differential module's two motors also count its steering: both the same way, 10 counts a degree here.
    // A Debug frame has a single sensor sample. Repainting the diagram or
    // polling twice between ticks must not change the simulated encoder noise.
    let sample=sim.values();
    const values=()=>{const v={...sample},ang=sim.angles?.()||{};for(const m of fb.modules){const turn=m.second?(ang[m.key]||0)*10:0;v[`m:${m.drive.name}:pos`]=Math.round((ticks[m.key]||0)+turn);if(m.second)v[`m:${m.second.name}:pos`]=Math.round(-(ticks[m.key]||0)+turn);}return v;};
    const step=dt=>{t+=dt*1000;clock.tick(dt*1000);const v=sample;
      for(const [n,l] of loops){const now=v['a:'+l.sensor];if(!Number.isFinite(now))continue;if(l.law){sim.send(`C\t${n}\t${K().steerStep(l.state,wrap(l.target-now,l.span),now,dt,l.law).toFixed(3)}`);continue;}
        const deg=wrap(l.target-now,l.span)/l.span*360;
        if(l.simple){sim.send(`C\t${n}\t${l.kP*deg*l.span/360+(Math.abs(deg)>l.tolDeg?l.kS*Math.sign(deg):0)}`);continue;}
        sim.send(`C\t${n}\t${Math.abs(deg)<=l.tolDeg?0:Math.max(-.5,Math.min(.5,l.g*(deg/60+Math.sign(deg)*.1))).toFixed(3)}`);}
      if(hand){const m=fb.modules.find(x=>x.key===hand.key),a=sim.angles?.()?.[hand.key],err=hand.target-a;if(!m||!Number.isFinite(a)||Math.abs(err)<.5||t>hand.until){for(const x of [m?.drive,m?.second,m?.steer].filter(Boolean))sim.send(`${x===m.steer&&m.steer.kind!=='dcmotor'?'C':'M'}\t${x.name}\t0`);const done=hand.done;hand=null;done();}
        else{const p=(Math.sign(err)*Math.max(.12,Math.min(.6,Math.abs(err)*.02))).toFixed(3);if(m.second){sim.send(`M\t${m.drive.name}\t${p}`);sim.send(`M\t${m.second.name}\t${p}`);}else if(m.steer)sim.send(`${m.steer.kind==='dcmotor'?'M':'C'}\t${m.steer.name}\t${p}`);}}
      for(const m of fb.modules){const d=drives.get(m.drive.name);let p=d&&t-d.at<=300?d.v:0;if(m.second){const b=drives.get(m.second.name),q=b&&t-b.at<=300?b.v:0;p=(p-q)/2;}ticks[m.key]=(ticks[m.key]||0)+p*dt*2800;}
      sim.step(dt);sample=sim.values();const vals=values();for(const fn of listeners)try{fn({t},vals);}catch{}};
    const api={send(line){if(!alive)return Promise.resolve(false);const f=String(line).split('\t');
        if(f[0]==='X'){loops.clear();drives.clear();sim.send('X');if(hand){const done=hand.done;hand=null;done();}}
        else if(f[0]==='Q'){const m=fb.modules.find(x=>x.steer?.name===f[1]),span=+f[12]||m?.encoder?.voltage||3.3,n=i=>+f[i];
          const law=f[14]==='S'?{kP:n(5),leadP:n(15),leadN:n(16),cP:n(17),cN:n(18),vP:n(19),vN:n(20),slope:n(21),vmax:n(22),zone:n(23),rP:n(24),rN:n(25),still:n(26),lag:n(27),ease:n(28),tol:n(11),wrap:span}:null;
          loops.set(f[1],{sensor:f[2].replace(/^ana:/,''),target:+f[4],simple:n(7)===0&&!!n(9),kP:n(5),kS:n(9),g:Math.sign(+f[5])||1,span,tolDeg:Math.max(1.5,(+f[11]||0)/span*360),...(law?{law,state:K().steerState()}:{})});}
        else{if(f[0]==='C'||f[0]==='M')loops.delete(f[1]);if(f[0]==='M')drives.set(f[1],{v:+f[2],at:t});sim.send(line);}
        return Promise.resolve(true);},
      values,latest:()=>({values:values()}),running:()=>alive,listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},onEnd(fn){ends.add(fn);return ()=>ends.delete(fn);},
      angles:()=>sim.angles?.()||null,rolled:()=>Object.fromEntries(Object.entries(ticks).map(([k,x])=>[k,reversed[k]?-x:x])),step,
      handTurn:(key,deg)=>new Promise(done=>{const a=sim.angles?.()?.[key];if(!Number.isFinite(a))return done();hand={key,target:a+deg,until:t+8000,done};}),
      clock,end(){alive=false;clearInterval(timer);clock.end();sim.stop?.();for(const fn of ends)try{fn();}catch{}}};
    if(auto)timer=setInterval(()=>step(tick/1000),tick);return api;}
  // ---- a differential module's steering (spec contract 9) ----
  // Motor powers for a steering share s (left +, |s| ≤ maxPower) and a drive share d (forward +): drive motor
  // diffSteer·s + diffDrive·d, second motor diffSteer·s − diffDrive·d, both scaled down together so neither exceeds 1.
  // x: the module's record (pods[key]: diffSteer, diffDrive).
  function diffPowers(x,s,d=0){const ds=x?.diffSteer===-1?-1:1,dd=x?.diffDrive===-1?-1:1,a=ds*s+dd*d,b=ds*s-dd*d,k=Math.max(1,Math.abs(a),Math.abs(b));return [a/k,b/k];}
  // The module's common count: what both motors count together, which follows its steering.
  const commonOf=(m,v)=>((v?.[`m:${m.drive.name}:pos`]??NaN)+(v?.[`m:${m.second?.name}:pos`]??NaN))/2;
  // ticksPerDeg and tickSign from pulses of common power, each [{deg: how far it turned (left +), ticks: how far the common
  // count went}]: the count per degree (a pulse that turned it less than minDeg says nothing), and +1 when the count rises
  // as it turns left. null when the pulses do not agree on a way round, or there are fewer than two.
  function diffTicks(pulses,minDeg=3){const ok=(pulses||[]).filter(p=>Number.isFinite(p.deg)&&Number.isFinite(p.ticks)&&Math.abs(p.deg)>=minDeg&&Math.abs(p.ticks)>0);if(ok.length<2)return null;
    const sign=Math.sign(ok[0].ticks*ok[0].deg);if(!ok.every(p=>Math.sign(p.ticks*p.deg)===sign))return null;const per=ok.map(p=>Math.abs(p.ticks/p.deg)),mean=per.reduce((a,b)=>a+b,0)/per.length;
    return {ticksPerDeg:+mean.toFixed(3),tickSign:sign,spread:+(Math.max(...per)/Math.min(...per)).toFixed(2)};}
  // A full turn by hand: the common count before and after. null when it hardly moved.
  function handTicks(before,after,minTicks=50){const d=after-before;return Number.isFinite(d)&&Math.abs(d)>=minTicks?{ticksPerDeg:+(Math.abs(d)/360).toFixed(3),tickSign:Math.sign(d)}:null;}
  // The module's angle (degrees, left +) from its common count, without an encoder: from the count at straight.
  const diffAngle=(common,atStraight,t)=>t?.tickSign*(common-atStraight)/t?.ticksPerDeg;
  // The steering share Torque's own loop asks for at an angle error (degrees, + to the left): proportional with the least
  // power that turns it from rest added, nothing within the tolerance, never more than maxPower.
  function diffShare(err,g){if(!Number.isFinite(err)||Math.abs(err)<=g.tolDeg)return 0;const p=g.kP*err+Math.sign(err)*g.kS;return Math.max(-g.maxPower,Math.min(g.maxPower,p));}
  // The power (the same on both motors) that turns a differential module back toward where it was, left: what is still to
  // go (its encoder's reading, or without one its common count). With an encoder the reading went the way moved did when
  // the module was sent power of sign way (turnLeft's: its diffSteer then, which the answer may since have flipped); without
  // one, a motor's count follows its own power.
  function backPower(left,{encoder=false,moved=1,way=1}={},power=.15){const s=Math.sign(left)*(encoder?(Math.sign(moved)||1)*(way===-1?-1:1):1);return s?+(power*s).toFixed(3):0;}
  // Gentle numbers for a module that has not been tuned yet: a fifth of power at most.
  const DIFF_GENTLE={kP:.004,kS:.08,maxPower:.2,tolDeg:3},DIFF_MAX=.3;
  // How a set of moves went with one set of gains (stats: DeckChassisCal.stepStats of each move's error trace, degrees),
  // and what to try next: 'ok' (every move settled without swinging far past), 'bounce' (crossed or swung past: less
  // proportional), 'slow' (settled, but slowly: more), 'stall' (stopped short outside the tolerance: more of the power that
  // starts it). -> {verdict, next (gains, or null when this set is good)}
  function diffVerdict(stats,g){const list=(stats||[]).filter(Boolean);if(!list.length)return {verdict:'stall',next:{...g,kS:+Math.min(.25,g.kS+.02).toFixed(3)}};
    const bounce=list.some(x=>x.crossings>2||x.overshoot>Math.max(6,3*g.tolDeg)),late=list.some(x=>x.settle===null),slow=list.some(x=>x.settle!==null&&x.settle>1.5);
    if(bounce)return {verdict:'bounce',next:{...g,kP:+(g.kP*.6).toFixed(5)}};
    if(late)return list.some(x=>x.settle===null&&x.crossings===0)?{verdict:'stall',next:{...g,kS:+Math.min(.25,g.kS+.02).toFixed(3),kP:+(g.kP*1.2).toFixed(5)}}:{verdict:'slow',next:{...g,kP:+(g.kP*1.3).toFixed(5)}};
    if(slow)return {verdict:'slow',next:{...g,kP:+(g.kP*1.3).toFixed(5)}};
    return {verdict:'ok',next:null};}
  // ---- what a step needs from the readings ----
  // A module's steering angle (degrees, left +) from its encoder, zero and sense.
  const angleOf=(volts,zero,span,sense=1)=>K().steerAngle(volts,zero,span,sense);
  // What a pairing run measured, with which way positive power moved each module's encoder (g): +1 rising.
  function withSigns(result,pulses,samples,modules){const out={};for(const [k,v] of Object.entries(result?.pairs||{})){const m=modules.find(x=>x.key===k),span=modules.find(x=>x.encoder?.name===v.encoder)?.encoder?.voltage||m?.encoder?.voltage||3.3;let g=null,most=pairingApi().MOVE_DEG/360*span;
      // From the pulse that moved it the most: a servo can sleep through its first one, whose reading is then only noise.
      const key=v.encoder&&(/^ap:/.test(v.encoder)?v.encoder:'a:'+v.encoder);if(key)pulses.forEach((p,i)=>{const s=samples[i];if(p.module!==k||!s)return;const r=s.reach?.[key],d=Number.isFinite(r)?r:wrap(s.after?.[key]-s.before?.[key],span);
        if(Math.abs(d)>=most){most=Math.abs(d);g=Math.sign(d)*Math.sign(p.actuators[0]?.value||1);}});
      out[k]={encoder:v.encoder??null,moved:v.moved,sure:!!v.sure,...(g?{g}:{})};}return out;}
  // The configuration problems the end pop-up lists, in plain sentences: what pairing found, and every name Setup gives the
  // chassis that the robot's configuration does not have.
  function configProblems(fb,pairing,readout){const out=[];for(const p of pairing?.problems||[])out.push({kind:p.kind,text:p.text,expected:p.expected});
    if(Array.isArray(readout)&&readout.length){const has=n=>readout.some(d=>d.name===n);
      for(const m of fb.modules){for(const [part,d] of [['drive motor',m.drive],['second motor',m.second],['steering servo',m.steer]])if(d?.name&&!has(d.name))out.push({kind:'name',text:`Setup calls ${modWords(m)}’s ${part==='steering servo'&&m.steer?.kind==='dcmotor'?'steering motor':part} ${d.name}, but the robot’s configuration has nothing by that name.`});
        const e=m.encoder?.name;if(e&&!has(e)&&!(pairing?.problems||[]).some(p=>p.expected===e))out.push({kind:'name',text:`Setup calls ${modWords(m)}’s encoder ${e}, but the robot’s configuration has nothing by that name.`});}}
    return out;}
  // The Results in plain sentences.
  function resultLines(fb,rec,states,{sim=false}={}){const lines=[],pods=rec?.pods||{},pr=rec?.pairing?.pairs||{};
    if(sim)lines.push('This was the simulated robot. Nothing here is saved as the real robot’s.');
    if(states.pair?.state==='done'||rec?.pairing){const found=fb.modules.filter(m=>pr[m.key]?.encoder);if(found.length)lines.push(`Each module’s encoder: ${found.map(m=>`${m.name} ${pr[m.key].encoder}`).join(', ')}.`);const lost=fb.modules.filter(m=>m.encoder&&pr[m.key]&&!pr[m.key].encoder);if(lost.length)lines.push(`No encoder moved with ${lost.map(m=>m.name.toLowerCase()).join(', ')}.`);}
    const z=rec?.steer?.zero||{},st=rec?.steer?.straight||{};if(Object.keys(z).length||Object.keys(st).length)lines.push(`Straight ahead is set for ${fb.modules.filter(m=>Number.isFinite(z[pr[m.key]?.encoder||m.encoder?.name])||Number.isFinite(st[m.steer?.name])).length} of ${fb.modules.length} modules.`);
    if(states.straight?.session)lines.push('The straight reference is kept only until the robot is turned off: point the wheels straight each time it is turned on.');
    const flipped=fb.modules.filter(m=>m.second?pods[m.key]?.diffSteer<0:(pods[m.key]?.sense??pods[m.key]?.servoSense??1)<0);if((measured(fb)?states.wheels:states.directions)?.state==='done')lines.push(flipped.length?`Steering was the other way round on ${flipped.map(m=>m.name.toLowerCase()).join(', ')}, and Torque corrected it.`:'Every module turns left when it is told to.');
    const tuned=fb.modules.filter(m=>pods[m.key]?.pid?.v&&!m.second),simTuned=tuned.some(m=>pods[m.key].pid.sim);if(tuned.length)lines.push(`Steering tuned${simTuned?' on the simulated robot':''} on ${tuned.map(m=>`${m.name.toLowerCase()} (a quarter turn in ${Number.isFinite(pods[m.key].pid.settle)?(+pods[m.key].pid.settle).toFixed(2):'—'} s)`).join(', ')}.`);
    for(const m of tuned){
      const pid=pods[m.key].pid;
      if([pid.cP,pid.cN,pid.vmaxDeg].every(Number.isFinite))
        lines.push(m.name+' · Slow steering power '+Math.round(pid.cP*100)+'% / '+Math.round(pid.cN*100)+'% in opposite directions · peak '+Math.round(pid.vmaxDeg)+'°/s.');
    }
    const diffTuned=fb.modules.filter(m=>m.second&&pods[m.key]?.diffTune);if(diffTuned.length)lines.push(`Steering tuned${diffTuned.some(m=>pods[m.key].diffTune.sim)?' on the simulated robot':''} on ${diffTuned.map(m=>`${m.name.toLowerCase()} (${(+pods[m.key].diffTune.ticksPerDeg).toFixed(1)} motor counts a degree${m.encoder?'':', measured by a full turn by hand'})`).join(', ')}.`);
    const rev=fb.modules.filter(m=>pods[m.key]?.flippedDrive);if(states.wheels?.state==='done')lines.push(rev.length?`The drive motor was reversed on ${rev.map(m=>m.name.toLowerCase()).join(', ')}, so every wheel rolls forward now.`:'Every wheel rolls forward on forward power.');
    if(states.together?.state==='done')lines.push('All the wheels drive together forward, backward and to each side.');
    if(states.speed?.state==='done'&&states.speed.balance)lines.push('Drive power by pod · '+fb.modules.map(m=>m.name+' '+Math.round(100*states.speed.balance[m.key])+'%').join(', ')+'.');
    for(const id of ['forward','left'])for(const pair of Array.isArray(states[id]?.readings)?states[id].readings:[]){
      if(!Number.isFinite(pair?.power)||pair.legs?.length!==2||!Array.isArray(pair.legs)||!pair.legs.every(l=>Number.isFinite(l?.measured)&&Number.isFinite(l.error)&&(!l.external||Number.isFinite(l.estimate?.[id]))))continue;
      const legs=pair.legs.map(l=>`${l.measured.toFixed(1)} in (${l.error>0?'+':''}${l.error.toFixed(1)} in)${l.external?' vs '+Math.abs(l.estimate[id]).toFixed(1)+' in from the drive encoders':''}`);
      lines.push(`${id==='forward'?'Straight':'Sideways'} at ${Math.round(pair.power*100)}% · ${legs.join(' out, ')} back.`);
    }
    for(const a of Array.isArray(states.turn?.angles)?states.turn.angles:[]){
      if(Number.isFinite(a?.deg)&&Number.isFinite(a.power)&&a.headings?.length===2&&Array.isArray(a.headings)&&a.headings.every(Number.isFinite))
        lines.push(a.deg+'° at '+Math.round(100*a.power)+'% · '+a.headings.map(x=>x.toFixed(1)+'°').join(' and ')+(a.pass?' · passed.':' · missed.'));
    }
    for(const id of ['forward','left','turn']){
      const row=states[id],pair=Array.isArray(row?.readings)&&row.readings.find(x=>x?.pass&&x.power===row.kept);
      if(pair&&Number.isFinite(pair.rate))lines.push(({forward:'Forward',left:'Sideways',turn:'45° turns'})[id]+' · '+pair.rate.toFixed(1)+(id==='turn'?'°/s':' in/s')+' at '+Math.round(pair.power*100)+'% in Simulate.');
    }
    return lines;}
  // Pairing on the robot (or the simulated pods): each pulse of plan() in turn, its C and M powers sent again every 100 ms
  // while it lasts, every analog input watched (before, after, the most and least it read) and the hub's own port readings
  // kept beside them; then analyze(). null when stopped. -> {result, pairs (withSigns), pulses, samples}
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  // The hub's own analog port readings (frames' b[].a, about once a second) as ap:<hub address>:<port>, beside a:<name>.
  const withPorts=(v,latest)=>{const out={...(v||{})};for(const h of latest?.frame?.b||latest?.b||[])(h.a||[]).forEach((x,i)=>{const k=`ap:${h.h}:${i}`;if(Number.isFinite(x)&&!(k in out))out[k]=x;});return out;};
  // A continuous servo ignores its power for about 0.7 s after its signal starts (measured on a real swerve), so each is woken
  // with AWAKE, a power too small to turn it, and kept on it between pulses.
  const AWAKE=.01,WAKE_MS=1100;
  const ROLL_IN=8;
  async function measurePairing(link,modules,P,o={}){const quick=await pairOnce(link,modules,P,{...o,rawPorts:false});
    // A module nothing moved with is tried once more, slower, with the hub's own ports read too (about once a second).
    if(!quick||!o.rawPorts&&!o.retry||modules.every(m=>!m.encoder||quick.pairs[m.key]?.encoder))return quick;return pairOnce(link,modules,P,o);}
  async function pairOnce(link,modules,P,{stopped=()=>false,say=()=>{},sleep=pause,config=null,rawPorts=false}={}){const mods=modules.filter(m=>m.encoder),pulses=P.plan(mods,{rawPorts}),samples=[],spans={},servos=mods.filter(m=>m.steer?.kind==='crservo').map(m=>m.steer.name);
    const rest=async(ms,skip=[])=>{for(let left=ms;left>0&&!stopped();left-=80){for(const n of servos)if(!skip.includes(n))link.send(`C\t${n}\t${AWAKE}`);await sleep(Math.min(80,left));}};
    for(const m of mods)spans['a:'+m.encoder.name]=m.encoder.voltage||3.3;const outs=pulses.filter(p=>p.phase!=='back').length;let n=0;
    if(servos.length)await rest(WAKE_MS);
    for(const pl of pulses){if(stopped())return null;if(pl.phase!=='back')say(++n,outs,modules.find(x=>x.key===pl.module)||{key:pl.module});
      const smp=P.sampler(spans),read=()=>smp.add(withPorts(link.values(),link.latest?.()));read();const off=link.listen?.(()=>read());
      const cmd=a=>a.kind==='servo'?'S':a.kind==='crservo'?'C':'M',on=pl.actuators.map(a=>`${cmd(a)}\t${a.name}\t${a.value}`),zero=pl.actuators.filter(a=>a.kind==='dcmotor').map(a=>`M\t${a.name}\t0`),mine=pl.actuators.map(a=>a.name);
      // Sent again a little inside resendMs, so a late timer never lets Torque Debug's 300 ms watchdog come near.
      if(pl.resendMs>0){const every=Math.max(20,pl.resendMs*.8);for(let k=0;k<Math.ceil(pl.seconds*1000/every)&&!stopped();k++){for(const l of on)link.send(l);for(const s of servos)if(!mine.includes(s))link.send(`C\t${s}\t${AWAKE}`);await sleep(every);}}
      else{for(const l of on)link.send(l);await sleep(pl.seconds*1000);}
      for(const l of zero)link.send(l);if(servos.length)await rest(pl.settle*1000);else await sleep(pl.settle*1000);read();off?.();samples.push(smp.result());}
    link.send('X');if(stopped())return null;const result=P.analyze(mods,pulses,samples,{config,spans});return {result,pairs:withSigns(result,pulses,samples,mods),pulses,samples};}
  // The least power that turns each differential module one way: pulse(still, power) drives the ones not yet turned and answers
  // those that did. At the most power one still stuck is tried once more (walkPowers). -> the modules that never turned.
  async function diffStarts(mods,pulse,stopped){const starts=[];for(let u=.04;u<=DIFF_MAX+1e-9;u+=.02)starts.push(+u.toFixed(3));let left=mods.slice();
    await (root.DeckChassisTeleop||req('./sim-chassis-teleop.js')).walkPowers(starts,async u=>{if(stopped())return;const went=await pulse(left,u);left=left.filter(m=>!went.includes(m));return !left.length||(u===starts.at(-1)?false:null);},{enough:0});
    return left;}
  // The straight reading of each encoder from half a second of readings: {zero: {name: volts}, dead: [name], moving: [name]}. A
  // port with no signal reads 0 to 0.001 V, which is never taken as straight.
  function straightZeros(encoders,frames){const zero={},dead=[],moving=[];for(const e of encoders){const span=e.voltage||3.3,xs=frames.map(f=>f?.['a:'+e.name]).filter(Number.isFinite);
      if(!xs.length||Math.max(...xs)<.003){dead.push(e.name);continue;}const d=xs.map(x=>wrap(x-xs[0],span));if((Math.max(...d)-Math.min(...d))/span*360>4){moving.push(e.name);continue;}
      const v=xs[0]+d.reduce((t,x)=>t+x,0)/d.length;zero[e.name]=+(((v%span)+span)%span).toFixed(4);}return {zero,dead,moving};}
  // Use the actual analog channel identified by the servo pulse, including
  // when the configuration name differs from the starter's generated name.
  function steeringInputs(mods,pairs){
    return mods.map(m=>({...m.encoder,name:pairs?.[m.key]?.encoder||m.encoder.name}));
  }
  const api={measured,steeringInputs,straightZeros,diffStarts,diffPowers,backPower,commonOf,diffTicks,handTicks,diffAngle,diffShare,diffVerdict,DIFF_GENTLE,DIFF_MAX,servoTravel,measurePairing,feedback,isSwerve,rowsFor,blocked,usableModules,NEEDS,LABELS,configProblems,resultLines,withSigns,simLink,pairingApi,DATE,angleOf};
  if(typeof module==='object'&&module.exports){module.exports=api;return;}

  // ================= the pane =================
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const MARK={done:['✓','passed'],stopped:['–','canceled'],failed:['✗','failed'],skipped:['–','skipped'],blocked:['–','blocked'],now:[null,'running']};
  // host: {project() (the calibration's target: the simulated robot's own in simulation), realProject(), sim(),
  //   target() (the robot open and its connection: another value once either changes), debug() (the
  //   robot's Torque Debug: send, values, listen, running), readout(), config() ({name, xml, names}), save(), setWheel(key,
  //   {reversed, enc}), setSteerZero(zero), tune(keys, names) (Promise of {key: {ok, text}}), stopTune(), putConfig({name, xml,
  //   renames}) (Promise of {ok, text}), needDebug(on), openManual(), hasManual() (false: the per-step page has no steps for this robot)}
  function create({box,preview,dialog,host}){
    // simStraight: the simulated pods' angles when Set straight was pressed (the person turning them straight, in simulation).
    // owed: a run that ended behind another page, with its end pop-up still to show.
    let leaving=false,run=null,asking=null,said='',saidBad=false,sim=null,simLinkNow=null,popup=null,shown=false,liveTimer=0,simStraight=null,owed=null;
    const P=()=>pairingApi(),C=()=>CF(),proj=()=>host.project(),real=()=>host.realProject?.()||proj(),fb=()=>feedback(real());
    // Setup replaces its project when it changes, so a run on a robot writes to the one open now, as long as it is still the same robot's (ours).
    const ours=r=>(r.sim||real().setupId===r.setupId)&&drivetrain()===r.drivetrain,rec=()=>{const p=!run?proj():run.sim?run.project:real(),c=p.calibration||(p.calibration={});return c.chassis||(c.chassis={});},podRec=k=>{const r=rec();r.pods??={};return r.pods[k]??={};};
    // What a run found counts only for the drivetrain it was found on; an older record that does not say counts.
    const drivetrain=()=>(host.realProject?.()||proj()).robot?.drivetrain,fits=r=>r&&(!r.drivetrain||r.drivetrain===drivetrain())?r:null;
    const kept=()=>fits(rec().swerveRun),states=()=>run?.states||kept()?.rows||{};
    const pairing=()=>fits(rec().pairing),pairs=()=>pairing()?.pairs||null;
    // The link the run drives: the robot's Torque Debug, or the simulated pods when no robot is connected.
    // The simulated robot is wired as Setup says unless a test asks otherwise (__torqueSwerveSim: simPods' options, reversed).
    let simKey='';const link=()=>{if(!host.sim())return host.debug();const f=fb();if(!f)return simLinkNow;const o=root.__torqueSwerveSim||{},back={...Object.fromEntries(f.modules.map(m=>[m.key,!m.second&&!!real().robot.devices?.[m.key]?.reversed])),...o.reversed},key=JSON.stringify([f.modules,o,back]);if(simLinkNow&&key!==simKey&&!run){simLinkNow.end();simLinkNow=null;simStraight=null;}if(!simLinkNow){simKey=key;sim=P().simPods(f.modules,{sense:Object.fromEntries(f.modules.map(m=>[m.key,1])),wake:.7,...o});simLinkNow=simLink(sim,f,{reversed:back});}return simLinkNow;};
    // Every wait and time limit of a run: the simulated robot's own clock in simulation, the page's on a robot.
    const clock=()=>run?.sim?simLinkNow?.clock:null,timeNow=()=>clock()?.now()??performance.now(),sleep=ms=>clock()?.wait(ms)??pause(ms);
    const send=line=>link()?.send?.(line);
    const encName=m=>pairs()?.[m.key]?.encoder||m.encoder?.name||null;
    const spanOf=m=>m.encoder?.voltage||3.3;
    const reversed=m=>{const x=rec().pods?.[m.key];if(host.sim()&&typeof x?.simReversed==='boolean')return x.simReversed;return !!(host.realProject?.()||proj()).robot?.devices?.[m.key]?.reversed;};
    const servoRange=m=>m.steer?.range||servoTravel(host.realProject?.()||proj(),m.steer||{});
    const say=t=>{said=t;saidBad=false;const el=box.querySelector('[data-swr-status]');if(el)el.textContent=t;};
    // A run ends when Stop is pressed, and on a robot when its readings stop (the hub's watchdog has stopped its outputs).
    // A robot plugged in or unplugged mid-run (simulation and the real robot swap), or another one opened, ends it too, so no answer lands on the other one.
    const stopped=()=>{if(!run||run.stop)return true;
      if(!run.sim&&(leaving||document.visibilityState==='hidden')){stop();return true;}
      const lost=host.sim()!==run.sim?'swap':host.target?.()!==run.target||!ours(run)?'robot':!host.sim()&&!host.debug()?.running?.();if(lost){run.stop=true;run.lost=lost;send('X');host.stopTune?.();if(asking){const a=asking;asking=null;a.res(null);}return true;}
      // A motor the hub cut ends the step it happened in (start() says which), so its motion is never measured or asked about. M 0 lets the motor run again.
      if(!run.cut&&(run.cut=host.sim()?'':host.debug().cutSince?.(run.from,motorNames())||'')){send('X');host.stopTune?.();for(const n of motorNames())send(`M\t${n}\t0`);if(asking){const a=asking;asking=null;a.res(null);}}return !!run.cut;};
    const stopWords=r=>r.lost==='robot'?'The robot changed or reconnected during the run, so Torque stopped it. Press Run stand checks again.':r.lost==='swap'?(r.sim?'A robot was connected during the simulated run, so Torque stopped it. Press Run stand checks again.':'The robot was disconnected during the run, so Torque stopped.'):r.lost?'The robot stopped sending readings, so Torque stopped.':'Stopped.';
    const motorNames=()=>(fb()?.modules||[]).flatMap(m=>[m.drive?.name,m.second?.name,m.steer?.kind==='dcmotor'?m.steer.name:null]).filter(Boolean);
    // Re-sends a power every 100 ms for ms milliseconds (Torque Debug lets a power go after 300 ms), then 0.
    async function pulse(lines,ms,off){const t0=timeNow();while(!stopped()&&timeNow()-t0<ms){for(const l of lines)send(l);await sleep(80);}for(const l of off)send(l);}
    // The drive motors' readings after a roll. They can come late, so this waits up to a second until ok(readings), for every
    // module, and until the counts rest: the next roll starts from them.
    async function rolled(mods,ok){const read=()=>link().values()||{},pos=(m,v)=>v[`m:${m.drive.name}:pos`];let v=read(),was;
      for(const t0=timeNow();!stopped()&&timeNow()-t0<1000;){was=v;await sleep(100);v=read();if(mods.every(m=>ok(m,v)&&Math.abs(pos(m,v)-pos(m,was))<3))break;}
      return v;}
    const counted=v0=>(m,v)=>Math.abs(v[`m:${m.drive.name}:pos`]-v0[`m:${m.drive.name}:pos`])>5;
    // How long a roll at `power` lasts: at most ms, and no longer than it takes the robot, flat out at Setup's wheel speed, to go
    // ROLL_IN inches, so the tuning fits in a small room.
    const rollMs=(power,ms)=>{const r=(host.realProject?.()||proj()).robot||{},full=(r.driveRpm||312)*Math.PI*(r.wheelDiameterMm||104)/25.4/60;return Math.round(Math.min(ms,Math.max(250,ROLL_IN/(full*power)*1000)));};
    const undo=lines=>lines.map(l=>{const f=l.split('\t');f[2]=(-f[2]).toFixed(2);return f.join('\t');});
    // Holds a coaxial module at an angle from straight with Torque Debug's loop (DeckChassisCal.steerLoop), or a position servo there.
    function hold(m,deg){const x=rec().pods?.[m.key]||{};
      if(m.steer?.kind==='servo'){const s=rec().steer?.straight?.[m.steer.name]??.5,pos=Math.max(0,Math.min(1,s+(x.servoSense||1)*deg/servoRange(m)));send(`S\t${m.steer.name}\t${pos.toFixed(4)}`);return true;}
      const n=encName(m),z=rec().steer?.zero?.[n];if(!m.steer||!n||!Number.isFinite(z))return false;const span=spanOf(m),target=K().steerTarget(z,deg,span,x.sense||1),g=x.pid?.g??pairs()?.[m.key]?.g??1;
      const pid=x.pid?.v===6&&x.pid.leadP>0?x.pid:undefined;send(K().steerLoop({servo:m.steer.name,name:n},target,g,span,pid,2));return true;}
    const angleNow=(m,v)=>{const n=encName(m),z=rec().steer?.zero?.[n];return n&&Number.isFinite(v['a:'+n])&&Number.isFinite(z)?angleOf(v['a:'+n],z,spanOf(m),rec().pods?.[m.key]?.sense||1):NaN;};
    // Waits until every held module is near its angle, or ms passes.
    async function settle(mods,deg,ms=2500){const t0=timeNow();while(!stopped()&&timeNow()-t0<ms){const v=link().values()||{};if(mods.every(m=>m.steer?.kind==='servo'||!m.encoder||Math.abs(wrapDeg(angleNow(m,v)-deg))<6))break;await sleep(80);}await sleep(250);}
    const wrapDeg=d=>wrap(d,360);
    // The student's answer to the question on screen.
    function ask(q){return new Promise(res=>{asking={...q,res};paint();}).then(a=>stopped()?null:a);}
    function answer(v){const a=asking;asking=null;a?.res(v);paint();}
    // ---- the steps ----
    async function stepPair(f){const mods=f.modules.filter(m=>m.encoder),got=await measurePairing(link(),f.modules,P(),{stopped,sleep,config:host.config?.()?.xml||null,rawPorts:!host.sim(),say:(i,n,m)=>say(`Turning ${modWords(m)} a little to see which encoder moves (${i} of ${n})…`)});
      if(!got)return {state:'stopped'};const res=got.result,r=rec();run.problems=res.problems;r.pairing={at:new Date().toISOString(),drivetrain:run.drivetrain,pairs:got.pairs,problems:res.problems||[]};
      // A tune made while the servo moved its encoder the other way would steer the module away from its angle now.
      for(const [k,p] of Object.entries(got.pairs)){const x=r.pods?.[k];if(p.g&&x?.pid?.g&&x.pid.g!==p.g){delete x.pid;delete run.states.tune;}}save();
      const lost=mods.filter(m=>!r.pairing.pairs[m.key]?.encoder),bad=res.problems?.length||0;
      return {state:lost.length===mods.length?'failed':'done',text:lost.length?`No encoder moved with ${lost.map(m=>m.name.toLowerCase()).join(', ')}. The steps that steer ${lost.length>1?'those modules':'that module'} leave it out.`:bad?`Found every module’s encoder. ${bad} configuration problem${bad>1?'s':''} kept for the end.`:'Found every module’s encoder, as the configuration names them.'};}
    const namesOf=ms=>ms.map(m=>m.name.toLowerCase()).join(', '),wakeAll=mods=>{for(const m of mods)if(m.steer?.kind==='crservo')send(`C\t${m.steer.name}\t0`);};
    async function stepStraightMeasured(f){const encs=steeringInputs(f.modules,pairs());// X lets the encoders' power go; a zero power brings it back and turns nothing
      send('X');wakeAll(f.modules);const a=await ask({id:'straight',kind:'straight',servos:[],once:true});if(a===null)return {state:'stopped'};
      wakeAll(f.modules);say('Reading where straight is…');
      const frames=[];
      // Keep servo power available while waiting for the analog readings to settle.
      for(let i=0;i<24&&!stopped();i++){
        if(i%2===0)wakeAll(f.modules);
        await sleep(80);
        if(i>=12&&!stopped())frames.push({...(link().values()||{})});
      }if(stopped())return {state:'stopped'};
      const got=straightZeros(encs,frames);if(got.moving.length)return {state:'failed',text:`${got.moving.join(', ')} was still moving. Let go of the wheels, then run this again.`};
      if(!Object.keys(got.zero).length)return {state:'failed',text:'No usable steering voltage. Check servo power, the fourth wire on each analog input and the input names in Setup → Configure.'};
      if(host.sim())simStraight=simLinkNow?.angles?.()||null;const r=rec(),old=r.steer?.zero||{},zero={...old,...got.zero};for(const n of got.dead)delete zero[n];r.steer={...r.steer,at:new Date().toISOString(),zero};
      for(const m of f.modules){const x=podRec(m.key);delete x.left;delete x.right;}r.moves={};if(!host.sim())host.setSteerZero?.(zero);save();
      return {state:'done',text:got.dead.length?`Straight ahead is set, but ${got.dead.join(', ')} had no usable voltage. Check servo power and the analog input names in Setup → Configure.`:`Straight ahead is set for ${encs.length} modules.`};}
    // The modules a measured step can hold at an angle, and the ones it has to leave out.
    const readyOf=f=>{const z=rec().steer?.zero||{},on=usableModules(f,pairs()).filter(m=>Number.isFinite(z[encName(m)]));return {on,off:f.modules.filter(m=>!on.includes(m))};};
    const leftOut=off=>off.every(m=>pairs()?.[m.key]?.encoder)
      ?`Torque found the encoders for ${namesOf(off)} but needs their straight-ahead readings. Run Point the wheels straight again.`
      :`Torque cannot steer ${namesOf(off)} yet. Check the servo power and analog assignments, then run Find each module’s encoder.`;
    // Confirm physical location before tuning. The Hub closes the loop locally.
    // At this stage a clear sweep and return matter more than final accuracy.
    const degrees=d=>Number.isFinite(d)?d.toFixed(1)+'°':'—';
    async function stepOrder(f){
      const {on,off}=readyOf(f);
      if(off.length)return {state:'failed',text:leftOut(off)};
      const wiring=hardware(),io=link(),angles={};
      for(const m of on){
        if(stopped())return {state:'stopped'};
        const n=encName(m),g=pairs()?.[m.key]?.g,span=spanOf(m),zero=rec().steer.zero[n];
        const failed=text=>({state:'failed',text:m.name+' · '+m.steer.name+' / '+n+' · '+text});
        if(Math.abs(g)!==1)return failed('The steering direction is unknown. Run Find each module’s encoder again.');
        run.ordered=m.key;
        const view=run.sweep={angles,expected:null,readings:[],name:m.name};
        let stamp,last=-Infinity,signal=false,fault='',window=[],held=false;
        const release=io.listen((frame,v)=>{
          if(!Number.isFinite(frame.t)||frame.t===stamp||fault)return;
          if(frame.t<stamp||frame.hubUnresponsive){fault='The Hub stopped sending reliable readings. Check the connection and retry.';return;}
          if(frame.t-stamp>300)window=[];
          stamp=frame.t;
          for(const pod of on){
            const volts=v['a:'+encName(pod)];
            if(Number.isFinite(volts)&&volts>=0&&volts<=spanOf(pod)+.05)angles[pod.key]=angleNow(pod,v);
            else delete angles[pod.key];
          }
          const a=angles[m.key];
          if(!Number.isFinite(a)){held=false;window=[];return;}
          last=timeNow();
          if(v['a:'+n]>=.003)signal=true;
          if(view.expected===null)return;
          const error=Math.abs(wrapDeg(a-view.expected));
          if(Math.abs(a)>75){fault='The pod went outside the check range. Point the wheels straight and pair again.';return;}
          // Several different Hub frames must agree. A fast pass through
          // the band is not a hold, even when the browser repaints slowly.
          if(error>9)window=[];
          else{
            window.push({t:stamp,a});
            while(window.length>3&&stamp-window[1].t>=140)window.shift();
          }
          held=window.length>=3&&stamp-window[0].t>=140&&window.every(x=>Math.abs(x.a-a)<=4);
        });
        try{
          say(m.name+' · Waiting for '+n+' before steering…');
          // X releases PWM. Reuse pairing's wake signal on just this servo.
          const start=timeNow();
          while(timeNow()-start<WAKE_MS&&!stopped()&&!fault){
            send(`C\t${m.steer.name}\t${AWAKE}`);await sleep(80);
          }
          if(stopped())return {state:'stopped'};
          if(fault)return failed(fault);
          if(!signal||timeNow()-last>300||!Number.isFinite(angles[m.key]))return failed('No fresh encoder angle. Check servo power and the analog input.');
          if(Math.abs(angles[m.key])>55)return failed('The pod is '+degrees(angles[m.key])+' from straight. Point the wheels straight and pair again.');
          for(const deg of [25,-25,0]){
            if(stopped())return {state:'stopped'};
            if(wiring!==hardware())return failed('Setup changed. Check the pod assignments and retry.');
            view.expected=deg;window=[];held=false;
            say(m.name+' · Expected '+deg+'° · Watch this pod steer and return to straight.');
            const target=K().steerTarget(zero,deg,span,rec().pods?.[m.key]?.sense||1);
            // Use more friction compensation only if fresh readings show
            // too little progress to finish the sweep. Keep even a half-turn
            // error within pairing’s 25% and limit time against a jam.
            const command=kS=>send(K().steerLoop({servo:m.steer.name,name:n},target,g,span,
              {kP:2*(.25-kS)/span,kD:0,kS},7));
            const began=timeNow();
            let since=began,from=angles[m.key],level=0;
            const powers=[.11,.15,.19];
            command(powers[level]);
            while(!held&&!fault&&!stopped()&&timeNow()-began<4000){
              await sleep(40);
              if(stopped()||fault||held)break;
              if(timeNow()-last>600){fault='Encoder updates stopped. Check the connection and servo power, then retry.';break;}
              if(timeNow()-since<480||last<since+300)continue;
              const a=angles[m.key];
              const error=Math.abs(a-deg),progress=Math.abs(from-deg)-error;
              const needed=Math.max(6,(error-6)*1000/Math.max(400,3600-(timeNow()-began)));
              if(error>9&&progress<needed*(timeNow()-since)/1000){
                if(level+1<powers.length)command(powers[++level]);
                else if(progress<1&&Math.abs(a-from)<1){fault='Steering stalled at '+degrees(a)+' toward '+deg+'°. Check for binding and verify the encoder moves with this pod.';break;}
              }
              since=timeNow();from=a;
            }
            if(stopped())return {state:'stopped'};
            if(fault)return failed(fault);
            if(!held)return failed('Expected '+deg+'°, measured '+degrees(angles[m.key])+'. Check that this pod turns freely and its fourth wire reads the steering shaft.');
            view.readings.push(degrees(angles[m.key]));
          }
        }finally{release();send('X');view.finished=true;}
        const yes=await ask({id:'order',kind:'yesno',q:'Did only the '+m.name.toLowerCase()+' pod steer both ways and return to straight? Measured '+view.readings.join(' → ')+'.',yes:'Yes, next',no:'Wrong pod or no movement'});
        if(yes===null)return {state:'stopped'};
        if(!yes)return failed('Check the steering servo assignment in Setup → Mechanisms.');
      }
      run.ordered=null;
      return {state:'done',text:'Confirmed all '+on.length+' steering positions.'};
    }
    // A group check after the individual tunes. Require a sustained hold on
    // distinct frames, not one sample as a pod passes through the target.
    async function stepVerify(f){
      const {on,off}=readyOf(f);
      if(off.length)return {state:'failed',text:leftOut(off)};
      const errors={},linkNow=link(),wiring=hardware();
      try{
        for(const deg of [20,0,-20,0,30,0,-30,0,45,0,-45,0,90,0,-90,0]){
          if(stopped())return {state:'stopped'};
          say('Steering only · '+(deg?Math.abs(deg)+'° '+(deg>0?'left':'right'):'straight ahead'));
          for(const m of on)if(!hold(m,deg))throw Error('Missing straight reference for '+m.name+'.');
          const start=timeNow();
          let stamp,inside,frames=0,miss=on,held=false;
          const release=linkNow.listen((frame,v)=>{
            if(!Number.isFinite(frame.t)||frame.t===stamp)return;
            if(frame.t<stamp||frame.t-stamp>300){inside=undefined;frames=0;}
            stamp=frame.t;
            const err=m=>Math.abs(wrapDeg(angleNow(m,v)-deg));
            miss=on.filter(m=>!(err(m)<=3));
            if(miss.length||frame.hubUnresponsive){inside=undefined;frames=0;held=false;return;}
            inside??=stamp;
            held=++frames>=3&&stamp-inside>=200;
            if(held)for(const m of on)errors[m.key]=Math.max(errors[m.key]||0,+err(m).toFixed(2));
          });
          try{while(!held&&!stopped()&&timeNow()-start<3200)await sleep(40);}
          finally{release();}
          if(stopped())return {state:'stopped'};
          if(!held)return {state:'failed',text:cap(namesOf(miss.length?miss:on))+' did not hold '+deg+'° within 3°. Check the steering feedback and tune again.'};
        }
        if(wiring!==hardware())return {state:'failed',text:'Setup changed during steering verification. Check the pod assignments.'};
        return {state:'done',errors,hardware:wiring,text:'Held 20°, 30°, 45° and 90° both ways and returned to straight within 3°.'};
      }finally{send('X');}
    }
    // Matching an encoder to a servo cannot identify a crossed drive cable.
    async function confirmDrives(on){
      send('X');
      const ready=await ask({id:'drives',kind:'yesno',q:'Steering checks passed. Keep all wheels raised on the stand. The drive motors will spin one at a time at 25%, then together. Stay clear and beside Stop.',yes:'Start drive checks',no:'Stop here'});
      if(!ready||stopped()){stop();return {state:'stopped'};}
      if(!run.states.verify?.hardware||hardware()!==run.states.verify.hardware)
        return {state:'failed',text:'The pod setup changed. Run Steering accuracy again before testing the drive.'};
      for(const m of on){
        if(stopped())return {state:'stopped'};
        run.ordered=m.key;
        const motor=m.drive.name;
        say('Watch the '+m.name.toLowerCase()+' wheel roll.');
        run.rolling=true;
        await pulse(['M\t'+motor+'\t'+(reversed(m)?'-.25':'.25')],rollMs(.25,500),['M\t'+motor+'\t0']);
        run.rolling=false;send('X');
        if(stopped())return {state:'stopped'};
        const yes=await ask({id:'drivePod',kind:'yesno',q:'Did only the '+m.name.toLowerCase()+' wheel roll?',yes:'Yes, next',no:'Wrong wheel or no movement'});
        if(yes===null)return {state:'stopped'};
        if(!yes)return {state:'failed',text:'Check drive motor '+motor+' on the '+m.name.toLowerCase()+' pod in Setup → Mechanisms.'};
      }
      run.ordered=null;
    }
    // One look: every module 45° to the left, rolling forward. A wheel that points or rolls the other way is marked, corrected and shown again.
    async function stepLook(f){const {on,off}=readyOf(f);if(off.length)return {state:'failed',text:leftOut(off)};
      const issue=await confirmDrives(on);if(issue)return issue;
      for(let round=0;round<3;round++){say('Pointing every wheel to the front left…');for(const m of on)hold(m,45);await settle(on,45);if(stopped())return {state:'stopped'};
        const miss=on.filter(m=>!(Math.abs(wrapDeg(angleNow(m,link().values()||{})-45))<8));if(miss.length){send('X');return {state:'failed',text:`${cap(namesOf(miss))} did not reach 45°. Run Tune the steering, then this again.`};}
        const v0=link().values()||{};say('Rolling every wheel slowly…');const roll=on.map(m=>`M\t${m.drive.name}\t${(.25*(reversed(m)?-1:1)).toFixed(2)}`),off=on.map(m=>`M\t${m.drive.name}\t0`),ms=rollMs(.25,1200);run.rolling=true;await pulse(roll,ms,off);run.rolling=false;const v1=await rolled(on,counted(v0));send('X');if(stopped())return {state:'stopped'};
        const ticks=Object.fromEntries(on.map(m=>[m.key,(v1[`m:${m.drive.name}:pos`]-v0[`m:${m.drive.name}:pos`])*(reversed(m)?-1:1)])),keys=on.map(m=>m.key);
        const all=await ask({id:'look',kind:'yesno',q:'Did every wheel point to the front left and roll that way?',yes:'Yes, every one',no:'No'});if(all===null)return {state:'stopped'};
        let turned=[],back=[];if(!all){turned=await ask({id:'directions',kind:'mark',modules:keys,q:'Did every wheel point to the front left?',yes:'Yes, every one',no:'No, some pointed to the front right',pick:'Mark the wheels that pointed to the front right'});if(turned===null)return {state:'stopped'};
          back=await ask({id:'wheels',kind:'mark',modules:keys,q:'Did every wheel roll forward, the way it pointed?',yes:'Yes, every one',no:'No, some rolled backward',pick:'Mark the wheels that rolled backward'});if(back===null)return {state:'stopped'};}
        // Back over the same floor, by the same powers the other way, before anything is corrected.
        say('Rolling back to where it was…');for(const m of on)hold(m,45);
        // A continuous servo let go during the question holds nothing until it is awake again.
        if(on.some(m=>m.steer?.kind==='crservo'))await sleep(WAKE_MS);
        if(stopped())return {state:'stopped'};
        await settle(on,45,1500);
        if(stopped())return {state:'stopped'};
        if(on.some(m=>!(Math.abs(wrapDeg(angleNow(m,link().values()||{})-45))<8))){
          send('X');return {state:'failed',text:'A wheel moved out of alignment. Check steering before rolling back.'};
        }
        run.rolling=true;await pulse(undo(roll),ms,off);run.rolling=false;send('X');if(stopped())return {state:'stopped'};
        for(const m of on){const x=podRec(m.key);x.sense=(turned.includes(m.key)?-1:1)*(x.sense||1);keepWheel(m,back.includes(m.key),ticks[m.key]);const y=podRec(m.key);/* saving the wheel made a new record */if(all){y.left=true;y.right=true;}else{delete y.left;delete y.right;}}
        save();if(all){
          for(const m of on)hold(m,0);
          await settle(on,0);send('X');
          if(stopped())return {state:'stopped'};
          return {state:'done',text:round?'Corrected, and every wheel turns and rolls the right way now.':'Every wheel turns and rolls the right way.'};}
        if(!turned.length&&!back.length)return {state:'failed',text:'Nothing was marked, so nothing was corrected. Run this again and watch the wheels.'};}
      return {state:'failed',text:'Some wheels were still wrong after two corrections. Check that each encoder turns with its wheel, then run this again.'};}
    // Forward, backward, left and right, each checked by the encoders and the motors' counts, with nothing to answer.
    async function stepTogetherMeasured(f){const {on,off}=readyOf(f);if(off.length)return {state:'failed',text:leftOut(off)};const moves=K().togetherMoves(K().chassisOf(host.realProject?.()||proj(),C())),r=rec();r.moves={};
      for(const mv of moves){const deg=mv.deg||0;say(`${mv.label}: pointing the wheels…`);for(const m of on)hold(m,deg);await settle(on,deg);if(stopped())return {state:'stopped'};
        const v0=link().values()||{},miss=on.filter(m=>!(Math.abs(wrapDeg(angleNow(m,v0)-deg))<8));if(miss.length){send('X');return {state:'failed',text:`${mv.label}: ${namesOf(miss)} did not reach ${deg}°. Run Tune the steering, then this again.`};}
        const way=m=>mv.wheels.find(w=>w.key===m.key)?.power??1;say(`${mv.label}…`);run.rolling=true;await pulse(on.map(m=>`M\t${m.drive.name}\t${(.3*(reversed(m)?-1:1)*way(m)).toFixed(2)}`),rollMs(.3,700),on.map(m=>`M\t${m.drive.name}\t0`));run.rolling=false;if(stopped())return {state:'stopped'};
        const right=(m,v)=>(v[`m:${m.drive.name}:pos`]-v0[`m:${m.drive.name}:pos`])*(reversed(m)?-1:1)*Math.sign(way(m))*(podRec(m.key).enc||1)>5,v1=await rolled(on,right),flat=on.filter(m=>!right(m,v1));if(stopped())return {state:'stopped'};
        if(flat.length){send('X');return {state:'failed',text:`${mv.label}: the motor of ${namesOf(flat)} counted no turn that way. Check its motor and encoder cables, then run this again.`};}
        (rec().moves??={})[mv.id]=true;save();}
      for(const m of on)hold(m,0);await settle(on,0,1500);send('X');return {state:'done',text:'Forward, backward, left and right all drive together.'};}
    async function stepStraight(f){if(measured(f))return stepStraightMeasured(f);const mods=usableModules(f,pairs()),coax=mods.filter(m=>m.steer&&m.encoder),servos=mods.filter(m=>m.steer?.kind==='servo'),diffBare=mods.filter(m=>m.second&&!m.encoder),diffEnc=mods.filter(m=>m.second&&m.encoder);
      for(const m of servos){const s=rec().steer?.straight?.[m.steer.name]??.5;run.servo[m.key]=s;send(`S\t${m.steer.name}\t${s.toFixed(4)}`);}
      send('X');for(const m of servos)send(`S\t${m.steer.name}\t${run.servo[m.key].toFixed(4)}`);
      const a=await ask({id:'straight',kind:'straight',servos:servos.map(m=>m.key)});if(a===null)return {state:'stopped'};
      const v=link().values()||{},r=rec(),zero={...(r.steer?.zero||{})},straight={...(r.steer?.straight||{})};if(host.sim())simStraight=simLinkNow?.angles?.()||null;
      for(const m of [...coax,...diffEnc]){const n=encName(m);if(!Number.isFinite(v['a:'+n]))return {state:'failed',text:`No reading came from ${n}. Check its cable, then run this again.`};zero[n]=+v['a:'+n].toFixed(4);}
      for(const m of servos)straight[m.steer.name]=+run.servo[m.key].toFixed(4);
      if(diffBare.length)run.session=Object.fromEntries(diffBare.map(m=>[m.key,{a:v[`m:${m.drive.name}:pos`],b:v[`m:${m.second.name}:pos`]}]));
      r.steer={...r.steer,at:new Date().toISOString(),zero,...(servos.length?{straight}:{})};for(const m of mods){const x=podRec(m.key);delete x.left;delete x.right;}
      if(!host.sim()&&Object.keys(zero).length)host.setSteerZero?.(zero);save();
      return {state:'done',session:diffBare.length>0,text:diffBare.length?'Kept until the robot is turned off: point the wheels straight each time it is turned on.':`Straight ahead is set for ${mods.length} module${mods.length>1?'s':''}.`};}
    // Turns every module a quarter turn left (or, for a differential module, until its encoder or its motors say so).
    async function turnLeft(mods,deg=90){const loops=[];
      for(const m of mods)if(m.steer)hold(m,deg);
      const diffs=mods.filter(m=>m.second);run.diffWay=Object.fromEntries(diffs.map(m=>[m.key,(rec().pods?.[m.key]?.diffSteer===-1?-1:1)*Math.sign(deg||1)]));if(diffs.length){const v0=link().values()||{},start=Object.fromEntries(diffs.map(m=>[m.key,m.encoder?v0['a:'+encName(m)]:(v0[`m:${m.drive.name}:pos`]+v0[`m:${m.second.name}:pos`])/2]));
        const t0=timeNow(),going=new Set(diffs.map(m=>m.key));while(!stopped()&&going.size&&timeNow()-t0<(deg?1500:2500)){const v=link().values()||{};
          for(const m of diffs){if(!going.has(m.key))continue;const way=run.diffWay[m.key],pw=(.2*way).toFixed(2);
            const moved=m.encoder?Math.abs(wrap(v['a:'+encName(m)]-start[m.key],spanOf(m))/spanOf(m)*360):NaN;if(m.encoder&&moved>=Math.abs(deg||90)||!m.encoder&&timeNow()-t0>500){send(`M\t${m.drive.name}\t0`);send(`M\t${m.second.name}\t0`);going.delete(m.key);run.diffMoved[m.key]=m.encoder?wrap(v['a:'+encName(m)]-start[m.key],spanOf(m)):0;continue;}
            send(`M\t${m.drive.name}\t${pw}`);send(`M\t${m.second.name}\t${pw}`);}await sleep(100);}
        for(const m of diffs){send(`M\t${m.drive.name}\t0`);send(`M\t${m.second.name}\t0`);}
        // One still on its way when the time was up turned too, and which way its encoder went counts.
        const v=link().values()||{};for(const m of diffs)if(going.has(m.key))run.diffMoved[m.key]=m.encoder?wrap(v['a:'+encName(m)]-start[m.key],spanOf(m)):0;}
      await settle(mods.filter(m=>m.steer),deg);return loops;}
    // Back to straight: the coaxial ones are held at 0; a differential one turns back as far as it went.
    async function backStraight(mods){for(const m of mods)if(m.steer)hold(m,0);
      const diffs=mods.filter(m=>m.second);for(const m of diffs){const v0=link().values()||{},enc=m.encoder,start=enc?v0['a:'+encName(m)]:0,want=enc?-(run.diffMoved[m.key]||0):0,ref=run.session?.[m.key];const t0=timeNow();
        while(!stopped()&&timeNow()-t0<2000){const v=link().values()||{};let left;if(enc)left=want-wrap(v['a:'+encName(m)]-start,spanOf(m));else if(ref)left=-(((v[`m:${m.drive.name}:pos`]+v[`m:${m.second.name}:pos`])/2)-(ref.a+ref.b)/2);else break;
          if(Math.abs(left)<(enc?.02:15))break;const pw=backPower(left,{encoder:enc,moved:run.diffSign?.[m.key]||1,way:run.diffWay?.[m.key]||1}).toFixed(2);send(`M\t${m.drive.name}\t${pw}`);send(`M\t${m.second.name}\t${pw}`);await sleep(100);}
        send(`M\t${m.drive.name}\t0`);send(`M\t${m.second.name}\t0`);}
      await settle(mods.filter(m=>m.steer),0);}
    async function stepDirections(f){let mods=usableModules(f,pairs());run.diffMoved={};run.diffSign={};
      for(let round=0;round<2;round++){say(round?'Turning the corrected modules a quarter turn to the left…':'Turning every module a quarter turn to the left…');await turnLeft(mods,90);send('X');if(stopped())return {state:'stopped'};
        for(const m of mods.filter(x=>x.second&&x.encoder))run.diffSign[m.key]=Math.sign(run.diffMoved[m.key]||1);
        const a=await ask({id:'directions',kind:'mark',modules:mods.map(m=>m.key),q:round?'Did these modules turn left now?':'Did every module turn left?',yes:round?'Yes, they did':'Yes, every one',no:'No, some turned right',pick:'Mark the modules that turned right'});
        if(a===null){send('X');return {state:'stopped'};}
        const wrong=new Set(a);for(const m of mods){const x=podRec(m.key);
          if(wrong.has(m.key)){if(m.steer?.kind==='servo')x.servoSense=-(x.servoSense||1);else if(m.second){x.diffSteer=-(x.diffSteer||1);if(m.encoder)x.sense=-(Math.sign(run.diffMoved[m.key]||1));}else x.sense=-(x.sense||1);delete x.left;delete x.right;}
          else{if(m.steer?.kind==='servo')x.servoSense=x.servoSense||1;else if(m.second){x.diffSteer=x.diffSteer||1;if(m.encoder)x.sense=Math.sign(run.diffMoved[m.key]||1);}else x.sense=x.sense||1;x.left=true;x.right=true;}}
        save();
        // Back to straight the way each went (a flipped differential module's own power turned it there).
        await backStraight(mods);if(stopped())return {state:'stopped'};
        if(!wrong.size){send('X');return {state:'done',text:round?'Corrected, and every module turns left now.':'Every module turns left when it is told to.'};}
        mods=mods.filter(m=>wrong.has(m.key));}
      send('X');return {state:'failed',text:`${mods.map(m=>m.name).join(', ')} still turned the wrong way. Check that the encoder turns with the module, then run this again.`};}
    async function stepTune(f){const usable=usableModules(f,pairs()),diffs=usable.filter(m=>m.second);if(diffs.length)return stepTuneDiff(diffs);
      const mods=usable.filter(m=>m.steer?.kind==='crservo'&&m.encoder);if(!mods.length)return {state:'skipped',text:'No module has a continuous servo and an encoder to tune.'};
      if(host.sim()){say('Tuning every simulated module’s steering…');const out=await simTuneCoax(mods);send('X');if(stopped())return {state:'stopped'};const bad=mods.filter(m=>!out[m.key]?.ok);
        return bad.length?{state:'failed',text:bad.map(m=>`${m.name}: ${out[m.key]?.text||'it did not finish.'}`).join(' ')}:{state:'done',text:`Tuned ${mods.length} simulated module${mods.length>1?'s':''}.`};}
      say('Tuning every module’s steering, with the drive motors off. Measuring power, speed and settling time…');
      const names=Object.fromEntries(mods.map(m=>[m.key,encName(m)])),out=await host.tune(mods.map(m=>m.key),names);if(stopped())return {state:'stopped'};
      const bad=mods.filter(m=>!out?.[m.key]?.ok);return bad.length?{state:'failed',text:bad.map(m=>`${m.name}: ${out?.[m.key]?.text||'it did not finish.'}`).join(' ')}:{state:'done',text:`Tuned ${mods.length} module${mods.length>1?'s':''}.`};}
    // ---- Tune the steering on the simulated robot (coaxial): a short tune of its own on the simulated pods, not the robot's
    // two-minute tuner. It measures what that tuner measures (the power that starts each pod, its slowest turn, its top speed
    // and how far it runs on, a push from rest), takes the steering law's numbers from those (DeckChassisCal.steerGains), and
    // checks them with quarter turns held by the law. Saved in the simulated robot's own calibration, marked sim:true.
    async function simTuneCoax(mods){const out={};await Promise.all(mods.map(async m=>{try{out[m.key]=await simTuneOne(m);}catch(e){out[m.key]={ok:false,text:e?.message||String(e)};}}));return out;}
    async function simTuneOne(m){const n=encName(m),span=spanOf(m),per=span/360,key='a:'+n,servo=m.steer.name,read=()=>link().values()?.[key],trav=(a,b)=>wrap(b-a,span);
      // One power for a time (sent again every 100 ms), then off: how far it went, its speed at the end, how far it ran on.
      const burst=async(power,secs)=>{const v0=read(),tr=[],t0=timeNow();let sent=-1e9;while(!stopped()&&timeNow()-t0<secs*1000){if(timeNow()-sent>=90){send(`C\t${servo}\t${power.toFixed(3)}`);sent=timeNow();}await sleep(20);tr.push([(timeNow()-t0)/1000,trav(v0,read())]);}
        send(`C\t${servo}\t0`);const vEnd=read();await sleep(300);const vStop=read(),k=tr.length,mid=tr[Math.floor(k/2)],end=tr[k-1];return {t:trav(v0,vStop),v:end&&mid&&end[0]>mid[0]?(end[1]-mid[1])/(end[0]-mid[0]):0,c:trav(vEnd,vStop)};};
      const startOf=async sign=>{for(let u=.03;u<=.5&&!stopped();u+=.015){const b=await burst(sign*u,.15);if(Math.abs(b.t)>per)return {u:+u.toFixed(3),dir:Math.sign(b.t)};}return {u:0,dir:0};};
      const sP=await startOf(1),sN=await startOf(-1);if(stopped())return {ok:false};if(!sP.u&&!sN.u)return {ok:false,text:'It did not turn at half power.'};
      const creepOf=async(sign,from)=>{let c=from+.01;for(let i=0;i<5&&!stopped();i++,c+=.015){const b=await burst(sign*c,.45);if(Math.abs(b.v)>=20*per)return {c:+c.toFixed(3),v:Math.abs(b.v)};}return {c:+Math.min(.6,c).toFixed(3),v:20*per};};
      const cP=await creepOf(1,sP.u||sN.u),cN=await creepOf(-1,sN.u||sP.u),mids=[];for(const [sign,x] of [[1,cP],[-1,cN]]){const b=await burst(sign*Math.min(1,x.c+.1),.3);mids.push((Math.abs(b.v)-x.v)/.1);}
      const tops=[],stops={1:[],[-1]:[]};let way=0;for(const sign of [1,-1,1,-1]){const b=await burst(sign,.22);way+=sign*b.t;const v=Math.abs(b.v);if(v>40*per){tops.push(v);stops[sign].push(Math.abs(b.c)/v);}}
      const rests={1:[],[-1]:[]};for(const sign of [1,-1]){const b=await burst(sign*(sign>0?cP.c:cN.c),.06);if(Math.abs(b.t)>per*.5)rests[sign].push(Math.abs(b.t)/.06);}
      if(stopped())return {ok:false};if(!tops.length)return {ok:false,text:'It barely moved at full power.'};
      const avg=a=>a.reduce((t,x)=>t+x,0)/a.length,mid=a=>a.length?[...a].sort((x,y)=>x-y)[a.length>>1]:NaN,vmax=avg(tops),slopes=mids.filter(x=>x>50*per),g=Math.sign(way)||sP.dir||-sN.dir||1;// which way power turns it: from the full-power turns, which the reading's noise cannot flip (startOf's first 1° can be noise)
      const pid={...K().steerGains({cP:cP.c,cN:cN.c,vP:Math.min(cP.v,vmax*.5),vN:Math.min(cN.v,vmax*.5),slope:slopes.length?avg(slopes):Math.max(100*per,(vmax-Math.max(cP.v,cN.v))/.3),vmax,stopP:mid(stops[1]),stopN:mid(stops[-1]),rP:rests[1].length?avg(rests[1]):NaN,rN:rests[-1].length?avg(rests[-1]):NaN,span}),g};
      // Quarter turns each way and back, held by the steering law with these numbers.
      const z=rec().steer?.zero?.[n],sense=rec().pods?.[m.key]?.sense||1,settles=[];if(!Number.isFinite(z))return {ok:false,text:'Point the wheels straight first.'};
      for(const deg of [90,0,-90,0]){if(stopped())return {ok:false};const target=K().steerTarget(z,deg,span,sense),tr=[],t0=timeNow();send(K().steerLoop({servo,name:n},target,g,span,pid,2));
        for(;!stopped()&&timeNow()-t0<2500;await sleep(40)){const x=K().steerAngle(read(),target,span);tr.push([(timeNow()-t0)/1000,x]);const st=K().stepStats(tr,2);if(st?.settle!==null&&st?.held>.3)break;}
        const st=K().stepStats(tr,2);if(st?.settle===null)return {ok:false,text:`It did not settle at ${deg}° in the simulation.`};settles.push(st.settle);}
      send(`C\t${servo}\t0`);const x=podRec(m.key);x.pid={...pid,v:6,vmaxDeg:Math.round(vmax/per),settle:+Math.max(...settles).toFixed(2),sim:true};x.left=true;x.right=true;save();return {ok:true};}
    // ---- a differential module's steering, on Torque's side: both motors sent again every 50 ms (spec contract 9) ----
    const DT=50;
    // The gains a module steers by: its tune's, else gentle ones (never more than a fifth of power).
    const diffGains=m=>{const t=rec().pods?.[m.key]?.diffTune;return t&&Number.isFinite(t.kP)&&Number.isFinite(t.kS)?{kP:t.kP,kS:t.kS,maxPower:Math.min(DIFF_MAX,t.maxPower||DIFF_MAX),tolDeg:t.tolDeg||2}:DIFF_GENTLE;};
    // Its angle now (degrees, left +): its encoder's, or its common count's from straight (this run's, run.session).
    function diffAngleNow(m,v){if(m.encoder)return angleNow(m,v);const t=run?.diffTicks?.[m.key]||rec().pods?.[m.key]?.diffTune,ref=run?.session?.[m.key];return t&&ref?diffAngle(commonOf(m,v),(ref.a+ref.b)/2,t):NaN;}
    const diffSend=(m,s,d=0)=>{const [a,b]=diffPowers(rec().pods?.[m.key],s,d);send(`M\t${m.drive.name}\t${a.toFixed(3)}`);send(`M\t${m.second.name}\t${b.toFixed(3)}`);};
    const diffOff=mods=>{for(const m of mods){send(`M\t${m.drive.name}\t0`);send(`M\t${m.second.name}\t0`);}};
    // A steering share for a time on each module (sent again every 100 ms), then off. share(m) or one number for all.
    async function diffPulse(mods,share,ms){const t0=timeNow();while(!stopped()&&timeNow()-t0<ms){for(const m of mods)diffSend(m,typeof share==='function'?share(m):share);await sleep(80);}diffOff(mods);}
    // Holds modules at angles (targets {key: degrees}) with gains {key: gains}, adding a drive share ({key: d}) when asked.
    // Ends once every module has stayed inside its tolerance for a quarter second (untilSettled) or after ms, and stops the
    // motors either way. -> {settled, traces: {key: [[seconds, error]]}}
    async function diffLoop(mods,targets,gains,{ms=3000,drive=null,untilSettled=true}={}){const t0=timeNow(),traces=Object.fromEntries(mods.map(m=>[m.key,[]])),inside={};let settled=false;
      while(!stopped()&&timeNow()-t0<ms){const v=link().values()||{},now=(timeNow()-t0)/1000;let all=true;
        for(const m of mods){const g=gains[m.key],a=diffAngleNow(m,v);if(!Number.isFinite(a)){all=false;diffSend(m,0,drive?.[m.key]||0);continue;}const err=wrapDeg(targets[m.key]-a);traces[m.key].push([now,err]);
          if(Math.abs(err)<=g.tolDeg)inside[m.key]??=now;else delete inside[m.key];if(!(inside[m.key]!==undefined&&now-inside[m.key]>=.25))all=false;diffSend(m,diffShare(err,g),drive?.[m.key]||0);}
        if(untilSettled&&all){settled=true;break;}await sleep(DT);}
      diffOff(mods);return {settled,traces};}
    // Tune the steering, differential: how far the motors count as each module turns (by its encoder, or a full turn by hand),
    // the least power that turns it, then gentle steps to 30° and 90° each way that pick numbers that settle without bouncing.
    async function stepTuneDiff(mods){const ticks={},kS={},fail=text=>{diffOff(mods);send('X');return {state:'failed',text};};run.diffTicks={};
      for(const m of mods.filter(x=>!x.encoder)){send('X');const c0=commonOf(m,link().values()||{});
        const a=await ask({id:'tune',kind:'done',q:`Turn the ${m.name.toLowerCase()} module one full turn to the left by hand, until its wheel points straight ahead again, then press Done.`});if(a===null)return {state:'stopped'};
        say('Reading the motors’ counts…');if(host.sim())await simLinkNow?.handTurn?.(m.key,360);const v1=link().values()||{},got=handTicks(c0,commonOf(m,v1));
        if(!got)return fail(`${m.name}: its motor counts hardly changed in a full turn. Check both motors’ encoder cables, then run this again.`);
        ticks[m.key]=got;run.diffTicks[m.key]=got;run.session={...run.session,[m.key]:{a:v1[`m:${m.drive.name}:pos`],b:v1[`m:${m.second.name}:pos`]}};}
      // The least power that turns each module from rest, each way: short pulses, a little more each time.
      say('Finding the power that starts each module turning…');
      const turned=(m,v0,v1)=>m.encoder?wrapDeg(angleNow(m,v1)-angleNow(m,v0)):diffAngle(commonOf(m,v1),commonOf(m,v0),run.diffTicks[m.key]);
      for(const way of [1,-1]){const left=await diffStarts(mods,async(still,u)=>{const v0=link().values()||{};await diffPulse(still,way*u,250);await sleep(250);const v1=link().values()||{};
          const went=still.filter(m=>Math.abs(turned(m,v0,v1))>=1.5);for(const m of went)kS[m.key]=Math.max(kS[m.key]||0,u);return went;},stopped);
        if(stopped())return {state:'stopped'};if(left.length)return fail(`${left.map(m=>m.name).join(', ')} did not turn at ${Math.round(DIFF_MAX*100)}% power. Check that the module turns freely, then run this again.`);}
      // With an encoder: the motors' common count against the encoder's angle, pulses each way.
      const enc=mods.filter(m=>m.encoder);if(enc.length){say('Measuring how far each module’s motors count as it turns…');const seen=Object.fromEntries(enc.map(m=>[m.key,[]]));
        for(const way of [1,-1,1,-1]){if(stopped())return {state:'stopped'};const v0=link().values()||{};await diffPulse(enc,m=>way*Math.min(DIFF_MAX,kS[m.key]+.06),350);await sleep(300);const v1=link().values()||{};
          for(const m of enc)seen[m.key].push({deg:wrapDeg(angleNow(m,v1)-angleNow(m,v0)),ticks:commonOf(m,v1)-commonOf(m,v0)});}
        for(const m of enc){const got=diffTicks(seen[m.key]);if(!got)return fail(`${m.name}: its motors’ counts did not follow its encoder. Check both motors’ encoder cables, then run this again.`);ticks[m.key]=got;run.diffTicks[m.key]=got;}}
      // Gentle steps, all modules together: 30° each way until each settles without bouncing, then 90° each way to check.
      const g=Object.fromEntries(mods.map(m=>[m.key,{kP:+(DIFF_MAX/45).toFixed(5),kS:+Math.min(.25,kS[m.key]+.01).toFixed(3),maxPower:DIFF_MAX,tolDeg:2}])),good=new Set();
      const moves=async list=>{const out=Object.fromEntries(mods.map(m=>[m.key,[]]));for(const deg of list){if(stopped())return null;const r=await diffLoop(mods,Object.fromEntries(mods.map(m=>[m.key,deg])),g,{ms:3000});for(const m of mods)out[m.key].push(K().stepStats(r.traces[m.key],g[m.key].tolDeg));}return out;};
      for(let round=0;round<6&&good.size<mods.length;round++){say(`Steering each module to 30° and back, try ${round+1}…`);const st=await moves([30,0,-30,0]);if(!st)return {state:'stopped'};
        for(const m of mods){if(good.has(m.key))continue;const v=diffVerdict(st[m.key],g[m.key]);if(v.verdict==='ok')good.add(m.key);else g[m.key]=v.next;}}
      if(good.size<mods.length)return fail(`${mods.filter(m=>!good.has(m.key)).map(m=>m.name).join(', ')} did not settle at 30° without swinging past. Check that the module turns freely, then run this again.`);
      for(let round=0;round<2;round++){say('Checking 90° each way…');const st=await moves([90,0,-90,0]);if(!st)return {state:'stopped'};const bad=mods.filter(m=>diffVerdict(st[m.key],g[m.key]).verdict!=='ok');if(!bad.length)break;
        if(round)return fail(`${bad.map(m=>m.name).join(', ')} did not settle at 90° without swinging past. Check that the module turns freely, then run this again.`);for(const m of bad)g[m.key]=diffVerdict(st[m.key],g[m.key]).next;}
      if(stopped())return {state:'stopped'};const at=new Date().toISOString();
      for(const m of mods){const x=podRec(m.key),k=g[m.key];x.diffTune={at,sim:host.sim(),ticksPerDeg:ticks[m.key].ticksPerDeg,tickSign:ticks[m.key].tickSign,kP:k.kP,kS:k.kS,maxPower:k.maxPower,tolDeg:k.tolDeg};}save();
      await diffLoop(mods,Object.fromEntries(mods.map(m=>[m.key,0])),g,{ms:2500});send('X');
      return {state:'done',text:`Tuned ${mods.length} ${host.sim()?'simulated ':''}module${mods.length>1?'s':''}.`};}
    // What a spin said of one wheel: reversed in Setup when it rolled backward, and which way its motor counts.
    function keepWheel(m,back,t){const x=podRec(m.key),enc=Number.isFinite(t)&&Math.abs(t)>2?(t<0?-1:1):undefined,rev=back?!reversed(m):reversed(m);if(back)x.flippedDrive=!x.flippedDrive;if(!x.flippedDrive)delete x.flippedDrive;
      if(host.sim()){x.simReversed=rev;x.drive=true;if(enc)x.enc=enc;}else host.setWheel(m.key,{reversed:rev,...(enc?{enc}:{})});}
    async function stepWheels(f){if(measured(f))return stepLook(f);const mods=f.modules;for(const m of mods)if(m.steer)hold(m,0);await settle(mods.filter(m=>m.steer),0,1500);
      const v0=link().values()||{};say('Spinning every wheel slowly forward…');
      const line=(m,p)=>m.second?[`M\t${m.drive.name}\t${(p*(rec().pods?.[m.key]?.diffDrive||1)).toFixed(2)}`,`M\t${m.second.name}\t${(-p*(rec().pods?.[m.key]?.diffDrive||1)).toFixed(2)}`]:[`M\t${m.drive.name}\t${(p*(reversed(m)?-1:1)).toFixed(2)}`];
      const ms=rollMs(.25,1000),roll=mods.flatMap(m=>line(m,.25)),off=mods.flatMap(m=>line(m,0));run.rolling=true;await pulse(roll,ms,off);run.rolling=false;const v1=await rolled(mods,counted(v0));send('X');if(stopped())return {state:'stopped'};
      const ticks=Object.fromEntries(mods.map(m=>[m.key,(v1[`m:${m.drive.name}:pos`]-v0[`m:${m.drive.name}:pos`])*(m.second?1:reversed(m)?-1:1)]));
      const a=await ask({id:'wheels',kind:'mark',modules:mods.map(m=>m.key),q:'Did every wheel roll forward?',yes:'Yes, every one',no:'No, some rolled backward',pick:'Mark the wheels that rolled backward'});if(a===null){send('X');return {state:'stopped'};}
      say('Rolling back to where it was…');for(const m of mods)if(m.steer)hold(m,0);await settle(mods.filter(m=>m.steer),0,1500);run.rolling=true;await pulse(undo(roll),ms,off);run.rolling=false;send('X');if(stopped())return {state:'stopped'};
      const back=new Set(a);for(const m of mods){const x=podRec(m.key),t=ticks[m.key];
        if(m.second){if(back.has(m.key))x.diffDrive=-(x.diffDrive||1);else x.diffDrive=x.diffDrive||1;x.drive=true;continue;}
        keepWheel(m,back.has(m.key),t);}
      save();send('X');return {state:'done',text:back.size?`Reversed ${[...back].map(k=>mods.find(m=>m.key===k).name.toLowerCase()).join(', ')}, so every wheel rolls forward now.`:'Every wheel rolls forward on forward power.'};}
    async function stepTogether(f){if(measured(f))return stepTogetherMeasured(f);const diffs=usableModules(f,pairs()).filter(m=>m.second);if(diffs.length)return stepTogetherDiff(diffs);const mods=usableModules(f,pairs()),ch=K().chassisOf(host.realProject?.()||proj(),C()),moves=K().togetherMoves(ch),r=rec();r.moves={};
      for(const mv of moves){if(stopped())return {state:'stopped'};say(`${mv.label}: pointing the wheels…`);for(const m of mods)hold(m,mv.deg||0);await settle(mods,mv.deg||0,2000);
        const pw=mods.map(m=>`M\t${m.drive.name}\t${(.3*(reversed(m)?-1:1)*(mv.wheels.find(w=>w.key===m.key)?.power??1)).toFixed(2)}`);say(`${mv.label}…`);
        run.rolling=true;await pulse(pw,rollMs(.3,1000),mods.map(m=>`M\t${m.drive.name}\t0`));run.rolling=false;send('X');if(stopped())return {state:'stopped'};
        const a=await ask({id:'together',kind:'yesno',q:`${mv.label}: did every wheel do this? Every wheel ${mv.wheels[0]?.does||'rolls'}.`,yes:'Yes, all of them',no:'No, one did not'});
        if(a===null){send('X');return {state:'stopped'};}if(!a){for(const m of mods)hold(m,0);await settle(mods,0,1500);send('X');save();return {state:'failed',text:`${mv.label}: one wheel did something else. Run Wheel directions again, then this.`};}
        (rec().moves??={})[mv.id]=true;save();}
      for(const m of mods)hold(m,0);await settle(mods,0,1500);send('X');return {state:'done',text:'Forward, backward, left and right all drive together.'};}
    // Wheels together, differential: each module held at the move's angle by Torque's loop (both motors sent again every
    // 50 ms), then a drive share of 0.3 for about a second, still held; then every output off and the same question.
    async function stepTogetherDiff(mods){const moves=K().togetherMoves(K().chassisOf(host.realProject?.()||proj(),C())),r=rec(),g=Object.fromEntries(mods.map(m=>[m.key,diffGains(m)])),v0=link().values()||{};r.moves={};
      const untuned=mods.filter(m=>!m.encoder&&!run?.diffTicks?.[m.key]&&!rec().pods?.[m.key]?.diffTune);if(untuned.length)return {state:'failed',text:`Run Tune the steering first: without an encoder, Torque needs it to know how far ${untuned.map(m=>m.name.toLowerCase()).join(', ')} turns.`};
      const lost=mods.filter(m=>!Number.isFinite(diffAngleNow(m,v0)));if(lost.length)return {state:'failed',text:`Torque does not know where straight is on ${lost.map(m=>m.name.toLowerCase()).join(', ')}. Without an encoder it knows only until the robot is turned off: run Point the wheels straight again, then this.`};
      const zero=Object.fromEntries(mods.map(m=>[m.key,0]));
      for(const mv of moves){if(stopped())return {state:'stopped'};say(`${mv.label}: pointing the wheels…`);const targets=Object.fromEntries(mods.map(m=>[m.key,mv.deg||0]));
        const at=await diffLoop(mods,targets,g,{ms:3000});if(stopped()){send('X');return {state:'stopped'};}
        if(!at.settled){send('X');return {state:'failed',text:`${mv.label}: the modules did not reach ${mv.deg||0}° within 3 seconds. Run Tune the steering, then this again.`};}
        say(`${mv.label}…`);run.rolling=true;await diffLoop(mods,targets,g,{ms:rollMs(.3,1000),untilSettled:false,drive:Object.fromEntries(mods.map(m=>[m.key,.3*(mv.wheels.find(w=>w.key===m.key)?.power??1)]))});run.rolling=false;send('X');if(stopped())return {state:'stopped'};
        const a=await ask({id:'together',kind:'yesno',q:`${mv.label}: did every wheel do this? Every wheel ${mv.wheels[0]?.does||'rolls'}.`,yes:'Yes, all of them',no:'No, one did not'});
        if(a===null){send('X');return {state:'stopped'};}if(!a){await diffLoop(mods,zero,g,{ms:2000});send('X');save();return {state:'failed',text:`${mv.label}: one wheel did something else. Run Wheel directions again, then this.`};}
        (rec().moves??={})[mv.id]=true;save();}
      await diffLoop(mods,zero,g,{ms:2500});send('X');return {state:'done',text:'Forward, backward, left and right all drive together.'};}
    const S=()=>root.DeckSwerveChecks,M=()=>root.DeckSwerveMeasure,T=()=>root.DeckChassisTeleop;
    const hardware=()=>T().swerveHardware(real(),rec());
    let stand=null;
    const floorSteps=[
      {id:'still',label:'IMU at rest'},
      {id:'forward',label:'Straight-line odometry'},
      {id:'left',label:'Left and right travel'},
      {id:'turn',label:'20°, 30°, 45° and 90° pivots'}
    ];
    const floorReason=f=>{
      const st=states(),balance=rec().swerveBalance;
      if(measured(f)&&st.verify?.state!=='done')return 'Finish the steering checks on the stand first.';
      if(host.sim())return 'Floor checks need live heading and drive readings.';
      const encoder=host.encoderProblem?.(f.modules);if(encoder)return encoder;
      if(st.speed?.state!=='done'||st.together?.state!=='done'||!T().swerveBalance(real(),rec())||balance.at!==st.speed.at)return 'Finish the stand checks with this pod layout first.';
      if(f.modules.some(m=>!m.second&&!m.encoder))return 'Floor checks need measured steering angles on every pod.';
      if(f.modules.some(m=>m.second&&!m.encoder)&&(!stand?.session||stand.target!==host.target?.()||stand.at!==balance.at||stand.manifest!==link().latest()?.manifest))return 'Set straight on the stand again for this connection.';
      return '';
    };
    function instruments(floor){
      const p=real(),K0=K(),ch=K0.chassisOf(p,C()),H=root.DeckRobotHardwareTests;
      const imu=floor?H.robotImuName(link().latest?.()?.manifest,host.readout?.()||[],ch.imu):ch.imu;
      const up=ch.imuLeft&&!ch.imuFacing&&!ch.imuStale?ch.imuLeft:root.DeckLinks.setupUp(ch.mount);
      const independent=['optical','odometry','odometry3','fused'].includes(ch.loc)&&!ch.pinpointImu;
      const source=independent?'the configured tracking sensor':'drive encoders and the IMU (estimate)';
      const sensor=onlyHeading=>{
        const {manifest,frame}=link().latest()||{},i=manifest?.i2c?.findIndex(d=>d.n===imu&&d.k==='imu');
        if(!(i>=0))throw Error('Check the Control Hub IMU in Setup.');
        const yaw=root.DeckImuDriveCal.yawReader('hub',imu,up),track=independent&&!onlyHeading;
        const ref=track&&H.positionSource(p,{...ch,imu},link().values(),manifest,up,frame);
        if(track&&(!ref||ref.drive))throw Error('The tracking sensor selected in Setup is not ready.');
        return (frame,v)=>{
          if([0,-1].includes(frame.on?.[i])||frame.i?.[i]?.age>300||v[`i:${imu}:age`]>300||frame.i?.[i]?.v?.error||root.DeckChassisTune.noOrientation(v,imu))throw Error('Wait for fresh Control Hub IMU readings.');
          const heading=yaw(v,frame.t/1000),pose=track?ref.step(v,frame.t/1000,frame):null;
          if(!Number.isFinite(heading)||track&&(!pose||![pose.x,pose.y,pose.h].every(Number.isFinite)))throw Error('Position or heading readings stopped.');
          return {heading,pose};
        };
      };
      return {sensor,source,independent,inPerTick:1/ch.driveTicksPerIn};
    }
    function driveRig(f,floor){
      const modules=f.modules,p=real(),r=p.robot,recorder=rec(),balance=recorder.swerveBalance;
      const shares=floor?T().swerveBalance(p,recorder):null;
      if(floor&&!shares)throw Error('The pod layout changed. Repeat the stand checks.');
      const V=(r.driveRpm||312)*Math.PI*(r.wheelDiameterMm||104)/25.4/60;
      const goal=+Math.min(4,Math.max(1,V*.25*.25*(shares?Math.min(...Object.values(shares)):1))).toFixed(1);
      let holding=false;
      const rig={modules,positions:C().moduleLayout(r),centre:C().turnCentre(r),now:timeNow,sleep,link:link(),say,floor,shares,goal,
        maxPower:balance?.kept??.25,standMs:p=>rollMs(p,360),travelMs:p=>Math.min(600,8000/(V*p)),
        ...(floor?instruments(true):{}),
        stopped:()=>stopped()||floor&&(leaving||!shown||document.visibilityState==='hidden'||hardware()!==balance.hardware),
        angle:(m,v)=>m.second?diffAngleNow(m,v):m.encoder?angleNow(m,v):m.steer?.kind==='servo'&&!floor?0:NaN,
        sign:m=>M().driveSign(m,recorder.pods?.[m.key],reversed(m)),
        steer(targets,v){
          for(const m of modules){
            if(m.second){
              const a=diffAngleNow(m,v);if(!Number.isFinite(a))throw Error('Lost the steering angle on '+m.name+'.');
              diffSend(m,diffShare(wrapDeg(targets[m.key]-a),diffGains(m)));
            }else if(!holding&&!hold(m,targets[m.key]))throw Error('Cannot steer '+m.name+'.');
          }
          holding=true;
        },
        drive(targets,v,thrust){
          run.rolling=true;
          for(const m of modules){
            if(m.second){
              const s=floor?diffShare(wrapDeg(targets[m.key]-diffAngleNow(m,v)),diffGains(m)):0;
              diffSend(m,s,thrust[m.key]);
            }else send(`M\t${m.drive.name}\t${(thrust[m.key]*(reversed(m)?-1:1)).toFixed(3)}`);
          }
        },
        off(){holding=false;if(run)run.rolling=false;send('X');}
      };
      return {...rig,...S().create(rig)};
    }
    async function stepSpeed(f){
      const skip=host.encoderProblem?.(f.modules);
      if(skip)return {state:'skipped',text:skip};
      if(f.modules.some(m=>m.steer?.kind!=='servo'&&!m.second&&!m.encoder))return {state:'skipped',text:'Fit steering encoders to hold the pods straight.'};
      if(f.modules.some(m=>m.encoder&&!pairs()?.[m.key]?.encoder))return {state:'blocked',text:'Pair every steering encoder before measuring speed.'};
      const start=hardware(),result=await S().balance(driveRig(f,false));
      if(result.state==='done'&&!stopped()&&start&&start===hardware()){
        result.at=new Date().toISOString();
        rec().swerveBalance={at:result.at,drivetrain:run.drivetrain,sim:run.sim,hardware:start,balance:result.balance,kept:result.kept};
        stand={session:run.session,at:result.at,target:run.target,manifest:link().latest()?.manifest};
      }
      return result;
    }
    const isFloor=id=>id==='floor'||floorSteps.some(s=>s.id===id);
    async function floorChecks(f,only){
      const why=floorReason(f);if(why){said=why;saidBad=true;return;}
      send('X');run.session=stand?.session;
      const description=({forward:'drive forward and back',left:'move left and right',turn:'pivot 20°, 30°, 45° and 90° in both directions'})[only]||'drive forward and back, move sideways and pivot 20°, 30°, 45° and 90° in both directions';
      const yes=await ask({id:'floor',kind:'yesno',q:`Put the robot on the floor with 1.5 ft clear on every side. It will ${description} at up to 35% drive power. Stay beside Stop.`,yes:'Space is clear · start',no:'Cancel'});
      if(!yes||stopped())return;
      const changed=floorReason(f);
      if(changed||leaving||document.visibilityState==='hidden'){stop();return;}
      const steps=floorSteps.filter(s=>only==='floor'||s.id==='still'||s.id===only);
      for(const step of steps)delete run.states[step.id];
      for(const {id,label} of steps){
        if(stopped())break;
        run.now=id;run.from=timeNow();run.states[id]={state:'now'};say(label);paint();
        try{
          const rig=driveRig(f,true);
          const out=id==='still'?await S().still(rig):id==='turn'?await S().turns(rig):await S().pairs(rig,id);
          if(stopped())throw Error('Stopped.');
          run.states[id]=out;
          const ch=rec(),prior=ch.swerveMotion;
          const same=prior?.hardware===hardware()&&prior?.balanceAt===ch.swerveBalance.at;
          if(out.warning&&!out.kept&&same&&[.25,.30,.35].includes(prior[id]?.power)&&
             prior[id].source===(id==='turn'?'imu':rig.source)){
            out.text=out.text.replace('No speed verified.',`Kept the previous ${Math.round(100*prior[id].power)}% result.`);
          }
          if(out.kept){
            // A later miss can never replace the last complete pair with an
            // unverified speed. Keep accepted results outside the progress UI.
            const accepted=out.readings.find(pair=>pair.pass&&pair.power===out.kept);
            if(accepted){
              const next=same?prior:{hardware:hardware(),balanceAt:ch.swerveBalance.at};
              next[id]={power:out.kept,rate:accepted.rate,at:new Date().toISOString(),source:id==='turn'?'imu':rig.source};
              ch.swerveMotion=next;
            }
          }
        }catch(e){
          send('X');run.states[id]={state:run.stop?'stopped':'failed',text:run.cut||e.message};
          for(const row of steps)if(!run.states[row.id])run.states[row.id]={state:'blocked',text:'Check the stopped test before driving again.'};
          break;
        }finally{keep();paint();}
      }
    }
    const STEPS={verify:stepVerify,order:stepOrder,speed:stepSpeed,pair:stepPair,straight:stepStraight,directions:stepDirections,tune:stepTune,wheels:stepWheels,together:stepTogether};
    // ---- running ----
    function keep(){if(!ours(run))return;const r=rec();r.swerveRun={at:new Date().toISOString(),sim:run.sim,drivetrain:run.drivetrain,rows:JSON.parse(JSON.stringify(run.states))};save();}
    const save=()=>host.save();
    async function start(only=null){
      const all=only==='all',steering=only==='steering';
      if(all)only=null;
      if(run)return;const f=fb();if(!f)return;const held=host.blocked?.();if(held){said=held;saidBad=true;return paint();}popup=null;owed=null;said='';saidBad=false;const rows=rowsFor(f),prev=kept()?.rows||{};
      // Only coaxial continuous servos can run the whole steering sequence
      // without a drive command. Differential pods share their drive motors.
      if(steering&&!measured(f))return;
      // While a run is on, link() keeps its pods, so pods made for an earlier Setup are changed here.
      if(host.sim())link();
      run={stop:false,only,all,states:only?{...prev}:{},servo:{},diffMoved:{},session:null,sim:host.sim(),target:host.target?.(),setupId:real().setupId,project:proj(),drivetrain:drivetrain()};if(!host.sim())host.needDebug?.(true);
      if(!host.sim()&&!host.debug()?.running?.()){run=null;saidBad=true;said='Torque Debug is not running on the robot yet. Wait until Calibrate says it is, then press it again.';return paint();}
      // Without encoders on the modules, where straight is lasts one run: a step that needs it asks for it first.
      const wants=steering?['straight','pair','order','tune','verify']:only&&(['directions','together','speed'].includes(only)&&f.modules.some(m=>m.second&&!m.encoder)?['straight',only]:[only]);
      for(const row of rows)if(!only||row.id===only){if(row.skip)run.states[row.id]={state:'skipped',text:row.skip};else if(!only)delete run.states[row.id];}
      // Looked at all through the run, so a question waiting for its answer ends with the robot too.
      const watch=setInterval(stopped,250);paint();
      try{if(isFloor(only))return await floorChecks(f,only);
        if((all||steering)&&!run.sim){
          const ready=await ask({id:'stand',kind:'yesno',q:steering?'Raise the wheels on a stable stand. Only the steering servos will turn. Keep hands clear during motion and stay beside Stop.':'Raise all wheels on a stable stand. Keep hands clear and stay beside Stop. The wheels will spin at up to 45% power. Torque will ask before floor moves.',yes:'On stand · start',no:'Cancel'});
          if(!ready||stopped()||leaving||document.visibilityState==='hidden'){run.cancelled=true;stop();return;}
        }
        if(only&&only!=='results'){
          for(const step of floorSteps)delete run.states[step.id];
          if(only!=='speed')delete run.states.speed;
          // Never reuse a confirmation made for a different pairing or zero.
          if(measured(f)){
            const changed=new Set(steering?wants:[only]);
            for(const row of rows)if((steering&&changed.has(row.id))||row.needs.some(id=>changed.has(id))){
              delete run.states[row.id];changed.add(row.id);
            }
          }
        }
        for(const row of rows){if(run.stop)break;if(wants&&!wants.includes(row.id))continue;if(row.skip||row.id==='results')continue;
          const why=blocked(row.id,run.states,row.id==='pair'||row.id==='straight'&&measured(f)?null:usableModules(f,pairs()),rows.map(r=>r.id),row.needs);if(why){run.states[row.id]={state:'blocked',text:why};if(only)break;continue;}
          run.now=row.id;run.from=timeNow();run.cut='';run.states[row.id]={state:'now'};paint();let out;try{out=await STEPS[row.id](f);}catch(e){send('X');out={state:'failed',text:`It stopped: ${e?.message||e}`};}
          stopped();if(run.cut)out={state:'failed',text:run.cut};
          run.states[row.id]=run.stop?{state:'stopped',text:stopWords(run)}:out;keep();paint();}
        if(all&&!run.sim&&!stopped()&&!leaving){
          const reason=floorReason(f);
          if(reason){
            for(const row of floorSteps)run.states[row.id]={state:'blocked',text:reason};
          }else{
            run.onFloor=true;
            await floorChecks(f,'floor');
          }
        }
        if(!run.stop&&(!only||steering)){
          const incomplete=Object.values(run.states).some(x=>['blocked','failed','stopped'].includes(x.state));
          run.states.results={state:'done',warning:incomplete,text:incomplete?'Partial results. Review the checks above.':'Checks complete.'};
        }
      }finally{clearInterval(watch);send('X');const was=run;run=null;asking=null;if(was){if(was.stop)for(const [k,v] of Object.entries(was.states))if(v.state==='now')was.states[k]={state:'stopped',text:'Stopped.'};if(!was.cancelled&&ours(was)){const c=(was.sim?was.project:real()).calibration??={};(c.chassis??={}).swerveRun={at:new Date().toISOString(),sim:was.sim,drivetrain:was.drivetrain,rows:was.states};save();if(!was.sim)host.afterRun?.();}}
        // The list shows the robot open now, so why a run ended with the one before it is said above it.
        said=typeof was?.lost==='string'?stopWords(was):'';paint();const tell=was&&(!was.stop||leaving&&was.problems?.length)&&(!only||steering||only==='pair');if(leaving){shownSet(false);owed=tell?was:null;}else if(tell)endPopup(was.problems);}}
    function stop(){if(!run)return;run.stop=true;send('X');host.stopTune?.();if(asking){const a=asking;asking=null;a.res(null);}paint();}
    // ---- the end pop-up: Torque found an error with your configuration ----
    // problems: as the run found them (saving cuts a very long sentence).
    function endPopup(problems=[]){const f=fb(),found=configProblems(f,{problems},host.readout?.());if(!found.length||!dialog)return;
      const cfg=host.config?.()||null,fixes=cfg?.xml?P().fixes(f.modules,{pairs:pairs()||{},problems},cfg.xml):[],kind=f.family,name=P().configName(kind,new Date(),cfg?.names||[]);
      // A problem none of the fixes settles is told without the offer to fix it.
      const probs=found.map(p=>fixes.some(x=>(x.kind==='rename'?x.to:x.name)===p.expected)?p:{...p,text:p.text.replace(/ Torque can (?:put|rename) .*$/,'')});
      popup={probs,fixes,name,cfg};showPopup();}
    function showPopup(){if(!popup||!dialog)return;const {probs,fixes,name}=popup,can=fixes.length>0&&!!popup.cfg?.xml;
      dialog.innerHTML=`<form method="dialog"><h2 id="cal-swerve-config-title">Torque found an error with your configuration</h2><ul class="swr-problems">${probs.map(p=>`<li>${esc(p.text)}</li>`).join('')}</ul>
        ${can?`<p>Do you allow it to make its own?</p><p class="hint">Torque puts “${esc(name)}” on the robot, changed this way: ${fixes.map(x=>esc(x.text.replace(/\.$/,''))).join('; ')}. It becomes the active configuration and the robot restarts. “${esc(popup.cfg.name)}” stays on the robot as it is.${host.sim()?' Nothing is written to a robot in simulation.':''}</p>`:'<p class="hint">Torque cannot fix these by itself. Change them in Setup → Configure.</p>'}
        <p class="hint" role="status" data-swr-popup-said></p><div class="button-row">${can?`<button type="button" class="primary" data-swr-popup="make">Make ${esc(name)}</button><button type="button" class="secondary" data-swr-popup="later">Not now</button>`:'<button type="button" class="primary" data-swr-popup="later">Close</button>'}</div></form>`;
      if(!dialog.open)dialog.showModal();dialog.querySelector('[data-swr-popup]')?.focus();}
    async function allow(){if(!popup)return;const {fixes,name,cfg}=popup,el=dialog.querySelector('[data-swr-popup-said]'),btns=[...dialog.querySelectorAll('button')];let xml;
      try{xml=P().fixedConfig(cfg.xml,fixes);}catch(e){if(el)el.textContent=e.message;return;}
      const renames=Object.fromEntries(fixes.filter(x=>x.kind==='rename').map(x=>[x.from,x.to]));
      if(host.sim()){const r=rec();r.wouldWrite={at:new Date().toISOString(),name,xml,renames};remapZero(renames);save();dialog.close();said=`In simulation nothing is written to a robot. On the real robot Torque would put “${name}” on it, changed this way: ${fixes.map(x=>x.text.replace(/\.$/,'')).join('; ')}.`;popup=null;return paint();}
      for(const b of btns)b.disabled=true;if(el)el.textContent=`Putting “${name}” on the robot. The robot restarts…`;
      const out=await host.putConfig({name,xml,renames,fixes,from:{name:cfg.name,xml:cfg.xml}}).catch(e=>({ok:false,text:e?.message||String(e)}));
      if(!out?.ok){for(const b of btns)b.disabled=false;if(el)el.textContent=out?.text||'It was not written.';return;}
      remapZero(renames);if(Object.keys(rec().steer?.zero||{}).length)host.setSteerZero?.(rec().steer.zero);const r=rec();if(r.pairing){r.pairing.problems=[];for(const m of fb().modules){const p=r.pairing.pairs[m.key];if(p?.encoder&&renames[p.encoder])p.encoder=renames[p.encoder];}}save();
      dialog.close();popup=null;said=out.text;saidBad=out.ok===false;paint();}
    // The zero kept by the name an encoder had goes with it to its new name.
    function remapZero(renames){const r=rec(),z=r.steer?.zero;if(!z||!Object.keys(renames).length)return;const next={};for(const [n,v] of Object.entries(z))next[Object.hasOwn(renames,n)?renames[n]:n]=v;r.steer.zero=next;}
    // ---- drawing ----
    function stateWord(x,i,why){const [mark,word]=x?.warning?['!','check result']:MARK[x?.state]||[String(i+1),'not run yet'];return [mark||String(i+1),x?.text||word];}
    // Nothing runs over another check, nor on a robot until Torque Debug sends its readings.
    const notLive=()=>host.blocked?.()||(!host.sim()&&!host.debug()?.running?.()?'Wait until Calibrate says Torque Debug is running on the robot.':'');
    function rowsHtml(f){const rows=rowsFor(f),st=states(),busy=!!run;
      rows.splice(-1,0,...floorSteps.map(row=>({...row,floor:true})));
      const servo=measured(f);
      const hints={
        straight:'Set the forward reference for each pod.',pair:'Automatic · Match each encoder to its pod.',
        order:'Confirm each steering position · Drive motors off.',directions:'Confirm which way each pod turns.',
        tune:servo?'Adaptive · Measure each servo’s minimum power, speed and braking.':'Measure steering response per pod.',
        verify:'Pass or fail · Hold ±20°, ±30°, ±45° and ±90° within 3°.',
        wheels:servo?'Confirm motor locations and directions at 25%.':'Confirm which way each wheel rolls.',
        together:'Pass or fail · Check forward, back, left and right.',
        speed:'25%, 35%, 45% · Match drive power across pods for Simulate and export.',
        still:'Pass or fail · Check heading stability before moving.',
        forward:'25%, 30%, 35% · Measure travel speed in both directions.',
        left:'25%, 30%, 35% · Measure sideways speed in both directions.',
        turn:'Check short turns, increase power at 45°, then pivot 90° and back.'
      };
      return `<div data-swr-phases><h3>Checks for this run</h3>${rows.map((row,i)=>{const x=st[row.id],[mark,word]=stateWord(x,i);
        const why=busy?'A run is going on. Stop it first.':notLive()||row.floor&&floorReason(f)||blocked(row.id,st,row.id==='pair'||row.id==='straight'&&measured(f)?null:usableModules(f,pairs()),rows.map(r=>r.id),row.needs);
        const verb=!x||['blocked','skipped'].includes(x.state)?'Run':'Run again';
        const again=row.id==='results'||row.floor&&row.id==='still'||row.skip?'':busy&&run.now===row.id?'':`<button type="button" class="secondary" data-swr-rerun="${row.id}" aria-label="${esc(verb)}: ${esc(row.label)}"${why?` disabled title="${esc(why)}"`:''}>${esc(verb)}</button>`;
        const stage=i===0?'Semi-automatic setup':row.id==='still'?'Automatic floor tests':
          servo&&row.id==='tune'?'Automatic steering tests':servo&&row.id==='wheels'?'Semi-automatic drive checks':
          row.id===(servo?'together':'speed')?'Automatic stand tests':'';
        return (stage?(i?'</ol>':'')+`<h4>${stage}</h4><ol class="cal-phase-list">`:'')+`<li data-phase="${row.id}"${x?.warning?' data-turn-warning':''} data-state="${x?.state||'todo'}"${x?.state==='now'?' aria-current="step"':''}><span class="fca-mark" aria-hidden="true">${esc(mark)}</span><div class="fca-phase-name"><span>${esc(row.label)}</span><small>${esc(x?.state==='now'?'running':!x?(row.skip||hints[row.id]||word):word)}</small></div>${again}</li>`;}).join('')}</ol></div>`;}
    // The question or instruction of the step running now.
    function askHtml(f){if(!asking)return run?`<p role="status" data-swr-status>${esc(said||'Starting…')}</p>`:'';const a=asking,mods=f.modules;
      if(a.kind==='straight'){const servos=mods.filter(m=>a.servos.includes(m.key)),coax=mods.filter(m=>!a.servos.includes(m.key)&&m.encoder),bare=mods.filter(m=>m.second&&!m.encoder);
        return `<div data-swr-ask="straight"><p>${servos.length?'Torque moved each steering servo to its middle. Press Left and Right until every wheel points straight ahead, bevel gears all on the same side, then press Set straight.':'Turn every wheel by hand until it points straight ahead, bevel gears all on the same side, then press Set straight.'}${a.once?' Release the pods and move your hands clear before pressing Set straight.':''}</p>
          ${coax.some(m=>m.encoder.model==='axon-feedback')?'<p>Axon feedback comes from the fourth wire. The servo needs power. Turn each pod gently by hand and check that its voltage changes. A dash means no sample has arrived.</p>':''}
          ${coax.length?`<ul class="cal-sense-rows">${coax.map(m=>`<li><b>${esc(m.name)}</b> <code>${esc(encName(m))}</code>: <span class="reading" data-swr-volts="${esc(encName(m))}"></span> V</li>`).join('')}</ul>`:''}
          ${servos.length?`<ul class="swr-nudges">${servos.map(m=>`<li><b>${esc(m.name)}</b><div class="button-row"><button type="button" class="secondary" data-swr-nudge="${m.key}" data-by="-5" aria-label="${esc(m.name)}: turn right 5°">Right 5°</button><button type="button" class="secondary" data-swr-nudge="${m.key}" data-by="-1" aria-label="${esc(m.name)}: turn right 1°">Right 1°</button><button type="button" class="secondary" data-swr-nudge="${m.key}" data-by="1" aria-label="${esc(m.name)}: turn left 1°">Left 1°</button><button type="button" class="secondary" data-swr-nudge="${m.key}" data-by="5" aria-label="${esc(m.name)}: turn left 5°">Left 5°</button></div></li>`).join('')}</ul>`:''}
          ${bare.length?'<p class="hint">Without an encoder on the module, Torque keeps the drive motors’ counts as straight until the robot is turned off.</p>':''}
          <div class="button-row"><button type="button" class="primary" data-swr-answer="yes">Set straight</button></div></div>`;}
      if(a.kind==='mark'){const marking=a.marking;return `<div data-swr-ask="${a.id}"><p><b>${esc(a.q)}</b></p>${marking?`<fieldset class="swr-mark"><legend>${esc(a.pick)}</legend>${mods.filter(m=>a.modules.includes(m.key)).map(m=>`<label><input type="checkbox" data-swr-mark="${m.key}"${a.picked?.has(m.key)?' checked':''}> ${esc(m.name)}</label>`).join('')}</fieldset>
          <div class="button-row"><button type="button" class="primary" data-swr-answer="marked"${a.picked?.size?'':' disabled title="Mark at least one module first."'}>Done</button><button type="button" class="secondary" data-swr-answer="unmark">Back</button></div>`
        :`<div class="button-row"><button type="button" class="primary" data-swr-answer="yes">${esc(a.yes)}</button><button type="button" class="secondary" data-swr-answer="no">${esc(a.no)}</button></div>`}</div>`;}
      if(a.kind==='done')return `<div data-swr-ask="${a.id}"><p>${esc(a.q)}</p><div class="button-row"><button type="button" class="primary" data-swr-answer="yes">Done</button></div></div>`;
      return `<div data-swr-ask="${a.id}"><p><b>${esc(a.q)}</b></p><div class="button-row"><button type="button" class="primary" data-swr-answer="yes">${esc(a.yes)}</button><button type="button" class="secondary" data-swr-answer="no">${esc(a.no)}</button></div></div>`;}
    // The robot from above: each module where it is, its wheel at the angle Torque knows (the simulation's own, or the
    // encoder's from straight); a module to mark is a button.
    function previewHtml(f){const r=(host.realProject?.()||proj()).robot||{},lay=C().moduleLayout(r),L=(r.length||17)/2,W=(r.width||17)/2,v=link0()?.values?.()||{},simA=host.sim()?simLinkNow?.angles?.():null,rolled=host.sim()?simLinkNow?.rolled?.():null;if(run)run.rolled0=run.rolling?run.rolled0||rolled:null;
      const s=100/Math.max(L,W,1),marking=asking?.kind==='mark'&&asking.marking;
      const mod=m=>{const at=lay.find(x=>x.key===m.key)||{x:0,y:0},cx=-at.y*s,cy=-at.x*s,deg=simA?simA[m.key]-(simStraight?.[m.key]||0):angleNow(m,v),known=Number.isFinite(deg),pick=marking&&asking.modules.includes(m.key),on=pick&&asking.picked?.has(m.key);
        const spin=run?.rolling&&rolled&&(!run.ordered||m.key===run.ordered)?Math.sign((rolled[m.key]||0)-(run.rolled0?.[m.key]||0)):0;
        return `<g class="swr-mod${on||run?.ordered===m.key?' on':''}" transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})"${pick?` data-swr-pick="${m.key}" role="checkbox" tabindex="0" aria-checked="${on}" aria-label="${esc(m.name)}"`:''}><circle r="22" class="swr-mod-ring"/><g transform="rotate(${known?(-deg).toFixed(1):0})"><rect x="-7" y="-15" width="14" height="30" rx="3" class="swr-wheel${known?'':' unknown'}"/>${spin?`<path d="${spin>0?'M0 -26 l-5 7 h10z':'M0 26 l-5 -7 h10z'}" class="swr-roll"/>`:''}</g><text y="38" text-anchor="middle">${esc(m.name)}</text></g>`;};
      return `<svg viewBox="-150 -150 300 300" role="img" aria-label="The modules from above, front at the top"><rect x="${(-W*s).toFixed(1)}" y="${(-L*s).toFixed(1)}" width="${(2*W*s).toFixed(1)}" height="${(2*L*s).toFixed(1)}" rx="10" class="swr-frame"/>${host.cad?.()?`<image data-swr-cad x="${-L*s}" y="${-W*s}" width="${2*L*s}" height="${2*W*s}" transform="rotate(-90)" opacity=".68"/>`:''}<path d="M-8 ${(-L*s-6).toFixed(1)} l8 -10 l8 10" class="swr-front"/>${f.modules.map(mod).join('')}</svg>`;}
    const link0=()=>host.sim()?simLinkNow:host.debug();
    let camera=null;
    function closeCamera(){
      camera?.dispose();camera=null;
      if(preview){preview._h=null;preview.setAttribute?.('aria-label','The modules from above');}
    }
    function drawPods(f){
      const sweep=run?.now==='order'&&run.sweep;
      if(sweep){
        if(preview._h!=='order'){
          preview._h='order';
          preview.innerHTML='<div data-swr-model></div><div class="swr-readout"><b data-swr-name></b><span>Expected <strong data-swr-expected></strong></span><span data-swr-feedback></span></div>';
          const el=preview.querySelector('[data-swr-model]');
          camera=el&&host.podCamera?.(el,f.modules);
          preview.setAttribute?.('aria-label',camera?'Steering from below, front at the top':'Pod steering');
        }
        if(camera)camera.paint(sweep.angles,run.ordered);
        else{
          const el=preview.querySelector('[data-swr-model]');
          if(el)el.innerHTML=previewHtml(f);
        }
        const write=(key,text)=>{const el=preview.querySelector('[data-swr-'+key+']');if(el&&el.textContent!==text)el.textContent=text;};
        write('name',sweep.name);
        write('expected',degrees(sweep.expected));
        write('feedback',(host.sim()?'Simulated ':sweep.finished?'Last measured ':'Measured ')+degrees(sweep.angles[run.ordered]));
        return;
      }
      if(preview._h==='order')closeCamera();
      const h=previewHtml(f);if(preview._h!==h){preview._h=h;preview.innerHTML=h;}
      const image=preview.querySelector('[data-swr-cad]'),url=host.cad?.();
      if(image&&url&&image._url!==url){image._url=url;image.setAttribute('href',url);}
    }
    let liveWas=null;
    function paint(){if(!box||!shown)return;
      // Asked at every paint: the robot can connect after this page opened on the simulated one.
      host.needDebug?.(!host.sim());const f=fb();if(!f){box.innerHTML='';return;}liveWas=notLive();const offline=host.sim(),rows=rowsFor(f),st=states();
      const floor=run?.onFloor||isFloor(run?.only),why=notLive()||floorReason(f);
      const layout=`<p data-swr-layout>${f.modules.length}-pod ${f.family==='diffSwerve'?'differential':'coaxial'} swerve · ${f.modules.map(m=>esc(m.name)).join(' · ')}</p>`;
      const head=`<h2>Chassis tuning</h2>${layout}${offline||floor?'':`<p class="notice" data-swr-stand>Put the robot on a stand so its wheels are off the ground. ${run?.only==='steering'?'Only steering servos will move.':(measured(f)?'Steering runs first. Torque asks before the drive checks. ':'')+'Drive checks spin the wheels at up to 45%.'} Keep hands clear and stay beside Stop.</p>`+(host.debug()?.servoNote?.()||'')}`;
      const steeringButton=measured(f)?`<button type="button" class="secondary" data-swr="steering"${notLive()?` disabled title="${esc(notLive())}"`:''}>Run steering only</button>`:'';
      const go=run?`<div class="button-row"><button type="button" class="primary" data-swr="stop">Stop</button></div>`:`<div class="button-row"><button type="button" class="primary" data-swr="all"${notLive()?` disabled title="${esc(notLive())}"`:''}>Run All</button>${steeringButton}<button type="button" class="secondary" data-swr="start"${notLive()?` disabled title="${esc(notLive())}"`:''}>Run stand checks</button><button type="button" class="secondary" data-swr="floor"${why?` disabled title="${esc(why)}"`:''}>Run floor checks</button></div>${why&&!notLive()?`<p class="hint">${esc(why)}</p>`:''}`;
      const results=!run&&st.results?.state==='done'?`<h3>Results</h3><ul class="fca-results" data-swr-results>${resultLines(f,{...rec(),pairing:pairing()},st,{sim:offline}).map(l=>`<li>${esc(l)}</li>`).join('')}</ul>`:'';
      const html=`<h2>Chassis tuning</h2>${!run&&said?`<p class="notice${saidBad?' bad':''}" role="status" data-swr-said>${esc(said)}</p>`:''}${head.replace('<h2>Chassis tuning</h2>','')}${go}${askHtml(f)}${rowsHtml(f)}${results}${host.hasManual?.()===false?'':'<p class="hint">Manual tuning → Chassis tuning has these steps one at a time. <button type="button" class="text-button" data-swr="manual">Open it</button></p>'}`;
      if(box.dataset.html!==html){const focus=document.activeElement?.closest?.('[data-swr],[data-swr-answer],[data-swr-rerun],[data-swr-nudge],[data-swr-mark]'),key=focus?[...focus.attributes].filter(a=>a.name.startsWith('data-swr')).map(a=>`[${a.name}="${CSS.escape(a.value)}"]`).join(''):'';box.dataset.html=html;box.innerHTML=html;if(key)box.querySelector(key)?.focus({preventScroll:true});}
      livePaint();}
    // Torque Debug or another check starting or stopping changes which buttons can be pressed: the whole pane is drawn again then.
    function livePaint(){if(!shown)return;if(!run&&notLive()!==liveWas)return paint();const f=fb();if(!f)return;if(preview)drawPods(f);
      const v=link0()?.values?.()||{};for(const el of box.querySelectorAll('[data-swr-volts]')){const x=v['a:'+el.dataset.swrVolts],t=Number.isFinite(x)?x.toFixed(3):'—';if(el.textContent!==t)el.textContent=t;}}
    function toggleMark(key){if(!asking?.marking)return;const s=asking.picked||(asking.picked=new Set());if(s.has(key))s.delete(key);else s.add(key);paint();}
    box?.addEventListener('click',e=>{const t=e.target.closest('[data-swr],[data-swr-answer],[data-swr-rerun],[data-swr-nudge]');if(!t||t.disabled)return;
      if(t.dataset.swr==='all')return void start('all');
      if(t.dataset.swr==='steering')return void start('steering');
      if(t.dataset.swr==='start')return void start();if(t.dataset.swr==='floor')return void start('floor');if(t.dataset.swr==='stop')return stop();if(t.dataset.swr==='manual')return host.openManual?.();
      if(t.dataset.swrRerun)return void start(t.dataset.swrRerun);
      if(t.dataset.swrNudge){const m=fb().modules.find(x=>x.key===t.dataset.swrNudge);if(!m||!run)return;run.servo[m.key]=Math.max(0,Math.min(1,(run.servo[m.key]??.5)+(+t.dataset.by)/servoRange(m)*((rec().pods?.[m.key]?.servoSense)||1)));send(`S\t${m.steer.name}\t${run.servo[m.key].toFixed(4)}`);return;}
      const a=t.dataset.swrAnswer;if(!asking)return;
      if(asking.kind==='mark'){if(a==='yes')return answer([]);if(a==='no'){asking.marking=true;asking.picked=new Set();return paint();}if(a==='unmark'){asking.marking=false;return paint();}if(a==='marked')return answer([...asking.picked||[]]);}
      if(a==='yes')return answer(true);if(a==='no')return answer(false);});
    box?.addEventListener('change',e=>{const k=e.target.dataset?.swrMark;if(k)toggleMark(k);});
    preview?.addEventListener('click',e=>{const g=e.target.closest('[data-swr-pick]');if(g)toggleMark(g.dataset.swrPick);});
    preview?.addEventListener('keydown',e=>{const g=e.target.closest('[data-swr-pick]');if(g&&(e.key===' '||e.key==='Enter')){e.preventDefault();toggleMark(g.dataset.swrPick);}});
    dialog?.addEventListener('click',e=>{const b=e.target.closest('[data-swr-popup]');if(!b||b.disabled)return;if(b.dataset.swrPopup==='make')return void allow();popup=null;dialog.close();});
    // The live readings redraw the preview and the volts a few times a second while the pane shows.
    function shownSet(on){on=!!on;leaving=!on&&!!run;if(leaving)stop();
      if(leaving||on===shown)return;shown=on;clearInterval(liveTimer);if(on){liveTimer=setInterval(livePaint,120);paint();const o=owed;owed=null;if(o&&o.target===host.target?.())endPopup(o.problems);}else{closeCamera();stop();if(dialog?.open&&!popup)dialog.close();host.needDebug?.(false);}}
    // respond: the answer to the question on screen, as its buttons give it (true / false, or the modules marked), for tests.
    return {paint,shown:shownSet,start,stop,running:()=>!!run,respond:v=>{if(asking)answer(v);},state:()=>({running:!!run,asking:asking?{id:asking.id,kind:asking.kind}:null,states:states(),popup:popup?{name:popup.name,problems:popup.probs.map(p=>p.text)}:null}),
      // The simulated robot starts afresh (another robot, or the robot connected again).
      reset(){if(run)stop();simLinkNow?.end();simLinkNow=null;sim=null;simStraight=null;}};}
  root.DeckSwerveRun={...api,create};
})(typeof globalThis==='object'?globalThis:this);
