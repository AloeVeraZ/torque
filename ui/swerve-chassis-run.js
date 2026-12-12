'use strict';
// Calibrate → Robot → Automatic → Chassis tuning on a swerve: the chassis checks in order with one button, stopping only
// where a person must act (pointing the wheels straight, saying which way something turned). It drives the robot through
// Torque Debug's lines (C crservo power, S servo position, M motor power, Q a steering loop held on the hub, X stop all),
// re-sending every C and M power every 100 ms (Torque Debug drops a power after 300 ms), or the simulated pods
// (DeckSwervePairing.simPods) behind a link that speaks the same lines (simLink), so the whole run works offline.
// It writes the records Calibrate → Robot → Manual tuning → Chassis tuning keeps (ui/sim-chassis-cal.js):
//   calibration.chassis.steer {at, zero:{encoder: volts}, straight:{servo: position}}, pods[module] {sense, servoSense,
//   left, right, drive, enc, pid}, moves; and beside them pairing {at, pairs:{module:{encoder, moved, sure, g}}, problems}
//   and swerveRun {at, sim, rows:{id:{state, text}}, lines} (what the last run did, for the list and Results).
// Rows: pair (find each module's encoder), straight, directions, tune, wheels, together, results; rowsFor says which apply.
(function(root){
  const req=f=>{try{return typeof require==='function'?require(f):null;}catch{return null;}};
  const K=()=>root.DeckChassisCal||req('./sim-chassis-cal.js'),CF=()=>root.DeckSimConfig||req('./sim-config.js'),HW=()=>root.DeckHardware||req('./sim-hardware.js'),WR=()=>root.DeckWiring||req('./sim-wiring.js');
  const wrap=(x,span)=>{let t=x/span;t-=Math.round(t);return t*span;};
  const SWERVE_FAMILIES=['swerve','diffSwerve'];
  // ---- what the robot has: DeckWiring.swerveFeedback (spec contract 2), or the same read from the wiring until it lands ----
  function feedback(project){const W=WR();if(W?.swerveFeedback)return W.swerveFeedback(project);
    const r=project?.robot||{},key=r.drivetrain,C=CF(),H=HW(),f=C.familyOf(key);if(!SWERVE_FAMILIES.includes(f.family))return null;
    let rows=[];try{rows=W.state(project).rows||[];}catch{rows=[];}const row=k=>rows.find(x=>x.key==='robot.'+k);
    const sensors=(r.wiring?.sensors||[]).filter(s=>s.use==='position'&&H.SENSOR_MODELS[s.model]?.family==='analog');
    const enc=k=>{const s=sensors.find(x=>x.for==='robot.'+k);return s?{model:s.model,name:s.name,hub:s.hub,port:s.port,voltage:H.SENSOR_MODELS[s.model]?.voltage||3.3}:null;};
    const modules=C.modulesOf(key).map(m=>{const d=row(m.key),s=m.steer&&row(m.steer),b=m.second&&row(m.second);
      return {key:m.key,name:m.name,drive:{key:m.key,name:d?.name||r.devices?.[m.key]?.name||m.key},...(m.second?{second:{key:m.second,name:b?.name||r.devices?.[m.second]?.name||m.second}}:{}),...(m.steer?{steer:{key:m.steer,name:s?.name||r.devices?.[m.steer]?.name||m.steer,kind:s?.kind||'crservo'}}:{}),encoder:enc(f.family==='swerve'?m.steer:m.key)};});
    return {family:f.family,modules,outputEncoder:modules.length>0&&modules.every(m=>!!m.encoder)};}
  const isSwerve=project=>SWERVE_FAMILIES.includes(CF()?.familyOf(project?.robot?.drivetrain).family);
  // A module's words: "the front module".
  const modWords=m=>`the ${String(m.name||m.key).toLowerCase()} module`,cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
  // ---- the rows of a run, in order, each with why it is skipped when it is ----
  const LABELS={pair:'Find each module’s encoder',straight:'Point the wheels straight',directions:'Steering directions',tune:'Tune the steering',wheels:'Wheel directions',together:'Wheels together',results:'Results'};
  function rowsFor(fb){if(!fb)return [];const m=fb.modules,diff=fb.family==='diffSwerve',enc=m.some(x=>x.encoder),pos=!diff&&m.some(x=>x.steer?.kind==='servo'),motor=!diff&&m.some(x=>x.steer?.kind==='dcmotor');
    const tuneSkip=diff?'Steering tune for differential modules is not automatic yet.':pos?'Position servos hold their own angle, so there is no steering loop to tune.':motor?'Torque’s steering tuner is built for continuous servos, so it can’t tune a steering motor yet.':!enc?'The steering loop closes on an encoder on each module, and this robot has none.':'';
    const out=[];if(enc)out.push({id:'pair',auto:true});out.push({id:'straight'},{id:'directions'},{id:'tune',auto:true,...(tuneSkip?{skip:tuneSkip}:{})},{id:'wheels'},{id:'together',...(diff?{skip:'Wheels together on a differential swerve is not automatic yet.'}:{})},{id:'results'});
    return out.map(x=>({...x,label:LABELS[x.id]}));}
  // Which rows a row needs done first.
  const NEEDS={straight:[],pair:[],directions:['straight'],tune:['straight','directions'],wheels:['straight'],together:['directions','wheels'],results:[]};
  // Why a row cannot run now ('' when it can): a row it needs has not passed, or no module can be used for it.
  function blocked(id,states,usable){const need=(NEEDS[id]||[]).find(n=>states[n]&&!['done','skipped'].includes(states[n].state));if(need)return `Finish ${LABELS[need]} first.`;
    if(['straight','directions','tune','together'].includes(id)&&usable&&!usable.length)return 'Torque could not find any module’s encoder, so it cannot steer the modules. Check the encoder cables, then run Find each module’s encoder again.';return '';}
  // The modules a step can use: those whose encoder pairing found (or that need none).
  const usableModules=(fb,pairs)=>fb.modules.filter(m=>!m.encoder||!pairs||pairs[m.key]?.encoder);
  // ---- pairing: DeckSwervePairing (spec contract 4), or a thin stand-in with the same calls until it lands ----
  const DATE=d=>[d.getMonth()+1,d.getDate(),d.getFullYear()%100].map(n=>String(n).padStart(2,'0')).join('-');
  const KIND_WORDS={swerve:'Swerve',diffSwerve:'Differential Swerve',mecanum:'Mecanum'};
  const FALLBACK={
    plan(modules){return modules.filter(m=>m.steer||m.second).map(m=>({module:m.key,actuators:m.second?[{name:m.drive.name,kind:'dcmotor',value:.2},{name:m.second.name,kind:'dcmotor',value:.2}]:[{name:m.steer.name,kind:m.steer.kind||'crservo',value:m.steer.kind==='servo'?.56:m.steer.kind==='dcmotor'?.15:.15}],seconds:.3,settle:.3}));},
    analyze(modules,pulses,samples){const span=n=>modules.find(m=>m.encoder?.name===n)?.encoder?.voltage||3.3,pairs={},problems=[];
      pulses.forEach((p,i)=>{const s=samples[i]||{},moves=Object.keys(s.before||{}).map(n=>{const d=wrap((s.after?.[n]??NaN)-s.before[n],span(n)),r=(s.max?.[n]??s.before[n])-(s.min?.[n]??s.before[n]),big=Math.abs(d)>=.046?Math.abs(d):r<span(n)*.8?r:0;return {n,d,big,deg:d/span(n)*360};}).filter(x=>Number.isFinite(x.big)).sort((a,b)=>b.big-a.big);
        const best=moves[0]&&moves[0].big>=.046?moves[0]:null;pairs[p.module]={encoder:best?best.n:null,moved:best?+best.deg.toFixed(1):0,sure:!!best&&(!moves[1]||moves[1].big<best.big/2)};});
      for(const m of modules){const got=pairs[m.key];if(!got)continue;const want=m.encoder?.name||null;
        if(!got.encoder)problems.push({kind:'still',module:m.key,expected:want,found:null,text:`Nothing moved when Torque turned ${modWords(m)}’s steering. Check its steering cable and the encoder’s cable.`});
        else if(want&&got.encoder!==want){const other=modules.find(x=>x!==m&&x.encoder?.name===got.encoder);problems.push({kind:other?'swapped':'missing',module:m.key,expected:want,found:got.encoder,text:`${cap(modWords(m))} turned the encoder the configuration calls ${got.encoder}, not ${want}.`});}}
      const seen={};for(const [k,v] of Object.entries(pairs))if(v.encoder){if(seen[v.encoder])problems.push({kind:'shared',module:k,expected:null,found:v.encoder,text:`${v.encoder} moved with two modules: ${seen[v.encoder]} and ${k}.`});seen[v.encoder]=k;}
      return {pairs,problems};},
    // Renames on the hub so each module's expected name is on the port that moved with it: a pair of names swaps, a name
    // the configuration does not have yet takes the one that moved.
    fixes(modules,result,xml){const ren={};for(const m of modules){const got=result?.pairs?.[m.key]?.encoder,want=m.encoder?.name;if(got&&want&&got!==want)ren[got]=want;}
      let names=[];try{names=String(xml||'').match(/\bname\s*=\s*"[^"]*"/g)?.map(x=>x.replace(/^name\s*=\s*"|"$/g,''))||[];}catch{names=[];}
      // A device that already has a name a module needs takes the name the move freed.
      const freed=Object.keys(ren).filter(n=>!Object.values(ren).includes(n));for(const to of Object.values(ren))if(!Object.hasOwn(ren,to)&&names.includes(to)&&freed.length)ren[to]=freed.shift();
      return Object.entries(ren).map(([from,to])=>({kind:'rename',from,to,text:`${from} becomes ${to}.`}));},
    fixedConfig(xml,fixes){const ren=Object.fromEntries((fixes||[]).filter(f=>f.kind==='rename').map(f=>[f.from,f.to]));
      return String(xml).replace(/(<[A-Za-z][\w.]*\b[^>]*?\bname\s*=\s*")([^"]*)(")/g,(all,a,n,b)=>Object.hasOwn(ren,n)?a+ren[n]+b:all);},
    configName(kind,date,existing=[]){const base=`${KIND_WORDS[kind]||'Robot'} Chassis ${DATE(date instanceof Date?date:new Date(date))}`;let name=base,n=2;while((existing||[]).some(e=>String(e).toLowerCase()===name.toLowerCase()))name=`${base} ${n++}`;return name;},
    // A small simulated robot: each module's angle (degrees, left +) and wheel travel. opts: {cross:[[moduleA, moduleB]] (their
    // encoders swapped), sense:{module:±1} (+1 the reading rises as it turns left), turns:{module:±1} (+1 positive power turns it
    // left), reversed:{module:true} (the drive motor rolls the wheel backward on positive power), zero:{module: volts}}.
    simPods(modules,opts={}){const pods=modules.map((m,i)=>({m,deg:opts.start?.[m.key]??(i*37%60-30),speed:0,power:0,servo:null,second:0,drive:0,ticks:0,dpow:0})),byName=new Map();
      const cross=new Map();for(const [a,b] of opts.cross||[]){cross.set(a,b);cross.set(b,a);}
      for(const p of pods){const m=p.m;if(m.steer)byName.set(m.steer.name,{p,role:'steer'});byName.set(m.drive.name,{p,role:'drive'});if(m.second)byName.set(m.second.name,{p,role:'second'});}
      const rangeOf=m=>opts.range?.[m.key]||350;
      return {command(name,value){const x=byName.get(name);if(!x)return;const p=x.p;if(x.role==='steer'){if(p.m.steer.kind==='servo')p.servo=Math.max(0,Math.min(1,value));else p.power=Math.max(-1,Math.min(1,value));}else if(x.role==='drive')p.dpow=value;else p.second=value;},
        step(dt){for(const p of pods){const m=p.m,t=opts.turns?.[m.key]??1;let want=0;
          if(m.second){want=((p.dpow+p.second)/2)*400*t;p.ticks+=(p.dpow-p.second)/2*dt*2800*(opts.reversed?.[m.key]?-1:1);}
          else if(m.steer?.kind==='servo'){if(p.servo!==null){const goal=(p.servo-.5)*rangeOf(m)*t;want=Math.max(-300,Math.min(300,(goal-p.deg)*8));}}
          else want=Math.sign(p.power)*Math.max(0,Math.abs(p.power)-.04)*520*t;
          p.speed+=(want-p.speed)*Math.min(1,dt/.05);p.deg+=p.speed*dt;if(!m.second)p.ticks+=p.dpow*dt*2800*(opts.reversed?.[m.key]?-1:1);}},
        angles(){return Object.fromEntries(pods.map(p=>[p.m.key,wrap(p.deg,360)]));},
        rolled(){return Object.fromEntries(pods.map(p=>[p.m.key,p.ticks]));},
        values(){const out={};for(const p of pods){const m=p.m,src=cross.has(m.key)?pods.find(q=>q.m.key===cross.get(m.key)):p,V=m.encoder?.voltage||3.3;
          if(m.encoder){const sense=opts.sense?.[src.m.key]??1,z=opts.zero?.[src.m.key]??1.1;out['a:'+m.encoder.name]=+(((z+sense*src.deg/360*V)%V+V)%V).toFixed(4);}
          out[`m:${m.drive.name}:pos`]=Math.round(p.ticks);if(m.second)out[`m:${m.second.name}:pos`]=Math.round(-p.ticks);}return out;}};}};
  const pairingApi=()=>{const P=root.DeckSwervePairing;return P?{...FALLBACK,...P}:FALLBACK;};
  // ---- a Torque-Debug-like link over the simulated pods: send / values / latest / running / listen / onEnd ----
  // C and M powers last 300 ms unless sent again (as on the robot); S positions stay; Q holds a steering module at a reading
  // (a plain proportional loop: the simulation is not the robot, so its gains are not used); X stops all of it.
  function simLink(sim,fb,{tick=20,auto=true}={}){let t=0,listeners=new Set(),ends=new Set(),timer=null,alive=true;const powers=new Map(),loops=new Map();
    const steerOf=name=>fb.modules.find(m=>m.steer?.name===name);
    const step=dt=>{t+=dt*1000;for(const [n,x] of powers)if(t-x.at>300){sim.command(n,0);powers.delete(n);}
      const v=sim.values();for(const [n,l] of loops){const now=v['a:'+l.sensor];if(!Number.isFinite(now))continue;const e=wrap(l.target-now,l.span),deg=e/l.span*360;sim.command(n,Math.abs(deg)<=l.tolDeg?0:Math.max(-.5,Math.min(.5,l.g*(deg/60+Math.sign(deg)*.06))));}
      sim.step(dt);const vals=sim.values();for(const fn of listeners)try{fn({t},vals);}catch{}};
    const api={send(line){if(!alive)return Promise.resolve(false);const f=String(line).split('\t');
        if(f[0]==='X'){for(const n of powers.keys())sim.command(n,0);powers.clear();for(const n of loops.keys())sim.command(n,0);loops.clear();}
        else if(f[0]==='C'||f[0]==='M'){const v=+f[2];loops.delete(f[1]);sim.command(f[1],v);if(v)powers.set(f[1],{at:t});else powers.delete(f[1]);}
        else if(f[0]==='S'){sim.command(f[1],+f[2]);}
        else if(f[0]==='Q'){const m=steerOf(f[1]);const span=+f[12]||m?.encoder?.voltage||3.3;loops.set(f[1],{sensor:f[2].replace(/^ana:/,''),target:+f[4],g:Math.sign(+f[5])||1,span,tolDeg:Math.max(1.5,(+f[11]||0)/span*360)});powers.delete(f[1]);}
        return Promise.resolve(true);},
      values:()=>sim.values(),latest:()=>({values:sim.values()}),running:()=>alive,listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},onEnd(fn){ends.add(fn);return ()=>ends.delete(fn);},
      angles:()=>sim.angles?.()||null,rolled:()=>sim.rolled?.()||null,step,
      end(){alive=false;clearInterval(timer);for(const fn of ends)try{fn();}catch{}}};
    if(auto)timer=setInterval(()=>step(tick/1000),tick);return api;}
  // ---- what a step needs from the readings ----
  // A module's steering angle (degrees, left +) from its encoder, zero and sense.
  const angleOf=(volts,zero,span,sense=1)=>K().steerAngle(volts,zero,span,sense);
  // What a pairing run measured, with which way positive power moved each module's encoder (g): +1 rising.
  function withSigns(result,pulses,samples,modules){const out={};for(const [k,v] of Object.entries(result?.pairs||{})){const i=pulses.findIndex(p=>p.module===k),s=samples[i],m=modules.find(x=>x.key===k),span=modules.find(x=>x.encoder?.name===v.encoder)?.encoder?.voltage||m?.encoder?.voltage||3.3;let g=null;
      if(v.encoder&&s&&Number.isFinite(s.after?.[v.encoder])&&Number.isFinite(s.before?.[v.encoder])){const d=wrap(s.after[v.encoder]-s.before[v.encoder],span),pw=pulses[i].actuators[0]?.value||1;if(Math.abs(d)>1e-3)g=Math.sign(d)*Math.sign(pw);}
      out[k]={encoder:v.encoder??null,moved:v.moved,sure:!!v.sure,...(g?{g}:{})};}return out;}
  // The configuration problems the end pop-up lists, in plain sentences: what pairing found, and every name Setup gives the
  // chassis that the robot's configuration does not have.
  function configProblems(fb,pairing,readout){const out=[];for(const p of pairing?.problems||[])out.push({kind:p.kind,text:p.text});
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
    const flipped=fb.modules.filter(m=>(pods[m.key]?.sense??pods[m.key]?.servoSense??1)<0||pods[m.key]?.diffSteer<0);if(states.directions?.state==='done')lines.push(flipped.length?`Steering was the other way round on ${flipped.map(m=>m.name.toLowerCase()).join(', ')}, and Torque corrected it.`:'Every module turns left when it is told to.');
    const tuned=fb.modules.filter(m=>pods[m.key]?.pid?.v);if(tuned.length)lines.push(`Steering tuned on ${tuned.map(m=>`${m.name.toLowerCase()} (a quarter turn in ${Number.isFinite(pods[m.key].pid.settle)?(+pods[m.key].pid.settle).toFixed(2):'—'} s)`).join(', ')}.`);
    const rev=fb.modules.filter(m=>pods[m.key]?.flippedDrive);if(states.wheels?.state==='done')lines.push(rev.length?`The drive motor was reversed on ${rev.map(m=>m.name.toLowerCase()).join(', ')}, so every wheel rolls forward now.`:'Every wheel rolls forward on forward power.');
    if(states.together?.state==='done')lines.push('All the wheels drive together forward, backward and to each side.');
    return lines;}
  // Pairing on the robot (or the simulated pods): each pulse of plan() in turn, its C and M powers sent again every 100 ms
  // while it lasts, every analog input watched (before, after, the most and least it read) and the hub's own port readings
  // kept beside them; then analyze(). null when stopped. -> {result, pairs (withSigns), pulses, samples}
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const snapA=v=>Object.fromEntries(Object.entries(v||{}).filter(([k])=>k.startsWith('a:')).map(([k,x])=>[k.slice(2),x]));
  const rawPorts=latest=>{const out={};for(const h of latest?.frame?.b||latest?.b||[])(h.a||[]).forEach((x,i)=>{if(Number.isFinite(x))out[`${h.h}:${i}`]=x;});return out;};
  async function measurePairing(link,modules,P,{stopped=()=>false,say=()=>{},sleep=pause}={}){const mods=modules.filter(m=>m.encoder),pulses=P.plan(mods,{}),samples=[];
    for(const [i,pl] of pulses.entries()){if(stopped())return null;say(i+1,pulses.length,modules.find(x=>x.key===pl.module)||{key:pl.module});
      await sleep(pl.settle*1000);const before=snapA(link.values()),max={...before},min={...before},raw0=rawPorts(link.latest?.());
      const off=link.listen?.((_f,v)=>{for(const [k,x] of Object.entries(snapA(v))){if(!(x<=max[k]))max[k]=x;if(!(x>=min[k]))min[k]=x;}});
      const cmd=a=>a.kind==='crservo'?'C':'M',on=pl.actuators.map(a=>a.kind==='servo'?`S\t${a.name}\t${a.value}`:`${cmd(a)}\t${a.name}\t${a.value}`),zero=pl.actuators.filter(a=>a.kind!=='servo').map(a=>`${cmd(a)}\t${a.name}\t0`);
      for(let n=0;n<Math.ceil(pl.seconds*10)&&!stopped();n++){for(const l of on)link.send(l);await sleep(100);}for(const l of zero)link.send(l);
      await sleep(pl.settle*1000);off?.();samples.push({before,after:snapA(link.values()),max,min,ports:{before:raw0,after:rawPorts(link.latest?.())}});}
    link.send('X');if(stopped())return null;const result=P.analyze(mods,pulses,samples);return {result,pairs:withSigns(result,pulses,samples,mods),pulses,samples};}
  const api={measurePairing,feedback,isSwerve,rowsFor,blocked,usableModules,NEEDS,LABELS,configProblems,resultLines,withSigns,simLink,pairingApi,FALLBACK,DATE,angleOf};
  if(typeof module==='object'&&module.exports){module.exports=api;return;}

  // ================= the pane =================
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const MARK={done:['✓','passed'],stopped:['–','canceled'],failed:['✗','failed'],skipped:['–','skipped'],blocked:['–','blocked'],now:[null,'running']};
  // host: {project() (the calibration's target: the simulated robot's own in simulation), realProject(), sim(), debug() (the
  //   robot's Torque Debug: send, values, listen, running), readout(), config() ({name, xml, names}), save(), setWheel(key,
  //   {reversed, enc}), setSteerZero(zero), tune(keys, names) (Promise of {key: {ok, text}}), stopTune(), putConfig({name, xml,
  //   renames}) (Promise of {ok, text}), needDebug(on), openManual()}
  function create({box,preview,dialog,host}){
    let run=null,asking=null,said='',sim=null,simLinkNow=null,popup=null,lastFb='',shown=false,liveOff=null,liveTimer=0;
    const P=()=>pairingApi(),C=()=>CF(),proj=()=>host.project(),fb=()=>feedback(host.realProject?.()||proj());
    const rec=()=>{const p=proj(),c=p.calibration||(p.calibration={});return c.chassis||(c.chassis={});},podRec=k=>{const r=rec();r.pods??={};return r.pods[k]??={};};
    const kept=()=>rec().swerveRun||null,states=()=>run?.states||kept()?.rows||{};
    const pairs=()=>rec().pairing?.pairs||null;
    // The link the run drives: the robot's Torque Debug, or the simulated pods when no robot is connected.
    const link=()=>{if(!host.sim())return host.debug();if(!simLinkNow){const f=fb();sim=P().simPods(f.modules,root.__torqueSwerveSim||{});simLinkNow=simLink(sim,f);}return simLinkNow;};
    const send=line=>link()?.send?.(line);
    const encName=m=>pairs()?.[m.key]?.encoder||m.encoder?.name||null;
    const spanOf=m=>m.encoder?.voltage||3.3;
    const reversed=m=>{const x=rec().pods?.[m.key];if(host.sim()&&typeof x?.simReversed==='boolean')return x.simReversed;return !!(host.realProject?.()||proj()).robot?.devices?.[m.key]?.reversed;};
    const servoRange=m=>{const id=(host.realProject?.()||proj()).robot?.wiring?.devices?.['robot.'+m.steer?.key]?.model;return root.DeckActuators?.MODELS?.[id]?.range||350;};
    const say=t=>{said=t;const el=box.querySelector('[data-swr-status]');if(el)el.textContent=t;};
    const stopped=()=>!run||run.stop;
    // Re-sends a power every 100 ms for ms milliseconds (Torque Debug lets a power go after 300 ms), then 0.
    async function pulse(lines,ms,off){const t0=performance.now();while(!stopped()&&performance.now()-t0<ms){for(const l of lines)send(l);await sleep(100);}for(const l of off)send(l);}
    // Holds a coaxial module at an angle from straight with Torque Debug's loop (DeckChassisCal.steerLoop), or a position servo there.
    function hold(m,deg){const x=rec().pods?.[m.key]||{};
      if(m.steer?.kind==='servo'){const s=rec().steer?.straight?.[m.steer.name]??.5,pos=Math.max(0,Math.min(1,s+(x.servoSense||1)*deg/servoRange(m)));send(`S\t${m.steer.name}\t${pos.toFixed(4)}`);return true;}
      const n=encName(m),z=rec().steer?.zero?.[n];if(!m.steer||!n||!Number.isFinite(z))return false;const span=spanOf(m),target=K().steerTarget(z,deg,span,x.sense||1),g=x.pid?.g??pairs()?.[m.key]?.g??1;
      const pid=x.pid?.v===6&&x.pid.leadP>0&&!host.sim()?x.pid:undefined;send(K().steerLoop({servo:m.steer.name,name:n},target,g,span,pid,2));return true;}
    const angleNow=(m,v)=>{const n=encName(m),z=rec().steer?.zero?.[n];return n&&Number.isFinite(v['a:'+n])&&Number.isFinite(z)?angleOf(v['a:'+n],z,spanOf(m),rec().pods?.[m.key]?.sense||1):NaN;};
    // Waits until every held module is near its angle, or ms passes.
    async function settle(mods,deg,ms=2500){const t0=performance.now();while(!stopped()&&performance.now()-t0<ms){const v=link().values()||{};if(mods.every(m=>m.steer?.kind==='servo'||!m.encoder||Math.abs(wrapDeg(angleNow(m,v)-deg))<6))break;await sleep(80);}await sleep(250);}
    const wrapDeg=d=>wrap(d,360);
    // The student's answer to the question on screen.
    function ask(q){return new Promise(res=>{asking={...q,res};paint();});}
    function answer(v){const a=asking;asking=null;a?.res(v);paint();}
    // ---- the steps ----
    async function stepPair(f){const mods=f.modules.filter(m=>m.encoder),got=await measurePairing(link(),f.modules,P(),{stopped,say:(i,n,m)=>say(`Turning ${modWords(m)} a little to see which encoder moves (${i} of ${n})…`)});
      if(!got)return {state:'stopped'};const res=got.result,r=rec();r.pairing={at:new Date().toISOString(),pairs:got.pairs,problems:res.problems||[]};save();
      const lost=mods.filter(m=>!r.pairing.pairs[m.key]?.encoder),bad=res.problems?.length||0;
      return {state:lost.length===mods.length?'failed':'done',text:lost.length?`No encoder moved with ${lost.map(m=>m.name.toLowerCase()).join(', ')}. The steps that steer ${lost.length>1?'those modules':'that module'} leave it out.`:bad?`Found every module’s encoder. ${bad} configuration problem${bad>1?'s':''} kept for the end.`:'Found every module’s encoder, as the configuration names them.'};}
    async function stepStraight(f){const mods=usableModules(f,pairs()),coax=mods.filter(m=>m.steer&&m.encoder),servos=mods.filter(m=>m.steer?.kind==='servo'),diffBare=mods.filter(m=>m.second&&!m.encoder),diffEnc=mods.filter(m=>m.second&&m.encoder);
      for(const m of servos){const s=rec().steer?.straight?.[m.steer.name]??.5;run.servo[m.key]=s;send(`S\t${m.steer.name}\t${s.toFixed(4)}`);}
      send('X');for(const m of servos)send(`S\t${m.steer.name}\t${run.servo[m.key].toFixed(4)}`);
      const a=await ask({id:'straight',kind:'straight',servos:servos.map(m=>m.key)});if(a===null)return {state:'stopped'};
      const v=link().values()||{},r=rec(),zero={...(r.steer?.zero||{})},straight={...(r.steer?.straight||{})};
      for(const m of [...coax,...diffEnc]){const n=encName(m);if(!Number.isFinite(v['a:'+n]))return {state:'failed',text:`No reading came from ${n}. Check its cable, then run this again.`};zero[n]=+v['a:'+n].toFixed(4);}
      for(const m of servos)straight[m.steer.name]=+run.servo[m.key].toFixed(4);
      if(diffBare.length)run.session=Object.fromEntries(diffBare.map(m=>[m.key,{a:v[`m:${m.drive.name}:pos`],b:v[`m:${m.second.name}:pos`]}]));
      r.steer={...r.steer,at:new Date().toISOString(),zero,...(servos.length?{straight}:{})};for(const m of mods){const x=podRec(m.key);delete x.left;delete x.right;}
      if(!host.sim()&&Object.keys(zero).length)host.setSteerZero?.(zero);save();
      return {state:'done',session:diffBare.length>0,text:diffBare.length?'Kept until the robot is turned off: point the wheels straight each time it is turned on.':`Straight ahead is set for ${mods.length} module${mods.length>1?'s':''}.`};}
    // Turns every module a quarter turn left (or, for a differential module, until its encoder or its motors say so).
    async function turnLeft(mods,deg=90){const loops=[];
      for(const m of mods)if(m.steer)hold(m,deg);
      const diffs=mods.filter(m=>m.second);if(diffs.length){const v0=link().values()||{},start=Object.fromEntries(diffs.map(m=>[m.key,m.encoder?v0['a:'+encName(m)]:(v0[`m:${m.drive.name}:pos`]+v0[`m:${m.second.name}:pos`])/2]));
        const t0=performance.now(),going=new Set(diffs.map(m=>m.key));while(!stopped()&&going.size&&performance.now()-t0<(deg?1500:2500)){const v=link().values()||{};
          for(const m of diffs){if(!going.has(m.key))continue;const way=(rec().pods?.[m.key]?.diffSteer||1)*Math.sign(deg||1),pw=(.2*way).toFixed(2);
            const moved=m.encoder?Math.abs(wrap(v['a:'+encName(m)]-start[m.key],spanOf(m))/spanOf(m)*360):NaN;if(m.encoder&&moved>=Math.abs(deg||90)||!m.encoder&&performance.now()-t0>500){send(`M\t${m.drive.name}\t0`);send(`M\t${m.second.name}\t0`);going.delete(m.key);run.diffMoved[m.key]=m.encoder?wrap(v['a:'+encName(m)]-start[m.key],spanOf(m)):0;continue;}
            send(`M\t${m.drive.name}\t${pw}`);send(`M\t${m.second.name}\t${pw}`);}await sleep(100);}
        for(const m of diffs){send(`M\t${m.drive.name}\t0`);send(`M\t${m.second.name}\t0`);}}
      await settle(mods.filter(m=>m.steer),deg);return loops;}
    // Back to straight: the coaxial ones are held at 0; a differential one turns back as far as it went.
    async function backStraight(mods){for(const m of mods)if(m.steer)hold(m,0);
      const diffs=mods.filter(m=>m.second);for(const m of diffs){const v0=link().values()||{},enc=m.encoder,start=enc?v0['a:'+encName(m)]:0,want=enc?-(run.diffMoved[m.key]||0):0,ref=run.session?.[m.key];const t0=performance.now();
        while(!stopped()&&performance.now()-t0<2000){const v=link().values()||{};let left;if(enc)left=want-wrap(v['a:'+encName(m)]-start,spanOf(m));else if(ref)left=-(((v[`m:${m.drive.name}:pos`]+v[`m:${m.second.name}:pos`])/2)-(ref.a+ref.b)/2);else break;
          if(Math.abs(left)<(enc?.02:15))break;const pw=(.15*Math.sign(left)*(enc?Math.sign(run.diffSign?.[m.key]||1):1)).toFixed(2);send(`M\t${m.drive.name}\t${pw}`);send(`M\t${m.second.name}\t${pw}`);await sleep(100);}
        send(`M\t${m.drive.name}\t0`);send(`M\t${m.second.name}\t0`);}
      await settle(mods.filter(m=>m.steer),0);}
    async function stepDirections(f){let mods=usableModules(f,pairs());run.diffMoved={};run.diffSign={};
      for(let round=0;round<2;round++){say(round?'Turning the corrected modules a quarter turn to the left…':'Turning every module a quarter turn to the left…');await turnLeft(mods,90);if(stopped())return {state:'stopped'};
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
    async function stepTune(f){if(host.sim())return {state:'skipped',needsRobot:true,text:'Reconnect the robot to measure this check.'};
      const mods=usableModules(f,pairs()).filter(m=>m.steer?.kind==='crservo'&&m.encoder);if(!mods.length)return {state:'skipped',text:'No module has a continuous servo and an encoder to tune.'};
      say('Tuning every module’s steering. This takes about two minutes, one module measuring at a time…');
      const names=Object.fromEntries(mods.map(m=>[m.key,encName(m)])),out=await host.tune(mods.map(m=>m.key),names);if(stopped())return {state:'stopped'};
      const bad=mods.filter(m=>!out?.[m.key]?.ok);return bad.length?{state:'failed',text:bad.map(m=>`${m.name}: ${out?.[m.key]?.text||'it did not finish.'}`).join(' ')}:{state:'done',text:`Tuned ${mods.length} module${mods.length>1?'s':''}.`};}
    async function stepWheels(f){const mods=f.modules;for(const m of mods)if(m.steer)hold(m,0);await settle(mods.filter(m=>m.steer),0,1500);
      const v0=link().values()||{};say('Spinning every wheel slowly forward…');
      const line=(m,p)=>m.second?[`M\t${m.drive.name}\t${(p*(rec().pods?.[m.key]?.diffDrive||1)).toFixed(2)}`,`M\t${m.second.name}\t${(-p*(rec().pods?.[m.key]?.diffDrive||1)).toFixed(2)}`]:[`M\t${m.drive.name}\t${(p*(reversed(m)?-1:1)).toFixed(2)}`];
      run.rolling=true;await pulse(mods.flatMap(m=>line(m,.25)),1000,mods.flatMap(m=>line(m,0)));run.rolling=false;if(stopped()){send('X');return {state:'stopped'};}
      const v1=link().values()||{},ticks=Object.fromEntries(mods.map(m=>[m.key,(v1[`m:${m.drive.name}:pos`]-v0[`m:${m.drive.name}:pos`])*(m.second?1:reversed(m)?-1:1)]));
      const a=await ask({id:'wheels',kind:'mark',modules:mods.map(m=>m.key),q:'Did every wheel roll forward?',yes:'Yes, every one',no:'No, some rolled backward',pick:'Mark the wheels that rolled backward'});if(a===null){send('X');return {state:'stopped'};}
      const back=new Set(a);for(const m of mods){const x=podRec(m.key),t=ticks[m.key],enc=Number.isFinite(t)&&Math.abs(t)>2?(t<0?-1:1):undefined;
        if(m.second){if(back.has(m.key))x.diffDrive=-(x.diffDrive||1);else x.diffDrive=x.diffDrive||1;x.drive=true;continue;}
        const rev=back.has(m.key)?!reversed(m):reversed(m);if(back.has(m.key))x.flippedDrive=true;else delete x.flippedDrive;
        if(host.sim()){x.simReversed=rev;x.drive=true;if(enc)x.enc=enc;}else host.setWheel(m.key,{reversed:rev,...(enc?{enc}:{})});}
      save();send('X');return {state:'done',text:back.size?`Reversed ${[...back].map(k=>mods.find(m=>m.key===k).name.toLowerCase()).join(', ')}, so every wheel rolls forward now.`:'Every wheel rolls forward on forward power.'};}
    async function stepTogether(f){const mods=usableModules(f,pairs()),ch=K().chassisOf(host.realProject?.()||proj(),C()),moves=K().togetherMoves(ch),r=rec();r.moves={};
      for(const mv of moves){if(stopped())return {state:'stopped'};say(`${mv.label}: pointing the wheels…`);for(const m of mods)hold(m,mv.deg||0);await settle(mods,mv.deg||0,2000);
        const pw=mods.map(m=>`M\t${m.drive.name}\t${(.3*(reversed(m)?-1:1)*(mv.wheels.find(w=>w.key===m.key)?.power??1)).toFixed(2)}`);say(`${mv.label}…`);
        run.rolling=true;await pulse(pw,1000,mods.map(m=>`M\t${m.drive.name}\t0`));run.rolling=false;if(stopped()){send('X');return {state:'stopped'};}
        const a=await ask({id:'together',kind:'yesno',q:`${mv.label}: did every wheel do this? Every wheel ${mv.wheels[0]?.does||'rolls'}.`,yes:'Yes, all of them',no:'No, one did not'});
        if(a===null){send('X');return {state:'stopped'};}if(!a){for(const m of mods)hold(m,0);await settle(mods,0,1500);send('X');save();return {state:'failed',text:`${mv.label}: one wheel did something else. Run Wheel directions again, then this.`};}
        r.moves[mv.id]=true;save();}
      for(const m of mods)hold(m,0);await settle(mods,0,1500);send('X');return {state:'done',text:'Forward, backward, left and right all drive together.'};}
    const STEPS={pair:stepPair,straight:stepStraight,directions:stepDirections,tune:stepTune,wheels:stepWheels,together:stepTogether};
    // ---- running ----
    function keep(){const r=rec();r.swerveRun={at:new Date().toISOString(),sim:host.sim(),rows:JSON.parse(JSON.stringify(run.states))};save();}
    const save=()=>host.save();
    async function start(only=null){if(run)return;const f=fb();if(!f)return;popup=null;said='';const rows=rowsFor(f),prev=kept()?.rows||{};
      run={stop:false,only,states:only?{...prev}:{},servo:{},diffMoved:{},session:null};if(!host.sim())host.needDebug?.(true);
      if(!host.sim()&&!host.debug()?.running?.()){run=null;said='Torque Debug is not running on the robot yet. Wait until Calibrate says it is, then press it again.';return paint();}
      for(const row of rows)if(!only||row.id===only){if(row.skip)run.states[row.id]={state:'skipped',text:row.skip};else if(!only)delete run.states[row.id];}
      paint();
      try{for(const row of rows){if(run.stop)break;if(only&&row.id!==only)continue;if(row.skip||row.id==='results')continue;
          const why=blocked(row.id,run.states,row.id==='pair'?null:usableModules(f,pairs()));if(why){run.states[row.id]={state:'blocked',text:why};if(only)break;continue;}
          run.now=row.id;run.states[row.id]={state:'now'};paint();let out;try{out=await STEPS[row.id](f);}catch(e){send('X');out={state:'failed',text:`It stopped: ${e?.message||e}`};}
          run.states[row.id]=run.stop?{state:'stopped',text:'Stopped.'}:out;keep();paint();}
        if(!run.stop&&!only)run.states.results={state:'done'};
      }finally{send('X');const was=run;run=null;asking=null;if(was){if(was.stop)for(const [k,v] of Object.entries(was.states))if(v.state==='now')was.states[k]={state:'stopped',text:'Stopped.'};const r=rec();r.swerveRun={at:new Date().toISOString(),sim:host.sim(),rows:was.states};save();}
        said='';paint();if(was&&!was.stop&&!only)endPopup();}}
    function stop(){if(!run)return;run.stop=true;send('X');host.stopTune?.();if(asking){const a=asking;asking=null;a.res(null);}paint();}
    // ---- the end pop-up: Torque found an error with your configuration ----
    function endPopup(){const f=fb(),probs=configProblems(f,rec().pairing,host.readout?.());if(!probs.length||!dialog)return;
      const cfg=host.config?.()||null,fixes=cfg?.xml?P().fixes(f.modules,rec().pairing,cfg.xml):[],kind=f.family,name=P().configName(kind,new Date(),cfg?.names||[]);
      popup={probs,fixes,name,cfg};showPopup();}
    function showPopup(){if(!popup||!dialog)return;const {probs,fixes,name}=popup,can=fixes.length>0&&!!popup.cfg?.xml;
      dialog.innerHTML=`<form method="dialog"><h2 id="cal-swerve-config-title">Torque found an error with your configuration</h2><ul class="swr-problems">${probs.map(p=>`<li>${esc(p.text)}</li>`).join('')}</ul>
        ${can?`<p>Do you allow it to make its own?</p><p class="hint">Torque puts “${esc(name)}” on the robot with ${fixes.map(x=>esc(x.text)).join(' ')} It becomes the active configuration and the robot restarts. “${esc(popup.cfg.name)}” stays on the robot as it is.${host.sim()?' Nothing is written to a robot in simulation.':''}</p>`:'<p class="hint">Torque cannot fix these by itself. Change them in Setup → Configure.</p>'}
        <p class="hint" role="status" data-swr-popup-said></p><div class="button-row">${can?`<button type="button" class="primary" data-swr-popup="make">Make ${esc(name)}</button><button type="button" class="secondary" data-swr-popup="later">Not now</button>`:'<button type="button" class="primary" data-swr-popup="later">Close</button>'}</div></form>`;
      if(!dialog.open)dialog.showModal();dialog.querySelector('[data-swr-popup]')?.focus();}
    async function allow(){if(!popup)return;const {fixes,name,cfg}=popup,el=dialog.querySelector('[data-swr-popup-said]'),btns=[...dialog.querySelectorAll('button')];let xml;
      try{xml=P().fixedConfig(cfg.xml,fixes);}catch(e){if(el)el.textContent=e.message;return;}
      const renames=Object.fromEntries(fixes.filter(x=>x.kind==='rename').map(x=>[x.from,x.to]));
      if(host.sim()){const r=rec();r.wouldWrite={at:new Date().toISOString(),name,xml,renames};remapZero(renames);save();dialog.close();said=`In simulation nothing is written to a robot. On the real robot Torque would put “${name}” on it with ${fixes.map(x=>x.text).join(' ')}`;popup=null;return paint();}
      for(const b of btns)b.disabled=true;if(el)el.textContent=`Putting “${name}” on the robot. The robot restarts…`;
      const out=await host.putConfig({name,xml,renames,fixes}).catch(e=>({ok:false,text:e?.message||String(e)}));
      if(!out?.ok){for(const b of btns)b.disabled=false;if(el)el.textContent=out?.text||'It was not written.';return;}
      remapZero(renames);const r=rec();if(r.pairing){r.pairing.problems=[];for(const m of fb().modules){const p=r.pairing.pairs[m.key];if(p?.encoder&&renames[p.encoder])p.encoder=renames[p.encoder];}}save();
      dialog.close();popup=null;said=out.text;paint();}
    // The zero kept by the name an encoder had goes with it to its new name.
    function remapZero(renames){const r=rec(),z=r.steer?.zero;if(!z||!Object.keys(renames).length)return;const next={};for(const [n,v] of Object.entries(z))next[Object.hasOwn(renames,n)?renames[n]:n]=v;r.steer.zero=next;}
    // ---- drawing ----
    function stateWord(x,i,why){const [mark,word]=MARK[x?.state]||[String(i+1),'not run yet'];return [mark||String(i+1),x?.needsRobot?'Reconnect the robot to measure this check.':x?.text&&x.state!=='done'?x.text:word];}
    function rowsHtml(f){const rows=rowsFor(f),st=states(),busy=!!run,offline=host.sim();
      return `<div data-swr-phases><h3>Checks for this run</h3><ol class="cal-phase-list">${rows.map((row,i)=>{const x=st[row.id],[mark,word]=stateWord(x,i);
        const why=busy?'A run is going on. Stop it first.':row.skip||blocked(row.id,st,row.id==='pair'?null:usableModules(f,pairs()));
        const needsRobot=row.id==='tune'&&offline&&!row.skip,verb=offline?'Run in simulation':!x||['blocked','skipped'].includes(x.state)?'Run':'Run again';
        const again=row.id==='results'?'':needsRobot?'<small class="hint">Reconnect the robot to measure this check.</small>':busy&&run.now===row.id?'':`<button type="button" class="secondary" data-swr-rerun="${row.id}" aria-label="${esc(verb)}: ${esc(row.label)}"${why?` disabled title="${esc(why)}"`:''}>${esc(verb)}</button>`;
        return `<li data-phase="${row.id}" data-state="${x?.state||'todo'}"${x?.state==='now'?' aria-current="step"':''}><span class="fca-mark" aria-hidden="true">${esc(mark)}</span><div class="fca-phase-name"><span>${esc(row.label)}</span><small>${esc(x?.state==='now'?'running':row.skip&&!x?row.skip:word)}</small></div>${again}</li>`;}).join('')}</ol></div>`;}
    // The question or instruction of the step running now.
    function askHtml(f){if(!asking)return run?`<p role="status" data-swr-status>${esc(said||'Starting…')}</p>`:'';const a=asking,mods=f.modules;
      if(a.kind==='straight'){const servos=mods.filter(m=>a.servos.includes(m.key)),coax=mods.filter(m=>!a.servos.includes(m.key)&&m.encoder),bare=mods.filter(m=>m.second&&!m.encoder);
        return `<div data-swr-ask="straight"><p>${servos.length?'Torque moved each steering servo to its middle. Press the arrows until every wheel points straight ahead, bevel gears all on the same side, then press Set straight.':'Turn every wheel by hand until it points straight ahead, bevel gears all on the same side, then press Set straight.'}</p>
          ${coax.length?`<ul class="cal-sense-rows">${coax.map(m=>`<li><b>${esc(m.name)}</b> <code>${esc(encName(m))}</code>: <span class="reading" data-swr-volts="${esc(encName(m))}"></span> V</li>`).join('')}</ul>`:''}
          ${servos.length?`<ul class="swr-nudges">${servos.map(m=>`<li><b>${esc(m.name)}</b><div class="button-row"><button type="button" class="secondary" data-swr-nudge="${m.key}" data-by="-0.01" aria-label="${esc(m.name)}: turn right">Right</button><button type="button" class="secondary" data-swr-nudge="${m.key}" data-by="-0.002" aria-label="${esc(m.name)}: a little right">A little right</button><button type="button" class="secondary" data-swr-nudge="${m.key}" data-by="0.002" aria-label="${esc(m.name)}: a little left">A little left</button><button type="button" class="secondary" data-swr-nudge="${m.key}" data-by="0.01" aria-label="${esc(m.name)}: turn left">Left</button></div></li>`).join('')}</ul>`:''}
          ${bare.length?'<p class="hint">Without an encoder on the module, Torque keeps the drive motors’ counts as straight until the robot is turned off.</p>':''}
          <div class="button-row"><button type="button" class="primary" data-swr-answer="yes">Set straight</button><button type="button" class="secondary" data-swr="stop">Stop</button></div></div>`;}
      if(a.kind==='mark'){const marking=a.marking;return `<div data-swr-ask="${a.id}"><p><b>${esc(a.q)}</b></p>${marking?`<fieldset class="swr-mark"><legend>${esc(a.pick)}</legend>${mods.filter(m=>a.modules.includes(m.key)).map(m=>`<label><input type="checkbox" data-swr-mark="${m.key}"${a.picked?.has(m.key)?' checked':''}> ${esc(m.name)}</label>`).join('')}</fieldset>
          <div class="button-row"><button type="button" class="primary" data-swr-answer="marked"${a.picked?.size?'':' disabled title="Mark at least one module first."'}>Done</button><button type="button" class="secondary" data-swr-answer="unmark">Back</button></div>`
        :`<div class="button-row"><button type="button" class="primary" data-swr-answer="yes">${esc(a.yes)}</button><button type="button" class="secondary" data-swr-answer="no">${esc(a.no)}</button></div>`}</div>`;}
      return `<div data-swr-ask="${a.id}"><p><b>${esc(a.q)}</b></p><div class="button-row"><button type="button" class="primary" data-swr-answer="yes">${esc(a.yes)}</button><button type="button" class="secondary" data-swr-answer="no">${esc(a.no)}</button></div></div>`;}
    // The robot from above: each module where it is, its wheel at the angle Torque knows (the simulation's own, or the
    // encoder's from straight); a module to mark is a button.
    function previewHtml(f){const r=(host.realProject?.()||proj()).robot||{},lay=C().moduleLayout(r),L=(r.length||17)/2,W=(r.width||17)/2,v=link0()?.values?.()||{},simA=host.sim()?simLinkNow?.angles?.():null,rolled=host.sim()?simLinkNow?.rolled?.():null;
      const s=100/Math.max(L,W,1),marking=asking?.kind==='mark'&&asking.marking;
      const mod=m=>{const at=lay.find(x=>x.key===m.key)||{x:0,y:0},cx=-at.y*s,cy=-at.x*s,deg=simA?simA[m.key]:angleNow(m,v),known=Number.isFinite(deg),pick=marking&&asking.modules.includes(m.key),on=pick&&asking.picked?.has(m.key);
        const spin=run?.rolling&&rolled?Math.sign((rolled[m.key]||0)-(run.rolled0?.[m.key]||0)):0;
        return `<g class="swr-mod${on?' on':''}" transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})"${pick?` data-swr-pick="${m.key}" role="checkbox" tabindex="0" aria-checked="${on}" aria-label="${esc(m.name)}"`:''}><circle r="22" class="swr-mod-ring"/><g transform="rotate(${known?(-deg).toFixed(1):0})"><rect x="-7" y="-15" width="14" height="30" rx="3" class="swr-wheel${known?'':' unknown'}"/>${spin?`<path d="${spin>0?'M0 -26 l-5 7 h10z':'M0 26 l-5 -7 h10z'}" class="swr-roll"/>`:''}</g><text y="38" text-anchor="middle">${esc(m.name)}</text></g>`;};
      return `<svg viewBox="-150 -150 300 300" role="img" aria-label="The modules from above, front at the top"><rect x="${(-W*s).toFixed(1)}" y="${(-L*s).toFixed(1)}" width="${(2*W*s).toFixed(1)}" height="${(2*L*s).toFixed(1)}" rx="10" class="swr-frame"/><path d="M-8 ${(-L*s-6).toFixed(1)} l8 -10 l8 10" class="swr-front"/>${f.modules.map(mod).join('')}</svg>`;}
    const link0=()=>host.sim()?simLinkNow:host.debug();
    function paint(){if(!box||!shown)return;const f=fb();if(!f){box.innerHTML='';return;}const offline=host.sim(),rows=rowsFor(f),st=states();
      if(run&&run.rolling&&!run.rolled0)run.rolled0=simLinkNow?.rolled?.();if(run&&!run.rolling)run.rolled0=null;
      const head=`<h2>Chassis tuning</h2>${offline?'<p class="hint" data-swr-sim>No robot is connected, so this runs on the simulated robot. Nothing it measures is saved as the real robot’s.</p>':''}`;
      const go=run?`<div class="button-row"><button type="button" class="primary" data-swr="stop">Stop</button></div>`:`<div class="button-row"><button type="button" class="primary" data-swr="start"${host.blocked?.()?` disabled title="${esc(host.blocked())}"`:''}>Run Chassis Tuning</button></div>`;
      const results=!run&&st.results?.state==='done'?`<h3>Results</h3><ul class="fca-results" data-swr-results>${resultLines(f,rec(),st,{sim:offline}).map(l=>`<li>${esc(l)}</li>`).join('')}</ul>`:'';
      const html=`${head}${go}${askHtml(f)}${rowsHtml(f)}${results}${!run&&said?`<p class="notice" role="status" data-swr-said>${esc(said)}</p>`:''}<p class="hint">Manual tuning → Chassis tuning has these steps one at a time. <button type="button" class="text-button" data-swr="manual">Open it</button></p>`;
      if(box.dataset.html!==html){const focus=document.activeElement?.closest?.('[data-swr],[data-swr-answer],[data-swr-rerun],[data-swr-nudge],[data-swr-mark]'),key=focus?[...focus.attributes].filter(a=>a.name.startsWith('data-swr')).map(a=>`[${a.name}="${CSS.escape(a.value)}"]`).join(''):'';box.dataset.html=html;box.innerHTML=html;if(key)box.querySelector(key)?.focus({preventScroll:true});}
      livePaint();}
    function livePaint(){if(!shown)return;const f=fb();if(!f)return;if(preview){const h=previewHtml(f);if(preview._h!==h){preview._h=h;preview.innerHTML=h;}}
      const v=link0()?.values?.()||{};for(const el of box.querySelectorAll('[data-swr-volts]')){const x=v['a:'+el.dataset.swrVolts],t=Number.isFinite(x)?x.toFixed(3):'—';if(el.textContent!==t)el.textContent=t;}}
    function toggleMark(key){if(!asking?.marking)return;const s=asking.picked||(asking.picked=new Set());if(s.has(key))s.delete(key);else s.add(key);paint();}
    box?.addEventListener('click',e=>{const t=e.target.closest('[data-swr],[data-swr-answer],[data-swr-rerun],[data-swr-nudge]');if(!t||t.disabled)return;
      if(t.dataset.swr==='start')return void start();if(t.dataset.swr==='stop')return stop();if(t.dataset.swr==='manual')return host.openManual?.();
      if(t.dataset.swrRerun)return void start(t.dataset.swrRerun);
      if(t.dataset.swrNudge){const m=fb().modules.find(x=>x.key===t.dataset.swrNudge);if(!m||!run)return;run.servo[m.key]=Math.max(0,Math.min(1,(run.servo[m.key]??.5)+(+t.dataset.by)*((rec().pods?.[m.key]?.servoSense)||1)));send(`S\t${m.steer.name}\t${run.servo[m.key].toFixed(4)}`);return;}
      const a=t.dataset.swrAnswer;if(!asking)return;
      if(asking.kind==='mark'){if(a==='yes')return answer([]);if(a==='no'){asking.marking=true;asking.picked=new Set();return paint();}if(a==='unmark'){asking.marking=false;return paint();}if(a==='marked')return answer([...asking.picked||[]]);}
      if(a==='yes')return answer(true);if(a==='no')return answer(false);});
    box?.addEventListener('change',e=>{const k=e.target.dataset?.swrMark;if(k)toggleMark(k);});
    preview?.addEventListener('click',e=>{const g=e.target.closest('[data-swr-pick]');if(g)toggleMark(g.dataset.swrPick);});
    preview?.addEventListener('keydown',e=>{const g=e.target.closest('[data-swr-pick]');if(g&&(e.key===' '||e.key==='Enter')){e.preventDefault();toggleMark(g.dataset.swrPick);}});
    dialog?.addEventListener('click',e=>{const b=e.target.closest('[data-swr-popup]');if(!b||b.disabled)return;if(b.dataset.swrPopup==='make')return void allow();popup=null;dialog.close();});
    // The live readings redraw the preview and the volts a few times a second while the pane shows.
    function shownSet(on){on=!!on;if(on===shown)return;shown=on;clearInterval(liveTimer);if(on){liveTimer=setInterval(livePaint,120);paint();}else{stop();if(dialog?.open&&!popup)dialog.close();}
      host.needDebug?.(on&&!host.sim());}
    return {paint,shown:shownSet,start,stop,running:()=>!!run,state:()=>({running:!!run,asking:asking?{id:asking.id,kind:asking.kind}:null,states:states(),popup:popup?{name:popup.name,problems:popup.probs.map(p=>p.text)}:null}),
      // The simulated robot starts afresh (another robot, or the robot connected again).
      reset(){if(run)stop();simLinkNow?.end();simLinkNow=null;sim=null;}};}
  root.DeckSwerveRun={...api,create};
})(typeof globalThis==='object'?globalThis:this);
