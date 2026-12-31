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
  const floor='Put the robot on the floor with at least 1.5 ft clear on every side. Keep everyone clear and stay beside Stop.';
  const catalog=[
    {id:'imu-still',title:'IMU noise and drift',detail:'Leave the robot still while Torque records three seconds of heading.'},
    {id:'power',title:'Drive power response',detail:floor+' Torque measures short forward and backward pulses and compares the four wheel counts. If the drive encoders show no movement, it increases power in steps.'},
    {id:'balance',title:'Drive wheel balance',detail:floor+' Torque compares the wheel counters and heading during two short moves.'},
    {id:'turn-response',title:'Turn response',detail:floor+' Torque sends one short pulse in each direction and records the heading change.'},
    {id:'relative-turn',title:'Relative turns to a target',detail:floor+' Torque turns left and then right by the selected angle.'},
    {id:'odometry-line',title:'Odometry straight-line estimate',detail:floor+' Torque checks both stops on each round trip. On supported Hubs, a pass increases power from 25% to 30%, then 35%. External odometry measures travel separately from the drive encoders.'},
    {id:'heading-finish',title:'Heading settling time',detail:floor+' Torque tests short and long pivots in both directions up to 100% power. Torque compares braking curves and checks the winner in both directions. High speed means at least 80% of the peak turn rate. The accuracy target is 0.5% of each angle.'},
    {id:'imu-orientation',title:'Verify a turn by hand',detail:'Turn the robot left about a quarter turn by hand after Torque starts recording.'},
    {id:'motor-encoder',title:'Motor response and encoder ports on a stand',detail:'Put the robot on a stable stand with all four wheels off the floor. Torque powers one motor at a time.'}
  ];
  // The stand check is last. No floor command may follow the operator raising the wheels.
  const guidedIds=catalog.filter(t=>t.id!=='imu-orientation').map(t=>t.id);
  // The power test reports balance on the same pulses. Keep the standalone pair in Guided drive.
  const automaticIds=guidedIds.filter(id=>id!=='motor-encoder'&&id!=='balance');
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
    return (moves?live.drive:live.hub)||(moves&&id!=='relative-turn'&&id!=='heading-finish'?live.motion:'')||
      (id==='motor-encoder'&&!live.manifest?.chassisPulseCurrent?'Torque is putting the current Torque Debug on the robot, which measures current during each motor pulse. This check can run once its readings come.':'')||
      ((id==='relative-turn'||id==='heading-finish')&&!live.manifest?.relativeTurn?'Torque is putting the current Torque Debug on the robot. This check can run once its readings come.':'')||
      (id==='heading-finish'&&!live.manifest?.pivotCurve?'Update Torque Debug to measure pivot speeds.':'')||
      (id==='odometry-line'&&!positionSource(project,ch,live.v,live.manifest,live.up,live.frame,reference)?
        useDrive(project,live.manifest)?'Run Motor and encoder response and check wheel directions. This estimate needs four working drive encoders and live IMU readings.':
          'Torque needs live position readings from the odometry sensor in Setup → Configure for the straight-line check.':'');
  }
  function wheelSetup(ch,directions){
    return slots.map((key,i)=>{
      const name=directions?.names[i]??ch.guess?.[key];
      const sign=directions?.signs[i]??(ch.reversed?.[name]?-1:1);
      return {name,key,sign};
    });
  }
  // The IMU Calibrate reads: the one Setup → Configure marks as the robot's, by its name, once the robot lists it; else the hub's own.
  const robotImuName=(manifest,readout,configured)=>manifest?.i2c?.some(d=>d.n===configured)?configured:hubImuName(manifest,readout,configured);
  const internal=['ControlHubImuBHI260AP','LynxEmbeddedIMU'];
  function hubImuName(manifest,readout,configured){
    if(!manifest)return configured;
    const imus=(manifest.i2c||[]).filter(d=>{
      if(d.k!=='imu'||(Number.isFinite(d.h)&&d.h!==173)||(Number.isFinite(d.b)&&d.b!==0))return false;
      const row=readout.find(r=>r.name===d.n&&r.kind==='imu');
      return !(row?.tag&&!internal.includes(row.tag)||row?.hub&&row.hub!=='control');
    });
    const known=imus.find(d=>readout.some(r=>r.name===d.n&&internal.includes(r.tag)));
    const atHub=imus.filter(d=>d.h===173&&d.b===0);
    return known?.n||(atHub.length===1?atHub[0].n:imus.find(d=>d.n===configured)?.n)||'';
  }
  // The RC can stream Debug over Wi-Fi while its own motor and sensor controller is offline.
  const hubFault=manifest=>(manifest?.hubs?.length>1?'A robot hub':'The Control Hub')+
    ' is unresponsive. Turn the robot off and back on, then wait for live readings before retrying.';
  const indexOfImu=(manifest,name)=>manifest?.i2c?.findIndex(d=>d.n===name&&d.k==='imu')??-1;
  function imuLabel(project,device){
    const hub=project?.calibration?.hub,match=d=>d.kind==='imu'&&d.name===device?.n;
    const row=hub?.readout?.find(match),configured=hub?.config?.devices?.find(match);
    const tag=configured?.tag||row?.tag||device?.tag;
    const address=device?.h??configured?.module?.address,bus=device?.b??configured?.bus??row?.bus;
    // Bus 0 can also have an external device. An explicit driver takes precedence over the port.
    if(['RevExternalImu','KauaiLabsNavxMicro'].includes(tag)||bus>0)return 'external IMU';
    if(finite(address)&&address!==173||row?.hub&&row.hub!=='control')return 'IMU';
    if(tag==='ControlHubImuBHI260AP'||(address===173||row?.hub==='control')&&
      (internal.includes(tag)||!tag&&bus===0))return 'built-in Control Hub IMU';
    return 'IMU';
  }
  function imuIssue(project,device,frame,index,stale){
    const label=imuLabel(project,device),on=frame.on?.[index];
    if(on===-1)return `Torque Debug is checking the ${label}. Wait for live readings.`;
    // Onboard turns read their own heading and pause the regular IMU poll. Keep other tests blocked.
    if(on!==0&&frame.tt?.fin===0)return 'Wait for the turn to finish and fresh heading readings to arrive.';
    const issue=on===0?'is not responding':stale?'reading is over 300 ms old':'has no current heading reading';
    const action=label==='built-in Control Hub IMU'?'Wait for fresh readings. If this continues, restart the Control Hub.':
      'Check its readings in Setup → Debug, then try again.';
    return `The ${label} ${issue}. ${action}`;
  }
  function availability(project,ch,debug,source){
    const latest=debug?.latest?.(),manifest=latest?.manifest,v=debug?.values?.()||{};
    const offline=source==='simulation'?'This check needs live Control Hub readings.':source!=='control-hub'?'Connect the Control Hub to run this check.':
      !debug?.running()||!latest?.frame||!manifest?'Wait for live Torque Debug readings.':'';
    const mount=mounted(ch,project),up=ch.up||links().setupUp(mount);
    const imu=ch.imu,imuIndex=indexOfImu(manifest,imu);
    const stale=finite(v[`i:${imu}:age`])&&v[`i:${imu}:age`]>300;
    const hub=offline||(latest.frame.hubUnresponsive===true?hubFault(manifest):
      imuIndex<0?'Torque Debug does not list the selected IMU. Check its name and bus in Setup → Configure.':
      !finite(v[yawKey(imu,up.axis)])||stale||[0,-1].includes(latest.frame.on?.[imuIndex])?
        imuIssue(project,manifest.i2c[imuIndex],latest.frame,imuIndex,stale):'');
    const all=wheelSetup(ch).map(m=>m.name);
    const cut=all.filter(n=>n&&v[`m:${n}:cut`]).map(n=>{
      const port=ch.motorPorts?.[n]||manifest?.motorPorts?.[manifest.motors?.indexOf(n)];
      return port?`${n} (${port})`:n;
    });
    // Named in Setup but not on this Control Hub: another robot (the demo, say) is the one open.
    const missing=all.filter(n=>n&&!manifest?.motors?.includes(n));
    const drive=hub||(new Set(all.filter(Boolean)).size!==4?'Set up four live mecanum drive motors in Setup → Configure.':
      missing.length?`This Control Hub has no motor named ${missing.join(', ')}. In Setup, open the robot this Control Hub is on, or add a new one.`:
      cut.length?`The hub’s current limit stopped ${cut.join(', ')}. Switch off drive power and turn each wheel by hand to feel for binding.`:'');
    const motion=drive||(!manifest.chassisPulse?'Torque is putting the current Torque Debug on the robot. This check can run once its readings come.':'');
    return {manifest,frame:latest?.frame,v,mount,up,drive,motion,hub,waitingForHeading:!!hub&&!offline&&imuIndex>=0&&!cut.length&&!missing.length};
  }
  function association(name,names,roles,sample){
    const counts=names.flatMap((n,i)=>finite(sample.e0[i])&&finite(sample.e1[i])?[{name:n,ticks:sample.e1[i]-sample.e0[i]}]:[]);
    const active=counts.filter(c=>Math.abs(c.ticks)>=imuCal().LIMITS.encTicks);
    const drive=active.filter(c=>roles[c.name]!=='pod'&&roles[c.name]!=='none');
    // The powered motor's own encoder about as far as the most: its turn, the others rolling with the robot (chassis-tune encoderFinding).
    const own=drive.find(x=>x.name===name),other=drive.filter(x=>x.name!==name);
    const missing=names.some(n=>roles[n]!=='pod'&&roles[n]!=='none'&&!counts.some(c=>c.name===n));
    const amps=finite(sample.amps?.[name])?sample.amps[name]:null,current=sample.current?.[name];
    const currentResult=imuCal().motorCurrentOn(sample,name)?'on':current?.result==='off'&&amps!==null?'off':'unknown';
    const status=currentResult==='off'?'no-current':currentResult!=='on'?'current-unverified':
      roles[name]==='pod'?'tracking-pod':roles[name]==='none'?'no-encoder':missing?'encoder-unavailable':
      own&&Math.abs(own.ticks)>=.5*Math.max(...drive.map(x=>Math.abs(x.ticks)))?'matched':other.length?'ambiguous':'no-drive-counts';
    return {name,counts:active,amps,currentResult,status};
  }
  function motorPair(names,roles,m){
    if(m.status!=='matched')return m;
    if(!m.return)return {...m,status:'return-unverified'};
    const {e0,e1,current,seconds}=m.return,name=m.name;
    const reverse=association(name,names,roles,{e0,e1,amps:{[name]:current?.amps},current:{[name]:current}});
    if(reverse.status!=='matched')return {...m,status:reverse.status,failedReturn:true};
    const driveNames=names.filter(n=>roles[n]!=='pod'&&roles[n]!=='none');
    const travel=(from,to)=>Object.fromEntries(driveNames.map(n=>{const i=names.indexOf(n);return [n,to[i]-from[i]];}));
    const rotation={out:travel(m.e0,m.e1),back:travel(e0,e1),seconds:m.seconds,returnSeconds:seconds};
    return tune().rotationVerified(name,rotation,driveNames)?m:{...m,status:'return-travel',failedReturn:true};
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
  const lineProblem=(pose,localizer)=>pose.x>Math.abs(pose.y)?'':localizer==='Drive encoders and IMU'?
    'The drive encoders did not confirm forward travel. Check wheel directions and the four encoder cables in Setup → Configure.':
    'The position sensor did not confirm forward travel. Check its direction and cable in Setup → Configure.';
  function linePlan(project,goal,reference,general){
    const ch=project.calibration?.chassis;
    const reading=general&&ch?.motion?.source==='wheel-encoder-estimate'&&
      Array.isArray(ch.motion.forward)&&ch.motion.forward.filter(r=>finite(r.ticks)&&r.ticks>0&&finite(r.power)&&r.power>0)
        .sort((a,b)=>Math.abs(a.power-linePower)-Math.abs(b.power-linePower))[0];
    const measured=reading&&reference?Math.abs(reading.ticks*reference.forwardInchesPerTick)*linePower/reading.power:0;
    const robot=project.robot||{},nominal=Math.PI*(robot.wheelDiameterMm||104)/25.4*(robot.driveRpm||312)/60*linePower;
    // The speed rows precede balancing and describe the median wheel. If three
    // wheels now run much slower to match the fourth, shorten the target too.
    const shares=general&&reference?slots.map(k=>ch?.comp?.balance?.[reference.motors?.[k]?.name]).sort((a,b)=>a-b):[];
    const matching=shares.length===4&&shares.every(x=>finite(x)&&x>=.4&&x<=1)&&shares[2]<.75;
    const rate=(measured||nominal)*(matching?shares[2]:1),source=measured?'recent encoder speed estimate':'configured wheel speed estimate';
    const min=Math.ceil(.1*rate*10)/10,max=Math.floor(Math.min(18,.5*rate)*10)/10;
    const seconds=Math.round(goal/rate*1000)/1000;
    const ok=finite(goal)&&goal>=min&&goal<=max&&seconds>=.1&&seconds<=.5;
    return {power:linePower,seconds,ok,min,max,source};
  }
  // A starter design can name a Pinpoint that isn't on this robot. Only disregard it once
  // Configure and the live device list agree it is absent. A stale sensor stays selected.
  function useDrive(project,manifest,setup=chassisCal().chassisOf(project,config())){
    if(['encoders','gyro'].includes(setup.loc)||setup.loc==='fused'&&setup.pinpointImu)return true;
    const kind=setup.loc==='fused'?'pinpoint':setup.loc==='optical'?'otos':null;
    const devices=project.calibration?.hub?.config?.devices;
    return !!kind&&Array.isArray(devices)&&Array.isArray(manifest?.i2c)&&
      !devices.some(d=>d.kind===kind||d.name===setup[kind])&&!manifest.i2c.some(d=>d.k===kind||d.n===setup[kind]);
  }
  // Keep the drive-only estimate independent of external odometry. Only the
  // selected position sensor is allowed to decide where the robot stopped.
  function drivePosition(ch,v,manifest,up,frame,reference){
    const mnames=manifest?.motors||[],posKey=n=>`m:${n}:pos`;
    const motors=slots.map(key=>reference?.motors?.[key]),index=indexOfImu(manifest,ch.imu);
    if(ch.driveEncoders===false||!motors.every(m=>m&&mnames.includes(m.name)&&!['none','pod'].includes(ch.encoderRoles?.[m.name])&&[1,-1].includes(m.sign))||
       new Set(motors.map(m=>m.name)).size!==4||![reference.forwardInchesPerTick,reference.strafeInchesPerTick].every(n=>finite(n)&&n!==0))return null;
    const valid=(values,f)=>!f?.hubUnresponsive&&![0,-1].includes(f?.on?.[index])&&!f?.i?.[index]?.v?.error&&
      !(f?.i?.[index]?.age>300||values[`i:${ch.imu}:age`]>300)&&finite(values[yawKey(ch.imu,up.axis)])&&motors.every(m=>finite(values[posKey(m.name)]));
    if(!valid(v,frame))return null;
    const y=imuCal().yawReader('hub',ch.imu,up),nominal=reference.source==='nominal';
    let prior=null,pose={x:0,y:0,h:0};
    return {name:'Drive encoders and IMU',drive:true,nominal,step(values,t,f){
      if(!valid(values,f))return null;
      const heading=y(values,t),ticks=motors.map(m=>values[posKey(m.name)]*m.sign);
      if(!finite(heading))return null;
      if(prior){
        const d=ticks.map((x,i)=>(x-prior[i])*(nominal?motors[i].inchesPerTick:1));
        const x=(d[0]+d[1]+d[2]+d[3])*(nominal?1:reference.forwardInchesPerTick)/4;
        const dy=(-d[0]+d[1]+d[2]-d[3])*(nominal?1:reference.strafeInchesPerTick)/4,mid=(heading+pose.h)*Math.PI/360;
        pose={x:pose.x+x*Math.cos(mid)-dy*Math.sin(mid),y:pose.y+x*Math.sin(mid)+dy*Math.cos(mid),h:heading};
      }
      prior=ticks;return pose;
    }};
  }
  function positionSource(project,ch,v,manifest,up,frame,reference){
    const k=chassisCal(),setup=k.chassisOf(project,config()),loc=setup.loc,mnames=manifest?.motors||[];
    const posKey=n=>`m:${n}:pos`;
    if(useDrive(project,manifest,setup))return drivePosition(ch,v,manifest,up,frame,reference);
    if(loc==='fused'||loc==='optical'){
      const name=loc==='fused'?setup.pinpoint:setup.otos,kind=loc==='fused'?'pinpoint':'otos';
      const index=manifest?.i2c?.findIndex(d=>d.n===name&&d.k===kind);
      const values=frame?.i?.[index]?.v,live=frame?.on?.[index];
      if(!(index>=0)||live===0||live===-1||values?.error||frame?.i?.[index]?.age>300||v[`i:${name}:age`]>300||!['x','y','h'].every(q=>finite(v[`i:${name}:${q}`])))return null;
      if(loc==='fused'&&(setup.pinpointImu||!['ex','ey'].every(q=>finite(v[`i:${name}:${q}`]))||
         values?.status!=='READY'))return null;
      const sensor=trackedPosition(k.tracker(setup),loc==='fused'?'Pinpoint':'OTOS',(values,t,f)=>{
        const age=values[`i:${name}:age`],on=f?.on?.[index],status=f?.i?.[index]?.v?.status;
        return !f?.hubUnresponsive&&on!==0&&on!==-1&&!f?.i?.[index]?.v?.error&&!(f?.i?.[index]?.age>300)&&(!finite(age)||age<=300)&&
          (loc!=='fused'||status==='READY'&&['ex','ey'].every(q=>finite(values[`i:${name}:${q}`])))?values:null;
      });
      if(loc==='fused')sensor.forwardCounts=values=>[values[`i:${name}:ex`]];
      return sensor;
    }
    if(!['odometry','odometry3'].includes(loc)||setup.pods.length!==(loc==='odometry'?2:3))return null;
    const tracked=dep('DeckChassisOdometry','chassis-odometry').trackingSetup(project);
    const index=indexOfImu(manifest,ch.imu),valid=(values,f)=>!f?.hubUnresponsive&&![0,-1].includes(f?.on?.[index])&&
      !(values[`i:${ch.imu}:age`]>300||f?.i?.[index]?.age>300)&&!f?.i?.[index]?.v?.error&&finite(values[yawKey(ch.imu,up.axis)])&&
      tracked.pods.every(p=>mnames.includes(p.name)&&finite(values[posKey(p.name)]));
    if(new Set(tracked.pods.map(p=>p.name)).size!==tracked.pods.length||!valid(v,frame))return null;
    const read=imuCal().yawReader('hub',ch.imu,up),key=`i:${ch.imu}:yaw`;
    const sensor=trackedPosition(k.tracker({...tracked,imu:ch.imu,imuLive:1,odo:{...tracked.odo,imu:{scale:1}}}),'Tracking wheels and IMU',
      (values,t,f)=>valid(values,f)?{...values,[key]:read(values,t)}:null);
    sensor.forwardCounts=values=>tracked.pods.filter(p=>p.key!=='perp').map(p=>values[posKey(p.name)]);
    return sensor;
  }
  function trackedPosition(tracker,name,valuesOf){return {name,step(v,t,frame){
    const values=valuesOf(v,t,frame);
    if(!values)return null;
    if(!tracker.zeroed&&!tracker.zero(values))return null;
    return tracker.update(values);
  }};}
  async function frames(ctx,seconds,receive,finished=()=>false,heading=true,restart=null,replyS=.3){
    // Only stationary noise measurements can restart. Hub-timed jobs
    // return their own result and never integrate samples across a gap.
    const deadline=clock.now()+seconds+7;
    let start=clock.now();
    let last=clock.now(),stamp=-Infinity,n=0,problem=null;
    const index=indexOfImu(ctx.manifest,ctx.ch.imu);
    const off=ctx.debug.listen((frame,v)=>{
      if(problem)return;
      if(!finite(frame?.t)){problem='Torque Debug sent a reading without a time.';return;}
      // A frame a little older than the last came late: skip it. Time far back is a new Torque Debug session.
      if(frame.t<=stamp){if(stamp-frame.t>=1000)problem='Torque Debug restarted on the robot. Run the check again.';return;}
      if(frame.hubUnresponsive===true){problem=hubFault(ctx.manifest);return;}
      if(frame.t-stamp>replyS*1000&&n||clock.now()-last>replyS){
        if(!restart){problem='Live readings paused. Run the check again.';return;}
        restart();start=clock.now();n=0;
      }
      stamp=frame.t;last=clock.now();n++;
      if(heading){
        const stale=Number(v?.[`i:${ctx.ch.imu}:age`])>300;
        if(stale||[0,-1].includes(frame.on?.[index])){
          problem=imuIssue(ctx.project,ctx.manifest?.i2c?.[index],frame,index,stale);return;
        }
      }
      try{receive(frame,v);}catch(e){problem=e.message;}
    });
    try{
      do{
        if(!ctx.current())throw Error('Tuning stopped because the connection or setup changed.');
        if(problem)throw Error(problem);
        if(restart&&clock.now()>=deadline)throw Error('Live readings stopped for a moment. Torque waited for the connection to recover but could not record three continuous seconds.');
        if(clock.now()-last>replyS){
          if(!restart)throw Error('Live readings from the robot stopped for a moment. Check that Setup → Connect shows the robot connected, then run the check again.');
          start=clock.now();
        }
        if(finished())return true;
        await clock.wait(25);
      }while(clock.now()-start<seconds);
      if(problem)throw Error(problem);
      if(!n)throw Error('No live readings came back from the robot.');
      return false;
    }finally{off();}
  }
  const linePasses=3,lineLevels=[linePower,.30,.35],clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  // Score both stops against the ORIGINAL starting frame. A good outward leg with a
  // bad return must not win. These tolerances rate repeatability, not surveyed accuracy.
  function lineScore(pair,goal){
    const error=(p,x)=>Math.max(Math.abs(p.x-x)/Math.max(.5,.1*goal),Math.abs(p.y)/.5,Math.abs(p.h)/3);
    return Math.max(error(pair.out.pose,goal),error(pair.back.pose,0));
  }
  const lineCap=manifest=>manifest?.chassisPulseLine===true&&finite(manifest.chassisPulseLineMax)?
    lineLevels.findLast(p=>p<=manifest.chassisPulseLineMax)||linePower:linePower;
  // The actual encoder travel while powered excludes the coast after motor cutoff.
  function poweredSpeed({out,back}){
    if(![out,back].every(m=>finite(m.feedback?.distance)&&m.seconds>0))return null;
    return (Math.abs(out.feedback.distance)+Math.abs(back.feedback.distance))/(out.seconds+back.seconds);
  }
  function lineSummary(pairs,goal){
    let lastGood=null,miss='';
    for(const pair of pairs){
      const stepped=lastGood&&pair.limit>lastGood.limit;
      miss=lineScore(pair,goal)>1?'outside stop tolerance':
        stepped&&!(poweredSpeed(pair)>poweredSpeed(lastGood))?'no speed increase':'';
      if(!miss)lastGood=pair;
    }
    const fallback=!!lastGood&&lastGood!==pairs.at(-1);
    const raised=pairs.some(p=>p.limit>linePower);
    const best=fallback||raised&&lastGood?lastGood:pairs.reduce((a,b)=>lineScore(a,goal)<=lineScore(b,goal)?a:b);
    const problem=!lastGood?'No round trip met the distance, sideways and heading tolerances. Check traction and wheel balance, then try again.':'';
    return {...poseError(best.out.pose,goal),bestPass:pairs.indexOf(best)+1,fallback,miss,problem};
  }
  // One uninterrupted pose trace. Learn each direction separately: distance adjusts
  // the next time limit, IMU drift and lateral displacement trim opposite wheels.
  async function driveLine(ctx,sensor,plan,goal,pulse,drive){
    const {debug,wheels,up,reference}=ctx,hub=ctx.manifest?.chassisPulseLine===true;
    const external=!sensor.drive,cap=lineCap(ctx.manifest);
    const current=()=>ctx.current()&&!fault;
    const scales=slots.map((key,i)=>{
      const motor=reference.motors[key];
      if(motor.name!==wheels[i].name)throw Error('Check the four wheel assignments before running the line.');
      return motor.sign*(drive.nominal?motor.inchesPerTick:reference.forwardInchesPerTick);
    });
    const balance=ctx.general&&ctx.project.calibration?.chassis?.comp?.balance;
    // A measured speed deficit can require much more than steering trim.
    // Reduce the fast wheels, without asking the slow wheel for extra power.
    const base=wheels.map(w=>finite(balance?.[w.name])?clamp(balance[w.name],.4,1):1);
    // Short moves spend part of the deadline accelerating. Model the settled
    // distance with this fixed allowance, including the coast after power-off.
    const firstTime=Math.min(.5,plan.seconds*(hub?1.4:1)),launch=hub?Math.min(.09,firstTime*.3):0;
    const pairs=[],models=[1,-1].map(()=>({rate:goal/(firstTime-launch),yaw:0,side:0,ratio:1,coast:0}));
    const total=values=>values.reduce((a,b)=>a+b,0);
    const baseline=total(base)*linePower;
    let pose={x:0,y:0,h:0},drivePose=pose,counts,fault='',last,lastTicks,frames=0;
    const fail=message=>{if(!fault){fault=message;ctx.stop?.();}};
    function read(frame,values){
      if(fault)return;
      const t=frame?.t;
      if(finite(t)&&t<=last&&last-t<1000)return;
      if(!finite(t)||t<last)return fail('The odometry readings were incomplete. The Hub clock changed.');
      if(frame.hubUnresponsive)return fail(hubFault(ctx.manifest));
      const ticks=wheels.map(w=>values[`m:${w.name}:pos`]);
      if(ticks.some(x=>!finite(x)))return fail('The odometry readings were incomplete. A drive encoder reading is missing.');
      const next=sensor.step(values,t/1000,frame);
      if(!next||![next.x,next.y,next.h].every(finite))return fail(external?
        `The odometry readings were incomplete. Check ${sensor.name} in Setup.`:'The odometry readings were incomplete. Check for a fresh Control Hub IMU reading.');
      // A short gap at rest can span the wait for a steady heading before a pulse.
      // Require fresh sensors and unchanged counts on every wheel. Never bridge
      // motion, a restarted Hub, or a gap in independent tracking-wheel data.
      if(t-last>300&&(!hub||external||t-last>1000||ticks.some((v,i)=>v!==lastTicks[i])||Math.abs(next.h-pose.h)>.5))
        return fail(`The odometry readings were incomplete. Live readings paused for ${Math.round(t-last)} ms. Check the Wi-Fi connection.`);
      lastTicks=ticks;
      drivePose=external?drive.step(values,t/1000,frame):next;
      if(!drivePose||![drivePose.x,drivePose.y,drivePose.h].every(finite))
        return fail('The independent drive encoder or IMU readings stopped. Check the four drive channels.');
      pose=next;last=t;frames++;counts=sensor.forwardCounts?.(values);
      if([pose,drivePose].some(p=>Math.abs(p.h)>15||Math.abs(p.y)>3||p.x< -3||p.x>Math.min(18,goal+4)))
        fail('The robot left the straight-line test area. Check wheel directions and traction before retrying.');
    }
    if(finite(ctx.frame?.t))read(ctx.frame,debug.values());
    const off=debug.listen(read);
    async function leg(pass,direction,limit){
      if(!current())throw Error(fault||'Straight-line tuning stopped.');
      const before=pose,priorDrive=drivePose,priorCounts=counts,begin=frames,end=direction>0?goal:0,delta=end-before.x;
      if(direction*delta<.1||Math.abs(delta)>18)throw Error('The next line target is outside the safe travel range.');
      const model=models[direction>0?0:1];
      // Signed chassis commands: positive turn is left in BOTH directions.
      const yaw=clamp(model.yaw-(hub?0:.004*before.h),-.03,.03);
      const side=clamp(model.side-(hub?.005:.012)*before.y,-.015,.015);
      const mixed=base.map((b,i)=>limit*b+direction*(yaw*[-1,1,-1,1][i]+side*[-1,1,1,-1][i]));
      const excess=Math.max(0,Math.max(...mixed)-limit);
      const power=mixed.map((x,i)=>+clamp(x-excess,Math.min(.17,limit*base[i]),limit).toFixed(3));
      // Steering reduces the available drive power. Account for that once, in
      // both the deadline and the learned speed, without raising motor power.
      const effort=hub?clamp(total(power)/baseline,.8,limit/linePower):1;
      // A 120 ms launch starts at 25%. Shorten the time budget at higher
      // power so the ramp never buys the robot a longer unrestricted move.
      const ramp=.06*(1-linePower/limit);
      const deadline=Math.min(.5,(hub?1.65:1.4)*plan.seconds)*linePower/limit+ramp;
      const seconds=+clamp(launch+ramp+Math.abs(delta)/(model.rate*effort),.1,deadline).toFixed(3);
      const requested=Math.abs(delta);
      const cutoff=clamp(requested*model.ratio-model.coast,Math.max(.1,.8*requested),Math.min(18,1.15*requested));
      const hold=hub?{axis:up.axis,sign:up.sign,error:-priorDrive.h,goal:direction*cutoff,scales}:undefined;
      ctx.say?.(`Straight line ${pass} of ${linePasses} at ${Math.round(limit*100)}% power. ${direction>0?'Forward':'Return'} ${f(Math.abs(delta))} in. Heading error ${f(before.h)}°.`);
      const result=await pulse(wheels.map(w=>w.sign*direction),power,seconds,hold);
      if(!current())throw Error(fault||'Straight-line tuning stopped.');
      if(frames===begin)throw Error('The odometry readings were incomplete. No new pose arrived during the move.');
      const distance=direction*(pose.x-before.x),cross=pose.y-before.y;
      if(!(distance>Math.max(.08,Math.abs(cross)))||!finite(result.ran)||result.ran<=0)
        throw Error(external?`${sensor.name} did not confirm the requested travel direction. Check the sensor and wheel directions.`:
          'The drive encoders did not confirm the requested travel direction. Check all four wheel directions and encoder connections.');
      if(result.e0&&result.e1){
        const travel=scales.map((s,i)=>finite(result.e0[i])&&finite(result.e1[i])?direction*s*((result.e1[i]-result.e0[i])|0):NaN);
        const mean=total(travel)/travel.length;
        if(travel.some((x,i)=>!(x>0)||x+2*Math.abs(scales[i])<.2*mean))
          throw Error('A wheel encoder counted too little travel or turned the wrong way. Check the four drive wheels before retrying.');
      }
      if(hub&&!result.line)throw Error('The Hub did not confirm straight-line feedback.');
      const driveDistance=direction*(drivePose.x-priorDrive.x);
      if(!(driveDistance>.08)||external&&(priorCounts?.some((n,i)=>counts[i]===n)||
          Math.abs(driveDistance-distance)>Math.max(1.5,distance*.5)||Math.abs(drivePose.h-pose.h)>8))
        throw Error('The drive encoders and position sensor disagree. Check tracking wheel contact, direction and scale.');
      if(hub&&!(direction*result.line.distance>0))throw Error('The Hub did not confirm drive travel in the requested direction.');
      // Train the controller against the independent distance, never rescale the
      // reported measurements. A rolling drive wheel can overstate floor travel.
      if(external)model.ratio=clamp(model.ratio+.6*(driveDistance/distance-model.ratio),.85,1.15);
      if(hub&&(result.line.reached||distance>requested)){
        const coast=clamp(driveDistance-Math.abs(result.line.distance),0,.15*requested);
        model.coast+=.6*(coast-model.coast);
      }
      const rate=distance/(Math.max(result.ran-launch-ramp,result.ran*.6)*effort);
      // Include coast after cutoff. Keep corrections small and never reverse a wheel.
      model.rate+=.75*(clamp(rate,model.rate*.65,model.rate*1.6)-model.rate);
      // On a steering-capable Hub, learn only a small residual bias. The
      // IMU controller on the Hub already acts on the live heading error.
      const trimLimit=hub?.017:.03;
      model.yaw=clamp(model.yaw-(hub?.002:.004)*pose.h,-trimLimit,trimLimit);
      model.side=clamp(model.side-(hub?.006:.012)*pose.y,-.015,.015);
      return {pose:{...pose},distance,requested,error:distance-requested,...(external?{driveDistance,drivePose:{...drivePose}}:{}),
        ...(hub?{cutoff}:{}),seconds:result.ran,power,turnTrim:yaw,sideTrim:side,...(hub?{feedback:result.line}:{})};
    }
    try{
      let level=0;
      for(let pass=1;pass<=linePasses;pass++){
        const limit=lineLevels[level];
        const out=await leg(pass,1,limit),back=await leg(pass,-1,limit);
        pairs.push({limit,out,back});
        const summary=lineSummary(pairs,goal);
        if(level>0&&summary.fallback)break;
        if(!summary.miss&&limit<cap)level++;
      }
    }catch(e){
      const error=fault?Error(fault):e;
      // Keep completed pairs for inspection. A safety stop must still hold motion.
      if(pairs.length)error.partial={...reading(),interrupted:true};
      throw error;
    }finally{off();}
    return reading();
    function reading(){
      const summary=lineSummary(pairs,goal);
      const selected=pairs[summary.bestPass-1];
      return {...summary,pairs,localizer:sensor.name,nominal:drive.nominal,external,
        control:{power:selected.limit,seconds:selected.out.seconds,source:plan.source,hub,cap}};
    }
  }

  function pivotMinimum(names,motors,comp){
    if(names.length!==4||!names.every(n=>finite(motors?.[n]?.startPower)&&motors[n].startPower>0&&motors[n].startPower<=1))return null;
    const c=teleop().compOf(comp,names.map(name=>({name})));
    // Invert each wheel's feedforward to get the common command needed to move all four.
    const need=names.map((name,i)=>(motors[name].startPower+.03-(c?.kS[i]||0))/(c?.balance[i]||1));
    return Math.max(.03,Math.ceil(Math.max(...need)*100-1e-8)/100);
  }
  function keepPivot(previous,result,hardware){
    if(!previous||previous.hardware!==hardware)return false;
    if(!previous.partial)return true;
    // A single angle can never displace a profile checked at all three.
    if(!!previous.sweepOnly!==!!result.sweepOnly)return !!result.sweepOnly;
    // A fallback can replace another fallback only with measured evidence.
    // Preserve an accurate setup when a faster run increases the worst miss.
    return !(result.worst<=previous.worst&&
      (finite(previous.seconds)?result.seconds<previous.seconds:result.top>=previous.top));
  }
  function pivotResult(project,result){
    if(!result.partial&&!result.interrupted)return result;
    const previous=project.calibration?.chassis?.headingFinish;
    const imported=globalThis.DeckCalibrationFile?.active(project)?.turn;
    const match=previous?.hardware===result.hardware&&finite(previous?.top);
    const kept=imported||(match&&(!result.partial||keepPivot(previous,result,result.hardware))?previous:null);
    if(!kept&&!result.partial)return result;
    const active=kept||result;
    const power=finite(active.top)?Math.round(100*active.top)+'% cruise':'previous settings';
    return {...result,partial:true,keepPrevious:!!kept,activeTop:active.top,activeWorst:active.worst,activeSweep:!!active.sweepOnly,
      problem:result.problem+(kept?' Kept ':' Using ')+power+(kept?' from the previous tune.':' as a fallback.')};
  }
  function firstLinePower(line){
    return line?.pairs?.find(p=>lineLevels.includes(p.limit)&&lineScore(p,line.goal)<=1)?.limit??linePower;
  }
  // Compare equal distances. Fit release offsets on the sweep only, then check
  // the same frozen settings on short, intermediate and long pivots both ways.
  async function headingFinish(gains,run,random=Math.random,start=.25,minimum=null){
    const rounds=[],base=gains.slowFrom,candidates=[];
    const minRolling=minimum??clamp(gains.least||.07,.04,.2);
    const angles=[30,45+Math.floor(random()*21),90];
    const usable=Math.min(2,gains.done||2);
    let leftLead=0,rightLead=0,halt=false,rampTime=.205;
    // Keep the settings that actually produced the accepted readings. The
    // adjustments fitted from those readings have not themselves been tested.
    let fallback=null;
    const accepted=new Map();
    function interrupted(reason){
      const kept=fallback||[...accepted.values()].sort((a,b)=>a.seconds-b.seconds||a.worst-b.worst)[0];
      if(!kept)return {rounds,base,interrupted:true,problem:reason};
      const evidence=kept.sweepOnly?'Both 75° turns met the precision target. Other angles were not verified.':'All six verification turns finished before the interruption.';
      return {rounds,base,slowFrom:20,...kept,ok:false,partial:true,interrupted:true,
        problem:reason+' '+evidence};
    }
    async function pair(angle,k,validation){
      const extra=clamp((angle-75)/15,0,1);
      // Short pivots have no cruising room. Blend the short cap into the
      // tested cruise cap with a smooth transition over 30 to 75 degrees.
      const x=clamp((angle-30)/45,0,1),blend=x*x*(3-2*x);
      const top=k.shortTop+(k.top-k.shortTop)*blend;
      const profile={...k,top,lab:3,leftLead:blend*k.leftLead+extra*k.leftLong,rightLead:blend*k.rightLead+extra*k.rightLong};
      let turns;
      try{
        ({turns}=turnMetrics(await run(angle,top,.25,rounds.length+1,profile)));
        if(turns.length!==2||turns.some(t=>Math.abs(Math.abs(t.target)-angle)>.1||t.seconds<=0||t.quiet!==true))
          throw Error('The robot did not come to rest at both targets. Stopped the speed check.');
      }catch(error){
        if(error instanceof Error)error.partial=interrupted(error.message);
        throw error;
      }
      const measured=turns.every(t=>[t.off,t.motion,t.speed,t.peakPower,t.release,t.cutRate,t.fastShare].every(finite)&&t.fastShare>=0&&t.fastShare<=1&&
        t.off>0&&t.motion>0&&t.speed>0&&t.peakPower>0&&t.peakPower<=top+.001);
      const worst=Math.max(...turns.map(t=>Math.abs(t.error)));
      halt=!measured||turns.some(t=>t.stalled||t.crossings>2||t.overshoot>6)||worst>6;
      const stable=!halt&&turns.every(t=>t.crossings<=2&&t.overshoot<=Math.max(2,angle*.03));
      const ok=stable&&turns.every(t=>t.settled&&Math.abs(t.error)<=angle*.005+1e-8);
      const seconds=turns.reduce((n,t)=>n+Math.max(t.off||0,t.motion||0),0)/2;
      const fastShare=(turns[0].fastShare+turns[1].fastShare)/2;
      const row={...profile,angle,turns,validation,ok,worst,seconds,fastShare};
      rounds.push(row);
      if(angle===75&&ok&&worst<=usable&&seconds<=(accepted.get(top)?.seconds??Infinity))
        accepted.set(top,{...k,worst,seconds,sweepOnly:true});
      // A failed probe or verification invalidates that cap, not lower passes.
      if(!stable||worst>usable)accepted.delete(k.top);
      return {...row,usable:stable&&worst<=usable};
    }
    // Fit a cutoff offset independently for each direction. Rank by measured
    // duration and high-speed travel, with a small penalty for inaccurate stops.
    function candidate(k,row){
      const adjust=(v,t)=>clamp(v+.45*t.error*Math.sign(t.target),-2,4);
      const left=adjust(k.leftLead,row.turns[0]),right=adjust(k.rightLead,row.turns[1]);
      if(row.usable)candidates.push({...k,leftLead:left,rightLead:right,score:row.seconds+.03*row.worst-.10*row.fastShare-.12*k.top});
      return [left,right];
    }
    // Keep measuring through small misses. Never increase power on a stall,
    // unreliable feedback, large miss or excessive overshoot.
    for(let pct=Math.round(100*start);pct<=100&&rounds.length<10;pct=(Math.floor(pct/10)+1)*10){
      const top=pct/100;
      const k={top,shortTop:Math.min(top,.38),minRolling,approach:.25,leftLead,rightLead,leftLong:0,rightLong:0,decel:760,coastTime:.068,rampTime};
      const row=await pair(75,k,false);
      if(halt||row.worst>3||row.turns.some(t=>t.overshoot>4))break;
      [leftLead,rightLead]=candidate(k,row);
      if(row.worst>1.5)rampTime=Math.min(.26,rampTime+.03);
    }
    // Change only the braking window at the quickest viable cruise setting.
    // Two different windows at identical power separate braking from speed.
    const rank=(a,b)=>a.score-b.score||b.top-a.top;
    const cruise=candidates.sort(rank)[0];
    if(cruise&&!halt){
      for(const delta of [-.055,.055]){
        const k={...cruise,rampTime:clamp(cruise.rampTime+delta,.06,.32)};
        const row=await pair(75,k,false);
        if(halt)break;
        candidate(k,row);
      }
    }
    for(const c of candidates.sort(rank).filter((k,i,all)=>all.findIndex(x=>x.top===k.top)===i)){
      if(halt||rounds.length+3>18)break;
      // Learn long-turn coast separately. A correction must be checked
      // again on a fresh pair, never counted as its own verification.
      if(rounds.length+4<=18){
        const probe=await pair(90,c,false);
        if(halt)break;
        if(probe.worst>3)continue;
        if(!probe.ok){
          c.leftLong=clamp(.65*probe.turns[0].error,Math.max(-2,-2-c.leftLead),Math.min(2,4-c.leftLead));
          c.rightLong=clamp(-.65*probe.turns[1].error,Math.max(-2,-2-c.rightLead),Math.min(2,4-c.rightLead));
        }
      }
      const checks=[];
      for(const angle of angles){
        const row=await pair(angle,c,true);
        checks.push(row);
        if(!row.usable)break;
      }
      if(checks.length!==3||checks.some(r=>!r.usable))continue;
      const worst=Math.max(...checks.map(r=>r.worst)),seconds=checks.reduce((n,r)=>n+r.seconds,0)/3;
      const candidate={...c,worst,seconds,ok:checks.every(r=>r.ok)};
      if(candidate.ok)return {rounds,base,slowFrom:20,...candidate,problem:''};
      if(!fallback||seconds+.045*worst<fallback.seconds+.045*fallback.worst)fallback=candidate;
    }
    if(halt&&(fallback||accepted.size))return interrupted('Stopped after unreliable motion or feedback.');
    if(fallback)return {rounds,base,slowFrom:20,...fallback,partial:true,
      problem:'Missed the 0.5% target. All six verification turns at '+Math.round(fallback.top*100)+'% cruise and '+Math.round(fallback.shortTop*100)+'% short-turn power were within '+fallback.worst.toFixed(2)+'°.'};
    return {rounds,base,slowFrom:20,problem:halt?'Stopped after unreliable motion or feedback. Kept previous settings.':'No speed verified across all three angles. Kept previous settings.'};
  }
  async function diagnostic(id,ctx,{angle=45,goal=6}={}){
    const {debug,ch,project,up,mount,wheels,roles}=ctx,names=wheels.map(m=>m.name),yaw=()=>imuCal().yawReader('hub',ch.imu,up),read=yaw();
    const imuIndex=indexOfImu(ctx.manifest,ch.imu),device=ctx.manifest?.i2c?.[imuIndex];
    // Older helpers suggest checking a cable even for the IMU inside the Control Hub.
    const headingFailure=text=>/^(Stopped: )?The (heading sensor stopped (responding|answering)|IMU stopped giving readings)/i.test(text)&&
      imuLabel(project,device)==='built-in Control Hub IMU'?imuIssue(project,device,{},imuIndex,false):text;
    const checkHub=()=>{if(debug.latest?.()?.frame?.hubUnresponsive===true)throw Object.assign(Error(hubFault(ctx.manifest)),{aborted:true});};
    checkHub();
    const sameRobot=ctx.sameRobot||ctx.current,link={running:sameRobot,values:()=>sameRobot()?debug.values():{},send:line=>{if(!sameRobot())return false;const sent=debug.send(line);ctx.sent?.(line);return sent;}};
    if(id==='imu-still'||id==='imu-orientation'){
      const kept=[],manual=id==='imu-orientation';let stationary=yaw();
      const confirmed=await frames(ctx,manual?20:3,(frame,v)=>{
        if(manual){if(finite(v[yawKey(ch.imu,up.axis)]))kept.push({t:frame.t,v});return;}
        const t=frame.t/1000,h=stationary(v,t);if(!finite(h))throw Error(imuIssue(project,device,frame,imuIndex,false));kept.push({t,yaw:h});
      },()=>manual&&ctx.finished(),true,manual?null:()=>{kept.length=0;stationary=yaw();});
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
    if(id==='relative-turn'||id==='heading-finish'){
      if(!finite(angle)||angle<20||angle>90)throw Error('Enter an angle from 20° to 90°.');
      const previous=ctx.general;
      const measured=previous?.source==='control-hub'&&previous.hardware===auto().dependency(project,'drive')&&previous.evidence?.heading?.name===ch.imu&&previous.turnProfile;
      // Before Run All saves its settings, the finished Turn tuning on its row, if it was made with this same setup: a stiff robot
      // cannot end a turn on the default ones.
      const row=ctx.turnRow,tuned=(row?.best||row?.keptPower)&&!row.unsaved&&row.hardware===auto().dependency(project,'drive')&&tune().turnProfile(row);
      const profile=id==='heading-finish'||ctx.finishSlow!==undefined?tuned||measured:measured||tuned;
      const gains=chassisCal().turnOf(profile?{turnTune:{standard:profile}}:{});
      // What every wheel gets on top, as that turn was tuned with and the exported code turns by.
      const comp=(tuned&&profile===tuned&&row.comp)||(measured?project.calibration?.chassis?.comp:null);
      const expected=links().setupUp(mount);
      if(up.axis!==expected.axis)throw Error('The measured rotation axis disagrees with the hub mounting in Setup → Mechanisms.');
      // A new pair starts only after both directions have come to rest.
      if(id==='heading-finish'){
        if(!ctx.manifest?.pivotCurve)throw Error('Update Torque Debug to measure pivot speeds.');
        const row=project.calibration?.tuningProgress?.['control-hub']?.rows?.['test:odometry-line'];
        const line=row?.run?.tests?.find(t=>t.id==='odometry-line')?.readings;
        const saved=project.calibration?.chassis?.lineStart;
        const start=saved?.hardware===auto().dependency(project,'drive')&&lineLevels.includes(saved.power)?saved.power:
          row?.state==='done'&&line?.pairs?firstLinePower(line):linePower;
        const minimum=pivotMinimum(names,ctx.motorRecord?.motors,comp);
        if(minimum>start||minimum>.25)throw Error('The wheels need '+Math.round(minimum*100)+'% to start reliably, above the supported starting power. Check wheel drag before tuning.');
        const hardware=auto().dependency(project,'drive');
        const result=await headingFinish(gains,async(degrees,top,approach,index,profile)=>{
          if(!ctx.current())throw Error('Stopped before the next turn.');
          ctx.say('Pivot '+index+' · '+degrees+'° each way · '+Math.round(profile.minRolling*100)+'% start · '+Math.round(top*100)+'% cap · '+Math.round(profile.rampTime*1000)+' ms ramp');
          return diagnostic('relative-turn',{...ctx,finishSlow:20,pivot:{top,approach,...profile}},{angle:degrees});
        },Math.random,start,minimum).catch(error=>{
          if(error.partial)error.partial={...error.partial,hardware,settings:gains};
          throw error;
        });
        return pivotResult(project,{...result,hardware,settings:gains});
      }
      let metrics;
      const walk=await teleop().walkPowers([ctx.pivot?.top??Math.min(.45,gains.top)],async(top,again)=>{
        checkHub();
        const n=Math.floor(Math.random()*1e8),command=teleop().turnLineOf({job:'check',id:n,tolerance:gains.done,turn:{...gains,top,slowFrom:ctx.finishSlow??gains.slowFrom},
          heading:{kind:'hub',name:ch.imu},mount:{logo:mount.hubLogo,usb:mount.hubUsb},scale:up.sign*expected.sign,
          motors:wheels.map((w,i)=>({name:w.name,power:left[i]})),comp});
        if(command.error)throw Error(command.error);
        if(again)ctx.say(`Turning ${angle}° each way${again}.`);
        let reply=null;
        const capture=frames(ctx,16,(f)=>{
          if(f.tt?.id!==n)return;
          if(f.tt.fin)reply=f.tt;
          else if(f.tt.state)ctx.say(f.tt.state);
        // Same reply window as Hub turn tuning. No command is resent.
        },()=>!!reply,false,null,imuCal().LIMITS.replyS);
        try{
          if(!ctx.current()||await link.send(command.line.replace(/^U\tcheck\t/,'U\tangles-auto\t')+'\t'+angle+(ctx.pivot?':'+[ctx.pivot.approach,ctx.pivot.leftLead,ctx.pivot.rightLead,ctx.pivot.minRolling,ctx.pivot.lab,ctx.pivot.decel,ctx.pivot.coastTime,...(ctx.pivot.rampTime?[ctx.pivot.rampTime]:[])].join(':'):''))===false)throw Error('Torque Debug did not start the turn.');
          await capture;
        }catch(e){ctx.stop();await capture.catch(()=>{});throw e;}
        if(!reply?.result)throw Object.assign(Error(headingFailure((reply?.state||'Torque Debug did not finish the turn.').replace(/^problem: /,''))),{aborted:true});
        metrics=turnMetrics(JSON.parse(reply.result));return ctx.pivot||metrics.turns.length<2?undefined:metrics.turns.every(t=>t.settled);
      });
      const title=catalog.find(t=>t.id===id).title,problem=metrics.turns.length<2?`${title} made one turn that did not come to rest, so Torque did not turn the robot back.`:
        walk.issue>=0?`${walk.words(title)} Both target turns must settle.`:'';
      return {...metrics,...(problem?{problem}:{}),profile:profile&&!profile.powerOnly?'measured':'default',
        settings:{angle,top:Math.min(.45,gains.top),tolerance:gains.done,least:gains.least,slowFrom:gains.slowFrom,brake:gains.brake}};
    }
    async function pulse(pattern,power,seconds=imuCal().pulseFor(power),hold){
      if(!ctx.current())throw Object.assign(Error('Tuning stopped because the connection or setup changed.'),{aborted:true});
      checkHub();
      const run=imuCal().createRun({general:true,boundedPulse:true,chassisPulseLine:ctx.manifest?.chassisPulseLine===true,chassisPulseLineMax:lineCap(ctx.manifest),pulseMax:ctx.manifest?.chassisPulseMax??.85,link,clock,listen:fn=>debug.listen(fn),names,
        robot:project?.robot,imuName:ch.imu,imuKind:'hub',yaw:yaw(),away:()=>!ctx.current()});
      ctx.setStop(run.stop);
      try{const r=await run.sample(pattern,seconds,power,hold);checkHub();if(!r.ok)throw Object.assign(Error(headingFailure(r.text)),{aborted:r.stopped});return r;}
      finally{ctx.setStop(null);}
    }
    if(id==='motor-encoder'){
      if(ctx.manifest&&!ctx.manifest.chassisPulseCurrent)throw Error('Torque is putting the current Torque Debug on the robot, which measures current during each motor pulse. This check can run once its readings come.');
      const motors=[];
      for(const [i,name] of names.entries()){
        const pattern=names.map((_,j)=>i===j?1:0);
        let m;
        // The least power that turns it. A motor that did not match is checked once more at the same power (one bad reading is no answer).
        await teleop().walkPowers(imuCal().climbLevels(),async(power,again)=>{
          ctx.say(`Checking ${name} at ${Math.round(power*100)}%${again}.`);
          const r=await pulse(pattern,power),current=r.current?.[name];
          m={...association(name,names,roles,r),current,e0:r.e0,e1:r.e1,power,seconds:r.ran,heading:r.dYaw};
          const noCurrentTelemetry=!current?.idle?.length||!(current.during?.length>=2)||m.amps===null||/before Torque turned it on/.test(current.why);
          const missingEncoder=names.some((n,j)=>roles[n]!=='pod'&&roles[n]!=='none'&&(!finite(r.e0[j])||!finite(r.e1[j])));
          if(m.status==='matched'){
            const back=await pulse(pattern.map(v=>-v),power,r.ran);
            m=motorPair(names,roles,{...m,return:{e0:back.e0,e1:back.e1,current:back.current?.[name],seconds:back.ran}});
          }
          return m.status==='matched'?true:!['no-current','no-drive-counts','current-unverified'].includes(m.status)||noCurrentTelemetry||missingEncoder||
            m.failedReturn&&m.status!=='no-drive-counts'||power===1?false:null;
        },{enough:0});
        const port=ctx.ch.motorPorts?.[name]||ctx.manifest?.motorPorts?.[ctx.manifest.motors?.indexOf(name)];
        motors.push({...m,...(port?{port}:{})});
      }
      return {motors,names,roles};
    }
    if(id==='odometry-line'){
      const plan=linePlan(project,goal,ctx.reference,ctx.general);
      if(!plan.ok)throw Error(`This move can plan a goal from ${plan.min} to ${plan.max} inches at 25% power.`);
      const sensor=positionSource(project,ch,debug.values(),ctx.manifest,up,ctx.frame,ctx.reference);
      if(!sensor)throw Error('A live XY localizer is required for this estimate.');
      const drive=sensor.drive?sensor:drivePosition(ch,debug.values(),ctx.manifest,up,ctx.frame,ctx.reference);
      if(drive)return driveLine(ctx,sensor,plan,goal,pulse,drive);
      if(ctx.reference)throw Error('The drive encoder estimate is unavailable. Check all four drive channels and the IMU.');
      // Without an independent scale the external-only check cannot compare
      // the two distances or qualify a higher motor power.
      let pose=null,lost=false,ready=false,last;
      const off=debug.listen((frame,v)=>{
        // As in frames(): a frame that came twice or a little late is skipped.
        if(frame?.t<=last&&last-frame.t<1000)return;
        if(!finite(frame?.t)||frame.t<last||frame.t-last>300){lost=true;return;}
        last=frame.t;
        const reading=sensor.step(v,frame.t/1000,frame);if(!reading){if(ready)lost=true;return;}
        ready=true;pose=reading;
      });
      let there;try{there=await pulse(forward,plan.power,plan.seconds);}finally{off();}
      if(lost||!ready||!pose||![pose.x,pose.y,pose.h].every(finite))throw Error('The odometry readings were incomplete.');
      // Back to where it started, so the next check has the same room. The line is measured already, so only a Stop or a lost robot ends it here.
      let back='';try{await pulse(forward.map(v=>-v),plan.power,there.ran);}catch(e){if(e.aborted)throw e;back=`The line was measured, but Torque could not drive back to where it began. ${e.message}`;}
      return {...poseError(pose,goal),problem:lineProblem(pose,sensor.name)||back,localizer:sensor.name,...(sensor.nominal?{nominal:true}:{}),control:{power:plan.power,seconds:plan.seconds,source:plan.source}};
    }
    const direction=id==='turn-response'?left:forward,initial=id==='power'?[.2,.3,.4]:[.25],tried=initial.at(-1);
    const levels=[...initial,...imuCal().climbLevels().filter(p=>p>tried)],pairs=new Map(),verdicts=new Map();
    const walk=await teleop().walkPowers(levels,async(power,again,back)=>{
      ctx.say(back(catalog.find(t=>t.id===id).title)||`Measuring at ${Math.round(power*100)}% power${again}.`);
      const pair=[];
      for(const sign of [1,-1]){
        const r=await pulse(direction.map(s=>s*sign),power);
        pair.push({...pulseReport(power,r,wheels,roles,forward),direction:sign});
      }
      const verdict=pulseProblem(id,pair,names,roles,power),landed=[...verdicts.values()].includes('');
      pairs.set(power,pair);verdicts.set(power,verdict);
      // Low starting power may leave a stiff wheel stationary. Once all assigned
      // wheels have answered both ways, a worse pair ends the climb immediately.
      return verdict===''?true:!landed&&(power<tried||verdict===null)?null:false;
    },{enough:levels.indexOf(tried),keepVerified:true});
    const measured=[...pairs.keys()].sort((a,b)=>a-b),last=measured.at(-1),moves=measured.flatMap(p=>pairs.get(p));
    const verdict=walk.issue<0?'':verdicts.get(last)||'No clear movement was measured.',at=Math.round(last*100);
    const problem=verdict&&(walk.why==='twice'?`${verdict} (at ${at}% power, measured twice)`:`${verdict} ${walk.words(catalog.find(t=>t.id===id).title)}`);
    // Drive power response goes on past a power that landed: one that missed above it is what to try next, not a failed check.
    return {moves,names,roles,problem,...(walk.issue>=0&&walk.kept>=0?{higher:{kept:levels[walk.kept],next:levels[walk.issue]}}:{})};
  }
  function pulseProblem(id,pair,names,roles,power){
    const wheelMoved=m=>m.ticks.some(x=>finite(x)&&Math.abs(x)>=imuCal().LIMITS.encTicks);
    const turnSeen=m=>Math.abs(m.heading)>=imuCal().LIMITS.floorDeg;
    if(pair.every(id==='turn-response'?turnSeen:wheelMoved)){
      const quiet=id==='turn-response'?[]:names.filter((n,i)=>roles[n]==='drive'&&pair.some(m=>!finite(m.ticks[i])||Math.abs(m.ticks[i])<imuCal().LIMITS.encTicks));
      return quiet.length?`The drive encoder on ${quiet.join(', ')} showed too few counts in one or both directions. Check its cable and run Motor response and encoder ports with the wheels on a stand to isolate each wheel separately.`:'';
    }
    if(pair.some(m=>wheelMoved(m)||turnSeen(m)))return 'Only part of the expected motion was confirmed. Check the wheel directions and encoder cables in Setup → Configure.';
    if(id!=='turn-response'&&pair.some(m=>m.ticks.every(x=>!finite(x))))return 'No drive encoder readings were available. Check the encoder assignments in Setup → Configure.';
    return power===1?`No clear ${id==='turn-response'?'heading change':'encoder movement'} was measured even at 100% power. Check the power and encoder cables and turn each wheel by hand with the robot switched off.`:null;
  }
  // Recalculate a diagnostic from its own measured channels. Printed lines and a stored pass mark are insufficient.
  function reviewDiagnostic(id,raw){
    if(!raw)return null;
    const names=raw.names,axes=['X','Y','Z'],signs=[1,-1];
    const named=Array.isArray(names)&&names.length===4&&new Set(names).size===4&&names.every(n=>typeof n==='string'&&n);
    let result,issue='',failed=false,retained=false;
    if(id==='imu-still'){
      if(!axes.includes(raw.axis)||!Number.isInteger(raw.samples)||raw.samples<5||![raw.noise,raw.drift,raw.duration].every(finite)||raw.duration<=0)return null;
      result=raw;issue=tune().imuProblem({n:raw.samples,sd:raw.noise,rate:raw.drift},{noisyDeg:imuCal().LIMITS.noisyDeg})||'';
    }else if(id==='imu-orientation'){
      if(!axes.includes(raw.axis)||!axes.includes(raw.expected?.axis)||!signs.includes(raw.sign)||!signs.includes(raw.expected.sign)||!finite(raw.turned))return null;
      result={...raw,agrees:raw.axis===raw.expected.axis&&raw.sign===raw.expected.sign};
      if(!result.agrees)issue='The recorded turn disagrees with the mounting in Setup → Mechanisms.';
    }else if(id==='heading-finish'){
      if(!Array.isArray(raw.rounds)||raw.rounds.length>18||!raw.problem&&!raw.approach&&raw.rounds.length!==5)return null;
      try{for(const pair of raw.rounds)turnMetrics({...pair,tolerance:raw.settings.done});}catch{return null;}
      result=raw;issue=raw.problem||'';
    }else if(id==='relative-turn'){
      try{result={...raw,...turnMetrics(raw)};}catch{return null;}
      if(result.turns.length!==2||result.turns.some(t=>!t.settled))issue='The robot did not settle on both recorded targets.';
    }else if(id==='odometry-line'){
      if(![raw.pose?.x,raw.pose?.y,raw.pose?.h,raw.goal,raw.control?.power,raw.control?.seconds].every(finite))return null;
      if(raw.pairs){
        if(!Array.isArray(raw.pairs)||raw.interrupted||!raw.pairs.length||raw.pairs.length>linePasses||raw.goal<=0||
          !raw.pairs.every(p=>[p?.out,p?.back].every(m=>[m?.pose?.x,m?.pose?.y,m?.pose?.h,m?.distance,m?.seconds].every(finite)&&m.distance>0&&m.seconds>0)))return null;
        const cap=raw.control.cap;
        if(cap!==undefined){
          if(!lineLevels.includes(cap)||cap>linePower&&!raw.control.hub)return null;
          let level=0,previousX=0,previousDrive=0;
          for(const [i,pair] of raw.pairs.entries()){
            if(pair.limit!==lineLevels[level])return null;
            for(const [leg,direction] of [[pair.out,1],[pair.back,-1]]){
              if(!Array.isArray(leg.power)||leg.power.length!==4||leg.power.some(n=>!finite(n)||n<=0||n>pair.limit)||
                Math.abs(leg.distance-direction*(leg.pose.x-previousX))>.001||
                raw.control.hub&&!(finite(leg.feedback?.distance)&&direction*leg.feedback.distance>0))return null;
              if(raw.external){
                if(!finite(leg.drivePose?.x)||!finite(leg.driveDistance)||leg.driveDistance<=0||
                  Math.abs(leg.driveDistance-direction*(leg.drivePose.x-previousDrive))>.001)return null;
                previousDrive=leg.drivePose.x;
              }
              previousX=leg.pose.x;
            }
            const partial=lineSummary(raw.pairs.slice(0,i+1),raw.goal);
            if(level>0&&partial.fallback&&i!==raw.pairs.length-1)return null;
            if(!partial.miss&&pair.limit<cap)level++;
          }
        }
        result={...raw,...lineSummary(raw.pairs,raw.goal)};issue=result.problem;
        if(raw.pairs.length!==linePasses&&!(result.fallback&&raw.pairs.at(-1).limit>linePower))return null;
        if(cap!==undefined&&raw.control.power!==raw.pairs[result.bestPass-1].limit)return null;
      }else{
        issue=lineProblem(raw.pose,raw.localizer);
        result={...raw,...poseError(raw.pose,raw.goal),problem:issue};
      }
    }else if(id==='motor-encoder'){
      const sampleOk=m=>finite(m?.seconds)&&m.seconds>0&&[m.e0,m.e1].every(e=>Array.isArray(e)&&e.length===4&&e.every(n=>finite(n)||n===null));
      if(!named||!raw.roles||!Array.isArray(raw.motors)||raw.motors.length!==4||!raw.motors.every((m,i)=>m?.name===names[i]&&finite(m.power)&&m.power>0&&m.power<=1&&sampleOk(m)&&
        (!m.return||sampleOk(m.return))))return null;
      // Old versions kept a live current value that could belong to another pulse.
      if(raw.motors.some(m=>!Array.isArray(m.current?.idle)||!m.current.idle.some(finite)||
        !Array.isArray(m.current.during)||m.current.during.filter(finite).length<2))return null;
      const motors=raw.motors.map(m=>{
        const measured=motorCheck().current(m.current);
        const sample={e0:m.e0,e1:m.e1,amps:{[m.name]:measured.amps},current:{[m.name]:{...m.current,...measured}}};
        const back=m.return,returnSample=back&&{...back,current:{...back.current,...motorCheck().current(back.current||{})}};
        return motorPair(names,raw.roles,{...m,failedReturn:false,return:returnSample,current:sample.current[m.name],...association(m.name,names,raw.roles,sample)});
      });
      result={motors};
      const bad=motors.filter(m=>m.status!=='matched');
      issue=bad.map(motorLine).join(' ');failed=bad.some(motorFault);
    }else if(['turn-response','power','balance'].includes(id)){
      if(!named||!Array.isArray(raw.moves)||raw.moves.length<2||raw.moves.length%2||
        !raw.moves.every(m=>m&&finite(m.power)&&finite(m.seconds)&&finite(m.heading)&&Array.isArray(m.ticks)&&m.ticks.length===4&&m.ticks.every(n=>finite(n)||n===null)))return null;
      const pair=raw.moves.slice(-2),power=pair[0].power;
      const opposed=([a,b])=>a?.direction===1&&b?.direction===-1&&a.power===b.power&&a.power>0&&a.power<=1;
      if(!opposed(pair)||power<(id==='power'?.4:.25)&&!raw.higher)return null;
      const hasCount=n=>finite(n)&&Math.abs(n)>=imuCal().LIMITS.encTicks;
      if(id!=='turn-response'&&!raw.roles&&pair.every(m=>m.ticks.some(hasCount))&&!pair.every(m=>m.ticks.every(hasCount)))return null;
      issue=pulseProblem(id,pair,names,raw.roles||{},power);
      if(raw.higher){
        const {kept,next}=raw.higher,lower=raw.moves.filter(m=>m.power===kept);
        if(id!=='power'||next!==power||!(kept<next)||lower.length!==2||!opposed(lower)||!raw.roles||
          pulseProblem(id,lower,names,raw.roles,kept)!==''||issue==='')return null;
        retained=true;
        issue=`Missed at ${Math.round(next*100)}%, kept ${Math.round(kept*100)}%.`;
      }
      if(issue===null)return null;
      result={...raw,problem:issue};
    }else return null;
    return {state:failed?'failed':issue&&!retained?'incomplete':'done',issue,lines:resultLines(id,result)};
  }
  const motorFault=m=>['no-current','no-drive-counts','ambiguous','return-travel'].includes(m.status);
  function motorLine(m){
    const port=m.port?` (${m.port})`:'';
    const reading=!finite(m.amps)?'Current unavailable.':m.return&&finite(m.return.current?.amps)?`${f(m.amps,2)} A out and ${f(m.return.current.amps,2)} A back.`:`${f(m.amps,2)} A.`;
    const counts=m.counts.map(c=>`${c.name} ${c.ticks} ticks`).join(', ');
    const finding={matched:'Current and opposite travel on the matching encoder were confirmed in both directions.',
      ambiguous:'Check which wheel moved and follow the motor and encoder leads to their ports.',
      'tracking-pod':'This port reads a tracking pod. The drive motor’s encoder could not be checked.',
      'no-encoder':'Setup has no drive encoder assigned to this port.',
      'encoder-unavailable':'Current flowed, but some drive encoders sent no usable readings. Check their cables and ports in Setup → Configure.',
      'no-drive-counts':'Current flowed, but the matching encoder did not count. Check its cable and turn the wheel by hand with power off to check for binding.',
      'no-current':'No current draw was detected during the pulse. Check the motor power plug at the hub and at the motor.',
      'return-unverified':'Run the motor again to measure current and encoder travel during the return pulse.',
      'return-travel':'The encoder did not confirm comparable travel in opposite directions. Check its connection and turn the wheel by hand with power off to check for binding.',
      'current-unverified':((m.failedReturn?m.return?.current:m.current)?.why||'Torque could not verify current during this pulse.')+' Check that Setup → Connect shows the robot connected and run this check again.'}[m.status];
    return `${m.name}${port} at ${Math.round(m.power*100)}% for ${f(m.seconds,2)} s. ${reading} ${counts?counts+'. ':''}${m.failedReturn?'Return pulse. ':''}${finding}`;
  }
  function resultLines(id,r){
    if(id==='heading-finish'&&r.rounds.some(a=>a.lab>=2))return [
      ...r.rounds.map(a=>(a.validation?'Verify ':'Test ')+a.angle+'° · '+Math.round(a.top*100)+'% cap · '+(a.rampTime?Math.round(a.rampTime*1000)+' ms ramp · '+Math.round(a.fastShare*100)+'% of turn at high speed · ':'')+f(a.seconds,2)+' s · left / right error '+
        a.turns.map(t=>f(t.error*Math.sign(t.target),2)+'°').join(' / ')+' · '+(a.ok?'within 0.5%':'outside 0.5%')),
      r.problem||'Verified '+Math.round(r.top*100)+'% cruise and '+Math.round((r.shortTop??r.top)*100)+'% short-turn power with IMU braking. Worst error '+f(r.worst,2)+'°.'];
    if(id==='heading-finish')return [...r.rounds.map((a,i)=>
      (a.top?Math.round(a.top*100)+'% / '+Math.round(a.approach*100)+'% '+(a.ok?'passed':'missed'):i?'Trial':'Baseline')+' · '+a.angle+'° · '+f(a.seconds,2)+' s average · '+f(Math.max(...a.turns.map(t=>Math.abs(t.error))),1)+'° worst error'+(finite(a.turns[0].peakPower)?' · peak command '+a.turns.map(t=>f(t.peakPower*100,1)+'%').join(' / '):'')+(a.minRolling?' · minimum '+f(a.minRolling*100,1)+'%'+(a.turns.some(t=>t.stalled)?' · stalled':''):'')+(a.top?' · Left/right travel errors '+a.turns.map(t=>f(t.error*Math.sign(t.target),2)+'°').join(' / '):'')),
      r.problem||(r.approach?'Kept '+Math.round(r.top*100)+'% travel and '+Math.round(r.approach*100)+'% approach.':'Start slowing at '+r.slowFrom+'° instead of '+r.base+'°.')];
    if(id==='imu-still')return [`Axis ${r.axis}. Standard deviation ${f(r.noise,2)}° and signed drift ${f(r.drift,2)}°/s over ${f(r.duration,2)} s and ${r.samples} samples.`];
    if(id==='imu-orientation')return [`Observed ${f(r.turned)}° left around hub axis ${r.axis}. The reading ${r.sign>0?'increased':'decreased'}.`,
      r.agrees?'The axis and sign match the mounting in Setup → Mechanisms.':`Setup expects axis ${r.expected.axis} and ${r.expected.sign>0?'an increasing':'a decreasing'} reading. Check the Control Hub mounting.`];
    if(id==='motor-encoder')return r.motors.map(motorLine);
    if(id==='relative-turn')return [...r.turns.map(t=>`${t.target>0?'Left':'Right'} target ${f(t.target)}°. Signed peak ${f(t.peak)}°, stop ${f(t.final)}°, overshoot ${f(t.overshoot)}°, undershoot ${f(t.undershoot)}°. ${t.settled?'Settled':'Did not settle'} after ${f(t.seconds,2)} s.`),
      ...(r.turns.length<2?['The first turn did not come to a safe stop for the return turn.']:[]),`These are IMU readings using the ${r.profile==='measured'?'saved':'default'} turn settings.`];
    if(id==='odometry-line'&&r.pairs){
      const endpoint=p=>`${f(p.x)} in forward, ${f(p.y)} in left, ${f(p.h)}° turn`;
      const count=r.pairs.length<linePasses?`${r.pairs.length} of ${linePasses} complete round trips`:'Three round trips';
      const pct=n=>Math.round(n*100)+'%',last=r.pairs.at(-1),highest=last.limit||linePower;
      const leg=(m,dir)=>{
        const travel=r.external?`${r.localizer} measured ${f(m.distance)} in. Drive encoders estimated ${f(m.driveDistance)} in.`:
          `Estimated travel ${f(m.distance)} in.`;
        const error=finite(m.error)?Math.abs(m.error)<.05?'On target.':`${m.error>0?'Overshoot':'Undershoot'} ${f(Math.abs(m.error))} in.`:'';
        return `${dir} stop at ${endpoint(m.pose)}. ${travel} ${error}`.trim();
      };
      const kept=r.fallback&&highest>r.control.power?
        `Missed at ${pct(highest)} (${r.miss}). Kept ${pct(r.control.power)} from`:
        r.fallback?'The last pass missed tolerance. Kept':highest>linePower?'Highest passing power was '+pct(r.control.power)+' on':'Closest round trip was';
      return [`${r.localizer}. ${count} to ${f(r.goal)} in and back to the start at up to ${pct(highest)} power.`,
        r.control.hub?'The Hub corrected heading and distance during each move. Torque adjusted the next move after each stop.':
          'Torque corrected wheel power and drive time between moves. Update Torque Debug for steering during a move.',
        ...r.pairs.map((pair,i)=>{
          const speed=poweredSpeed(pair);
          return `Pass ${i+1} at ${pct(pair.limit||linePower)}.${speed===null?'':` Drive encoder speed ${f(speed)} in/s while powered.`} ${leg(pair.out,'Forward')} ${leg(pair.back,'Return')}`;
        }),
        `${kept} pass ${r.bestPass}. Estimated forward error ${f(r.alongError)} in, sideways error ${f(r.crossError)} in and heading error ${f(r.headingError)}°.`,
        `Both stops must be within ${f(Math.max(.5,.1*r.goal))} in along the line, 0.5 in sideways and 3° of the starting heading.`,
        r.external?'Check the position sensor against floor marks. The drive estimate is independent of that sensor.':
          r.nominal?'Distance uses wheel size and encoder resolution. Check it against floor marks to account for wheel slip.':
          'Distance uses the measured drive scales. Verify the endpoint against a floor mark.',
        ...(r.problem?[r.problem]:[])];
    }
    if(id==='odometry-line')return [`Ran at ${Math.round(r.control.power*100)}% power for ${f(r.control.seconds,3)} s, planned from the ${r.control.source}.`,
      `${r.localizer} estimated ${f(r.pose.x)} in forward, ${f(r.pose.y)} in left and ${f(r.pose.h)}° of turn.`,
      `Relative to the ${f(r.goal)} in goal, estimated along-line error ${f(r.alongError)} in, cross-line error ${f(r.crossError)} in and heading error ${f(r.headingError)}°.`,
      ...(r.nominal?['Distance uses the configured wheel size and motor encoder resolution. Wheel slip can change actual travel.']:[]),
      'Actual travel and endpoint need a field mark or registered field camera.',...(r.problem?[r.problem]:[])];
    const lines=r.moves.map(m=>{
      const heading=`Heading change ${f(m.heading)}°.`;
      const power=`${Math.round(m.power*100)}% ${id==='turn-response'?m.direction>0?'left':'right':m.direction>0?'forward':'backward'} for ${f(m.seconds,2)} s.`;
      if(id==='turn-response')return `${power} ${heading}`;
      const nums=m.ticks.filter(n=>finite(n)&&Math.abs(n)>=imuCal().LIMITS.encTicks).map(Math.abs);
      const spread=nums.length===4&&Math.max(...nums)>0?100*(Math.max(...nums)-Math.min(...nums))/Math.max(...nums):null;
      const counts=m.ticks.map((x,i)=>`${r.names[i]} ${x===null?'unavailable':x+' ticks'}`).join(', ');
      return `${power} ${heading} ${counts}.${id==='balance'||id==='power'?(spread===null?' All four live drive counters are needed for a balance percentage.':` Wheel count spread ${f(spread)}%.`):''}`;
    });
    return r.problem?[...lines,r.problem]:lines;
  }

  function create({box,host}){
    let active=null,notice='',noticeTarget=null,markup='',optional='';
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
    // Why a section's button is off is said above it in the full-size block; the button keeps it as its own reason too.
    const wait=reason=>reason?`<div class="notice warn cal-wait"><p>${esc(reason)}</p></div>`:'';
    const button=(attr,id,label,reason='',primary=false)=>`<button type="button" class="${primary?'primary':'secondary'}" data-hardware-${attr}="${esc(id)}"${reason?` disabled data-disabled-reason="${esc(reason)}"`:''}>${esc(label)}</button>`;
    function sensors(project,source){
      return globalThis.DeckChassisOdometry.steps(project,{...host.evidence?.(),source});
    }
    function availableProcedures(){
      const specs=host.tuningPlan?.().steps||[];
      return optionalReadiness(currentSource(),specs,host.project().sensors?.localization)
        .filter(r=>specs.some(s=>s.id===r.id)&&!['field-camera','onboard-vision'].includes(r.id));
    }
    function lineReference(project,manifest){
      const measured=host.verifiedDriveReference?.();
      if(measured)return measured;
      return auto().driveEstimate(project,host.verifiedGeneral?.(),host.reusableChecks?.());
    }
    function readiness(){
      const project=host.project(),ch=chassis(),debug=host.debug(),source=currentSource();
      const live=liveState(project,ch,debug,source),reference=lineReference(project,live.manifest);
      const blocked=Object.fromEntries(catalog.map(t=>[t.id,testBlocked(t.id,live,project,ch,reference)]));
      return {project,ch,debug,source,live,reference,blocked};
    }
    function paint(){
      if(!box||host.isVisible?.()===false)return;
      const view=host.view?.(),inUse=!!active||!!host.blocked?.(),held=host.handoffActive?.();
      const resume=held?'<button type="button" class="secondary" data-hardware-resume>Resume Torque Debug</button>':'';
      let next=resume;
      if(view==='manual'){
        const {project,source,blocked,live}=readiness(),id='imu-orientation';
        const last=host.savedResults?.().findLast(r=>r.id===id&&r.source===(source==='disconnected'?'control-hub':source));
        const installed=sensors(project,source).filter(s=>s.id.startsWith('odo-'));
        const busy=inUse?'Finish or stop the current check first.':'';
        const unavailable=busy||(held?'Stop the external tuner and resume Torque Debug first.':'');
        const sensorIssue=source==='disconnected'?'Connect the Control Hub to run this check.':installed.some(s=>!s.blocked)?'':installed[0]?.blocked;
        const procedures=availableProcedures(),chosen=procedures.find(r=>r.id===optional)||procedures.find(r=>r.ready)||procedures[0];
        const guidedIssue=unavailable||live.motion;
        // The page already explains a missing connection. Keep specific reasons on each button.
        if(source!=='disconnected'&&!active)next+=wait(unavailable||blocked[id]||live.motion||sensorIssue||chosen?.reason);
        next+=`<section><h2>Check wheel directions</h2>
          <p>Use Guided drive if the sensors couldn’t identify a wheel or you need to test the motors on a stand.</p>
          ${button('guided','','Guided drive',guidedIssue)}</section>
          <section data-hardware-view="manual" data-hardware-diagnostics>
          <h2>Verify a turn by hand</h2>
          <p>Keep the robot flat. Start recording, turn it left about 90° by hand, then select Finish the turn. Torque saves the axis and sign and compares them with Setup.</p>
          <div class="button-row">${active?button('finish',id,'Finish the turn',false,true)+button('stop',id,'Stop'):
            button('run',id,'Start recording',unavailable||blocked[id],true)}</div>
          <p role="status" data-hardware-status>${esc(active?.text||(noticeTarget===host.targetKey()?notice:''))}</p>
          ${last?.at?`<p class="hint">Last run ${esc(new Date(last.at).toLocaleString())} · ${esc(last.outcome)}</p>`:''}
          ${last?.lines?.length?`<ul class="fca-results">${last.lines.map(line=>`<li>${esc(line)}</li>`).join('')}</ul>`:''}
          </section>
          ${installed.length?`<section data-hardware-sensors><h2>Measure absolute distance and angle</h2>
            <p>Mark the starting position. Follow each move, then enter the measured angle or distance with its sign. Review the difference before applying changes.</p>
            ${button('sensors-run','','Check against marks',unavailable||sensorIssue)}</section>`:''}
          <section data-hardware-advanced><h2>Floor measurements and external tuners</h2>
          ${chosen?`<label>Procedure<select data-hardware-procedure${inUse?' disabled':''}>${procedures.map(r=>`<option value="${esc(r.id)}"${r===chosen?' selected':''}>${esc(r.title)}</option>`).join('')}</select></label>
          ${busy||chosen.reason?'':`<p class="hint">${esc(chosen.detail||'')}</p>`}${button('optional',chosen.id,'Open procedure',busy||chosen.reason)}`:'<p class="hint">No measured procedures are available for this setup.</p>'}</section>`;
      }
      if(markup===next)return;
      const focus=box.ownerDocument.activeElement;
      const focused=box.contains(focus)?Object.entries(focus.dataset).find(([k])=>k.startsWith('hardware')):null;
      markup=next;box.innerHTML=next;
      if(focused){
        const [key,value]=focused,attr=key.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());
        const selector=`[data-${attr}="${CSS.escape(value)}"]`;
        const kept=box.querySelector(selector);
        const fallback=box.querySelector('[data-hardware-stop], [data-hardware-run]:not(:disabled)');
        (kept&&!kept.disabled?kept:fallback)?.focus({preventScroll:true});
      }
    }
    function say(text){
      if(!active)return;
      active.text=(active.progress||'')+text;const status=box.querySelector('[data-hardware-status]');
      if(status)status.textContent=active.text;
    }
    // stop(): the Stop button. stop(reason): the page ended the recording, a failure with that reason.
    function stop(reason){
      const op=active;if(!op||op.stopped)return;
      op.stopped=true;if(typeof reason==='string')op.reason=reason;
      say('Stopping.');
    }
    // One test on the live robot, its readings saved with how it ended (host.saveResult). stopped(): Stop was pressed;
    // visible(): the page it runs from is still in view. {outcome: completed|missed|failed|aborted, lines, problem}
    async function execute(id,{project,ch,debug,source,key,live,angle=45,goal=6,stopped,canceled=stopped,visible,finished=()=>false,stop,say,setStop,sent}){
      const moves=powered(id);
      const hardware=auto().dependency(project,'drive'),localizer=id==='odometry-line'?auto().dependency(project,'localizer'):null;
      const sameRobot=()=>host.targetKey()===key&&currentSource()===source&&debug?.running()&&debug.latest()?.manifest===live.manifest;
      const current=()=>!stopped()&&sameRobot()&&visible()&&
        auto().dependency(host.project(),'drive')===hardware&&(!localizer||auto().dependency(host.project(),'localizer')===localizer);
      const meta={hardware,session:key,controller:'Torque Debug',coordinateSource:id==='odometry-line'?'onboard estimate':'Control Hub readings',
        units:{distance:'in',heading:'deg',time:'s',current:'A',wheelPosition:'ticks'},
        ...(id==='relative-turn'?{target:{degrees:[angle,-angle]}}:id==='odometry-line'?{target:{forwardIn:goal}}:{}),
        ...(localizer?{localizerHardware:localizer}:{})};
      try{
        const reference=id==='odometry-line'?lineReference(project,live.manifest):null;
        const general=id==='relative-turn'||id==='heading-finish'||reference?host.verifiedGeneral?.():null;
        const result=await diagnostic(id,{...live,debug,ch,project,reference,general,motorRecord:host.reusableChecks?.()?.['motor-encoder'],turnRow:host.turnRow?.(),wheels:wheelSetup(ch,host.reusableChecks?.().directions),roles:ch.encoderRoles||auto().encoderRoles(project),current,sameRobot,
          finished,stop,say,setStop,sent},{angle,goal});
        if(!current())throw Error('Tuning stopped before the readings could be kept.');
        if(id==='imu-still')result.problem=reviewDiagnostic(id,result)?.issue||'';
        const lines=resultLines(id,result);
        const bad=result.motors?.filter(m=>m.status!=='matched')||[];
        const missed=result.agrees===false||result.problem||bad.length||id==='relative-turn'&&(result.turns.length!==2||result.turns.some(t=>!t.settled));
        const outcome=bad.some(motorFault)?'failed':missed&&!result.higher?'missed':'completed';
        // A turn that did not settle holds the floor checks after it, as the one Turn tuning already sent does. A reading missed twice
        // does not: the next check is the same short moves out and back, and this one's row still says where it stopped.
        const blocksDrive=!!result.interrupted||bad.length>0||id==='relative-turn'&&outcome!=='completed';
        const problem=result.problem||bad.map(motorLine).join(' ')||(result.agrees===false?lines.at(-1):'');
        await host.saveResult?.(id,{...meta,...result,lines,outcome,blocksDrive,problem},source);
        return {outcome,lines,blocksDrive,problem,readings:result};
      }catch(e){
        // A person's Stop also ends the readings, so what was thrown then blames the connection for it.
        const outcome=canceled()?'aborted':'failed',problem=outcome==='aborted'?'Stopped.':e.message||String(e);
        // A check that moves the robot and was cut short (a safety guard, the link, power) holds every moving check after it;
        // only Stop pressed by a person does not, as the run ends there anyway.
        // Link loss invalidates further motion, not pairs already completed on
        // this drive. Never apply a checkpoint after Stop or a setup change.
        const sameDrive=()=>host.project()===project&&host.targetKey()===key&&currentSource()===source&&
          auto().dependency(project,'drive')===hardware;
        const checkpoint=id==='heading-finish'&&outcome!=='aborted'&&e.partial?.hardware===hardware&&sameDrive()&&pivotResult(project,e.partial);
        if(checkpoint?.partial){
          const readings=checkpoint,lines=resultLines(id,readings);
          const kept={outcome:'missed',blocksDrive:true,lines,problem:readings.problem};
          await host.saveResult?.(id,{...meta,...readings,...kept},source);
          return {...kept,readings};
        }
        const readings=id==='heading-finish'?checkpoint||null:e.partial,lines=readings?[...resultLines(id,readings),problem]:[problem];
        const blocksDrive=(moves||problem===hubFault(live.manifest))&&outcome!=='aborted';
        if(host.project()===project&&host.targetKey()===key)try{await host.saveResult?.(id,{...meta,...readings,outcome,problem,lines,blocksDrive},source);}
        catch{/* The error is still visible on this row. */}
        return {outcome,problem,lines,blocksDrive,...(readings?{readings}:{})};
      }
      finally{
        if(moves&&sameRobot())try{await debug.send('X');}catch{/* Torque Debug's watchdog stops motion if the link is gone. */}
      }
    }
    async function run(id){
      if(id!=='imu-orientation'||active||host.view?.()!=='manual'||host.blocked?.()||host.handoffActive?.()||host.isVisible?.()===false)return;
      const {project,ch,debug,source,live,blocked}=readiness(),key=host.targetKey();
      if(blocked[id])return;
      const release=host.startUse?.();
      noticeTarget=key;
      if(release===false){notice='Another robot procedure is running. Stop it before starting another check.';paint();return;}
      const driveKey=auto().dependency(project,'drive');
      const valid=()=>host.isVisible?.()!==false&&host.view?.()==='manual'&&!box.ownerDocument.hidden&&host.targetKey()===key&&
        currentSource()===source&&debug?.running()&&debug.latest()?.manifest===live.manifest&&host.project()===project&&auto().dependency(project,'drive')===driveKey;
      const op={id,valid,stopped:false,finished:false,text:'Recording. Turn left, then select Finish the turn.'};
      active=op;notice='';paint();
      const off=debug.onEnd?.(()=>stop('Torque Debug ended before the turn was recorded. Wait for live readings, then start again.')),visibility=()=>{if(box.ownerDocument.hidden)stop('Torque was hidden while recording. Keep Calibrate in view and start again.');};
      box.ownerDocument.addEventListener('visibilitychange',visibility);
      try{
        const r=await execute(id,{project,ch,debug,source,key,live,stopped:()=>op.stopped,canceled:()=>op.stopped&&!op.reason,visible:valid,finished:()=>op.finished,stop,say});
        notice=op.stopped&&!op.reason?'Recording canceled.':r.outcome==='completed'?'':op.reason||r.problem;
      }finally{
        off?.();box.ownerDocument.removeEventListener('visibilitychange',visibility);
        active=null;markup='';if(typeof release==='function')release();paint();
      }
    }
    function plan(){
      const {source,project,blocked,reference,live}=readiness();
      const steps=sensors(project,source);
      const devices=steps.filter(s=>s.id.startsWith('device-')),localizer=steps.filter(s=>s.id.startsWith('odo-'));
      const {min,max}=linePlan(project,undefined,reference,reference&&host.verifiedGeneral?.());
      // Keep the line in Run All before its motor checks have supplied the encoder evidence.
      return {devices,localizer,blocked,driveLine:useDrive(project,live.manifest),lineCap:lineCap(live.manifest),tests:source==='control-hub'?guidedIds.slice():[],min,max};
    }
    // The chassis runner owns the lease and Stop. Recheck live capability immediately before each diagnostic.
    async function automatic(id,o){
      if(active||!guidedIds.includes(id))return {outcome:'failed',lines:['Another check is running.']};
      const project=host.project(),ch=chassis(),debug=host.debug(),source=currentSource(),key=host.targetKey();
      const live=liveState(project,ch,debug,source),reference=id==='odometry-line'?lineReference(project,live.manifest):null;
      const blocked=testBlocked(id,live,project,ch,reference);
      if(blocked){
        const unresponsive=blocked===hubFault(live.manifest);
        return {outcome:unresponsive||powered(id)&&/current limit/.test(blocked)?'failed':'skipped',problem:blocked,lines:[blocked],blocksDrive:unresponsive||id==='motor-encoder'};
      }
      // The line test's goal: the middle of what a bounded pulse can plan.
      const {min,max}=linePlan(project,undefined,reference,reference&&host.verifiedGeneral?.());
      // The parent sequence also controls any in-flight sampling engine.
      let engine=null;
      return execute(id,{project,ch,debug,source,key,live,angle:o.angle??45,goal:o.goal??Math.round((min+max)*5)/10,stopped:o.stopped,canceled:o.canceled||o.stopped,visible:o.visible||(()=>true),
        finished:o.finished,stop:()=>{engine?.();if(powered(id))void debug.send('X');},say:o.say||(()=>{}),sent:o.sent,setStop:fn=>{engine=fn;o.setStop?.(fn);}});
    }
    box.addEventListener('change',event=>{
      const el=event.target;
      if(active||el.disabled)return;
      if(el.matches('[data-hardware-procedure]')){optional=el.value;paint();}
    });
    box.addEventListener('click',event=>{
      const el=event.target.closest('button'),d=el?.dataset;
      if(!el||el.disabled)return;
      if(d.hardwareResume!==undefined){host.resumeTorque?.();paint();return;}
      if(d.hardwareStop){stop();return;}
      if(d.hardwareFinish&&active?.id===d.hardwareFinish){active.finished=true;return;}
      if(active||host.blocked?.())return;
      if(host.view?.()!=='manual')return;
      if(d.hardwareGuided!==undefined&&!host.handoffActive?.()){host.openGuided?.();return;}
      if(d.hardwareRun){void run(d.hardwareRun);return;}
      if(d.hardwareOptional){
        if(availableProcedures().some(r=>r.id===d.hardwareOptional&&r.ready))host.openProcedure?.(d.hardwareOptional);
        return;
      }
      if(d.hardwareSensorsRun!==undefined&&!host.handoffActive?.()&&currentSource()!=='disconnected'){
        const odometry=sensors(host.project(),currentSource()).filter(s=>s.id.startsWith('odo-')&&!s.blocked).map(s=>s.id);
        if(odometry.length)host.openGeneral?.({checks:[],odometry,tests:[]});
      }
    });
    return {plan,refresh(){if(active&&!active.valid())stop('The robot or the page changed while recording. Start again.');paint();},stop,busy:()=>!!active,automatic};
  }
  return {catalog,keepPivot,pivotMinimum,firstLinePower,headingFinish,automaticIds,guidedIds,create,availability,hubImuName,robotImuName,association,turnMetrics,poseError,linePlan,diagnostic,positionSource,resultLines,reviewDiagnostic,optionalReadiness};
});
