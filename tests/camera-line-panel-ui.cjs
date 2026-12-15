'use strict';
const {env}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');

// A separate panel window into the real renderer modules. Camera frames and the bounded hub
// protocol are made here, so the renderer never asks the app for a camera, a hub or robot motion.
function mountFixture(){
  const $=id=>document.getElementById(id);
  const outer=document.createElement('main');
  outer.id='line-fixture';
  outer.style.cssText='position:fixed;inset:0;z-index:100000;background:var(--bg);overflow:auto;padding:20px';
  outer.innerHTML='<nav id="fixture-nav"><button data-line-view="setup">Setup</button><button data-line-view="tags">Check</button></nav><section id="fixture-panel"></section><div id="fixture-camera"></div>';
  document.body.append(outer);
  const ids=['frontLeft','frontRight','backLeft','backRight'],A=DeckAutoCalibration,R=DeckFieldCalibrationReference;
  const solved=DeckFieldSolve.lookAt({position:[72,72,144],target:[72,72,0],f:360,width:720,height:720});
  const pixel=(x,y)=>DeckFieldSolve.project(solved,[x,y,0]);
  const image=document.createElement('canvas');image.width=solved.width;image.height=solved.height;
  const ctx=image.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#555';ctx.fillRect(0,0,image.width,image.height);
  for(const x of [60,72]){
    ctx.beginPath();ctx.moveTo(...pixel(x,56));ctx.lineTo(...pixel(x,88));ctx.lineWidth=4;ctx.strokeStyle='#ddd';ctx.stroke();
  }
  const marks=[60,72].flatMap(x=>[pixel(x,57),pixel(x,87)]).map(([x,y])=>[x+3,y]);
  const read=id=>JSON.parse(localStorage.getItem('line-fixture:'+id)||'null');
  const test=window.lineFixture={id:'one',commands:[],marks,projects:{},active:0,leases:0};
  const project=()=>test.projects[test.id];
  const fieldKey=()=>A.dependency(project(),'field-camera');
  function setIdentity(id){
    test.id=id;
    if(test.projects[id])return;
    const p=test.projects[id]={setupId:id,controller:'ftc',robot:DeckSimConfig.robot({driveRpm:600,wheelDiameterMm:96},'ftc'),
      calibration:read(id)||{}};
    const rows=DeckWiring.state(p).rows;
    const wheels=Object.fromEntries(ids.map(k=>[k,{name:rows.find(r=>r.key==='robot.'+k).name,driveSign:1}]));
    const encoders=Object.fromEntries(Object.values(wheels).map(w=>[w.name,{role:'drive',status:'observed',sign:1}]));
    p.calibration.chassis??={};
    p.calibration.chassis.byGeneral={source:'control-hub',hardware:A.dependency(p,'drive'),evidence:{wheels,encoders,heading:{name:'imu',axis:'Z'}},
      turnProfile:{top:.35,least:.1,slowFrom:40,brake:.003,done:3}};
    if(!p.calibration.fieldCamera){
      const fc=p.calibration.fieldCamera={source:{kind:'local',deviceId:id},camera:{cam:solved,source:'local:'+id,at:'2026-12-01T00:00:00.000Z',within:.2},
        setup:{fieldOk:true,robotSet:true},tags:{robot:{dx:3,dy:2}}};
      const known={x:60,y:72,heading:0};
      fc.knownPose=R.register(fc,fieldKey(),known,[.1,.25,.4].map(t=>({t,...known})),.45);
      const samples=[[0,60,72,90],[.2,62,72,90],[.4,67,72,90],[.6,72,72,90],[.8,72,72,90],[1,72,72,90],[1.2,72,72,90],
        [1.4,72,72,90],[1.6,70,72,90],[1.8,65,72,90],[2,60,72,90],[2.2,60,72,90],[2.4,60,72,90],[2.6,60,72,90]];
      fc.recording={at:'2026-12-02T00:00:00.000Z',route:'practice',seconds:2.6,samples:[samples],reference:R.beginRecording(fc,fieldKey(),'practice-v1')};
    }
  }
  const persist=()=>localStorage.setItem('line-fixture:'+test.id,JSON.stringify(DeckTune.sanitize(project().calibration)));
  test.setIdentity=setIdentity;setIdentity('one');
  const motors=ids.map(k=>project().calibration.chassis.byGeneral.evidence.wheels[k].name);
  const manifest={chassisPulse:true,relativeTurn:true,motors,i2c:[{n:'imu',k:'imu'}]};
  const poseOn=new Set(),debugOn=new Set();
  const listen=(set,fn)=>{set.add(fn);return ()=>set.delete(fn);};
  let cp=null,turn=null,frame=null,reads=0,x=60,y=72;
  const now=()=>performance.now()/1000;
  let cameraPose={x,y:72,heading:0,t:now(),trusted:true,seen:true};
  const values=()=>Object.fromEntries([['i:imu:yaw',0],['i:imu:age',0],
    ...motors.flatMap((n,i)=>[[`m:${n}:amps`,.15],[`m:${n}:cut`,0],[`m:${n}:power`,0],[`m:${n}:pos`,Math.round(((x-60)+(y-72)*([0,3].includes(i)?-1:1))*20)]])]);
  const debug={running:()=>true,latest:()=>({manifest,frame}),values,listen:fn=>listen(debugOn,fn),
    async send(line){
      const cmd=line.split('\t');
      if(cmd[0]==='A'){
        const strafe=Number(cmd[5])!==Number(cmd[7]),direction=Math.sign(Number(cmd[strafe?7:5])),duration=Number(cmd[2])/1000;
        test.commands.push({direction,strafe,duration,power:Math.abs(Number(cmd[5]))});
        cp={id:Number(cmd[1]),start:now(),duration,strafe,from:strafe?y:x,to:strafe?(direction>0?84:72):(direction>0?69:60)};
      }else if(cmd[0]==='U'&&cmd[1]==='angles-auto'){
        turn={id:Number(cmd[2]),start:now(),angle:Number(cmd.at(-1))};test.turnCommands=(test.turnCommands||0)+1;
      }else if(cmd[0]==='X'&&cp&&!cp.done){cp=null;}
      return true;
    }};
  setInterval(()=>{
    const t=now();
    if(cp&&!cp.done){const fraction=Math.min(1,(t-cp.start)/cp.duration);const at=cp.from+(cp.to-cp.from)*fraction;if(cp.strafe)y=at;else x=at;cp.done=fraction===1;}
    let tt,heading=0;
    if(turn){
      const elapsed=t-turn.start,right=elapsed>=.9,fin=elapsed>=1.8;
      const k=Math.max(0,Math.min(1,(elapsed-(right ? .9 : 0)-.12)/.32));
      heading=turn.angle*(right?1-k:k);
      tt={id:turn.id,state:right?'Turning right':'Turning left',h:heading,fin};
      if(fin)tt.result=JSON.stringify({turns:[turn.angle,-turn.angle].map(target=>({target,final:target,peak:target,seconds:.9,settled:true}))});
    }
    cameraPose={...cameraPose,x,y,t,heading};
    frame={t:t*1000,tt,m:motors.map(()=>[0,0,0,.15,0,++reads]),
      ...(cp?{cp:{id:cp.id,done:cp.done===true,samples:[[0,0,0,0,0],[20,10,10,10,10]]}}:{})};
    for(const fn of debugOn)fn(frame,values());
    for(const fn of poseOn)fn(cameraPose);
  },30);
  const camera={state:()=>({st:project().calibration.fieldCamera}),setLineMode:()=>{},dimensions:()=>({length:18,width:18}),
    lineVideo:{available:()=>true,begin:()=>({finish:()=>Promise.resolve({blob:new Blob(['clip']),ext:'webm',bytes:4,startedAt:new Date().toISOString()})})},
    linePose:()=>cameraPose,field:{onPose:fn=>listen(poseOn,fn)},lineFrame:()=>({camera:solved,image,dependency:fieldKey(),at:new Date().toISOString()})};
  const host={project,targetKey:()=>test.id,physicalDriveKey:()=>test.id,verifiedGeneral:()=>test.otherHub?null:project().calibration.chassis.byGeneral,source:()=>'control-hub',fieldKey,debug:()=>debug,chassis:()=>({imu:'imu',imuKind:'hub',up:{axis:'Z',sign:1},mount:{hubLogo:'up',hubUsb:'forward'}}),
    isVisible:()=>true,needDebug:()=>{},store:()=>project().calibration,save:persist,saveCameraVideo:async file=>{if(test.active)throw Error('Save before motion released');test.video={id:file.runId,bytes:file.blob.size};return {name:'test.webm'};},
    startUse:()=>{if(test.active)return null;test.active++;return ()=>{test.active--;test.leases++;};},
    saveResult:(id,r,source)=>{DeckCalibrationHistory.append(project(),id,r,source);persist();},
    savedResults:()=>project().calibration.runs||[]};
  const panel=DeckCameraLinePanel.create({box:$('fixture-panel'),nav:$('fixture-nav'),setup:$('fixture-camera'),camera,host});
  panel.show(true);
}

