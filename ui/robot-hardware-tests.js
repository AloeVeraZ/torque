(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.DeckRobotHardwareTests=value;})(globalThis,()=>{
  'use strict';
  const dep=(global,name)=>globalThis[global]||require('./'+name+'.js');
  const imuCal=()=>dep('DeckImuDriveCal','imu-drive-cal'),links=()=>dep('DeckLinks','sim-links');
  const tune=()=>dep('DeckChassisTune','chassis-tune'),chassisCal=()=>dep('DeckChassisCal','sim-chassis-cal');
  const teleop=()=>dep('DeckChassisTeleop','sim-chassis-teleop'),auto=()=>dep('DeckAutoCalibration','auto-calibration');
  const config=()=>dep('DeckSimConfig','sim-config'),motorCheck=()=>dep('DeckMotorCheck','motor-check');
  const slots=['frontLeft','frontRight','backLeft','backRight'],finite=Number.isFinite;
  const clock={now:()=>performance.now()/1000,wait:ms=>new Promise(resolve=>setTimeout(resolve,ms))};
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const f=(x,d=1)=>finite(x)?x.toFixed(d):'unavailable';
  const linePower=.25;
  const floor='Put the robot on the floor with about 3 ft clear on each side. Keep everyone clear and stay beside Stop.';
  // Chassis tuning keeps every move short enough for this (DeckImuDriveCal LIMITS.spaceIn).
  const space='Chassis tuning needs a 2 × 2 block of field tiles, 4 ft × 4 ft (1.2 m × 1.2 m), with nothing else on it. Put the robot in the middle, where the four tiles meet. Torque keeps each move short enough to stay on those tiles, going by the Wheel RPM and Wheel diameter in Setup → Mechanisms → Chassis. If the robot creeps toward an edge, press Stop and put it back in the middle. Keep everyone off the tiles and stay beside Stop.';
  const catalog=[
    {id:'imu-still',title:'IMU noise and drift',detail:'Leave the robot still while Torque records three seconds of heading.'},
    {id:'power',title:'Drive power response',detail:floor+' Torque measures short forward and backward pulses. If the drive encoders show no movement, it increases power in steps.'},
    {id:'balance',title:'Drive wheel balance',detail:floor+' Torque compares the wheel counters and heading during two short moves.'},
    {id:'turn-response',title:'Turn response',detail:floor+' Torque sends one short pulse in each direction and records the heading change.'},
    {id:'relative-turn',title:'Relative turns to a target',detail:floor+' Torque turns left and then right by the selected angle.'},
    {id:'odometry-line',title:'Odometry straight-line estimate',detail:floor+' Torque drives forward briefly and compares the onboard pose with the goal you enter.'},
    {id:'imu-orientation',title:'Hub mounting and turn sign',detail:'Turn the robot left about a quarter turn by hand after Torque starts recording.'},
    {id:'motor-encoder',title:'Motor response and encoder ports',detail:'Put the robot on a stable stand with all four wheels off the floor. Torque powers one motor at a time.'}
  ];
  // Each test is also a step of Chassis tuning, run after its checks (ui/field-camera-auto.js). The ones a check of the run
  // already covers start unticked, named by that check; the others start ticked.
  const COVERED={'imu-still':'IMU at rest','imu-orientation':'Drive directions and IMU orientation','motor-encoder':'Motor and encoder response',
    balance:'Drive encoder speed and balance','turn-response':'Turn tuning','relative-turn':'Turn tuning'};
  const TEST_DEFAULTS=catalog.map(s=>s.id).filter(id=>!COVERED[id]);
  const groups=[
    ['Control Hub and drive motors',['imu-still','imu-orientation','motor-encoder','power','turn-response','relative-turn','mecanum']],
    ['Drive encoders',['balance','drive-reference']],
    ['Onboard localization and other installed sensors',['odometry-line']]
  ];
  const routines=[
    ['drive-reference','Drive encoder travel','Verify four drive encoder channels and wheel directions in the guided run.'],
    ['odometry','Two dead wheels and IMU','Select Two dead wheels in Setup → Mechanisms and assign both encoder inputs.'],
    ['odometry3','Three dead wheels','Select Three dead wheels in Setup → Mechanisms and assign all three encoder inputs.'],
    ['fused','Pinpoint with pods','Select Pinpoint with pods in Setup → Mechanisms and check both live counters.'],
    ['pinpoint-heading','Pinpoint heading','Set up Pinpoint as a heading source in Setup → Mechanisms.'],
    ['optical','OTOS','Select OTOS in Setup → Mechanisms and check its live pose.'],
    ['octoquad','OctoQuad MK2','Assign the OctoQuadFTC driver and channels for the forward and strafe pods in Setup.'],
    ['mecanum','Pedro Mecanum drivetrain','Configure four mecanum drive motors in Setup → Configure.'],
    ['foresight','Pedro Foresight','Set up the matching position source and finish its measurement before running Foresight.'],
    ['tests','Pedro Tests','Set up a live position source first.'],
    ['onboard-vision','Onboard vision fusion','Set up the camera on the robot and verify its calibration and live tag pose.'],
    ['field-camera','Practice field camera','Register the field marks and robot tag in Field camera first.']
  ];
  function optionalReadiness(source,steps=[],localizer=''){
    const active=new Map(steps.map(s=>[s.id,s]));
    return routines.map(([id,title,setup])=>{
      const step=active.get(id),configured=({odometry:'odometry',odometry3:'odometry3',fused:'fused',optical:'optical'})[id];
      const connected=source==='control-hub';
      let reason=setup;
      if(step&&(!configured||configured===localizer))reason=connected?step.blocked||'':'Connect the Control Hub to use this routine.';
      return {id,title,ready:!reason,reason,detail:step?.detail};
    });
  }
  const mounted=(ch,project)=>ch.mount||config().hubMounting(project.robot);
  const powered=id=>!['imu-still','imu-orientation'].includes(id);
  const yawKey=(name,axis)=>`i:${name}:${axis==='X'?'wx':axis==='Y'?'wy':'yaw'}`;
  // Why a test cannot run on this robot now, or ''.
  function testBlocked(id,live,project,ch,reference){
    const moves=powered(id);
    return (moves?live.drive:live.hub)||(moves&&id!=='relative-turn'?live.motion:'')||
      (id==='motor-encoder'&&!live.manifest?.chassisPulseCurrent?'Install the current Torque Debug in Setup → Debug to measure current during each motor pulse.':'')||
      (id==='relative-turn'&&!live.manifest?.relativeTurn?'Install the current Torque Debug from Setup → Debug.':'')||
      (id==='odometry-line'&&!positionSource(project,ch,live.v,live.manifest,live.up,live.frame,reference)?'A live XY localizer or measured drive encoder scale is required.':'');
  }
  function wheelSetup(ch,directions){
    return slots.map((key,i)=>{
      const name=directions?.names[i]??ch.guess?.[key];
      const sign=directions?.signs[i]??(ch.reversed?.[name]?-1:1);
      return {name,key,sign};
    });
  }
  function hubImuName(manifest,readout,configured){
    if(!manifest)return configured;
    const internal=['ControlHubImuBHI260AP','LynxEmbeddedIMU'];
    const imus=(manifest.i2c||[]).filter(d=>{
      if(d.k!=='imu'||(Number.isFinite(d.h)&&d.h!==173)||(Number.isFinite(d.b)&&d.b!==0))return false;
      const row=readout.find(r=>r.name===d.n&&r.kind==='imu');
      return !(row?.tag&&!internal.includes(row.tag)||row?.hub&&row.hub!=='control');
    });
    const known=imus.find(d=>readout.some(r=>r.name===d.n&&internal.includes(r.tag)));
    const atHub=imus.filter(d=>d.h===173&&d.b===0);
    return known?.n||(atHub.length===1?atHub[0].n:imus.find(d=>d.n===configured)?.n)||'';
  }
  function availability(project,ch,debug,source){
    const latest=debug?.latest?.(),manifest=latest?.manifest,v=debug?.values?.()||{};
    const offline=source==='simulation'?'Individual hardware tests need a connected Control Hub. Chassis tuning’s own checks run on the simulated robot too.':source!=='control-hub'?'Connect the Control Hub to run this hardware test.':
      !debug?.running()||!latest?.frame||!manifest?'Wait for live Torque Debug readings.':'';
    const mount=mounted(ch,project),up=ch.up||links().setupUp(mount);
    const imu=ch.imu,imuIndex=manifest?.i2c?.findIndex(d=>d.n===imu&&d.k==='imu')??-1;
    const stale=finite(v[`i:${imu}:age`])&&v[`i:${imu}:age`]>300;
    const hub=offline||(imuIndex<0||!finite(v[yawKey(imu,up.axis)])||stale?'The Control Hub IMU is not giving fresh readings. Check Setup → Debug.':'');
    const all=wheelSetup(ch).map(m=>m.name);
    const cut=all.filter(n=>n&&v[`m:${n}:cut`]).map(n=>{
      const port=ch.motorPorts?.[n]||manifest?.motorPorts?.[manifest.motors?.indexOf(n)];
      return port?`${n} (${port})`:n;
    });
    const drive=hub||(new Set(all.filter(Boolean)).size!==4||!all.every(n=>manifest.motors?.includes(n))?'Set up four live mecanum drive motors in Setup → Configure.':
      cut.length?`The hub’s current limit stopped ${cut.join(', ')}. Check for binding and inspect the readings in Setup → Debug.`:'');
    const motion=drive||(!manifest.chassisPulse?'Install the current Torque Debug from Setup → Debug.':'');
    return {manifest,frame:latest?.frame,v,mount,up,drive,motion,hub};
  }
  function association(name,names,roles,sample){
    const counts=names.flatMap((n,i)=>finite(sample.e0[i])&&finite(sample.e1[i])?[{name:n,ticks:sample.e1[i]-sample.e0[i]}]:[]);
    const active=counts.filter(c=>Math.abs(c.ticks)>=imuCal().LIMITS.encTicks);
    const drive=active.filter(c=>roles[c.name]!=='pod'&&roles[c.name]!=='none');
    const own=drive.find(x=>x.name===name),other=drive.filter(x=>x.name!==name);
    const amps=finite(sample.amps?.[name])?sample.amps[name]:null,current=sample.current?.[name];
    const currentResult=imuCal().motorCurrentOn(sample,name)?'on':current?.result==='off'&&amps!==null?'off':'unknown';
    const status=currentResult==='off'?'no-current':currentResult!=='on'?'current-unverified':
      other.length?'ambiguous':own?'matched':roles[name]==='pod'?'tracking-pod':roles[name]==='none'?'no-encoder':
      counts.some(c=>c.name===name)?'no-drive-counts':'encoder-unavailable';
    return {name,counts:active,amps,currentResult,status};
  }
  function pulseReport(p,r,wheels,roles,pattern){
    const ticks=wheels.map(({name},i)=>finite(r.e0[i])&&finite(r.e1[i])&&roles[name]!=='pod'&&roles[name]!=='none'?
      (r.e1[i]-r.e0[i])*pattern[i]:null);
    return {power:p,seconds:r.ran,heading:r.dYaw,ticks,amps:wheels.map(({name})=>finite(r.amps?.[name])?r.amps[name]:null)};
  }
  function turnMetrics(r){
    if(!r||!Array.isArray(r.turns)||!r.turns.length||r.turns.length>2||!finite(r.tolerance)||r.tolerance<=0)throw Error('Torque Debug did not return a complete turn reading.');
    return {tolerance:r.tolerance,turns:r.turns.map((x,i)=>{
      const dir=i===0?1:-1;
      if(![x.target,x.peak,x.final,x.seconds].every(finite)||Math.sign(x.target)!==dir||Math.abs(x.target)>91||typeof x.settled!=='boolean')throw Error('The target-angle readings could not be interpreted.');
      return {...x,error:x.final-x.target,overshoot:Math.max(0,(x.peak-x.target)*dir),
        undershoot:Math.max(0,(x.target-x.final)*dir)};
    })};
  }
  function poseError(pose,goal){return {goal,pose,alongError:pose.x-goal,crossError:pose.y,headingError:pose.h,source:'onboard-estimate'};}
  function linePlan(project,goal,reference,general){
    const ch=project.calibration?.chassis;
    const reading=general&&ch?.motion?.source==='wheel-encoder-estimate'&&
      Array.isArray(ch.motion.forward)&&ch.motion.forward.filter(r=>finite(r.ticks)&&r.ticks>0&&finite(r.power)&&r.power>0)
        .sort((a,b)=>Math.abs(a.power-linePower)-Math.abs(b.power-linePower))[0];
    const measured=reading&&reference?Math.abs(reading.ticks*reference.forwardInchesPerTick)*linePower/reading.power:0;
    const robot=project.robot||{},nominal=Math.PI*(robot.wheelDiameterMm||104)/25.4*(robot.driveRpm||312)/60*linePower;
    const rate=measured||nominal,source=measured?'recent encoder speed estimate':'configured wheel speed estimate';
    const min=Math.ceil(.1*rate*10)/10,max=Math.floor(Math.min(18,.5*rate)*10)/10;
    const seconds=Math.round(goal/rate*1000)/1000;
    const ok=finite(goal)&&goal>=min&&goal<=max&&seconds>=.1&&seconds<=.5;
    return {power:linePower,seconds,ok,min,max,source};
  }
  function positionSource(project,ch,v,manifest,up,frame,reference){
    const k=chassisCal(),setup=k.chassisOf(project,config()),loc=setup.loc,mnames=manifest?.motors||[];
    const posKey=n=>`m:${n}:pos`;
    if(loc==='encoders'||loc==='gyro'){
      if(!reference||!slots.every(key=>mnames.includes(reference.motors[key]?.name)&&finite(v[posKey(reference.motors[key].name)])))return null;
      const y=imuCal().yawReader('hub',ch.imu,up);let prior=null,pose={x:0,y:0,h:0};
      return {name:'Drive encoders and IMU',step(values,t){
        const heading=y(values,t),ticks=slots.map(key=>values[posKey(reference.motors[key].name)]*reference.motors[key].sign);
        if(!finite(heading)||!ticks.every(finite))return null;
        if(prior){
          const d=ticks.map((x,i)=>x-prior[i]),x=(d[0]+d[1]+d[2]+d[3])*reference.forwardInchesPerTick/4;
          const dy=(-d[0]+d[1]+d[2]-d[3])*reference.strafeInchesPerTick/4,mid=(heading+pose.h)*Math.PI/360;
          pose={x:pose.x+x*Math.cos(mid)-dy*Math.sin(mid),y:pose.y+x*Math.sin(mid)+dy*Math.cos(mid),h:heading};
        }
        prior=ticks;return pose;
      }};
    }
    if(loc==='fused'||loc==='optical'){
      const name=loc==='fused'?setup.pinpoint:setup.otos,kind=loc==='fused'?'pinpoint':'otos';
      const index=manifest?.i2c?.findIndex(d=>d.n===name&&d.k===kind);
      const values=frame?.i?.[index]?.v,live=frame?.on?.[index];
      if(!(index>=0)||live===0||live===-1||!['x','y','h'].every(q=>finite(v[`i:${name}:${q}`])))return null;
      if(loc==='fused'&&(setup.pinpointImu||!['ex','ey'].every(q=>finite(v[`i:${name}:${q}`]))||
         typeof values?.status==='string'&&values.status.toUpperCase()!=='READY'))return null;
      return trackedPosition(k.tracker(setup),loc==='fused'?'Pinpoint':'OTOS',(values,t,f)=>{
        const age=values[`i:${name}:age`],on=f?.on?.[index],status=f?.i?.[index]?.v?.status;
        return (on!==0&&on!==-1)&&(!finite(age)||age<=300)&&(loc!=='fused'||typeof status!=='string'||status.toUpperCase()==='READY')?values:null;
      });
    }
    if(!['odometry','odometry3'].includes(loc)||setup.pods.length!==(loc==='odometry'?2:3))return null;
    const podRows=dep('DeckWiring','sim-wiring').state(project).rows;
    setup.pods=setup.pods.map(p=>{
      const row=podRows.find(r=>r.key===`robot.${p.key}`&&r.role==='pod');return {...p,name:row?.via||row?.name||p.name};
    });
    if(new Set(setup.pods.map(p=>p.name)).size!==setup.pods.length||!setup.pods.every(p=>mnames.includes(p.name)&&finite(v[posKey(p.name)])))return null;
    const read=imuCal().yawReader('hub',ch.imu,up),key=`i:${ch.imu}:yaw`;
    return trackedPosition(k.tracker({...setup,imu:ch.imu,imuLive:1,odo:{...setup.odo,imu:{scale:1}}}),'Tracking wheels and IMU',
      (values,t)=>({...values,[key]:read(values,t)}));
  }
  function trackedPosition(tracker,name,valuesOf){return {name,step(v,t,frame){
    const values=valuesOf(v,t,frame);
    if(!values)return null;
    if(!tracker.zeroed&&!tracker.zero(values))return null;
    return tracker.update(values);
  }};}
  async function frames(ctx,seconds,receive,finished=()=>false,heading=true){
    let last=clock.now(),stamp=-Infinity,n=0,problem=null;
    const off=ctx.debug.listen((frame,v)=>{
      if(!finite(frame?.t)||frame.t<stamp){problem='The robot’s live session restarted.';return;}
      if(frame.t===stamp)return;
      if(frame.t-stamp>300&&n){problem='Live readings paused. Run the test again.';return;}
      stamp=frame.t;last=clock.now();n++;
      if(heading&&Number(v?.[`i:${ctx.ch.imu}:age`])>300){problem='The IMU stopped giving fresh readings.';return;}
      try{receive(frame,v);}catch(e){problem=e.message;}
    });
    try{
      const start=clock.now();
      do{
        if(!ctx.current())throw Error('The test stopped because the connection or setup changed.');
        if(problem||clock.now()-last>.3)throw Object.assign(Error(problem||'Live readings stopped. Check the Wi-Fi connection and restart Torque Debug in Setup → Debug.'),{aborted:true});
        if(finished())return true;
        await clock.wait(25);
      }while(clock.now()-start<seconds);
      if(!n)throw Error('No live readings came back from the robot.');
      return false;
    }finally{off();}
  }
  async function diagnostic(id,ctx,{angle=45,goal=6}={}){
    const {debug,ch,project,up,mount,wheels,roles}=ctx,names=wheels.map(m=>m.name),yaw=()=>imuCal().yawReader('hub',ch.imu,up),read=yaw();
    const sameRobot=ctx.sameRobot||ctx.current,link={running:sameRobot,values:()=>sameRobot()?debug.values():{},send:line=>sameRobot()?debug.send(line):false};
    if(id==='imu-still'||id==='imu-orientation'){
      const kept=[],manual=id==='imu-orientation';
      const confirmed=await frames(ctx,manual?20:3,(frame,v)=>{
        if(manual){if(finite(v[yawKey(ch.imu,up.axis)]))kept.push({t:frame.t,v});return;}
        const t=frame.t/1000,h=read(v,t);if(!finite(h))throw Error('The hub’s heading stopped reporting.');kept.push({t,yaw:h});
      },()=>manual&&ctx.finished());
      if(manual){
        if(!confirmed)throw Error('The hand turn timed out. Start again and select Finish the turn.');
        const r=links().leftTurn('hub',ch.imu,kept),expected=links().setupUp(mount);
        if(!r.ok)throw Error('Torque could not identify a clear left turn. Turn the robot left about 90° while keeping it flat, then try again.');
        return {axis:r.axis,sign:r.sign,turned:r.turned,expected,agrees:r.axis===expected.axis&&r.sign===expected.sign};
      }
      const result=imuCal().stillOf(kept);
      if(result.n<5||!finite(result.sd))throw Error('Too few heading readings came back.');
      return {axis:up.axis,noise:result.sd,drift:result.rate,samples:result.n,duration:kept.at(-1).t-kept[0].t};
    }
    const forward=wheels.map(w=>w.sign),left=forward.map((s,i)=>s*[-1,1,-1,1][i]);
    if(id==='relative-turn'){
      if(!finite(angle)||angle<20||angle>90)throw Error('Enter an angle from 20° to 90°.');
      const n=Math.floor(Math.random()*1e8),previous=ctx.general;
      const measured=previous?.source==='control-hub'&&previous.hardware===auto().dependency(project,'drive')&&previous.evidence?.heading?.name===ch.imu&&previous.turnProfile;
      const gains=chassisCal().turnOf(measured?{turnTune:{standard:previous.turnProfile}}:{});
      const expected=links().setupUp(mount);
      if(up.axis!==expected.axis)throw Error('The measured rotation axis disagrees with the hub mounting in Setup → Mechanisms.');
      const command=teleop().turnLineOf({job:'check',id:n,tolerance:gains.done,turn:{...gains,top:Math.min(.45,gains.top)},
        heading:{kind:'hub',name:ch.imu},mount:{logo:mount.hubLogo,usb:mount.hubUsb},scale:up.sign*expected.sign,
        motors:wheels.map((w,i)=>({name:w.name,power:left[i]}))});
      if(command.error)throw Error(command.error);
      let reply=null;
      const capture=frames(ctx,16,(f)=>{
        if(f.tt?.id!==n)return;
        if(f.tt.fin)reply=f.tt;
        else if(f.tt.state)ctx.say(f.tt.state);
      },()=>!!reply,false);
      try{
        if(!ctx.current()||await link.send(command.line.replace(/^U\tcheck\t/,'U\tangles-auto\t')+'\t'+angle)===false)throw Error('Torque Debug did not start the turn.');
        await capture;
      }catch(e){ctx.stop();await capture.catch(()=>{});throw e;}
      if(!reply?.result)throw Object.assign(Error((reply?.state||'Torque Debug did not finish the turn.').replace(/^problem: /,'')),{aborted:true});
      return {...turnMetrics(JSON.parse(reply.result)),profile:measured?'measured':'default',
        settings:{angle,top:Math.min(.45,gains.top),tolerance:gains.done,least:gains.least,slowFrom:gains.slowFrom,brake:gains.brake}};
    }
    async function pulse(pattern,power,seconds=imuCal().pulseFor(power)){
      const run=imuCal().createRun({general:true,boundedPulse:true,pulseMax:ctx.manifest?.chassisPulseMax??.85,link,clock,listen:fn=>debug.listen(fn),names,
        robot:project?.robot,imuName:ch.imu,imuKind:'hub',yaw:yaw(),away:()=>!ctx.current()});
      ctx.setStop(run.stop);
      try{const r=await run.sample(pattern,seconds,power);if(!r.ok)throw Object.assign(Error(r.text),{aborted:r.stopped});return r;}
      finally{ctx.setStop(null);}
    }
    if(id==='motor-encoder'){
      if(ctx.manifest&&!ctx.manifest.chassisPulseCurrent)throw Error('Install the current Torque Debug in Setup → Debug to measure current during each motor pulse.');
      const motors=[];
      for(const [i,name] of names.entries()){
        const pattern=names.map((_,j)=>i===j?1:0);
        for(const power of imuCal().climbLevels()){
          ctx.say(`Checking ${name} at ${Math.round(power*100)}%.`);
          const r=await pulse(pattern,power),m={...association(name,names,roles,r),power,seconds:r.ran,heading:r.dYaw};
          const current=r.current?.[name];
          const noCurrentTelemetry=!current?.idle?.length||m.amps===null||/before Torque turned it on/.test(current.why);
          const noEncoder=roles[name]==='none'||roles[name]==='pod'||!finite(r.e0[i])||!finite(r.e1[i]);
          if(['matched','ambiguous'].includes(m.status)||noCurrentTelemetry||m.currentResult==='on'&&noEncoder||power===1){
            const port=ctx.ch.motorPorts?.[name]||ctx.manifest?.motorPorts?.[ctx.manifest.motors?.indexOf(name)];
            motors.push({...m,current,e0:r.e0,e1:r.e1,...(port?{port}:{})});
            break;
          }
        }
      }
      return {motors,names,roles};
    }
    if(id==='odometry-line'){
      const plan=linePlan(project,goal,ctx.reference,ctx.general);
      if(!plan.ok)throw Error(`This timed test can plan a goal from ${plan.min} to ${plan.max} inches at 25% power.`);
      const sensor=positionSource(project,ch,debug.values(),ctx.manifest,up,ctx.frame,ctx.reference);
      if(!sensor)throw Error('A live XY localizer is required for this estimate.');
      let pose=null,lost=false,ready=false;
      const off=debug.listen((frame,v)=>{
        if(!finite(frame?.t)){lost=true;return;}
        const reading=sensor.step(v,frame.t/1000,frame);if(!reading){if(ready)lost=true;return;}
        ready=true;pose=reading;
      });
      try{await pulse(forward,plan.power,plan.seconds);}finally{off();}
      if(lost||!ready||!pose||![pose.x,pose.y,pose.h].every(finite))throw Error('The odometry readings were incomplete.');
      return {...poseError(pose,goal),localizer:sensor.name,control:{power:plan.power,seconds:plan.seconds,source:plan.source}};
    }
    const moves=[],direction=id==='turn-response'?left:forward;
    const initial=id==='power'?[.2,.3,.4]:[.25],tried=initial.at(-1);
    let problem='';
    for(const power of [...initial,...imuCal().climbLevels().filter(p=>p>tried)]){
      ctx.say(`Testing ${Math.round(power*100)}% power.`);
      const pair=[];
      for(const sign of [1,-1]){
        const r=await pulse(direction.map(s=>s*sign),power);
        pair.push({...pulseReport(power,r,wheels,roles,forward),direction:sign});
      }
      moves.push(...pair);
      if(power<tried)continue;
      const verdict=pulseProblem(id,pair,names,roles,power);
      if(verdict!==null){problem=verdict;break;}
    }
    return {moves,names,roles,problem};
  }
  function pulseProblem(id,pair,names,roles,power){
    const wheelMoved=m=>m.ticks.some(x=>finite(x)&&Math.abs(x)>=imuCal().LIMITS.encTicks);
    const turnSeen=m=>Math.abs(m.heading)>=imuCal().LIMITS.floorDeg;
    if(pair.every(id==='turn-response'?turnSeen:wheelMoved)){
      const quiet=id==='turn-response'?[]:names.filter((n,i)=>roles[n]==='drive'&&pair.some(m=>!finite(m.ticks[i])||Math.abs(m.ticks[i])<imuCal().LIMITS.encTicks));
      return quiet.length?`The drive encoder on ${quiet.join(', ')} showed too few counts in one or both directions. Check its cable and run Motor response and encoder ports with the wheels on a stand to test each wheel separately.`:'';
    }
    if(pair.some(m=>wheelMoved(m)||turnSeen(m)))return 'Only part of the expected motion was confirmed. Check the wheel directions and encoder cables in Calibrate → Electronics.';
    if(id!=='turn-response'&&pair.some(m=>m.ticks.every(x=>!finite(x))))return 'No drive encoder readings were available. Check the encoder assignments in Setup → Configure.';
    return power===1?`No clear ${id==='turn-response'?'heading change':'encoder movement'} was measured even at 100% power. Check the power and encoder cables and turn each wheel by hand with the robot switched off.`:null;
  }
  // Recalculate a diagnostic from its own measured channels. Printed lines and a stored pass mark are insufficient.
  function reviewDiagnostic(id,raw){
    if(!raw)return null;
    const names=raw.names,axes=['X','Y','Z'],signs=[1,-1];
    const named=Array.isArray(names)&&names.length===4&&new Set(names).size===4&&names.every(n=>typeof n==='string'&&n);
    let result,issue='',failed=false;
    if(id==='imu-still'){
      if(!axes.includes(raw.axis)||!Number.isInteger(raw.samples)||raw.samples<5||![raw.noise,raw.drift,raw.duration].every(finite)||raw.duration<=0)return null;
      result=raw;issue=tune().imuProblem({n:raw.samples,sd:raw.noise,rate:raw.drift},{noisyDeg:imuCal().LIMITS.noisyDeg})||'';
    }else if(id==='imu-orientation'){
      if(!axes.includes(raw.axis)||!axes.includes(raw.expected?.axis)||!signs.includes(raw.sign)||!signs.includes(raw.expected.sign)||!finite(raw.turned))return null;
      result={...raw,agrees:raw.axis===raw.expected.axis&&raw.sign===raw.expected.sign};
      if(!result.agrees)issue='The recorded turn disagrees with the mounting in Setup → Mechanisms.';
    }else if(id==='relative-turn'){
      try{result={...raw,...turnMetrics(raw)};}catch{return null;}
      if(result.turns.length!==2||result.turns.some(t=>!t.settled))issue='The robot did not settle on both recorded targets.';
    }else if(id==='odometry-line'){
      if(![raw.pose?.x,raw.pose?.y,raw.pose?.h,raw.goal,raw.control?.power,raw.control?.seconds].every(finite))return null;
      result={...raw,...poseError(raw.pose,raw.goal)};
    }else if(id==='motor-encoder'){
      if(!named||!raw.roles||!Array.isArray(raw.motors)||raw.motors.length!==4||!raw.motors.every((m,i)=>m?.name===names[i]&&finite(m.power)&&m.power>0&&m.power<=1&&finite(m.seconds)&&m.seconds>0&&
        [m.e0,m.e1].every(e=>Array.isArray(e)&&e.length===4&&e.every(n=>finite(n)||n===null))))return null;
      // Old versions kept a live current value that could belong to another pulse.
      if(raw.motors.some(m=>!Array.isArray(m.current?.idle)||!m.current.idle.some(finite)||
        !Array.isArray(m.current.during)||m.current.during.filter(finite).length<2))return null;
      const motors=raw.motors.map(m=>{
        const measured=motorCheck().current(m.current);
        const sample={e0:m.e0,e1:m.e1,amps:{[m.name]:measured.amps},current:{[m.name]:{...m.current,...measured}}};
        return {...m,current:sample.current[m.name],...association(m.name,names,raw.roles,sample)};
      });
      result={motors};
      const bad=motors.filter(m=>m.status!=='matched');
      issue=bad.map(motorLine).join(' ');failed=bad.some(motorFault);
    }else if(['turn-response','power','balance'].includes(id)){
      if(!named||!Array.isArray(raw.moves)||raw.moves.length<2||raw.moves.length%2||
        !raw.moves.every(m=>m&&finite(m.power)&&finite(m.seconds)&&finite(m.heading)&&Array.isArray(m.ticks)&&m.ticks.length===4&&m.ticks.every(n=>finite(n)||n===null)))return null;
      const pair=raw.moves.slice(-2),power=pair[0].power;
      if(pair[0].direction!==1||pair[1].direction!==-1||pair[1].power!==power||power<(id==='power'?.4:.25))return null;
      const hasCount=n=>finite(n)&&Math.abs(n)>=imuCal().LIMITS.encTicks;
      if(id!=='turn-response'&&!raw.roles&&pair.every(m=>m.ticks.some(hasCount))&&!pair.every(m=>m.ticks.every(hasCount)))return null;
      issue=pulseProblem(id,pair,names,raw.roles||{},power);
      if(issue===null)return null;
      result={...raw,problem:issue};
    }else return null;
    return {state:failed?'failed':issue?'incomplete':'done',issue,lines:resultLines(id,result)};
  }
  const motorFault=m=>['no-current','no-drive-counts','ambiguous'].includes(m.status);
  function motorLine(m){
    const port=m.port?` (${m.port})`:'';
    const reading=!finite(m.amps)?'Current unavailable.':`${f(m.amps,2)} A.`;
    const counts=m.counts.map(c=>`${c.name} ${c.ticks} ticks`).join(', ');
    const finding={matched:'Current and movement on the matching encoder were confirmed.',
      ambiguous:'Check which wheel moved and follow the motor and encoder leads to their ports.',
      'tracking-pod':'This port reads a tracking pod. The drive motor’s encoder could not be checked.',
      'no-encoder':'Setup has no drive encoder assigned to this port.',
      'encoder-unavailable':'Current flowed, but this port sent no usable encoder readings. Check its encoder connection and the live count in Setup → Debug.',
      'no-drive-counts':'Current flowed, but the matching encoder did not count. Check its cable and turn the wheel by hand with power off to check for binding.',
      'no-current':'No current draw was detected during the pulse. Check the motor power plug at the hub and at the motor.',
      'current-unverified':(m.current?.why?m.current.why+' ':'Torque could not verify current during this pulse. ')+'Check live current in Setup → Debug and run this check again.'}[m.status];
    return `${m.name}${port} at ${Math.round(m.power*100)}% for ${f(m.seconds,2)} s. ${reading} ${counts?counts+'. ':''}${finding}`;
  }
  function resultLines(id,r){
    if(id==='imu-still')return [`Axis ${r.axis}. Standard deviation ${f(r.noise,2)}° and signed drift ${f(r.drift,2)}°/s over ${f(r.duration,2)} s and ${r.samples} samples.`];
    if(id==='imu-orientation')return [`Observed ${f(r.turned)}° left around hub axis ${r.axis}. The reading ${r.sign>0?'increased':'decreased'}.`,
      r.agrees?'The axis and sign match the mounting in Setup → Mechanisms.':`Setup expects axis ${r.expected.axis} and ${r.expected.sign>0?'an increasing':'a decreasing'} reading. Check the Control Hub mounting.`];
    if(id==='motor-encoder')return r.motors.map(motorLine);
    if(id==='relative-turn')return [...r.turns.map(t=>`${t.target>0?'Left':'Right'} target ${f(t.target)}°. Signed peak ${f(t.peak)}°, stop ${f(t.final)}°, overshoot ${f(t.overshoot)}°, undershoot ${f(t.undershoot)}°. ${t.settled?'Settled':'Did not settle'} after ${f(t.seconds,2)} s.`),
      ...(r.turns.length<2?['The first turn did not come to a safe stop for the return turn.']:[]),`These are IMU readings using the ${r.profile==='measured'?'saved':'default'} turn settings.`];
    if(id==='odometry-line')return [`Ran at ${Math.round(r.control.power*100)}% power for ${f(r.control.seconds,3)} s, planned from the ${r.control.source}.`,
      `${r.localizer} estimated ${f(r.pose.x)} in forward, ${f(r.pose.y)} in left and ${f(r.pose.h)}° of turn.`,
      `Relative to the ${f(r.goal)} in goal, estimated along-line error ${f(r.alongError)} in, cross-line error ${f(r.crossError)} in and heading error ${f(r.headingError)}°.`,
      'Actual travel and endpoint need a field mark or registered field camera.'];
    const lines=r.moves.map(m=>{
      const heading=`Heading change ${f(m.heading)}°.`;
      const power=`${Math.round(m.power*100)}% ${id==='turn-response'?m.direction>0?'left':'right':m.direction>0?'forward':'backward'} for ${f(m.seconds,2)} s.`;
      if(id==='turn-response')return `${power} ${heading}`;
      const nums=m.ticks.filter(n=>finite(n)&&Math.abs(n)>=imuCal().LIMITS.encTicks).map(Math.abs);
      const spread=nums.length===4&&Math.max(...nums)>0?100*(Math.max(...nums)-Math.min(...nums))/Math.max(...nums):null;
      const counts=m.ticks.map((x,i)=>`${r.names[i]} ${x===null?'unavailable':x+' ticks'}`).join(', ');
      return `${power} ${heading} ${counts}.${id==='balance'?(spread===null?' All four live drive counters are needed for a balance percentage.':` Wheel count spread ${f(spread)}%.`):''}`;
    });
    return r.problem?[...lines,r.problem]:lines;
  }

  function create({box,host}){
    let active=null,notice='',noticeTarget=null,markup='',selected=catalog[0].id,optional='';
    let disabledChecks=new Set(),pickedTests=new Set(),selectionKey='';
    const currentSource=()=>host.source?.()||'disconnected';
    const chassis=()=>host.chassis?.('imu')||{};
    const liveState=(project,ch,debug,source)=>{
      const live=availability(project,ch,debug,source);
      if(source==='control-hub'&&host.evidence&&!host.evidence()){
        const waiting='Wait for fresh Torque Debug readings.';
        return {...live,hub:waiting,drive:waiting,motion:waiting};
      }
      return live;
    };
    const button=(attr,id,label,disabled=false,primary=false)=>`<button type="button" class="${primary?'primary':'secondary'}" data-hardware-${attr}="${esc(id)}"${disabled?' disabled':''}>${esc(label)}</button>`;
    function showLinePlan(){
      const input=box.querySelector('[data-hardware-goal]'),text=box.querySelector('[data-hardware-plan]');
      if(!input||!text)return;
      const p=linePlan(host.project(),input.valueAsNumber,host.verifiedDriveReference?.(),host.verifiedGeneral?.());
      text.textContent=p.ok?`Timed 25% power for ${f(p.seconds,3)} s, based on the ${p.source}.`:`Enter a goal from ${p.min} to ${p.max} in for this timed 25% power test.`;
      const b=box.querySelector('[data-hardware-run="odometry-line"]');if(b&&!active)b.disabled=!p.ok||host.blocked?.()===true;
    }
    function checklist(live){
      const project=host.project(),source=currentSource(),key=project.setupId;
      if(selectionKey!==key){
        selectionKey=key;disabledChecks=new Set(host.excludedChecks?.()||[]);
        pickedTests=new Set(host.pickedTests?.()??TEST_DEFAULTS.map(id=>'hw:'+id));
      }
      const evidence={...host.evidence?.(),source};
      live??=liveState(project,chassis(),host.debug(),source);
      const hub=imuCal().CHECKS.map(item=>({...item,blocked:source==='control-hub'?(item.id==='imu-still'?live.hub:live.motion):''}));
      const groups=[{id:'hub',title:'Control Hub',items:hub}];
      const sensors=globalThis.DeckChassisOdometry.steps(project,evidence);
      const localizerName={fused:'goBILDA Pinpoint',optical:'SparkFun OTOS',odometry:'Two odometry pods',odometry3:'Three odometry pods'}[project.sensors?.localization]||'goBILDA Pinpoint';
      for(const step of sensors){
        const localizer=step.id.startsWith('odo-'),id=localizer?'odo':step.id;
        let group=groups.find(g=>g.id===id);
        if(!group){group={id,title:localizer?localizerName:step.deviceTitle||step.name||step.title,items:[]};groups.push(group);}
        group.items.push({...step,label:step.title});
      }
      for(const g of groups){
        g.enabled=g.items.filter(i=>!i.blocked||source==='disconnected');
        g.picked=g.enabled.filter(i=>!disabledChecks.has(i.id));
      }
      // The individual tests, ticked by choice (pickedTests), and only on a live Control Hub.
      const ch=chassis(),reference=host.verifiedDriveReference?.();
      const tests={id:'tests',title:'Individual hardware tests',items:catalog.map(t=>({id:'hw:'+t.id,test:t.id,label:t.title,covered:COVERED[t.id],
        blocked:testBlocked(t.id,live,project,ch,reference)}))};
      tests.enabled=tests.items.filter(i=>!i.blocked);tests.picked=tests.enabled.filter(i=>pickedTests.has(i.id));groups.push(tests);
      const controller=groups[0];
      controller.reusable={...host.reusableChecks?.()};
      if(source==='control-hub')delete controller.reusable['motor-encoder'];
      // A test that moves the robot drives it with the wheel directions the run measures (or has saved).
      controller.required=new Set([...controller.picked.flatMap(item=>
        imuCal().normalizeChecks([item.id],{allowEmpty:true}).missing.map(check=>check.id)),
        ...(tests.picked.some(i=>powered(i.test))?['motor-encoder','directions']:[])]);
      controller.locked=new Set([...controller.required].filter(id=>!controller.reusable[id]));
      controller.picked=controller.enabled.filter(i=>!disabledChecks.has(i.id)||controller.locked.has(i.id));
      return groups;
    }
    function runPlan(groups){
      const [hub]=groups,checks=hub.picked,tests=groups.find(g=>g.id==='tests')?.picked.map(i=>i.test)||[];
      const odometry=groups.filter(g=>g!==hub&&g.id!=='tests').flatMap(g=>g.picked.map(i=>i.id));
      const reused=Object.fromEntries([...hub.required].filter(id=>hub.reusable[id]&&!checks.some(i=>i.id===id)).map(id=>[id,hub.reusable[id]]));
      const unavailable=[...hub.locked].some(id=>!checks.some(i=>i.id===id));
      return {checks,reused,unavailable,odometry,tests,count:checks.length+odometry.length+tests.length};
    }
    function checksHtml(group,inUse){
      const {id,title,items,enabled,picked}=group,single=items.length===1&&id!=='odo',prefix='data-hardware';
      const attr=(disabled,checked)=>(disabled||inUse?' disabled':'')+(checked?' checked':'');
      const reason=i=>i.blocked&&!enabled.includes(i)?i.blocked:group.locked?.has(i.id)?'Required for this run':group.reusable?.[i.id]?'Saved for this robot':
        i.covered?`Covered by ${i.covered}`:'';
      const repeatReason=!enabled.length&&items.every(i=>reason(i)===reason(items[0]))?reason(items[0]):'';
      const count=enabled.length?`${picked.length} of ${enabled.length}${enabled.length<items.length?' available':''}`:'None available';
      return `<section class="hardware-group" aria-label="${esc(title)}">
        <label class="check-row hardware-master"><input type="checkbox" ${prefix}-group="${esc(id)}"${picked.length&&picked.length<enabled.length?' aria-checked="mixed"':''}${single?` ${prefix}-check="${esc(items[0].id)}"`:''}${attr(!enabled.length,picked.length>0&&picked.length===enabled.length)}>
          <span><b>${esc(title)}</b>${single?`<small>${esc(items[0].label)}</small>`:''}</span>${single?'':`<small class="hardware-count">${count}</small>`}</label>
        ${repeatReason?`<p class="hint">${esc(repeatReason)}</p>`:''}
        ${single?'':`<div class="hardware-checks">${items.map(i=>`<label class="check-row"><input type="checkbox" ${prefix}-check="${esc(i.id)}"${attr(!enabled.includes(i)||group.locked?.has(i.id),picked.includes(i))}>
          <span>${esc(i.label)}${reason(i)&&!repeatReason?`<small>${esc(reason(i))}</small>`:''}</span></label>`).join('')}</div>`}
      </section>`;
    }
    function paint(){
      if(!box||host.isVisible?.()===false)return;
      const project=host.project(),ch=chassis(),debug=host.debug(),source=currentSource(),live=liveState(project,ch,debug,source),saved=host.savedResults?.()||[];
      const specs=host.tuningPlan?.().steps||[],advanced=optionalReadiness(source,specs,project.sensors?.localization).filter(s=>specs.some(p=>p.id===s.id)&&!['field-camera','onboard-vision'].includes(s.id));
      const chosen=advanced.find(s=>s.id===optional)||advanced[0];
      const inUse=!!active||host.blocked?.()===true;
      const reference=selected==='odometry-line'?host.verifiedDriveReference?.():null;
      const {min,max}=linePlan(project,undefined,reference,reference&&host.verifiedGeneral?.()),initialGoal=f(Math.round((min+max)*5)/10),activeId=active?.id,errors={
        'imu-still':live.hub,'imu-orientation':live.hub,'motor-encoder':testBlocked('motor-encoder',live,project,ch),
        power:live.motion,balance:live.motion,'turn-response':live.motion,
        'relative-turn':live.drive||(!live.manifest?.relativeTurn?'Install the current Torque Debug from Setup → Debug.':''),
        'odometry-line':live.motion||(selected==='odometry-line'&&!positionSource(project,ch,live.v,live.manifest,live.up,live.frame,reference)?'A live XY localizer or measured drive encoder scale is required.':'')
      };
      const all=catalog,step=all.find(s=>s.id===selected)||catalog[0],id=step.id,blocked=errors[id];
      const running=id===activeId,sourceName=source==='simulation'?'Simulation':'Control Hub';
      const lastFor=id=>saved.findLast(p=>p.id===id&&p.source===(source==='disconnected'?'control-hub':source));
      const last=lastFor(id),lastGeneral=lastFor('general');
      const describe=rec=>rec?.at?'Last run '+esc(new Date(rec.at).toLocaleString())+
        ({missed:' · Target missed',completed:' · Completed',failed:' · Failed',stopped:' · Stopped',aborted:' · Stopped'}[rec.outcome]||''):'';
      const fields=id==='relative-turn'?'<label>Angle to each side (degrees)<input type="number" min="20" max="90" value="45" step="1" inputmode="decimal" data-hardware-angle></label>':
        id==='odometry-line'?`<label>Forward goal (inches)<input type="number" min="${min}" max="${max}" value="${initialGoal}" step="any" inputmode="decimal" data-hardware-goal></label><p class="hint" data-hardware-plan></p>`:'';
      const groupsHtml=groups.map(([title,ids],i)=>{
        const choices=all.filter(s=>ids.includes(s.id)||i===2&&!groups.some(([,keys])=>keys.includes(s.id)));
        return `<optgroup label="${esc(title)}">${choices.map(s=>`<option value="${esc(s.id)}"${s.id===id?' selected':''}>${esc(s.title)}</option>`).join('')}</optgroup>`;
      }).join('');
      const checks=checklist(live),[hub]=checks,tests=checks.find(g=>g.id==='tests'),sensors=checks.filter(g=>g!==hub&&g!==tests);
      const plan=runPlan(checks),{count:selectedCount}=plan;
      const poweredHub=plan.checks.some(i=>i.id!=='imu-still')||plan.tests.some(powered);
      const held=host.handoffActive?.();
      const pending=held?'The Quickstart tuner has the robot.':source==='disconnected'?live.hub:
        plan.checks.find(i=>i.blocked)?.blocked||'';
      const needsIdentity=source==='control-hub'&&!live.motion&&hub.locked.size&&host.physicalDriveKey&&!host.physicalDriveKey();
      // Calibrate → Robot shows this box as two tabs (host.view): Chassis tuning, the automatic run; Advanced tuning, the
      // drivetrain procedures and one hardware test at a time.
      const advancedView=host.view?.()==='advanced';
      // Resume shows on either tab: the Quickstart tuner is handed the robot from Advanced tuning.
      const next=`${held?'<button type="button" class="secondary" data-hardware-resume>Resume Torque Debug</button>':''}<div data-hardware-view="chassis"${advancedView?' hidden':''}>${source!=='simulation'&&poweredHub?`<p class="notice" data-hardware-space>${esc(space)}</p>`:''}
        <div class="hardware-mode"><h2>Chassis tuning</h2>
          <div class="hardware-actions">
            ${host.loadProgress?.()?`<button type="button" class="secondary" data-hardware-progress${inUse?' disabled':''}>View saved checks</button>`:''}
            <button type="button" class="text-button" data-hardware-clear${inUse||!selectedCount?' disabled':''}>Clear selection</button>
            ${button('general','general','Run chassis tuning',inUse||!!pending||plan.unavailable||!selectedCount,true)}
          </div></div>
        <div class="hardware-columns">
          <div data-hardware-column="hub">${checksHtml(hub,inUse)}${checksHtml(tests,inUse)}</div>
          ${sensors.length?`<div data-hardware-column="sensors" role="group" aria-label="Installed sensors">${sensors.map(g=>checksHtml(g,inUse)).join('')}</div>`:''}
        </div>
        ${needsIdentity?'<p class="hint">To reuse these readings next time, confirm the active robot configuration and run the latest Torque Debug from Setup → Debug.</p>':''}
        ${poweredHub&&!plan.checks.some(i=>i.id==='imu-still')?'<p class="hint">Torque checks for a steady heading before moving the wheels.</p>':''}
        ${pending&&source!=='disconnected'?`<p class="hint" data-hardware-ready>${esc(pending)}</p>`:!selectedCount?'<p class="hint">Select at least one check.</p>':''}
        <div class="button-row"><button type="button" class="text-button" data-hardware-setup${inUse?' disabled':''}>Change hardware in Setup</button></div>
        ${lastGeneral?`<p class="hint">${describe(lastGeneral)} · ${esc(sourceName)}</p>`:''}</div>
        <div data-hardware-view="advanced"${advancedView?'':' hidden'}><h2>Advanced tuning</h2>
        ${advanced.length?`<section data-hardware-advanced aria-labelledby="hardware-advanced-title"><h3 id="hardware-advanced-title">Advanced drivetrain procedures</h3>
        <label>Procedure<select data-hardware-procedure${inUse?' disabled':''}>${advanced.map(r=>`<option value="${r.id}"${chosen?.id===r.id?' selected':''}>${esc(r.title)}</option>`).join('')}</select></label>
        <p class="hint">${esc(chosen?.reason||chosen?.detail||'')}</p>${button('optional',chosen?.id||'','Open procedure',inUse||!chosen?.ready)}</section>`:''}
        <details data-hardware-diagnostics>
          <summary>Run an individual hardware test</summary>
          <label>Test<select data-hardware-select${active?' disabled':''}>${groupsHtml}</select></label>
          <div data-hardware-row="${esc(id)}">
            <p>${esc(step.detail)}</p>
            ${blocked&&!running?`<p class="hint">${esc(blocked)}</p>`:''}
            ${describe(last)?`<p class="hint">${describe(last)}</p>`:''}
            ${last?.lines?.length?`<ul class="fca-results">${last.lines.map(line=>`<li>${esc(line)}</li>`).join('')}</ul>`:''}
            ${blocked||running?'':fields}
            <div class="button-row">${running?
              `${id==='imu-orientation'?button('finish',id,'Finish the turn',false,true):''}${button('stop',id,'Stop')}`:
              button('run',id,'Run selected test',!!blocked||inUse)}</div>
          </div>
          <p role="status" data-hardware-status>${esc(active?.text||(noticeTarget===host.targetKey()?notice:''))}</p>
        </details></div>`;
      if(markup===next)return;
      const focus=box.ownerDocument.activeElement,details=box.querySelector('[data-hardware-diagnostics]');
      const opened=details?.open||!!active,input=box.querySelector('[data-hardware-angle]')?.value,goal=box.querySelector('[data-hardware-goal]')?.value;
      const inDetails=details?.contains(focus),row=box.querySelector('[data-hardware-row]')?.dataset.hardwareRow;
      const focused=box.contains(focus)?Object.entries(focus.dataset).find(([k])=>k.startsWith('hardware')):null;
      markup=next;box.innerHTML=next;
      for(const g of checks){
        const master=box.querySelector(`[data-hardware-group="${CSS.escape(g.id)}"]`);
        if(master)master.indeterminate=g.picked.length>0&&g.picked.length<g.enabled.length;
      }
      if(opened)box.querySelector('[data-hardware-diagnostics]')?.setAttribute('open','');
      const newAngle=box.querySelector('[data-hardware-angle]'),newGoal=box.querySelector('[data-hardware-goal]');
      if(row===id&&newAngle&&input!==undefined)newAngle.value=input;
      if(row===id&&newGoal&&goal!==undefined)newGoal.value=goal;
      showLinePlan();
      if(focused){
        const [key,value]=focused,attr=key.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());
        const selector=`[data-${attr}="${CSS.escape(value)}"]`;
        const kept=box.querySelector(selector);
        const fallback=inDetails?box.querySelector('[data-hardware-stop], [data-hardware-run]:not(:disabled), [data-hardware-select]:not(:disabled)'):null;
        (kept&&!kept.disabled?kept:fallback)?.focus({preventScroll:true});
      }else if(inDetails&&focus?.tagName==='SUMMARY')box.querySelector('[data-hardware-diagnostics] > summary')?.focus({preventScroll:true});
    }
    function say(text){
      if(!active)return;
      active.text=text;const status=box.querySelector('[data-hardware-status]');
      if(status)status.textContent=text;
    }
    function stop(){
      const op=active;if(!op||op.stopped)return;
      op.stopped=true;op.engineStop?.();
      if(op.moves&&op.sameRobot())void op.debug.send('X');
      say('Stopping.');
    }
    // One test on the live robot, its readings saved with how it ended (host.saveResult). stopped(): Stop was pressed;
    // visible(): the page it runs from is still in view. {outcome: completed|missed|failed|aborted, lines, problem}
    async function execute(id,{project,ch,debug,source,key,live,angle=45,goal=6,stopped,visible,finished=()=>false,stop,say,setStop}){
      const moves=powered(id);
      const hardware=auto().dependency(project,'drive'),localizer=id==='odometry-line'?auto().dependency(project,'localizer'):null;
      const sameRobot=()=>host.targetKey()===key&&currentSource()===source&&debug.running()&&debug.latest()?.manifest===live.manifest;
      const current=()=>!stopped()&&sameRobot()&&visible()&&!box.ownerDocument.hidden&&
        auto().dependency(host.project(),'drive')===hardware&&(!localizer||auto().dependency(host.project(),'localizer')===localizer);
      const meta={hardware,session:key,controller:'Torque Debug',coordinateSource:id==='odometry-line'?'onboard estimate':'Control Hub readings',
        units:{distance:'in',heading:'deg',time:'s',current:'A',wheelPosition:'ticks'},
        ...(id==='relative-turn'?{target:{degrees:[angle,-angle]}}:id==='odometry-line'?{target:{forwardIn:goal}}:{}),
        ...(localizer?{localizerHardware:localizer}:{})};
      try{
        const reference=id==='odometry-line'?host.verifiedDriveReference?.():null;
        const general=id==='relative-turn'||reference?host.verifiedGeneral?.():null;
        const result=await diagnostic(id,{...live,debug,ch,project,reference,general,wheels:wheelSetup(ch,host.reusableChecks?.().directions),roles:ch.encoderRoles||auto().encoderRoles(project),current,sameRobot,
          finished,stop,say,setStop},{angle,goal});
        if(!current())throw Error('The test stopped before the readings could be kept.');
        const lines=resultLines(id,result);
        const bad=result.motors?.filter(m=>m.status!=='matched')||[];
        const missed=result.problem||bad.length||id==='relative-turn'&&(result.turns.length!==2||result.turns.some(t=>!t.settled));
        const outcome=bad.some(motorFault)?'failed':missed?'missed':'completed';
        const blocksDrive=bad.length>0||!!result.problem&&['balance','power','turn-response'].includes(id);
        const problem=result.problem||bad.map(motorLine).join(' ');
        await host.saveResult?.(id,{...meta,...result,lines,outcome,blocksDrive,problem},source);
        return {outcome,lines,blocksDrive,problem,readings:result};
      }catch(e){
        const problem=e.message||String(e),outcome=e.aborted||stopped()||!sameRobot()||!current()?'aborted':'failed';
        const lines=[outcome==='aborted'?'Test stopped. '+problem:problem],blocksDrive=id==='motor-encoder';
        if(host.project()===project)try{await host.saveResult?.(id,{...meta,outcome,problem,lines,blocksDrive},source);}
        catch{/* The error is still visible on this row. */}
        return {outcome,problem,lines,blocksDrive};
      }
      finally{
        if(moves&&sameRobot())try{await debug.send('X');}catch{/* Torque Debug's watchdog stops motion if the link is gone. */}
      }
    }
    async function run(id){
      if(active||!catalog.some(s=>s.id===id))return;
      const project=host.project(),ch=chassis(),debug=host.debug(),source=currentSource(),key=host.targetKey();
      const live=liveState(project,ch,debug,source),reference=id==='odometry-line'?host.verifiedDriveReference?.():null;
      const blocked=testBlocked(id,live,project,ch,reference);
      noticeTarget=key;
      if(blocked){notice=blocked;paint();return;}
      const release=host.startUse?.();
      if(release===false){notice='Another robot procedure is running. Stop it before starting this test.';paint();return;}
      const angle=Number(box.querySelector('[data-hardware-angle]')?.value||45),goal=Number(box.querySelector('[data-hardware-goal]')?.value||6);
      const sameRobot=()=>host.targetKey()===key&&currentSource()===source&&debug.running()&&debug.latest()?.manifest===live.manifest;
      const op={id,debug,sameRobot,moves:powered(id),stopped:false,text:'Taking live readings.'};
      active=op;
      const off=debug.onEnd?.(stop),visibility=()=>{if(box.ownerDocument.hidden)stop();};
      box.ownerDocument.addEventListener('visibilitychange',visibility);
      paint();
      try{
        const r=await execute(id,{project,ch,debug,source,key,live,angle,goal,stopped:()=>active!==op||op.stopped,visible:()=>host.isVisible?.()!==false,
          finished:()=>op.finished===true,stop,say,setStop:fn=>{op.engineStop=fn;}});
        notice=r.blocksDrive&&r.problem?r.problem:r.outcome==='completed'||r.outcome==='missed'?'Test readings saved.':r.lines[0];
      }
      finally{
        off?.();box.ownerDocument.removeEventListener('visibilitychange',visibility);
        active=null;markup='';if(typeof release==='function')release();paint();
      }
    }
    // A test as a step of Chassis tuning (ui/field-camera-auto.js, after the run's own checks). The run already holds the
    // robot and its Stop, so there is no lease or row of its own here; o: {say, stopped, visible, finished, setStop}.
    async function automatic(id,o){
      if(active||!catalog.some(s=>s.id===id))return {outcome:'failed',lines:['Another hardware test is running.']};
      const project=host.project(),ch=chassis(),debug=host.debug(),source=currentSource(),key=host.targetKey();
      const live=liveState(project,ch,debug,source),reference=id==='odometry-line'?host.verifiedDriveReference?.():null;
      const blocked=testBlocked(id,live,project,ch,reference);
      if(blocked)return {outcome:powered(id)&&/current limit/.test(blocked)?'aborted':'skipped',problem:blocked,lines:[blocked],blocksDrive:id==='motor-encoder'};
      // The line test's goal: the middle of what a bounded pulse can plan.
      const {min,max}=linePlan(project,undefined,reference,reference&&host.verifiedGeneral?.());
      // A test that fails stops its own motion only; the run's Stop (o.stopped) ends the run.
      let engine=null;
      return execute(id,{project,ch,debug,source,key,live,angle:45,goal:Math.round((min+max)*5)/10,stopped:o.stopped,visible:o.visible||(()=>true),
        finished:o.finished,stop:()=>{engine?.();if(powered(id))void debug.send('X');},say:o.say||(()=>{}),setStop:fn=>{engine=fn;o.setStop?.(fn);}});
    }
    box.addEventListener('input',event=>{if(event.target.matches('[data-hardware-goal]'))showLinePlan();});
    box.addEventListener('change',event=>{
      if(event.target.matches('[data-hardware-select]')){selected=event.target.value;notice='';paint();}
      if(event.target.matches('[data-hardware-procedure]')){optional=event.target.value;paint();}
      const {hardwareCheck,hardwareGroup}=event.target.dataset;
      if(!active&&!event.target.disabled&&!host.blocked?.()&&(hardwareCheck||hardwareGroup)){
        for(const group of checklist()){
          const ids=group.id===hardwareGroup?group.enabled:group.enabled.filter(i=>i.id===hardwareCheck);
          for(const i of ids){
            if(group.id==='tests'){if(event.target.checked)pickedTests.add(i.id);else pickedTests.delete(i.id);}
            else if(event.target.checked)disabledChecks.delete(i.id);else disabledChecks.add(i.id);
          }
        }
        host.saveExcludedChecks?.([...disabledChecks]);host.savePickedTests?.([...pickedTests]);paint();
      }
    });
    box.addEventListener('click',event=>{
      if(active&&event.target.closest('[data-hardware-diagnostics] > summary'))event.preventDefault();
      const el=event.target.closest('button'),d=el?.dataset;
      if(!d)return;
      if(d.hardwareProgress!==undefined&&!active){host.openProgress?.();return;}
      if(d.hardwareClear!==undefined&&!active&&!host.blocked?.()){
        for(const group of checklist())for(const check of group.items)disabledChecks.add(check.id);
        pickedTests.clear();host.saveExcludedChecks?.([...disabledChecks]);host.savePickedTests?.([]);paint();
        box.querySelector('[data-hardware-group]:not(:disabled)')?.focus({preventScroll:true});return;
      }
      if(d.hardwareResume!==undefined){host.resumeTorque?.();paint();return;}
      if(d.hardwareStop){stop();return;}
      if(d.hardwareFinish&&active?.id===d.hardwareFinish){active.finished=true;return;}
      if(d.hardwareRun){void run(d.hardwareRun);return;}
      if(!active&&d.hardwareOptional){
        const ready=optionalReadiness(currentSource(),host.tuningPlan?.().steps,host.project()?.sensors?.localization);
        if(ready.some(r=>r.id===d.hardwareOptional&&r.ready))host.openProcedure?.(d.hardwareOptional);
        return;
      }
      if(!active&&d.hardwareSetup!==undefined){host.openHardwareSetup?.();return;}
      if(!active&&d.hardwareGeneral){
        if(host.blocked?.()||host.handoffActive?.()||currentSource()==='disconnected')return;
        const groups=checklist(),{checks,odometry,reused,unavailable,tests,count}=runPlan(groups);
        if(!count||unavailable||checks.some(i=>i.blocked))return;
        host.openGeneral?.({checks:checks.map(i=>i.id),odometry,reused,tests});
      }
    });
    return {refresh(){if(host.isVisible?.()===false)stop();else paint();},stop,busy:()=>!!active,automatic};
  }
  return {catalog,COVERED,create,availability,hubImuName,association,turnMetrics,poseError,linePlan,diagnostic,positionSource,resultLines,reviewDiagnostic,optionalReadiness};
});
