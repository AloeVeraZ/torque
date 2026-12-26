'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const H=require('../ui/calibration-history.js'),T=require('../ui/sim-tune.js'),CT=require('../ui/chassis-tune.js');
const I=require('../ui/imu-drive-cal.js'),A=require('../ui/field-camera-auto.js');
const names=['front left','front right','back left','back right'],keys=CT.CORNERS;
const mapping=Object.fromEntries(keys.map((k,i)=>[k,names[i]]));
const still={n:18,rate:.2,sd:.15},heading={axis:'Z',still};
const current={result:'on',amps:.42,idle:[0,0],during:[.42,.42],idleAmps:0,samples:2};
const motorRun={axis:'Z',motors:Object.fromEntries(names.map(n=>[n,{breakaway:.75,testedPower:.75,encoderTicks:32,rotation:{out:Object.fromEntries(names.map(k=>[k,k===n?32:0])),back:Object.fromEntries(names.map(k=>[k,k===n?-32:0])),seconds:.2,returnSeconds:.2,returnCurrent:current},movedBy:'encoder',currentResult:'on',current,ampsAtBreakaway:.42}])),
  evidence:{heading,encoders:Object.fromEntries(names.map(n=>[n,{role:'drive',status:'observed',sign:1}]))}};
const row=(state,run={})=>({state,run});
test('recorded check evidence travels in the robot file, keeping simulated and physical measurements distinct',()=>{
  const original={options:{checks:['imu-still','motor-encoder']},rows:{checks:row('done',{still}),wheels:row('done',motorRun)}};
  original.rows.checks.measuredAt='2026-12-11T19:00:00Z';
  original.rows.checks.review={at:'2026-12-11T20:00:00Z',state:'done'};
  const cal=T.sanitize(JSON.parse(JSON.stringify({tuningProgress:{'control-hub':original,simulation:{...original,rows:{checks:row('failed',{still:{...still,rate:20}})}}}})));
  const portable={setupId:'imported-on-another-computer',calibration:cal};
  assert.deepEqual(Object.keys(H.progress(portable).rows.wheels.run.motors),names);
  assert.equal(H.progress(portable).rows.checks.measuredAt,original.rows.checks.measuredAt);
  assert.deepEqual(H.progress(portable).rows.checks.review,original.rows.checks.review);
  assert.equal(H.recheck('wheels',H.progress(portable).rows.wheels).state,'done');
  assert.equal(H.recheck('checks',H.progress(portable).rows.checks).state,'done');
  assert.equal(H.recheck('checks',H.progress(portable,'simulation').rows.checks).state,'failed');
  assert.equal(H.progress(portable,'motionmodule'),null);
  assert.equal(H.recheck('checks',row('done')),null,'a saved pass mark alone cannot verify a reading');
  assert.equal(H.recheck('wheels',row('done',{...motorRun,motors:{}})),null);
  const failed=structuredClone(motorRun);failed.evidence.encoders[names[2]].status='unavailable';
  assert.equal(H.recheck('wheels',row('done',failed)).state,'incomplete');
});
test('old motor passes keep their readings and need a fresh check when per-pulse current is missing',()=>{
  const stale=structuredClone(motorRun);
  for(const m of Object.values(stale.motors)){delete m.current;delete m.currentResult;}
  const saved=T.sanitize({tuningProgress:{'control-hub':{rows:{wheels:row('done',stale),results:row('done')}}}});
  const restored=H.progress({calibration:saved});
  assert.deepEqual(restored.rows.wheels.run.motors,stale.motors);
  assert.equal(restored.rows.wheels.state,'incomplete');assert.equal(restored.rows.results.state,'incomplete');
  assert.equal(H.recheck('wheels',restored.rows.wheels),null);
  assert.match(restored.rows.wheels.issue,/Reconnect/);
});
test('a saved unplugged port still fails offline with its encoder ticking and other ports measured',()=>{
  const failed=structuredClone(motorRun),first=failed.motors[names[0]];
  Object.assign(first,{port:'Control Hub port 0',breakaway:null,testedPower:1,encoderTicks:44,movedBy:null,currentResult:'off',
    current:{...current,amps:0,result:'off',during:[0,0]},ampsAtBreakaway:null});
  const saved=JSON.parse(JSON.stringify(T.sanitize({tuningProgress:{'control-hub':{rows:{wheels:row('failed',failed)}}}})));
  const result=H.recheck('wheels',H.progress({calibration:saved}).rows.wheels);
  assert.equal(result.state,'failed');assert.match(result.issue,/front left \(Control Hub port 0\).*no measurable current at 100%.*power cable/);
});
test('earlier saved general runs supply the last recorded outcome for each selected check',()=>{
  const p={};
  H.append(p,'general',{checks:['imu-still','motor-encoder'],checkResults:{'imu-still':'completed','motor-encoder':'stopped'},summary:'Connection lost.',evidence:{heading}},'control-hub');
  H.append(p,'general',{checks:['motor-encoder'],checkResults:{'imu-still':'skipped','motor-encoder':'completed'},...motorRun},'control-hub');
  const saved=H.progress(p);
  assert.deepEqual(saved.options.checks,['imu-still','motor-encoder']);
  assert.equal(saved.rows.checks.state,'done');assert.deepEqual(saved.rows.checks.run.evidence.heading,heading);
  assert.equal(saved.rows.wheels.state,'done');assert.equal(H.progress(p,'simulation'),null);
});
test('offline wheel mapping recomputes candidate layouts from measured pulse pairs and recorded answers',()=>{
  const layout=CT.LAYOUTS[42],pairs=[];
  for(const j of [1,2,3])for(const s of [1,-1]){
    const pattern=[1,0,0,0];pattern[j]=s;
    pairs.push({j,s,dYaw:32*layout.imu*CT.wheelMotion(layout,pattern).turn,travel:CT.wheelRolls(layout,pattern).map(v=>v*100)});
  }
  const found=CT.wheelPairs(pairs);assert.ok(found.ok);
  let layouts=CT.wheelLayouts(found);const answers=[];
  while(layouts.length>1){
    const {pattern,move,kind}=CT.wheelAsk(layouts);
    const answer=CT.wheelWent(layout,pattern)[kind];answers.push({move,answer,pattern});
    layouts=CT.wheelNarrow(layouts,pattern,kind,answer);
  }
  const wheelMap={before:names,minYaw:2,pairs,answers,imuFlipped:layout.imu===-1,wheels:layout.at.map((key,i)=>({key,name:names[i],forward:layout.f[i]}))};
  assert.equal(H.recheck('corners',row('done',{wheelMap})).state,'done');
  const turned=require('../ui/chassis-tune.js').otherEnd({roles:{},names:[],wheelMap}).wheelMap;assert.notDeepEqual(turned.wheels,wheelMap.wheels);
  assert.equal(H.recheck('corners',row('done',{wheelMap:turned})).state,'done','The front is the other end keeps the check: its readings are the same');
  wheelMap.wheels[0].forward*=-1;assert.equal(H.recheck('corners',row('done',{wheelMap})).state,'failed');
  delete answers[0].pattern;assert.equal(H.recheck('corners',row('done',{wheelMap})),null);
});
test('disconnect during the second check preserves completed evidence and opens a failed checklist after a file reload',async()=>{
  const manifest={motors:names,i2c:[{n:'imu'}],chassisPulse:true},box={innerHTML:'',addEventListener(){},querySelector(){return null;}};
  let connected=true,session=1,p={},writes=0,starts=0;
  const host={chassis:()=>({imu:'imu',guess:mapping,names}),targetKey:()=>session,robotConnected:()=>connected,simulationSelected:()=>false,
    loadProgress:()=>H.progress(p),saveProgress:(rec,key)=>{assert.equal(key,session);p.calibration={tuningProgress:{'control-hub':structuredClone(rec)}};writes++;},
    debug:{running:()=>connected,latest:()=>({manifest}),listen:()=>()=>{},values:()=>({}),send(){}},startUse:()=>()=>{}};
  const old=globalThis.DeckImuDriveCal;
  let pane;
  try{
    globalThis.DeckImuDriveCal={...I,createRun:o=>({stop(){},async go(){
      starts++;o.phase('checks');o.onCheckComplete('imu-still',{status:'completed',still});o.phase('wheels');
      assert.equal(H.progress(p).rows.checks.state,'done');assert.equal(H.progress(p).rows.wheels.state,'failed');
      session++;connected=false;pane.refresh();return {ok:false,stopped:true,text:'Disconnected.'};
    }})};
    A.host(host);pane=A.create({box,mode:'imu'});pane.shown(true);
    const result=await pane.start({checks:['imu-still','motor-encoder']});
    // A disconnect is a failure with its reason: only a person's Stop shows as canceled.
    // The start saves twice: on this computer first, then with the rows to clear on the hub.
    assert.equal(result.stopped,false);assert.equal(writes,5);
    assert.match(box.innerHTML,/data-phase="checks" data-state="done"/);
    assert.match(box.innerHTML,/data-phase="wheels" data-state="failed"/);
    assert.deepEqual(H.progress(p).rows.checks.run.still,still);
    pane.shown(false);p.calibration=T.sanitize(JSON.parse(JSON.stringify(p.calibration)));
    pane=A.create({box,mode:'imu'});pane.shown(true);connected=true;session++;pane.refresh();
    assert.match(box.innerHTML,/data-phase="checks" data-state="done"/);
    p={};session++;pane.refresh();assert.doesNotMatch(box.innerHTML,/data-state="done"/);assert.equal(starts,1);
  }finally{pane?.shown(false);A.host(null);globalThis.DeckImuDriveCal=old;}
});
test('a telemetry stop between checks preserves the check that just finished saving',async()=>{
  const manifest={motors:names,i2c:[{n:'imu'}],chassisPulse:true},box={innerHTML:'',addEventListener(){},querySelector(){return null;}};
  let saved,ended;
  const old=globalThis.DeckImuDriveCal;
  let pane;
  try{
    globalThis.DeckImuDriveCal={...I,createRun:o=>({stop(){},async go(){
      o.phase('checks');
      await o.onCheckComplete('imu-still',{status:'completed',still});
      return {ok:false,stopped:true,text:'Live readings stopped.',checkResults:{'imu-still':'completed','motor-encoder':'not-run'}};
    }})};
    A.host({robotConnected:()=>true,chassis:()=>({imu:'imu',guess:mapping,names}),debug:{running:()=>true,latest:()=>({manifest}),listen:()=>()=>{},onEnd:cb=>{ended=cb;return ()=>{};},values:()=>({}),send(){}},
      saveProgress:async rec=>{saved=structuredClone(rec);if(!saved.rows.results&&saved.rows.checks?.state==='done')ended({ended:'lost'});}});
    pane=A.create({box,mode:'imu'});pane.shown(true);
    const result=await pane.start({checks:['imu-still','motor-encoder']});assert.equal(result.stopped,false);
    assert.equal(saved.rows.checks.state,'done');assert.deepEqual(saved.rows.checks.run.still,still);
    assert.equal(saved.rows.wheels.state,'todo');assert.equal(saved.rows.results.state,'incomplete');
  }finally{pane?.shown(false);A.host(null);globalThis.DeckImuDriveCal=old;}
});
test('optional hardware checks re-evaluate measured inputs; printed or incomplete readings need a connection',()=>{
  const moves=[1,-1].map(direction=>({direction,power:.5,seconds:.2,heading:5*direction,ticks:[31,34,30,32]}));
  const roles=Object.fromEntries(names.map(n=>[n,'drive']));
  const motors=names.map((name,i)=>({name,power:.5,seconds:.2,amps:.42,currentResult:'on',current,e0:[0,0,0,0],e1:names.map((_,j)=>i===j?30:0),
    return:{seconds:.2,current,e0:[0,0,0,0],e1:names.map((_,j)=>i===j?-30:0)}}));
  const turn=target=>({target,peak:target+2,final:target-1,seconds:1,settled:true});
  const cases={
    'imu-still':{axis:'Z',samples:20,noise:.2,drift:.15,duration:3},
    'imu-orientation':{axis:'Z',sign:-1,expected:{axis:'Z',sign:-1},turned:85,agrees:false},
    'motor-encoder':{names,motors,roles},power:{names,moves,roles},balance:{names,moves,roles},
    'turn-response':{names,moves},'relative-turn':{turns:[turn(45),turn(-45)],tolerance:2},
    'odometry-line':{pose:{x:5,y:2,h:1},goal:6,control:{power:.25,seconds:.4,source:'saved wheel speed'},localizer:'Pinpoint'}
  };
  const replay=(id,readings)=>H.recheck('test:'+id,row('failed',{tests:[{id,readings,lines:['prior text']}] }));
  for(const [id,raw] of Object.entries(cases)){
    assert.equal(replay(id,raw).state,'done',id);
    assert.ok(replay(id,raw).lines.length>0);
    assert.equal(replay(id,null),null,id);
  }
  cases['imu-orientation'].sign=1;
  assert.equal(replay('imu-orientation',cases['imu-orientation']).state,'incomplete');
  motors[0].e1=[0,32,0,0];assert.equal(replay('motor-encoder',cases['motor-encoder']).state,'failed');
  moves[0].ticks[2]=0;assert.match(replay('power',cases.power).issue,/back left/);
  assert.equal(replay('power',{names,moves}),null,'an old file must identify the quiet encoder’s role');
  assert.match(replay('odometry-line',cases['odometry-line']).lines.join(' '),/along-line error -1.0/);
});
test('older optional test measurements restore only from the same session and diagnostic outcome',()=>{
  const project={},source='control-hub',move=direction=>({direction,power:.4,seconds:.2,heading:0,ticks:[30,31,32,33]});
  const test={id:'power',outcome:'completed',lines:['Earlier live measurements.']};
  H.append(project,'power',{...test,session:'first',moves:[move(1),move(-1)],names},source);
  H.append(project,'general',{session:'another',checks:[],tests:[test]},source);
  assert.equal(H.recheck('test:power',H.progress(project).rows['test:power']),null);
  H.append(project,'power',{...test,session:'same',moves:[move(1),move(-1)],names},source);
  H.append(project,'general',{session:'same',checks:[],tests:[test]},source);
  assert.equal(H.recheck('test:power',H.progress(project).rows['test:power']).state,'done');
});
test('the offline checklist describes hardware-only readings that need the robot',()=>{
  const box={innerHTML:'',addEventListener(){},querySelector(){return null;}};
  let pane;
  try{
    A.host({chassis:()=>({guess:mapping,names}),robotConnected:()=>false,simulationSelected:()=>false,canSimulateCheck:()=>false,
      simulateCheck(){assert.fail('an unavailable hardware measurement cannot run in simulation');},
      loadProgress:()=>({options:{checks:['imu-still'],tests:['power','imu-still']},rows:{
        'test:power':row('skipped',{tests:[{id:'power',lines:['Not measured.']}]}),
        'test:imu-still':row('done',{tests:[{id:'imu-still',readings:{samples:20,duration:3,noise:.1,drift:.2,axis:'Z'}}]})}})});
    pane=A.create({box,mode:'imu'});pane.shown(true);
    assert.doesNotMatch(box.innerHTML,/Run in simulation|data-fca-rerun="test:power"|data-fca-rerun="checks"/);
    assert.match(box.innerHTML,/Reconnect the robot to measure this check/);
    assert.match(box.innerHTML,/data-fca-rerun="test:imu-still"[^>]+>Recheck saved readings/);
  }finally{pane?.shown(false);A.host(null);}
});
async function singleRun(go){
  const manifest={motors:names,i2c:[{n:'imu'}],chassisPulse:true},box={innerHTML:'',addEventListener(){},querySelector(){return null;}};
  let p={calibration:{tuningProgress:{'control-hub':{options:{checks:['imu-still','motor-encoder','directions','encoder-speed']},
    rows:{checks:row('done',{still}),wheels:row('done',motorRun),hub:row('done',{})}}}}};
  const host={chassis:()=>({imu:'imu',guess:mapping,names}),targetKey:()=>1,robotConnected:()=>true,simulationSelected:()=>false,
    loadProgress:()=>H.progress(p),saveProgress:rec=>{p={calibration:{tuningProgress:{'control-hub':structuredClone(rec)}}};},
    debug:{running:()=>true,latest:()=>({manifest}),listen:()=>()=>{},values:()=>({}),send(){}},startUse:()=>()=>{}};
  const old=globalThis.DeckImuDriveCal;let pane;
  try{
    globalThis.DeckImuDriveCal={...I,createRun:o=>({stop(){},go:()=>go(o)})};
    A.host(host);pane=A.create({box,mode:'imu'});pane.shown(true);
    await pane.start({checks:['encoder-speed'],reused:{'motor-encoder':true,directions:true},withMissing:true,single:true,focus:'xy'});
    return {rows:H.progress(p).rows,html:box.innerHTML};
  }finally{pane?.shown(false);A.host(null);globalThis.DeckImuDriveCal=old;}
}
test('a single Run measures its own row: a check it only started on the way keeps its saved pass, and nothing is marked blocked',async()=>{
  // The link goes before Drive directions is measured again, so nothing new is known about it.
  const {rows,html}=await singleRun(async o=>{o.phase('hub');return {ok:false,text:'Live readings stopped.',checkResults:{directions:'not-run','encoder-speed':'not-run'}};});
  assert.equal(rows.hub.state,'done','the earlier pass stays');
  assert.match(html,/data-phase="hub" data-state="done"/);
  assert.doesNotMatch(html,/data-state="blocked"/,'advice, never a block');
});
test('a single Run that measures a failure on a check it reran saves the failure over the old pass',async()=>{
  // Its saved record no longer fits (the ports changed in Setup → Configure), so Drive directions is measured again and fails.
  const {rows,html}=await singleRun(async o=>{o.phase('hub');await o.onCheckComplete('directions',{status:'failed',text:'The back right wheel turned the wrong way.'});
    return {ok:false,text:'The back right wheel turned the wrong way.',checkResults:{directions:'failed','encoder-speed':'not-run'}};});
  assert.equal(rows.hub.state,'failed','kept after a reload');
  assert.doesNotMatch(html,/data-phase="hub" data-state="done"/);
});
test('a dropped run’s mark and the turn tuning’s progress travel with the robot file; any other mark is removed',()=>{
  const turnProgress={v:1,key:'abc-12',from:.95,tt:{id:7,state:'100%: round 1 of 3',at:1,kept:.95,rows:['95% landed']}};
  const raw={'control-hub':{rows:{turn:{state:'failed',dropped:'all',run:{turnProgress}},xy:{state:'failed',dropped:'one',run:{}},moves:{state:'done',dropped:'yes',run:{}}}}};
  for(const saved of [H.sanitizeProgress(raw),T.sanitize(JSON.parse(JSON.stringify({tuningProgress:raw}))).tuningProgress]){
    const rows=saved['control-hub'].rows;
    assert.deepEqual(rows.turn.run.turnProgress,turnProgress);assert.equal(rows.turn.dropped,'all');assert.equal(rows.xy.dropped,'one');
    assert.equal('dropped' in rows.moves,false);
  }
});