(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'torque-camera-panel-'));
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[path.join(__dirname,'..')],
    env:env({DECK_HEADLESS:'1',DECK_DATA_DIR:data})});
  try{
    const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
    const mount=async()=>{
      await page.waitForFunction(()=>window.DeckCameraLinePanel&&window.DeckCalibrationHistory&&window.DeckImuDriveCal&&window.DeckFieldCalibrationReference&&window.DeckFieldSolve&&window.DeckWiring);
      await page.evaluate(mountFixture);
    };
    await mount();
    const pane=page.locator('#fixture-panel'),act=id=>pane.locator(`[data-lane-act="${id}"]`),value=id=>pane.locator(`[data-line-val="${id}"]`);
    const view=id=>page.locator(`#fixture-nav [data-line-view="${id}"]`).click();
    const ready=pane.locator('[data-lane-ready]'),records=()=>page.evaluate(()=>lineFixture.projects[lineFixture.id].calibration.runs||[]);
    const options=pane.locator('[data-lane-options] > summary');
    await view('tags');
    await page.evaluate(()=>{lineFixture.otherHub=true;});
    await ready.getByText(/Confirm the four wheel directions/).waitFor();
    assert.ok(await act('start').isDisabled());
    await page.evaluate(()=>{lineFixture.otherHub=false;});
    assert.equal(await value('x').count(),0);await options.click();await value('length').fill('12');await value('length').blur();await pane.locator('[data-lane-video]').check();await options.click();
    await act('start').click();
    await pane.getByText('Field tuning saved · miss',{exact:true}).waitFor({timeout:12000});
    const [live]=await records();
    assert.equal(live.source,'control-hub');
    assert.equal(live.id,'camera-tags');
    assert.deepEqual(live.turns.map(t=>[t.target,t.outcome]),[[45,'within-tolerance'],[-45,'within-tolerance']]);
    assert.equal(await page.evaluate(()=>lineFixture.turnCommands),1);
    assert.deepEqual(live.legs.map(s=>[s.direction,s.outcome]),[[1,'miss'],[-1,'within-tolerance'],[1,'within-tolerance'],[-1,'within-tolerance']]);
    assert.ok(Math.abs(live.legs[0].finalShortfall-3)<.15);
    assert.ok(live.trace.length>20&&live.trace.every((p,i)=>!i||p.t>live.trace[i-1].t));
    assert.deepEqual(live.driveTrials.map(t=>[t.inches,t.ticks]),[[9,180],[-9,-180],[12,240],[-12,-240]]);
    assert.deepEqual(await page.evaluate(()=>lineFixture.commands.map(p=>p.direction)),[1,-1,1,-1]);
    assert.equal(await page.evaluate(()=>lineFixture.leases),1);

    assert.equal(live.video.name,'test.webm');assert.equal(live.runId,await page.evaluate(()=>lineFixture.video.id));
    await options.click();await value('mode').selectOption('recording');
    assert.equal(await act('start').count(),0);
    await value('to').fill('1.2');
    await act('score').click();
    const center=(await records()).at(-1);
    assert.equal(center.source,'recording');assert.equal(center.legs[0].signedFinalError,0);
    await value('point').selectOption('roof');
    await act('score').click();
    const roof=(await records()).at(-1);
    assert.equal(roof.settings.datum.kind,'roof');
    assert.ok(Math.abs(roof.legs[0].signedFinalError+2)<.01);
    assert.ok(Math.abs(roof.legs[0].finalCrossTrack-3)<.01);
    await value('from').fill('1.4');await value('to').fill('2.6');await value('leg').selectOption('-1');
    await act('score').click();
    assert.equal((await records()).at(-1).legs[0].direction,-1);
    assert.equal(await page.evaluate(()=>lineFixture.commands.length),4);

    await value('target').selectOption('tape');await act('freeze').click();
    const marks=await page.evaluate(()=>lineFixture.marks);
    async function clickMark(i){
      const photo=pane.locator('canvas.lane-photo'),size=await photo.boundingBox();
      await photo.click({position:{x:marks[i][0]*size.width/720,y:marks[i][1]*size.height/720}});
    }
    await clickMark(0);await clickMark(1);await act('suggest').click();await act('register').click();
    assert.equal(await page.evaluate(()=>lineFixture.projects.one.calibration.practiceLine.stripes.length),1);
    await act('freeze').click();
    for(const i of [0,1,2,3])await clickMark(i);
    await act('register').click();
    await ready.getByText('Ready to score the selected time interval.').waitFor();
    const stripes=await page.evaluate(()=>lineFixture.projects.one.calibration.practiceLine.stripes);
    assert.equal(stripes.length,2);assert.ok(Math.abs(stripes[0].width-1.5)<.01);
    assert.ok(Math.abs(stripes[1].a.x-stripes[0].a.x-12)<.1);

    await page.evaluate(()=>lineFixture.setIdentity('two'));
    await ready.getByText('Register the tape on a frame from this field setup.').waitFor();
    assert.deepEqual(await records(),[]);
    await page.evaluate(()=>lineFixture.setIdentity('one'));
    await ready.getByText('Ready to score the selected time interval.').waitFor();
    assert.equal((await records()).length,4);
    await page.reload();await mount();await view('tags');await options.click();await value('target').selectOption('tape');
    await pane.getByRole('heading',{name:'Field tuning'}).waitFor();
    assert.equal(await value('point').inputValue(),'roof');
    assert.equal(await page.evaluate(()=>lineFixture.projects.one.calibration.practiceLine.stripes.length),2);
    assert.equal((await records())[0].legs.length,4);
    assert.deepEqual(errors,[]);
    console.log('Camera lane panel passed bounded live scoring, recorded datum yaw, tape registration and setup persistence.');
  }finally{
    await app.close();
    fs.rmSync(data,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
