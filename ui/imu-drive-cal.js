(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.DeckImuDriveCal=value;})(typeof globalThis==='object'?globalThis:this,()=>{
  'use strict';
  // IMU drivetrain calibration, after the team's brief "IMU-based drivetrain auto-calibration" (FTC, 3 pages): which way each of
  // a four-wheel drivetrain's motors has to turn, found from the IMU alone.
  //   1. Still: the IMU's drift (bias) and noise with the robot at rest. Every threshold below is set from them.
  //   2. Climb: each motor alone, from LIMITS.climbFrom to LIMITS.maxPower, in five-point steps above 70 %, until it clearly moves
  //      (yaw past the threshold, or its own encoder past LIMITS.encTicks). A wheel with shot bearings, rubbing or a tight bevel
  //      gear can need far more power than the rest. The least power that moved it and the current it drew (there, and at
  //      LIMITS.climbFrom, the same for every motor) are the run's motor data (motorHealth). A stiff motor is reported and
  //      driven harder. A motor without a clear response at full power blocks measurements that depend on it.
  //   3. Measure: all 16 sign patterns on front left, front right, back left, back right, as short pulses from rest, each
  //      pattern straight after its inverse (the brief's 8 pairs), so most of what one drives the other undoes. Every pattern
  //      runs at the same power for each motor (drivePowers: its least power, at least LIMITS.power), so the patterns compare
  //      fairly; select refuses rows measured at different powers. Each pulse's signed yaw change is kept. (Or the faster way:
  //      the 8 single-motor pulses.) After the wheel finder's pair pulses, which say which way each motor turns the robot, the 8
  //      patterns that turn it on the spot or move it straight are enough; when they do not settle it, the second try runs all 16.
  //   4. Select: R, the pattern that turns the robot clockwise (seen from above: negative yaw) the most. Its inverse has to
  //      turn it counter-clockwise about as much, it has to lead the next pattern clearly, and a straight-line fit of yaw on
  //      the four powers has to agree motor by motor. Anything weak or unclear is turned down with a sentence.
  //   5. Derive: forward F = (R_FL, −R_FR, R_BL, −R_BR), backward −F, left turn −R. On a mecanum, slide right is F times
  //      (+, −, −, +), the standard roller layout: assumed, never measured here.
  //   6. Validate: the turns again, then forward, backward and (mecanum) the slides, each of which should hardly turn it.
  //   7. The result: each motor's direction, a confidence, plain sentences and the motor data.
  //
  // What yaw cannot say: forward from backward, a slide from no motion at all, or which motor is on which wheel. The motors'
  // names give the wheels; whether the robot really drove toward its front is a person's answer (or the field camera's).
  // Yaw here is degrees counter-clockwise from above, as the IMU reads it with the facing Setup (or Electronics' left turn)
  // gives it. If that facing is upside down every motor comes out the wrong way round together, which is why the run asks.
  //
  // General chassis tuning (Calibrate → General chassis tuning, createRun with general: true) runs this method as its middle
  // and adds the phases ui/chassis-tune.js lists: the checks, front and back from a slide, the hub's facing, sample moves,
  // X and Y, turn tuning, and the health score and compensation. Its moves are all pulse and hold below.
  //
  // General chassis tuning sends a bounded A pulse and uses the hub's encoder samples. The existing simulated robot and
  // MotionModule use the M/X path, and IMU tuning runs the hub's existing U turn routine.

  const finite=Number.isFinite;
  const wrap=d=>((d+180)%360+360)%360-180;
  const SLOTS=[{key:'frontLeft',label:'Front left',side:1},{key:'frontRight',label:'Front right',side:-1},{key:'backLeft',label:'Back left',side:1},{key:'backRight',label:'Back right',side:-1}];
  const CHECKS=[
    {id:'imu-still',label:'IMU at rest',requires:[]},
    {id:'motor-encoder',label:'Motor and encoder response',requires:[]},
    // optIn: only in a run that asks for it (Calibrate's list ticks it on a Control Hub); a run with no list leaves it out.
    {id:'wheel-map',label:'Which motor is on each wheel',requires:['motor-encoder'],optIn:true},
    {id:'directions',label:'Drive directions and IMU orientation',requires:['motor-encoder']},
    {id:'sample-moves',label:'Forward, reverse, and sideways motion',requires:['directions']},
    {id:'encoder-speed',label:'Drive encoder speed and balance',requires:['directions']},
    {id:'turn',label:'Turn tuning',requires:['directions']}
  ];
  function normalizeChecks(requested=CHECKS.filter(c=>!c.optIn).map(c=>c.id),{allowEmpty=false,reused={}}={}){
    if(!Array.isArray(requested)||requested.some(id=>!CHECKS.some(c=>c.id===id)))return {checks:[],problem:'A selected chassis check is unavailable.'};
    const checks=CHECKS.filter(c=>requested.includes(c.id)).map(c=>c.id);
    if(!checks.length&&!allowEmpty)return {checks,problem:'Select at least one chassis check.'};
    const required=new Set(checks);
    for(const check of [...CHECKS].reverse())if(required.has(check.id))for(const id of check.requires)required.add(id);
    const missing=CHECKS.filter(c=>required.has(c.id)&&!checks.includes(c.id)&&!reused?.[c.id]);
    return {checks,missing,problem:missing.length?`Also required: ${missing.map(c=>c.label).join(', ')}.`:''};
  }
  // The checks that fit the robot's configuration (Setup → Configure), in order: none without the heading sensor every run reads
  // first (imu ''), none that count the drive wheels when a drive motor has no encoder (driveEncoders false), and none whose
  // need is gone. An unknown fact (undefined) keeps its checks.
  function applicableChecks({imu,driveEncoders}={}){
    if(imu==='')return [];
    const out=[];
    for(const c of CHECKS)if(!(driveEncoders===false&&['wheel-map','encoder-speed'].includes(c.id))&&c.requires.every(id=>out.includes(id)))out.push(c.id);
    return out;
  }

  const LIMITS={
    power:.25,        // the least each motor gets in the measured pulses
    climbFrom:.2,     // the first power of the climb, and the reference power every motor's current is read at
    ladder:[.2,.5,.7,.75,.8,.85,.9,.95,1], // Test only as high as needed; above 70 % advance five points at a time.
    climbStep:.1,     // the climb's step
    maxPower:1,     // the climb's limit: no power above this is ever sent
    leftTurnMax:.3,   // Mechanisms' automatic left turn (leftTurnRun) never above this
    encTicks:20,      // a motor's own encoder moved this far in a climb pulse: it turned
    pulseS:.3,        // a test pulse; above half power it is shorter (pulseFor)
    settleS:.45,      // still after each pulse before its yaw is read; twice this after a pulse at half power or more
    stillS:1.2,       // the still reading at the start
    tickMs:100,       // powers sent again this often (Torque Debug lets go after 300 ms)
    floorDeg:2,       // a pulse that turned it less than this says nothing, however quiet the IMU
    noiseK:6,         // ... or less than this many times the IMU's still noise
    noisyDeg:1,       // an IMU that wanders more than this at rest is too noisy to use
    lead:1.5,         // the clockwise pattern turns it at least this many times as much as the next one
    pairRatio:.5,     // its inverse turns it back at least half as much
    repeatRatio:.6,   // repeated turns agree within this (smaller over larger)
    driftFrac:.35,    // a straight move may turn it at most this share of a test turn
    wrongFrac:.8,     // ... up to this share it is a wheel that drags, where the turns already placed every motor (validate)
    rateCap:200,      // degrees a second: faster than this the robot is spinning away
    rateS:.25,        // ... over at least this long
    awayDeg:150,      // turned this far from the start: stop
    trimDeg:5,trimTries:4, // the heading brought back within this between pulses
    pulseTries:3, // a chassis pulse cut by Torque Debug's watchdog (a Wi-Fi hiccup) is sent at most this many times in all
    runS:180,         // the whole run (General chassis tuning: each phase, and from each answer a person gives)
    turnTop:.6,       // General chassis tuning's turn tuning on the simulated robot: the turn power it tunes at
    turnTolDeg:2,     // ... and how close a turn has to stop
    xyAbove:[.1,.25], // General chassis tuning's X and Y moves, at these powers over the least that turns the freest motor
    xyS:.5,           // ... each this long, or less (spaceIn), begun behind the middle so it runs through it
    jolt:150,         // degrees a second: a turn rate that changes by this much within joltS was a wall or a kick, not the wheels
    joltS:.05,        // (a real robot's own moves stayed under 70)
    holdTickMs:50,    // a closed-loop move (hold) sends new powers this often
    dragAmps:1.25,    // a wheel that needs more power to start also draws this many times the others' current: it drags
    capS:.3,          // a pulse runs at most its time plus this
    replyS:2,         // a pulse the hub times itself may answer this late over Wi-Fi: the hub stops the motor on time either way
    spaceIn:48,       // no single move is longer than from the middle of a block this wide
    spaceMarginIn:3   // ... to this far short of its edge, with the robot's own size taken off
  };

  // ---------------------------------------------------------------- patterns
  // The brief's 8 pairs: pattern A has front left +, and B is its inverse. Order FL, FR, BL, BR.
  const PAIRS=Array.from({length:8},(_,i)=>{const a=[1,i&4?-1:1,i&2?-1:1,i&1?-1:1];return [a,a.map(x=>-x)];});
  const PATTERNS=PAIRS.flat();
  // The fast way: each motor alone, forward then back.
  const SINGLES=[0,1,2,3].map(i=>{const a=[0,0,0,0];a[i]=1;return [a,a.map(x=>-x||0)];});
  const keyOf=p=>p.map(x=>x>0?'+':x<0?'-':'0').join('');
  const neg=p=>p.map(x=>-x||0);

  // ---------------------------------------------------------------- the still reading
  // samples [{t seconds, yaw degrees}] with the robot at rest -> {rate (deg/s drift), sd (deg, scatter about that line), n}
  function stillOf(samples){const s=(samples||[]).filter(x=>finite(x?.t)&&finite(x?.yaw));if(s.length<3)return {rate:0,sd:Infinity,n:s.length};
    const mt=s.reduce((a,x)=>a+x.t,0)/s.length,my=s.reduce((a,x)=>a+x.yaw,0)/s.length;let sxx=0,sxy=0;for(const x of s){sxx+=(x.t-mt)**2;sxy+=(x.t-mt)*(x.yaw-my);}
    const rate=sxx>0?sxy/sxx:0,sd=Math.sqrt(s.reduce((a,x)=>a+(x.yaw-my-rate*(x.t-mt))**2,0)/Math.max(1,s.length-2));return {rate,sd,n:s.length};}
  // readings [{at seconds by the robot's own clock, yaw degrees}] -> the most the turn rate changed (degrees a second) from one
  // stretch of LIMITS.joltS to the next. Only the robot's clock will do: over Wi-Fi the readings arrive in bursts. The newest
  // reading counts at once, against where the last rate would have taken it, because a stop is judged as it comes in.
  function joltOf(readings){const R=readings.filter(x=>finite(x.at)&&finite(x.yaw)),S=LIMITS.joltS;let a=null,last=NaN,most=0;
    for(const b of R){const dt=a?b.at-a.at:NaN;if(!(dt>=0&&dt<=.25)){a=b;last=NaN;continue;}
      if(dt<S-.001){if(b===R.at(-1)&&finite(last))most=Math.max(most,Math.abs(b.yaw-a.yaw-last*dt)/S);continue;}
      const r=(b.yaw-a.yaw)/dt;if(finite(last))most=Math.max(most,Math.abs(r-last)*S/dt);last=r;a=b;}
    return most;}
  // How long a measured pulse at most power `top` runs: LIMITS.pulseS, shorter above half power, never under 0.15 s.
  const pulseFor=top=>top>.5?Math.max(.15,LIMITS.pulseS*.5/top):LIMITS.pulseS;
  // How long to stay still after it: longer after half power or more.
  const settleFor=top=>top>=.5?LIMITS.settleS*2:LIMITS.settleS;
  // The climb's powers: LIMITS.climbFrom, up a step at a time, the last one LIMITS.maxPower.
  function climbLevels(){return [.2,.3,.4,.5,.6,...LIMITS.ladder.slice(2)];}
  const pct=p=>`${Math.round(p*100)}%`;
  // Every run here that tries powers, or makes a move again, goes by the one retry rule (ui/sim-chassis-teleop.js powerWalk).
  const walkPowers=(...a)=>(globalThis.DeckChassisTeleop||(typeof require==='function'?require('./sim-chassis-teleop.js'):null)).walkPowers(...a);
  const median=l=>{const s=l.filter(finite).sort((a,b)=>a-b),n=s.length;return n?n%2?s[(n-1)/2]:(s[n/2-1]+s[n/2])/2:NaN;};

  // The direction of the launch impulse, in the robot's frame. A quiet run or one bad sample proves no direction.
  // Times in the powered window are seconds since the motors started. Acceleration is in g, including any steady bias.
  function launchImpulse(rest,powered,duration,yaw){
    if(!finite(yaw)||Math.abs(yaw)>4||!finite(duration)||duration<=0||rest.length<4||powered.length<3)return null;
    const axes=['right','forward','up'];
    if(![...rest,...powered].every(s=>axes.every(k=>finite(s[k]))))return null;
    const bias=axes.map(k=>median(rest.map(s=>s[k])));
    const noise=Math.max(...rest.map(s=>Math.hypot(...axes.map((k,i)=>s[k]-bias[i]))));
    if(noise>.05)return null;
    const end=Math.min(duration,.18),launch=powered.filter(s=>s.elapsed>0&&s.elapsed<=end);
    if(launch.length<3||launch[0].elapsed>.055||launch.at(-1).elapsed<end*.65)return null;
    const impulse=[0,0],absolute=[0,0],support=[0,0];let previous=0,path=0,active=0;
    for(const s of launch){
      const dt=s.elapsed-previous;previous=s.elapsed;
      if(dt<=0||dt>.065||Math.abs(s.up-bias[2])>.15||s.rotating)return null;
      const length=Math.hypot(s.right-bias[0],s.forward-bias[1]);path+=length*dt;
      if(length>Math.max(.035,3*noise))active++;
      for(let i=0;i<2;i++){
        const a=s[axes[i]]-bias[i];
        if(Math.abs(a)>2)return null;
        impulse[i]+=a*dt;absolute[i]+=Math.abs(a)*dt;
        if(Math.abs(a)>Math.max(.035,3*noise))support[i]++;
      }
    }
    return {impulse,absolute,support,path,active,minImpulse:Math.max(.004,4*noise*previous)};
  }
  function launchDirection(rest,powered,duration,yaw){
    if(rest[0]?.gravity&&!steadyGravity(rest,powered))return null;
    const launch=launchImpulse(rest,powered,duration,yaw);if(!launch)return null;
    const {impulse,absolute,support,minImpulse}=launch;
    const i=Math.abs(impulse[1])>Math.abs(impulse[0])?1:0,signal=Math.abs(impulse[i]);
    if(signal<minImpulse||support[i]<2||signal<.85*absolute[i]||signal<2*absolute[1-i])return null;
    return i===1?(impulse[i]>0?'front':'back'):(impulse[i]>0?'right':'left');
  }
  function steadyGravity(rest,powered){
    const reference=rest[0]?.gravity;
    return reference?.length===3&&Math.abs(Math.hypot(...reference)-1)<.02&&
      [...rest,...powered].every(s=>s.gravity?.length===3&&Math.hypot(...s.gravity.map((a,i)=>a-reference[i]))<.03);
  }
  // Without a saved horizontal mounting, gravity still defines a right-handed plane in the hub.
  function launchVector(rest,powered,duration,yaw){
    const axis=rest[0]?.axis,index=['X','Y','Z'].indexOf(axis),g=rest[0]?.gravity;
    if(index<0||!g||Math.abs(g[index])<.97||!steadyGravity(rest,powered))return null;
    const sign=Math.sign(g[index]),x=(index+1)%3,y=(index+2)%3;
    if(![...rest,...powered].every(s=>s.axis===axis&&s.raw?.length===3&&s.raw.every(finite)))return null;
    const project=s=>({right:s.raw[x],forward:sign*s.raw[y],up:sign*s.raw[index],elapsed:s.elapsed,rotating:s.rotating});
    const launch=launchImpulse(rest.map(project),powered.map(project),duration,yaw);if(!launch)return null;
    const [dx,dy]=launch.impulse,length=Math.hypot(dx,dy);
    if(launch.active<2||length<launch.minImpulse||length<.96*launch.path)return null;
    return {x:dx/length,y:dy/length,frame:axis+(sign>0?'+':'-')};
  }
  function confirmedVector(out,back){
    const a=out?.accelVector,b=back?.accelVector;
    if(!a||!b||a.frame!==b.frame||a.x*b.x+a.y*b.y>-.97)return null;
    const x=a.x-b.x,y=a.y-b.y,length=Math.hypot(x,y);
    return {x:x/length,y:y/length,frame:a.frame};
  }
  // Once a person identifies one measured translation, a quarter turn in the level plane gives the other axis.
  function headingAnchor(vector,label){
    if(!vector)return null;
    const {x,y,frame}=vector;
    switch(label){
      case 'front':return {x,y,frame};
      case 'back':return {x:-x,y:-y,frame};
      case 'right':return {x:-y,y:x,frame};
      case 'left':return {x:y,y:-x,frame};
      default:return null;
    }
  }
  function anchoredDirection(anchor,vector){
    if(!anchor||!vector||vector.frame!==anchor.frame)return null;
    const forward=anchor.x*vector.x+anchor.y*vector.y,right=anchor.y*vector.x-anchor.x*vector.y;
    if(Math.abs(forward)>=.97)return forward>0?'front':'back';
    if(Math.abs(right)>=.97)return right>0?'right':'left';
    return null;
  }
  const inverseDirection={front:'back',back:'front',left:'right',right:'left'};
  function confirmedTranslation(out,back){
    const direction=out?.accelDirection;
    return direction&&inverseDirection[direction]===back?.accelDirection?direction:null;
  }
  function confirmedTurn(out,back,still){
    if(!out?.turnSign||out.turnSign!==back?.turnSign)return null;
    const a=out.dYaw*out.turnSign,b=back.dYaw*back.turnSign;
    const small=Math.min(Math.abs(a),Math.abs(b)),large=Math.max(Math.abs(a),Math.abs(b));
    if(!finite(small)||a*b>=0||small<2*threshold(still)||small<large*LIMITS.repeatRatio)return null;
    return a>0?'left':'right';
  }

  // ---------------------------------------------------------------- the motor data
  // Each drive motor from its climb, side by side, for the run's result (and a later chassis health step). list: [{name, label,
  // breakaway (the least power that moved it, NaN: not even at the limit), amps (A, at that power), ampsRef (A, at
  // LIMITS.climbFrom), by ('yaw'|'encoder'|'camera')}].
  // -> {motors: {name: {label, breakaway, ampsAtBreakaway, refPower, ampsAtRef, movedBy, vsOthers: {breakaway (its breakaway
  //    over the others' median), ampsAtRef (the same for the current)}, stiff}}, notes: [sentence]}
  // Stiff: it needed at least two climb steps more than the others' median. Nothing here is a setting; it is what was measured.
  function motorHealth(list){const motors={},notes=[];
    for(const m of list){const others=list.filter(x=>x!==m),bo=median(others.map(x=>x.breakaway)),ao=median(others.map(x=>x.ampsRef));
      const stiff=finite(m.breakaway)&&finite(bo)&&m.breakaway>=bo+2*LIMITS.climbStep-1e-9;
      motors[m.name]={label:m.label,setupWheel:m.setupWheel,breakaway:m.breakaway,...(finite(m.startPower)?{startPower:m.startPower}:{}),ampsAtBreakaway:finite(m.breakaway)&&finite(m.amps)?+m.amps.toFixed(3):NaN,refPower:LIMITS.climbFrom,ampsAtRef:finite(m.ampsRef)?+m.ampsRef.toFixed(3):NaN,movedBy:m.by||null,
        ...(m.current?{current:m.current,currentResult:m.current.result,testedPower:m.testedPower,encoderTicks:m.encoderTicks,rotation:m.rotation,...(m.port?{port:m.port}:{})}:{}),
        vsOthers:{breakaway:finite(m.breakaway)&&bo>0?+(m.breakaway/bo).toFixed(2):NaN,ampsAtRef:finite(m.ampsRef)&&ao>0?+(m.ampsRef/ao).toFixed(2):NaN},stiff};}
    // One climb step more than the others can be chance, so a wheel that drags needs the extra current to show it too.
    for(const m of list){const h=motors[m.name],{breakaway:b,ampsAtRef:a}=h.vsOthers;if(h.stiff||!(b>=1.5&&a>=LIMITS.dragAmps))continue;
      notes.push(`The ${m.label.toLowerCase()} wheel drags: it needs ${b.toFixed(1)} times the power of the others to start turning, and its motor draws ${a.toFixed(1)} times their current. With drive power off, turn it by hand next to another wheel, then check its bearings, axle, gears and screws for rubbing. Torque still tunes the robot and gives this motor more power, but the robot drives its best only once the wheel turns freely.`);}
    for(const m of list){const h=motors[m.name];if(!h.stiff)continue;const rest=list.filter(x=>x!==m&&finite(x.breakaway)).map(x=>x.breakaway),lo=Math.min(...rest),hi=Math.max(...rest);
      notes.push(`The ${m.label.toLowerCase()} wheel needs ${pct(m.breakaway)} to turn while the others turn at ${lo===hi?pct(lo):`${Math.round(lo*100)} to ${pct(hi)}`}. Check it for rubbing, a tight bevel gear or a bent shaft. Torque drives it harder to make up for it.`);}
    const high=list.filter(m=>m.breakaway>=.7&&!motors[m.name].stiff);
    if(high.length)notes.push(`High starting power was measured on ${high.map(m=>m.label.toLowerCase()+' ('+pct(m.breakaway)+')').join(', ')}. With drive power off, check for rubbing wheels, tight bearings or gears. Charge the battery or try a fresh one.`);
    return {motors,notes};}
  // The power each motor gets in the measured pulses, from its climb: at least LIMITS.power; a motor that needed the climb
  // gets a step more than the least that moved it, so it turns clearly; never above LIMITS.maxPower.
  function drivePowers(breakaways){const levels=climbLevels();
    return breakaways.map(b=>{
      if(finite(b)&&b<=LIMITS.climbFrom)return LIMITS.power;
      return levels.find(level=>level>b)||LIMITS.maxPower;
    });
  }
  // A command, an absolute current snapshot or an encoder turning passively cannot prove the named motor ran.
  function verifiedCurrent(reading){
    const valid=list=>Array.isArray(list)&&list.every(a=>finite(a)&&a>=0);
    if(reading?.result!=='on'||!valid(reading.idle)||!reading.idle.length||!valid(reading.during)||!finite(reading.amps))return false;
    const meter=globalThis.DeckMotorCheck||require('./motor-check.js');
    const measured=meter.current(reading);
    return measured.result==='on'&&Math.abs(measured.amps-reading.amps)<.001;
  }
  function motorCurrentOn(sample,name){return verifiedCurrent(sample?.current?.[name]);}
  function validReusableCheck(id,record,names,encoderRoles){
    if(!record||!Array.isArray(names)||names.length!==4||new Set(names).size!==4||
      names.some(n=>typeof n!=='string'||!n)||!['X','Y','Z'].includes(record.axis))return false;
    if(id==='motor-encoder'){
      if(Object.keys(record.motors||{}).length!==4||Object.keys(record.encoders||{}).length!==4)return false;
      const levels=[...climbLevels(),...LIMITS.ladder];
      return names.every(n=>{
        const m=record.motors[n],e=record.encoders[n],role=encoderRoles?.[n];
        return m?.movedBy==='encoder'&&levels.includes(m.breakaway)&&m.breakaway===m.testedPower&&
          m.currentResult==='on'&&verifiedCurrent(m.current)&&finite(m.ampsAtBreakaway)&&Math.abs(m.ampsAtBreakaway-m.current.amps)<.001&&
          e?.role==='drive'&&(!role||role==='unknown'||role==='drive')&&e.status==='observed'&&
          finite(m.encoderTicks)&&m.encoderTicks===m.rotation?.out?.[n]&&e.sign===Math.sign(m.encoderTicks)&&
          verifiedCurrent(m.rotation.returnCurrent)&&
          (globalThis.DeckChassisTune||require('./chassis-tune.js')).rotationVerified(n,m.rotation,names);
      });
    }
    if(id!=='directions'||![1,-1].includes(record.headingSign)||typeof record.imuFlipped!=='boolean'||!Array.isArray(record.names)||record.names.length!==4||
      !names.every(n=>record.names.includes(n))||!Array.isArray(record.signs)||record.signs.length!==4||!record.signs.every(v=>v===1||v===-1))return false;
    const t=record.turns,s=record.selection;
    return [t?.cw,t?.ccw].every(a=>Array.isArray(a)&&a.length===2&&a.every(v=>finite(v)&&Math.abs(v)<=2*LIMITS.awayDeg))&&
      finite(s?.margin)&&s.margin>=LIMITS.lead&&finite(s.pair)&&s.pair>0&&validate(t,null,s).ok;
  }
  // Rows measured at one power for every motor (rows without a power count as one).
  const powerKey=r=>JSON.stringify(r.power??null);
  const samePower=rows=>new Set(rows.map(powerKey)).size<=1;

  // The least yaw change that counts as a turn: above the floor and well above the IMU's noise.
  const threshold=still=>Math.max(LIMITS.floorDeg,LIMITS.noiseK*(finite(still?.sd)?still.sd:0));
  // Wheels that clearly turned (two or more encoders past encTicks in at least half the pulses) while no pulse moved the
  // heading past the threshold: the IMU's reading is at fault, not the battery or the floor.
  // An automatic wheel finder that neither the sensors nor Setup's names could settle.
  const WHEEL_UNSURE='The sensors could not tell which motor is on each wheel, and the motor names in Setup → Configure do not fit what they measured. Check that each drive motor in Setup → Configure is named for the wheel it turns and that the Control Hub is screwed down flat, then run Which motor is on each wheel again.';
  // Said where a miss ends the whole run rather than one check.
  const ENDS=' The checks after this one drive by what it finds, so Torque does not go on without it.';
  const IMU_STILL='The wheels turned in the test pulses, but the IMU’s heading did not change. Check the IMU’s name in Setup → Configure, and that the hub is screwed down flat.';
  const headingStill=(rows,still)=>rows.length>0&&Math.max(...rows.map(r=>Math.abs(r.dYaw)))<threshold(still)&&
    rows.filter(r=>(r.travel||[]).filter(t=>t>=LIMITS.encTicks).length>=2).length>=rows.length/2;
  // A pulse's yaw change, the drift over its time taken out.
  const corrected=(dYaw,seconds,still)=>dYaw-(finite(still?.rate)?still.rate:0)*seconds;

  // ---------------------------------------------------------------- the fit
  // yaw ≈ b + k1·P1 + k2·P2 + k3·P3 + k4·P4 by least squares over rows [{pattern, dYaw}] (16 patterns or 8 singles).
  // -> {k: [4], b} | null
  function fitK(rows){const X=rows.map(r=>[1,...r.pattern]),y=rows.map(r=>r.dYaw),n=5;if(rows.length<n)return null;
    const A=Array.from({length:n},(_,i)=>[...Array.from({length:n},(_,j)=>X.reduce((t,x)=>t+x[i]*x[j],0)),X.reduce((t,x,k)=>t+x[i]*y[k],0)]);
    for(let c=0;c<n;c++){let p=c;for(let r=c+1;r<n;r++)if(Math.abs(A[r][c])>Math.abs(A[p][c]))p=r;[A[c],A[p]]=[A[p],A[c]];if(Math.abs(A[c][c])<1e-9)return null;
      for(let r=0;r<n;r++){if(r===c)continue;const f=A[r][c]/A[c][c];for(let j=c;j<=n;j++)A[r][j]-=f*A[c][j];}}
    const s=A.map((r,i)=>r[n]/r[i]);return {b:s[0],k:s.slice(1)};}

  // ---------------------------------------------------------------- select
  // rows: [{pattern, dYaw (corrected)}], every pattern at least once; still: stillOf. method: 'full' (the 16) or 'fast' (singles).
  // -> {ok, R, k, margin, pair, text?}
  function select(rows,still,method='full'){const thr=threshold(still),fit=fitK(rows);
    if(!samePower(rows))return {ok:false,text:'The test pulses ran at different powers, so Torque cannot compare them.'};
    if(!fit)return {ok:false,text:'Not every pulse was measured, so Torque cannot tell which way the motors turn.'};
    const k=fit.k,top=Math.max(...k.map(Math.abs));
    // Each motor has to turn the robot by itself in the fit, or its direction is a guess.
    const per=method==='fast'?thr/2:thr/4,weak=SLOTS.filter((s,i)=>Math.abs(k[i])<Math.max(per,.15*top));
    if(method==='fast'){
      if(weak.length)return {ok:false,k,text:`${weak.map(s=>`The ${s.label.toLowerCase()} motor`).join(' and ')} hardly turned the robot by ${weak.length>1?'themselves':'itself'}. A wheel alone may not move it on this floor: use the full test.`};
      const R=k.map(x=>x>0?-1:1);return {ok:true,R,k,margin:NaN,pair:NaN,thr};}
    const by=new Map();for(const r of rows){const key=keyOf(r.pattern);if(!by.has(key))by.set(key,{pattern:r.pattern,list:[]});by.get(key).list.push(r.dYaw);}
    const mean=l=>l.reduce((a,b)=>a+b,0)/l.length;
    const ranked=[...by.values()].map(g=>({...g,mean:mean(g.list)})).sort((a,b)=>a.mean-b.mean),best=ranked[0],next=ranked[1];
    if(!best||-best.mean<thr)return {ok:false,k,text:`No pattern turned the robot more than ${(-(best?.mean||0)).toFixed(1)}° clockwise, and Torque needs ${thr.toFixed(1)}°. Check that the robot is on the floor, its battery is charged, and every motor gets power.`};
    const inv=by.get(keyOf(neg(best.pattern))),invMean=inv?mean(inv.list):NaN;
    if(!(invMean>=LIMITS.pairRatio*-best.mean))return {ok:false,k,text:`The clockwise pattern turned the robot ${(-best.mean).toFixed(1)}°, but its inverse turned it ${finite(invMean)?`${invMean.toFixed(1)}°`:'nothing'} the other way. They should match, so Torque cannot trust it. A wheel may be slipping or stuck.`};
    // The lead is judged against what the motors' shares (the fit) say it should be: with four equal motors the next pattern
    // turns it half as much (a lead of 2, needing LIMITS.lead), but a weak or stiff motor narrows that, so the lead needed
    // narrows with it. margin is the lead on the equal-motors scale either way.
    const ks=k.map(Math.abs),sum=ks.reduce((a,b)=>a+b,0),expected=sum/Math.max(1e-9,sum-2*Math.min(...ks)),raw=next.mean<0?-best.mean/-next.mean:Infinity;
    const margin=finite(raw)?1+(raw-1)/Math.max(.25,Math.min(1,expected-1)):Infinity;
    if(margin<LIMITS.lead)return {ok:false,k,text:`Two patterns turned the robot clockwise almost as much (${(-best.mean).toFixed(1)}° and ${(-next.mean).toFixed(1)}°), so Torque cannot tell which is right. Check that every wheel touches the floor and turns freely.`};
    for(const g of [best,inv])if(g.list.length>1){const m=g.list.map(Math.abs);if(g.list.some(x=>Math.sign(x)!==Math.sign(g.mean))||Math.min(...m)/Math.max(...m)<LIMITS.repeatRatio)return {ok:false,k,text:'The same pattern turned the robot by different amounts each time, so Torque cannot trust it.'};}
    if(weak.length)return {ok:false,k,text:`${weak.map(s=>`The ${s.label.toLowerCase()} motor`).join(' and ')} hardly ${weak.length>1?'add':'adds'} to the turn. ${weak.length>1?'They':'It'} may be unplugged, or ${weak.length>1?'their wheels':'its wheel'} off the floor.`};
    const R=best.pattern.slice();
    if(R.some((x,i)=>x!==(k[i]>0?-1:1)))return {ok:false,k,text:'The strongest clockwise pattern and the fit over all the pulses disagree about a motor, so Torque cannot trust either.'};
    // Without the patterns that turn it half as much, the lead they would have had by the fit stands in, so a weak motor makes it no surer
    // than all 16 would. Never under LIMITS.lead: the pattern was accepted, and a saved record under it is not used again.
    const lead=1+(expected-1)/Math.max(.25,Math.min(1,expected-1));
    return {ok:true,R,k,margin:by.size<PATTERNS.length?Math.max(LIMITS.lead,Math.min(lead,margin)):margin,pair:invMean/-best.mean,thr};}

  // ---------------------------------------------------------------- derive
  // R: the clockwise pattern. kind: 'mecanum' or 'tank'.
  // -> {cw, ccw, forward, reverse, right?, left? (mecanum slides, assumed from the layout), signs: [4] (1: positive power rolls
  //    that wheel forward, -1: it runs reversed)}
  function derive(R,kind='mecanum'){const F=[R[0],-R[1],R[2],-R[3]],out={cw:R.slice(),ccw:neg(R),forward:F,reverse:neg(F),signs:F.slice()};
    if(kind==='mecanum'){out.right=F.map((f,i)=>f*[1,-1,-1,1][i]);out.left=neg(out.right);}
    return out;}
  // Every motor the other way round: what to use when the robot drove backward on "forward" (the IMU's facing is upside down).
  function flipped(d){const o={};for(const [k,v] of Object.entries(d))o[k]=neg(v);return o;}

  // ---------------------------------------------------------------- validate
  // v: {cw: [dYaw], ccw: [dYaw], straight: [{id, label, dYaw}]} (corrected), still, select's result.
  // -> {ok, confidence (0..1), level ('high'|'medium'|'low'), reasons: [sentence], problems: [sentence]}
  function validate(v,still,sel){const thr=threshold(still),reasons=[],problems=[];
    const cw=v.cw||[],ccw=v.ccw||[],mags=[...cw.map(x=>-x),...ccw];
    if(!cw.length||!ccw.length)problems.push('The turns were not repeated, so nothing is checked.');
    if(cw.some(x=>x>-thr))problems.push('A repeated clockwise turn did not turn the robot clockwise.');
    if(ccw.some(x=>x<thr))problems.push('A repeated counter-clockwise turn did not turn the robot counter-clockwise.');
    const turnRatio=mags.length&&Math.max(...mags)>0?Math.min(...mags)/Math.max(...mags):0;
    if(!problems.length){if(turnRatio<LIMITS.repeatRatio)problems.push('The repeated turns were very different sizes, so a wheel may be slipping.');else reasons.push('The clockwise and counter-clockwise turns repeated, about the same size each way.');}
    const turn=mags.length?mags.reduce((a,b)=>a+b,0)/mags.length:0,most=Math.max(thr,LIMITS.driftFrac*turn),wrong=Math.max(thr,LIMITS.wrongFrac*turn);
    const expected={forward:'front',reverse:'back',left:'left',right:'right'},words={front:'forward',back:'backward',left:'left',right:'right'};
    let veered=false;
    for(const s of v.straight||[]){if(!finite(s.dYaw))continue;const deg=Math.abs(s.dYaw);if(deg<=most)continue;veered=true;
      const said=`${s.label} turned the robot ${deg.toFixed(1)}° ${s.dYaw>0?'counter-clockwise':'clockwise'}`;
      // The turns already measured which side every motor is on, so a forward or backward move that turns the robot less than a
      // test turn does is a wheel that drags or slips, as is a slide the accelerometer saw go the right way: stiff is not broken,
      // and General chassis tuning tunes around it. More, or a slide nothing measured, can be a motor on another wheel.
      const drags=deg<=wrong&&(s.id==='forward'||s.id==='reverse'||!!s.measuredDirection&&s.measuredDirection===expected[s.id]);
      if(drags)reasons.push(`${said}, so a wheel drags or slips. Drive wheel balance evens it out.`);
      else problems.push(`${said}. A motor may be on another wheel than Setup → Configure says, or a wheel is slipping.`);}
    const mismatch=v.straight?.find(s=>expected[s.id]&&words[s.measuredDirection]&&s.measuredDirection!==expected[s.id]);
    if(mismatch)problems.push(`The accelerometer measured ${words[mismatch.measuredDirection]} movement during “${mismatch.label}”. Check the hub mounting and wheel connections, then rerun the direction test.`);
    if(v.straight?.length&&!veered)reasons.push(`${v.straight.map(s=>s.label).join(', ').replace(/, ([^,]*)$/,' and $1')} hardly turned it, as straight moves should.`);
    const lead=finite(sel?.margin)?Math.min(1,(Math.min(sel.margin,4)-1)/2):.6,pair=finite(sel?.pair)?Math.min(1,sel.pair):.8;
    const confidence=problems.length?0:+Math.max(0,Math.min(1,.35*lead+.25*pair+.4*turnRatio)).toFixed(2);
    return {ok:!problems.length&&confidence>=.5,confidence,level:confidence>=.8?'high':confidence>=.5?'medium':'low',reasons,problems:problems.length||confidence>=.5?problems:['The results were too close to call, so Torque changed nothing.']};}

  // ---------------------------------------------------------------- reading the IMU
  // The robot's yaw, counter-clockwise positive as far as Torque knows (degrees, added up so it never wraps), from Torque
  // Debug's live readings. kind 'hub': up {axis 'X'|'Y'|'Z', sign} is the hub axis pointing up and which way (Electronics'
  // left turn, else Setup's facing). Integrate fused orientation around the hub's own axis: Euler yaw is world-relative
  // and carries the opposite sign from body Z on an upside-down hub. kind 'pinpoint': its heading h.
  // -> read(values, tSeconds) -> yaw | null
  function yawReader(kind,name,up={axis:'Z',sign:1}){const sign=up?.sign===-1?-1:1;let total=0,last=null,lastT=null,lastQ=null,lostAt=null;
    const rateKey=up?.axis==='X'?'wx':up?.axis==='Y'?'wy':null,key=kind==='pinpoint'?'h':'yaw',CT=globalThis.DeckChassisTune||(typeof require==='function'?require('./chassis-tune.js'):null);
    return (values,t)=>{const v=values||{};
      if(kind!=='pinpoint'){
        // No orientation in this reading: the last heading stands for LIMITS.capS, then there is none, so a dead IMU still stops a run.
        if(CT?.noOrientation(v,name)){lostAt??=t;return lastQ&&t-lostAt<=LIMITS.capS?total:null;}
        lostAt=null;
        const q=CT?.quatIn(v,name);
        if(q){if(lastQ)total+=sign*CT.turnBetween(lastQ,q)[rateKey==='wx'?0:rateKey==='wy'?1:2];lastQ=q;last=null;lastT=null;return total;}
        lastQ=null;
        if(rateKey){const r=v[`i:${name}:${rateKey}`];if(!finite(r)){lastT=null;return null;}if(lastT!==null&&finite(t)&&t>lastT)total+=sign*r*(t-lastT);lastT=t;return total;}
      }
      const y=v[`i:${name}:${key}`];if(!finite(y))return null;if(last!==null)total+=sign*wrap(y-last);last=y;return total;};}

  // ---------------------------------------------------------------- the motor current check
  // The four drive motors drawing current before anything else moves: host.motorsOn(names), which the app gives as
  // DeckMotorCheck.create({debug}).motorsOn with presence: true (ui/motor-check.js: 5 % for about 0.3 s a motor, current only). Its answer is
  // [{name, result: 'on'|'off'|'unknown', stopped?}] (or {ok, off: [names], text}). A fresh breakaway test checks
  // low-current ports again. A run reusing earlier motor results stops on a newly silent port.
  // -> Promise<{ok, text?, skipped?}>
  async function motorsOn(names,labels,host,still){const fn=host?.motorsOn;if(typeof fn!=='function')return {ok:true,skipped:true};
    let r;try{r=await fn(names,still);}catch(e){return {ok:false,text:`Torque could not check the motors’ current (${e?.message||e}), so nothing moved.`};}
    if(Array.isArray(r)){const stopped=r.find(x=>x?.stopped);
      if(stopped)return {ok:false,text:stopped.why?`Stopped: ${stopped.name||'motor check'}. ${stopped.why}`:'Stopped.'};
      const off=names.filter(n=>r.some(x=>x?.name===n&&x.result==='off'));
      const unknown=names.filter(n=>!r.some(x=>x?.name===n&&['on','off'].includes(x.result)));
      if(unknown.length&&!off.length)return {ok:false,unknown,text:`Torque could not verify motor current on ${unknown.join(', ')}. Check that Setup → Connect shows the robot connected.`};
      r={ok:!off.length,off};}
    if(r&&r.ok===false){const off=(r.off||[]).map(n=>labels?.[n]?`The ${labels[n].toLowerCase()} motor`:`The motor named ${n}`);
      return {ok:false,off:r.off||[],text:r.text||(off.length?`${off.join(' and ')} ${off.length>1?'draw':'draws'} no current: check ${off.length>1?'their cables and ports':'its cable and port'}.`:'A drive motor draws no current: check its cable and port.')};}
    return {ok:true};}

  // ---------------------------------------------------------------- the run
  // o: {link: {send(line), running(), values()}, clock: {now() s, wait(ms)}, names: [FL, FR, BL, BR motor names],
  //     yaw: read(values, t) (yawReader), kind ('mecanum'|'tank'), method ('full'|'fast'), askFront (true: ask the person
  //     whether forward went toward the front), away() -> bool, say(text), ask(question) -> Promise<'yes'|'no'|'stop'>,
  //     motorsOn(names) (optional), host}
  // -> {go() -> Promise<result>, stop(), state()}
  // The result carries motors and notes (motorHealth) whenever the climb ran, failed runs too, and drive ({name: power}).
  function createRun(o){const {link,clock}=o,names=o.names.slice(0,4),kind=o.kind||'mecanum',log=[];
    let armed=false,stopPressed=false,stopReason='',trace=[],yawNow=null,start=null,startT=0,t0=null,phase='',yawFn=o.yaw,turning=null;
    let frameAt=null,lastFrameTime=null,imuAt=null,cutMotor=null,uncut=false,hubPulse=null,pulseId=Math.floor(Math.random()*1e8);
    const now=()=>clock.now(),say=t=>{phase=t;o.say?.(t);};
    const end=text=>Object.assign(Error(text),{end:true});
    // A pulse at most `top` power runs no longer than it takes the robot, flat out at Setup's motor speed and wheel size
    // (o.robot; slower under its own weight), to cover reachIn. Each move is undone by one the other way, and the long ones
    // run through the middle (motion).
    const R=o.robot||{},fullInPerS=(R.driveRpm||312)*Math.PI*(R.wheelDiameterMm||104)/25.4/60,
      reachIn=Math.max(4,(LIMITS.spaceIn-Math.max(R.length||18,R.width||18))/2-LIMITS.spaceMarginIn),
      onTiles=(seconds,top)=>top>0?Math.min(seconds,Math.max(.02,reachIn/(fullInPerS*top))):seconds;
    // A power for each motor: a pattern times one power, or times each motor's own.
    const powersOf=(pattern,power)=>names.map((n,i)=>(pattern[i]||0)*(Array.isArray(power)?power[i]:power));

    // ---- the only two functions that send to the robot
    // Each motor's power (pattern × power, clamped to LIMITS.maxPower), only while a pulse's stop checks are armed (checked
    // before every line, so a Stop part way through sends nothing more).
    function checkPower(top){
      if(!finite(o.pulseMax)||top<=o.pulseMax+1e-9)return;
      const limit=pct(o.pulseMax);
      if(o.imuKind==='module')throw end(`Stopped: the controller bench test allows up to ${limit}. Update the controller to a version that can switch programs, then reconnect and run this check again.`);
      throw end(`Stopped: this Torque Debug supports chassis pulses up to ${limit}. Torque puts the current Torque Debug on the robot by itself; run this check again once its readings come.`);
    }
    function sendPowers(pattern,power){if(!armed||stopPressed)return false;const p=powersOf(pattern,power);
      checkPower(Math.max(...p.map(Math.abs)));names.forEach((n,i)=>armed&&!stopPressed&&link.send(`M\t${n}\t${Math.max(-LIMITS.maxPower,Math.min(LIMITS.maxPower,p[i])).toFixed(3)}`));return true;}
    // Everything stops (Torque Debug's X).
    let poweredRun=!o.general;
    function sendStop(){armed=false;if(poweredRun)link.send('X');}
    // stop(): a person pressed Stop (canceled). stop(reason): the page ended the run for that reason, a failure the team can rerun.
    function stop(reason){if(reason&&!stopPressed)stopReason=String(reason);stopPressed=true;sendStop();turning?.stop?.();}
    const canceled=()=>stopPressed&&!stopReason;

    const sensorPrefix=`i:${o.imuName}:`;
    const HUB_DOWN='A robot Hub is unresponsive. Wait for the Robot Controller to report that the Hub is responding again.';
    const NO_HEADING='The IMU stopped giving fresh readings. Wait for live readings before trying again.';
    let hubUnresponsive=false,frameSeq=0;
    let recentAcceleration=[],launchSamples=null,launchStarted=0,launchDuration=0;
    function frame(f,v){
      if(finite(f?.t)){
        if(f.t===lastFrameTime)return;
        // A frame a little older than the last came late: skip it. Time far back is a new Torque Debug session: turn tuning
        // carries on by itself after a drop (tuneOnHub), every other check stops.
        if(lastFrameTime!==null&&f.t<lastFrameTime){if(lastFrameTime-f.t<1000)return;if(!turning)stop('Torque Debug restarted on the robot. Run the check again.');}
        lastFrameTime=f.t;
      }
      // A cut as a pulse ended can be heard only after its X, for a frame or two. One that was there from the start is not this run's.
      const cut=names.find(n=>v?.[`m:${n}:cut`]);if(armed||uncut)cutMotor=cut||cutMotor;uncut=!cut;
      frameSeq++;hubUnresponsive=f?.hubUnresponsive===true;
      if(hubUnresponsive&&armed)stop(HUB_DOWN);
      frameAt=now();const age=v?.[sensorPrefix+'age'];
      imuAt=finite(age)?frameAt-age/1000:frameAt;
      if(f?.cp?.id===pulseId)hubPulse=f.cp;
      if(!o.acceleration)return;
      const a=o.acceleration(v,axisNow);
      if(!finite(a?.t))return;
      const last=recentAcceleration.at(-1);
      if(last&&a.t<=last.t)return;
      const gyro=['wx','wy','wz'].map(k=>v?.[sensorPrefix+k]);
      const sample={...a,axis:axisNow,at:frameAt,rotating:gyro.every(finite)&&Math.hypot(...gyro)>30};
      recentAcceleration.push(sample);
      while(recentAcceleration.length>64||frameAt-recentAcceleration[0].at>.35)recentAcceleration.shift();
      if(!launchSamples)return;
      let elapsed=frameAt-launchStarted;
      if(o.boundedPulse){
        // Use the hub's clock and the pulse ID. A late packet can arrive after a different motor command.
        if(f?.cp?.id!==pulseId||f.cp.done||!finite(f.cp.startTime))return;
        elapsed=a.t-f.cp.startTime;
      }
      if(elapsed>0&&elapsed<=launchDuration)launchSamples.push({...sample,elapsed});
    }
    function restingAcceleration(t){
      const rest=recentAcceleration.filter(s=>s.axis===axisNow&&t-s.at<=.20);
      return rest.length>=4&&t-rest.at(-1).at<=.06&&rest.at(-1).t-rest[0].t>=.08&&
        rest.every((s,i)=>!s.rotating&&(!i||s.t-rest[i-1].t<=.065))?rest:[];
    }
    function absoluteTurnSign(rest){
      const gravity=rest.map(s=>s.axisGravity);
      const stable=gravity.length&&gravity.every(finite)&&Math.max(...gravity)-Math.min(...gravity)<.06;
      const g=stable?median(gravity):0;
      const sign=Math.abs(Math.abs(g)-1)<.09?Math.sign(g)*(o.headingSignFor?.(axisNow)||1):null;
      if(o.verifiedLeftAxis===axisNow)return sign===-1?null:1;
      return sign;
    }
    // The simulated robot has no link: its readings are always its latest, however slowly a busy page steps it.
    function look(slack=LIMITS.capS){const t=now(),v=link.values?.()||{},fresh=!o.listen||o.sim||imuAt!==null&&t-imuAt<=slack;
      const y=fresh?yawFn(v,t):null;yawNow=finite(y)?y:null;
      if(yawNow!==null){o.watch?.(v,t);trace.push({t,at:v[sensorPrefix+'attitudeTime'],yaw:y});if(trace.length>400)trace.shift();}return yawNow;}
    // The robot's turn rate over at least the last quarter second (a reading repeated, then a jump, would read fast over less).
    // By the robot's own clock when it gives one: after a Wi-Fi stall, half a second of turning arrives at once.
    function rate(){const b=trace.at(-1);if(!b)return 0;const ago=x=>finite(b.at)&&finite(x.at)?b.at-x.at:b.t-x.t,a=trace.findLast(x=>ago(x)>=LIMITS.rateS);return a?(b.yaw-a.yaw)/ago(a):0;}
    // The jolt since `t` and the moment before it, to compare with.
    const joltSince=t=>joltOf(trace.filter(x=>x.t>=t-.2));
    const SPUN=`Stopped: the robot turned faster than ${LIMITS.rateCap}° a second, far more than a test pulse should. Return it to the starting mark and check the wheel directions.`;
    function cutReason(name){
      const port=o.portOf?.(name);
      return `Stopped: the hub cut power to ${name}${port?' ('+port+')':''} at its current limit. Switch off drive power and turn the wheel by hand to feel for binding.`;
    }
    // With no motor powered (before a pulse, while the robot settles after one, after an answer), over Wi-Fi a reading can
    // come a few tenths of a second late, and saving a check holds the page a moment: wait for a
    // fresh reading, and a fresh IMU reading, at most LIMITS.replyS, before anything judges or moves.
    async function freshReadings(){const until=now()+LIMITS.replyS;
      while(!o.sim&&frameAt!==null&&(now()-frameAt>LIMITS.capS||look()===null)&&now()<until&&!stopPressed&&link.running())await clock.wait(20);}
    const QUIET='Stopped: live readings from Torque Debug stopped. Check that Setup → Connect shows the robot connected, then run this check again.';
    // Every stop, the first that fires: -> sentence | null
    function why(pulseStart,seconds,slack=LIMITS.capS){
      if(stopPressed)return stopReason||'Stopped.';
      if(cutMotor)return cutReason(cutMotor);
      if(o.away?.())return 'Stopped: Torque was hidden or Calibrate was left. Keep Calibrate visible and run the check again.';
      if(!link.running())return 'Stopped: the link to Torque Debug dropped. Check that Setup → Connect shows the robot connected, then run this check again.';
      // A gap in readings while a motor is powered stops at once; with none powered only a long one does (the hub's watchdog
      // keeps the robot stopped whatever the page hears).
      if(!o.sim&&frameAt!==null&&now()-frameAt>(armed?slack:Math.max(slack,LIMITS.replyS)))return QUIET;
      if(now()-t0>LIMITS.runS)return 'Stopped: the run took too long.';
      if(!o.sim&&finite(pulseStart)&&now()-pulseStart>seconds+slack)return 'Stopped: a pulse ran past its time. Check that Torque Debug readings update steadily before trying again.';
      // An IMU reading is a little older than the frame it came in, so when every reading stops under power it runs out first.
      if(armed&&yawNow===null&&!o.sim&&frameAt!==null&&now()-frameAt>slack/2)return QUIET;
      if(hubUnresponsive)return HUB_DOWN;
      if(yawNow===null)return NO_HEADING;
      if(Math.abs(rate())>LIMITS.rateCap)return SPUN;
      if(start!==null&&Math.abs(yawNow-start)>LIMITS.awayDeg)return 'Stopped: the robot turned too far from where it started. Return it to the starting mark and check the wheel directions before retrying.';
      return null;}
    // Wait with every output off. A previously cached yaw or a duplicate packet cannot clear
    // a timeout. All non-heading stops, including a quiet link, still end the run.
    async function waitForHeading(){
      sendStop();say('Turn tuning paused. Waiting for fresh heading readings with the motors stopped.');
      const until=now()+LIMITS.replyS;
      let seq=frameSeq,stamp=link.values?.()?.[sensorPrefix+'attitudeTime'],good=0;
      while(now()<until){
        await clock.wait(20);
        look();const problem=why(null,0);
        if(stopPressed||problem&&problem!==NO_HEADING&&problem!==HUB_DOWN)throw end(problem);
        if(problem){good=0;continue;}
        if(seq===frameSeq&&!o.sim&&o.listen)continue;
        seq=frameSeq;
        const at=link.values?.()?.[sensorPrefix+'attitudeTime'];
        if(finite(at)&&at===stamp)continue;
        stamp=at;
        if(++good>=2)return true;
      }
      return false;
    }
    const encoderRole=n=>o.noEncoders?'none':o.encoderRoles?.[n]||'unknown';
    const encOf=v=>names.map(n=>v[`m:${n}:pos`]);
    const driveTicks=positions=>positions.map((p,i)=>['pod','none'].includes(encoderRole(names[i]))?NaN:p);
    // How far each drive motor's own encoder turned in a pulse (NaN for a pod or no encoder).
    const travelOf=r=>{const a=driveTicks(r.e0),b=driveTicks(r.e1);return a.map((x,i)=>Math.abs(b[i]-x));};
    // Whether a climb pulse clearly moved its motor: yaw past the threshold, or a powered motor's own encoder past LIMITS.encTicks.
    function movedBy(pattern,y0,e0,e1=encOf(link.values?.()||{})){
      if(pattern.some((x,i)=>x&&!['pod','none'].includes(encoderRole(names[i]))&&finite(e0[i])&&finite(e1[i])&&Math.abs(e1[i]-e0[i])>=LIMITS.encTicks))return 'encoder';
      return finite(yawNow)&&finite(y0)&&Math.abs(yawNow-y0)>=threshold(still)?'yaw':null;}
    // One pulse: the pattern every tick for `seconds`, every check before each send, then everything off and still (longer
    // after half power or more). power: one for all, or [4]. climb: end the pulse as soon as the motor has clearly moved.
    // -> {dYaw (drift taken out), seconds (to the end of the still), ran (powered), amps: {name: A, the middle reading while
    //    powered}, moved ('yaw'|'encoder'|null, climb pulses)}
    // A climb pulse runs its whole LIMITS.pulseS at any power: it ends as soon as the motor has clearly moved instead.
    // trace: keep every motor's encoder each tick, for X and Y ([{t, pos}] in the result).
    async function pulse(...args){for(let tries=1;;tries++){const at=now();
      // Kicked so hard that it spins faster than a test pulse ever should: the motors are off, and once it stands still the
      // same pulse runs again. For the short pulses only: a straight move is brought back first (straightPulse, motion). A robot its own wheels spin up gets there gradually, and that still ends the run.
      try{return await pulseOnce(...args);}catch(e){const kick=joltSince(at);if(e.message!==SPUN||tries>2||!(kick>LIMITS.jolt))throw e;
        log.push({kicked:Math.round(kick)});await calm();}}}
    // After a stop for turning too fast: the reading that stopped it can still be the latest one, so the heading starts again after it.
    async function calm(){await clock.wait(LIMITS.rateS*1000);trace=[];await settle(LIMITS.settleS*2);}
    async function pulseOnce(pattern,seconds,power,{climb=false,trace:keep=false,line:hold,retryDisconnect=true}={}){await freshReadings();const y0=look();if(y0===null)throw end(why(null,0)||'The IMU gives no reading.');
      let s0=now();const first=s0,initial=link.values?.()||{},tr=[],commanded=powersOf(pattern,power);
      let e0=encOf(initial),e1,stopped=null,moved=null,cutRan=0;
      const top=Math.max(...commanded.map(Math.abs)),amps=names.map(()=>[]),idle=[],current={};
      const single=commanded.filter(p=>p!==0).length===1?commanded.findIndex(p=>p!==0):-1;
      const prefix='m:'+names[single]+':',validAmp=a=>finite(a)&&a>=0;
      const lastRead=names.map(n=>o.boundedPulse?null:initial['m:'+n+':currentRead']);
      if(!o.boundedPulse&&single>=0&&finite(lastRead[single])&&initial[prefix+'power']===0&&validAmp(initial[prefix+'amps']))idle.push(initial[prefix+'amps']);
      function readPowered(){
        const v=link.values?.()||{};
        names.forEach((n,i)=>{
          if(!commanded[i])return;
          const key='m:'+n+':',stamp=v[key+'currentRead'],p=v[key+'power'],a=v[key+'amps'];
          if(!finite(stamp)||!finite(p)||Math.abs(p-commanded[i])>.00051)return;
          const previous=lastRead[i];lastRead[i]=stamp;
          // The first matching frame can still contain a cached value from before this command.
          if(finite(previous)&&stamp>previous&&validAmp(a))amps[i].push(a);
        });
      }
      checkPower(top);
      if(o.general)seconds=onTiles(seconds,top);
      let rest=restingAcceleration(s0);
      launchStarted=s0;launchDuration=seconds;launchSamples=rest.length?[]:null;
      armed=true;
      if(o.boundedPulse){
        try{
          const bad=why(s0,seconds);if(bad)throw end(bad);
          const powerOf=powersOf(pattern,power).map(p=>Math.max(-LIMITS.maxPower,Math.min(LIMITS.maxPower,p)).toFixed(3));
          const target=`${o.imuKind==='pinpoint'?'pin':'imu'}:${o.imuName}`;
          if([target,...names].some(n=>/[\t\r\n]/.test(n)))throw end('Check the motor and heading sensor names in Setup → Configure.');
          for(let tries=1;;tries++){
            hubPulse=null;
            const steering=hold?['line',hold.axis,hold.sign,hold.error,hold.goal,...hold.scales]:[];
            const line=['A',++pulseId,Math.round(seconds*1000),target,...names.flatMap((n,i)=>[n,powerOf[i]]),...steering].join('\t');
            if(await link.send(line)===false)throw end('Stopped: Torque Debug did not receive the pulse.');
            while(!hubPulse?.done){look(LIMITS.replyS);const w=why(s0,seconds,LIMITS.replyS);if(w)throw end(w);
              if(single<0&&hubPulse)readPowered();
              await clock.wait(20);}
            if(!hubPulse.problem)break;
            const cut=names[hubPulse.cutIndex]||cutMotor;
            // A Wi-Fi hiccup longer than Torque Debug's watchdog cuts a pulse with nothing wrong on the robot: send it again,
            // up to PULSE_TRIES in all, while the link is up and nothing else says stop. On the tiles the time the cut pulse
            // already drove comes off this pulse's allowance, so the tries together never drive past the clear area. A motor
            // cut by its current limit, a Stop or a lost link is never retried.
            const used=now()-s0,left=o.general?seconds-used:seconds;
            if(retryDisconnect&&!cut&&hubPulse.problem==='Torque Debug disconnected.'&&tries<LIMITS.pulseTries&&!stopPressed&&link.running?.()&&left>=.02){
              sendStop();await clock.wait(250);await freshReadings();
              look();const w=why(null,0);if(w)throw end(w);armed=true;
              // How long the cut pulse drove (the hub's last sample, else the time it took), so the return pulse brings it all back.
              const last=hubPulse.samples?.at?.(-1)?.[0];cutRan+=finite(last)&&last>=0?Math.min(last,used):used;
              seconds=left;s0=now();e0=encOf(link.values?.()||{});
              rest=restingAcceleration(s0);launchStarted=s0;launchDuration=seconds;launchSamples=rest.length?[]:null;
              log.push({retried:keyOf(pattern),cutTries:tries});
              continue;
            }
            throw end(cut?cutReason(cut):`Stopped: ${hubPulse.problem}`);
          }
          if(!Array.isArray(hubPulse.samples)||hubPulse.samples.length<2)throw end('Stopped: no samples came back from the chassis pulse.');
          if(hold){
            const report=hubPulse.line,duration=hubPulse.samples.at(-1)?.[0];
            if(![report?.distance,report?.turn,report?.correction,duration].every(finite)||typeof report.reached!=='boolean'||
              duration<=0||duration>seconds+LIMITS.capS||report.correction<0||report.correction>.251)
              throw end('Stopped: the Hub did not confirm the straight-line correction.');
          }
          const positions=row=>names.map((_,i)=>finite(row?.[i+1])?row[i+1]:NaN);
          e0=positions(hubPulse.samples[0]);e1=positions(hubPulse.samples.at(-1));
          const c=hubPulse.current;
          if(single>=0&&c?.index===single){
            if(validAmp(c.idle))idle.push(c.idle);
            if(Array.isArray(c.during))amps[single]=c.during.filter(validAmp);
          }
          if(keep)tr.push(...hubPulse.samples.map(([t,...pos])=>({t,pos})));
        }finally{sendStop();}
      }else{
      // Sent every tick, the last wait cut to what is left, so a pulse lasts its time and no longer. A traced pulse ticks as
      // often as a hold, so even the short moves the tiles allow keep enough encoder readings for X and Y.
      const tickMs=keep?LIMITS.holdTickMs:LIMITS.tickMs,ticks=Math.max(1,Math.ceil(seconds*1000/tickMs-1e-6));
      try{for(let k=0;k<ticks;k++){look();stopped=why(s0,seconds);if(stopped)break;if(keep)tr.push({t:now(),pos:encOf(link.values?.()||{})});
          if(climb&&k>0){
            moved=movedBy(pattern,y0,e0);
            if(moved==='encoder'||moved==='yaw'&&!pattern.some((x,i)=>x&&encoderRole(names[i])==='drive'))break;
          }
          if(!sendPowers(pattern,power)){stopped=stopReason||'Stopped.';break;}
          const ms=Math.min(tickMs,seconds*1000-k*tickMs);
          if(single>=0&&ms>=40){await clock.wait(20);readPowered();await clock.wait(ms-20);}
          else await clock.wait(ms);
          readPowered();}
        e1=encOf(link.values?.()||{});}
      finally{sendStop();}
      }
      const powered=launchSamples||[];launchSamples=null;
      if(stopped)throw end(stopped);
      const ran=hold?hubPulse.samples.at(-1)[0]:o.boundedPulse?seconds+cutRan:now()-s0;
      await settle(settleFor(top));const y1=look(),took=now()-first;if(y1===null)throw end('The IMU stopped giving readings.');
      if(climb)moved=movedBy(pattern,y0,e0,e1)||moved;
      if(single>=0){
        const during=amps[single],checker=globalThis.DeckMotorCheck||(typeof require==='function'&&require('./motor-check.js'));
        const measured=idle.length?checker.current({idle,during}):{result:'unknown',amps:median(during),why:'No idle current reading came back for this motor. Check the Torque Debug version and rerun the test.'};
        current[names[single]]={...measured,idle,during,idleAmps:median(idle),samples:during.length};
      }
      const r={jolt:joltSince(first),dYaw:corrected(y1-y0,took,o.still||still),seconds:took,ran,moved,e0,e1,...(keep?{trace:tr}:{}),current,amps:Object.fromEntries(names.map((n,i)=>[n,median(amps[i])]))};
      if(hold)r.line={...hubPulse.line};
      r.accelDirection=launchDirection(rest,powered,ran,r.dYaw);r.accelVector=launchVector(rest,powered,ran,r.dYaw);
      r.hasAccelMount=rest.length>0&&rest.every(s=>finite(s.forward)&&finite(s.right)&&finite(s.up));
      r.turnSign=absoluteTurnSign(rest);
      log.push({pattern:keyOf(pattern),power:Array.isArray(power)?power.map(x=>+x.toFixed(2)):power,dYaw:+r.dYaw.toFixed(2),...(climb?{moved}:{})});return r;}
    async function settle(s=LIMITS.settleS){const until=now()+s;do{await freshReadings();look();const w=why(null,0);if(w)throw end(w);if(now()>=until)break;await clock.wait(50);}while(true);}
    let still=null,paused=0;
    // Never turn the wheels to undo a change seen while waiting with the motors off.
    // Over a long wait the short initial drift estimate can be several degrees out.
    // Recheck at rest before continuing. If drift cannot explain the change, stop.
    async function waited(y,at){
      if(y===null||yawNow===null)throw end('The IMU gives no reading.');
      if(Math.abs(yawNow-y)>LIMITS.trimDeg){
        say('Keep the robot still while Torque checks the heading again.');
        const rest=await readStill(3);
        look();const problem=why(null,0)||o.tune.imuProblem(rest,{noisyDeg:LIMITS.noisyDeg});if(problem)throw end(problem);
        if(Math.abs(yawNow-y-rest.rate*(now()-at))>LIMITS.trimDeg)
          throw end('Stopped: the heading changed while Torque waited. Return the robot to its starting mark and run the check again.');
      }
      paused+=yawNow-y;startT+=now()-at;
    }
    // Back to the start heading: short pulses of whichever measured pattern turns the other way, at the power it was measured
    // at, sized by how much it turned. turners: [{pattern, dYaw, power, ran}] seen so far.
    async function trim(turners){for(let i=0;i<LIMITS.trimTries;i++){const y=look();if(y===null)throw end('The IMU gives no reading.');const off=y-start-paused-(still?.rate||0)*(now()-startT);if(Math.abs(off)<=LIMITS.trimDeg)return;
        const pick=turners.filter(t=>Math.sign(t.dYaw)===-Math.sign(off)&&Math.abs(t.dYaw)>=threshold(still)).sort((a,b)=>Math.abs(b.dYaw)-Math.abs(a.dYaw))[0];if(!pick)return;
        const full=pick.ran||LIMITS.pulseS;await pulse(pick.pattern,Math.max(.08,Math.min(full,full*Math.abs(off)/Math.abs(pick.dYaw))),pick.power);}}
    // Each motor alone, climbing until it clearly moves, then the same pulse the other way to bring it back.
    // -> [{name, label, breakaway, amps, ampsRef, by}] (breakaway NaN: it never moved, even at LIMITS.maxPower)
    async function climbAll(){const out=[],turners=[];
      for(let i=0;i<4;i++){const name=names[i],label=SLOTS[i].label,pat=[0,0,0,0];pat[i]=1;const m={name,label,breakaway:NaN,amps:NaN,ampsRef:NaN,by:null};out.push(m);
        // A motor that did not turn at the top power gets it once more before it is called dead: one bad reading is no answer.
        const walk=await walkPowers(climbLevels(),async(p,again)=>{
          say(`Finding the least power that turns ${o.portOf?.(name)?`${name} (${o.portOf(name)})`:name}: ${pct(p)}${again&&','+again}.`);
          let r=await pulse(pat,LIMITS.pulseS,p,{climb:true});
          // A bump can turn the robot, or this wheel, as the motor should have: the same power once more.
          if(r.jolt>LIMITS.jolt){log.push({bumped:Math.round(r.jolt)});r=await pulse(pat,LIMITS.pulseS,p,{climb:true});}
          if(p===LIMITS.climbFrom)m.ampsRef=r.amps[name];
          if(!r.moved)return p===LIMITS.maxPower?false:null;
          m.breakaway=p;m.amps=r.amps[name];m.by=r.moved;m.e0=r.e0;m.e1=r.e1;turners.push({pattern:pat,dYaw:r.dYaw,power:p,ran:r.ran});
          const b=await pulse(neg(pat),r.ran,p);turners.push({pattern:neg(pat),dYaw:b.dYaw,power:p,ran:b.ran});return true;},{enough:0});
        if(walk.kept<0)Object.assign(m,{breakaway:NaN,by:null});
        await trim(turners);}
      return out;}

    async function go(){t0=now();const labels=Object.fromEntries(names.map((n,i)=>[n,SLOTS[i].label]));let health=null;
      try{
        // Every drive motor draws current before anything moves.
        say('Checking that every drive motor is on.');const on=await (o.motorsOn?o.motorsOn(names):motorsOn(names,labels,o.host));
        if(!on.ok&&!on.off?.length)return {ok:false,text:`${on.text} Nothing was changed.`,log};
        // The check pulses each motor: still again before the IMU is read at rest.
        if(!on.skipped)await clock.wait(LIMITS.settleS*2000);
        // 1. still
        say('Reading the IMU with the robot still.');const samples=[];const until=now()+LIMITS.stillS;
        while(now()<until){const y=look();if(y!==null)samples.push({t:now(),yaw:y});const w=why(null,0);if(w&&!/IMU/.test(w))throw end(w);await clock.wait(50);}
        if(samples.length<5)return {ok:false,text:'The IMU gives no reading. Check its name in Setup → Configure. Nothing was changed.',log};
        still=stillOf(samples);start=look();startT=now();if(still.sd>LIMITS.noisyDeg)return {ok:false,text:`The IMU wanders ${still.sd.toFixed(1)}° with the robot still. Check that the hub is screwed down and nothing touches the robot. Nothing was changed.`,log};
        // 2. climb: the least power that turns each motor. Only a motor that never turns stops the run.
        const climbed=await climbAll();health=motorHealth(climbed);
        const dead=climbed.filter(m=>!finite(m.breakaway));
        if(dead.length)return {ok:false,text:`${dead.map(m=>`The ${m.label.toLowerCase()} motor did not turn even at ${pct(LIMITS.maxPower)}.`).join(' ')} ${dead.length>1?'Check their power cables, and that nothing jams the wheels.':'Check its power cable, and that nothing jams the wheel.'} Nothing was changed.`,log,...health};
        const P=drivePowers(climbed.map(m=>m.breakaway)),T=pulseFor(Math.max(...P)),drive=Object.fromEntries(names.map((n,i)=>[n,P[i]]));
        // 3. measure, every pattern at the same powers P
        const method=o.method==='fast'?'fast':'full',pairs=method==='fast'?SINGLES:PAIRS,rows=[];let n=0;
        for(const [a,b] of pairs){for(const p of [a,b]){n++;say(`Test pulse ${n} of ${pairs.length*2}.`);const r=await pulse(p,T,P);rows.push({pattern:p,dYaw:r.dYaw,power:P,ran:r.ran,travel:travelOf(r)});}await trim(rows);}
        // 4. select, 5. derive
        const sel=select(rows,still,method);if(!sel.ok)return {ok:false,text:`${headingStill(rows,still)?IMU_STILL:sel.text} Nothing was changed.`,log,rows,still,drive,...health};
        let d=derive(sel.R,kind),flip=false,front=null;
        // 6. validate: the turns twice each way, then the straight moves, at the same powers.
        const cw=[],ccw=[],straight=[],enc={},turn=async p=>{const r=await pulse(p,T,P);return {pattern:p,dYaw:r.dYaw,power:P,ran:r.ran};};
        for(let i=0;i<2;i++){say('Turning clockwise to check.');const a=await turn(d.cw);cw.push(a.dYaw);say('Turning counter-clockwise to check.');const b=await turn(d.ccw);ccw.push(b.dYaw);await trim([a,b]);}
        const turners=[{pattern:d.cw,dYaw:cw[0],power:P,ran:T},{pattern:d.ccw,dYaw:ccw[0],power:P,ran:T}];
        const drive1=async(id,label,pattern)=>{say(`${label}.`);const e0=link.values?.()||{},r=await pulse(pattern,T,P),e1=link.values?.()||{};straight.push({id,label,dYaw:r.dYaw});
          if(id==='forward')names.forEach(nm=>{const k=`m:${nm}:pos`;if(finite(e0[k])&&finite(e1[k]))enc[nm]=e1[k]-e0[k];});return r;};
        await drive1('forward','Drive forward',d.forward);
        if(o.askFront){const a=await o.ask?.('Did the robot just drive toward its front?');
          if(a==='stop'||a===undefined)throw end('Stopped.');
          if(a==='no'){// The IMU's facing is the other way up from what Torque took: every motor flips together.
            flip=true;d=flipped(d);straight.length=0;await drive1('forward','Drive forward',d.forward);
            const b=await o.ask?.('Did it drive toward its front this time?');if(b!=='yes')throw end(b==='no'?'The robot did not drive toward its front either way. Check that the motors’ names in Setup → Configure are on the right wheels.':'Stopped.');}
          front=true;}
        await drive1('reverse','Drive backward',d.reverse);
        if(kind==='mecanum'){await drive1('right','Slide right',d.right);await drive1('left','Slide left',d.left);}
        await trim(turners);
        const val=validate({cw:flip?ccw.map(x=>-x):cw,ccw:flip?cw.map(x=>-x):ccw,straight},still,sel);
        say('');
        return {ok:val.ok,text:val.ok?'':`${val.problems.join(' ')} Nothing was changed.`,method,R:d.cw,F:d.forward,signs:Object.fromEntries(names.map((nm,i)=>[nm,d.signs[i]])),
          imuFlipped:flip,front,confidence:val.confidence,level:val.level,reasons:val.reasons,problems:val.problems,still,rows,enc,select:sel,log,drive,...health,
          slidesAssumed:kind==='mecanum'};
      }catch(e){sendStop();if(e?.end)return {ok:false,stopped:canceled(),text:`${e.message} Nothing was changed.`,log,...(health||{})};throw e;}
      finally{sendStop();}}

    // ---------------------------------------------------------------- General chassis tuning
    // o.general: true, with o.tune (DeckChassisTune), o.teleop (DeckChassisTeleop: compOf, compensate, turnStep, turnState),
    // o.turnGains (DeckChassisCal.turnGains), o.phase(id) as each phase starts, o.choose(question, [[answer, label]]) ->
    // Promise<answer | 'stop'>, o.yawFor(axis) -> a yaw reader on that hub axis, o.axisSums() -> {X, Y, Z} (DeckChassisTune.axisWatch,
    // fed by o.watch), o.hub({axis, flipped}) -> {text} (Hub placement, in words), o.tuneTurn() -> Promise<turnResultOf's shape>
    // (a real robot: IMU tuning's U job; none: the simulated robot, tuned here by turnTwin), o.inPerTick (inches a drive encoder
    // tick, for X and Y), o.imuName, o.carry (a continued Run All: {results: {check: status}, still, straight, turn, wheelMap}),
    // o.balance (the saved settings' {motor name: share of its power}, for a turn tuned without X and Y).
    // A closed-loop move: each tick fn() gives every motor's power ([4], or null when it is done), sent through sendPowers
    // with every stop checked first, for at most `seconds`. Everything stops after it, whatever happened.
    async function hold(fn,seconds){const s0=now();let stopped=null;armed=true;
      try{while(now()-s0<seconds){look();stopped=why(s0,seconds);if(stopped)break;const p=fn();if(!p)break;if(!sendPowers([1,1,1,1],p)){stopped=stopReason||'Stopped.';break;}await clock.wait(LIMITS.holdTickMs);}}
      finally{sendStop();}
      if(stopped)throw end(stopped);}
    // The IMU at rest for LIMITS.stillS: its drift and noise (stillOf), read through the yaw reader in use.
    async function readStill(seconds=LIMITS.stillS){const samples=[],until=now()+seconds;
      while(now()<until){const y=look();if(y!==null)samples.push({t:now(),yaw:y});const w=why(null,0);if(w&&!/IMU/.test(w))throw end(w);await clock.wait(50);}
      return stillOf(samples);}
    // The hub axis the robot turns about, once the turns say which (DeckChassisTune.pickAxis): the yaw is read on it from
    // then on, its drift read again at rest. Its sign is Setup's on Setup's own axis, else taken as positive until the front
    // question says.
    let axisNow=o.upAxis||'Z';
    async function useAxis(){if(!o.axisSums||!o.yawFor||!o.tune)return;const p=o.tune.pickAxis(o.axisSums());if(!p.clear||p.axis===axisNow)return;
      axisNow=p.axis;yawFn=o.yawFor(p.axis);trace=[];yawNow=null;say('Reading the IMU with the robot still.');still=await readStill();start=look();startT=now();paused=0;log.push({axis:p.axis});}
    // Every motor's power for a move, each times its pattern sign, with General chassis tuning's compensation so far.
    const compPowers=(pattern,power,comp)=>{const raw=pattern.map(x=>x*power),c=o.teleop?.compOf?.(comp,names.map(name=>({name})));return c?o.teleop.compensate(raw,c):raw;};
    // The turn, tuned on the simulated robot by the law the robot's code turns by (DeckChassisTeleop.turnStep): a spin at
    // LIMITS.turnTop to measure how fast it turns and how far it rolls on, the numbers from that (DeckChassisCal.turnGains),
    // then a quarter turn to the left and back by them. least: the least power that turns the freest motor (the climb's);
    // compensation adds what each stiffer one needs on top. -> turnResultOf's shape.
    async function turnTwin(d,comp,sign,least){const T=o.teleop,tol=LIMITS.turnTolDeg,top=Math.max(LIMITS.turnTop,drivePowers([least])[0]),h=()=>sign*(yawNow??0),left=u=>compPowers(d.ccw,u,comp);
      say(`Spinning the robot to the left at ${Math.round(top*100)}% to see how fast it turns.`);const h0=(look(),h());
      await hold(()=>h()-h0<80?left(top):null,1.5);const r=sign*rate(),hc=h();
      const until=now()+1.5;while(now()<until){look();if(Math.abs(rate())<5)break;const w=why(null,0);if(w)throw end(w);await clock.wait(50);}
      const g=o.turnGains({top,rate:r,coast:h()-hc,least:[least,least]});
      if(g.problem)return {mode:'standard',least:NaN,tolerance:tol,repeats:1,rounds:[],best:null,problem:g.problem};
      g.least=+Math.max(g.least,least).toFixed(3);
      const k={top,least:g.least,slowFrom:g.slowFrom,brake:g.brake,done:tol,lag:.02};let worst=0;const t1=now();
      for(const target of [h0+90,h0]){say(target===h0?'Turning back by the tuned numbers.':'Turning a quarter turn to the left by the tuned numbers.');
        const s=T.turnState();let there=null;
        await hold(()=>{const x=h(),u=T.turnStep(s,target,x,now(),k);if(s.there){there??=now();if(now()-there>.4)return null;}else there=null;return left(u);},8);
        await settle();worst=Math.max(worst,Math.abs(target-h()));}
      const round={power:top,rate:g.rate,coast:g.coast,slowFrom:g.slowFrom,brake:g.brake,worst:+worst.toFixed(2),seconds:+(now()-t1).toFixed(1),ok:worst<=tol*1.5};
      return {mode:'standard',least:g.least,tolerance:tol,repeats:1,rounds:[round],best:round.ok?round:null,problem:round.ok?'':`It stopped ${worst.toFixed(1)}° off.`};}
    // Forward and a slide to the right at each of LIMITS.xyAbove over `least` (the least power that turned the freest motor, so
    // a stiff chassis moves at all; never over LIMITS.maxPower), each brought back by the same move the other way: how
    // fast each goes and how quickly it gets there, from the drive encoders. A speed that does not come through is a miss
    // (walkPowers). -> {forward: [{power, speed, accel}] (the powers that landed), strafe, speeds (each motor in Drive forward at the
    // highest power kept), issue (where a move missed a power, '' when neither did; the advice is added by whoever shows it)}
    // A lower power that misses twice does not end the walk: the higher one is still measured (misses), and the miss is named.
    // A stop for turning too fast is a miss when the settled heading shows the robot did not turn that far (a real spin that fast
    // has turned rateCap × rateS by the time it is seen): the robot comes back by the time it drove. Every other stop ends the run.
    async function straightPulse(sent,seconds,keep){const from=look(),at=now();
      try{return await pulseOnce([1,1,1,1],seconds,sent,keep?{trace:true}:{});}
      catch(e){if(e.message!==SPUN||from===null)throw e;const ran=Math.min(seconds,now()-at),kick=joltSince(at);
        await calm();if(kick>LIMITS.jolt){log.push({kicked:Math.round(kick)});return {ran,jolt:kick,falseSpin:true};}
        const y=look(),turned=Math.abs(y-from);if(y===null||turned>=LIMITS.rateCap*LIMITS.rateS)throw e;
        log.push({falseSpin:+turned.toFixed(1),ran:+ran.toFixed(2)});return {ran,falseSpin:true};}}
    // Each measured move begins half its length behind the middle, so it runs through it and needs half the room, and every way
    // back is sized by what the wheels counted, so no leftover adds up. A move that something stopped or bumped is a miss.
    async function motion(d,comp,least,turners){const powers=[...new Set(LIMITS.xyAbove.map(x=>+Math.min(LIMITS.maxPower,(finite(least)?least:LIMITS.climbFrom)+x).toFixed(2)))],out={forward:[],strafe:[],speeds:null,issue:''},per=o.inPerTick>0?o.inPerTick:NaN,inch=x=>finite(per)&&finite(x)?+(x*per).toFixed(1):NaN;
      const counts=()=>encOf(link.values?.()||{}),home=counts(),axes=[];
      for(const [id,label,pat] of [['forward','Drive forward',d.forward],['strafe','Slide right',d.right]]){if(!pat)continue;const rows=[],samples=[];
        // way: which way each wheel counts in this move; pace: ticks for each second at full power, both from the last measured one.
        let way=null,pace=NaN,hit=false;const along=c=>way.reduce((sum,w,i)=>sum+(c[i]-home[i])*w,0)/way.length;
        // A move that is not measured; turned by a kick, the robot is turned back.
        const drive=async(sent,seconds)=>{const g=await straightPulse(sent,seconds);if(g.jolt>LIMITS.jolt)await trim(turners);};
        const goTo=async(target,power,near)=>{for(let i=0;i<2&&pace>0;i++){const left=target-along(counts());if(!(Math.abs(left)>near))return;
          await drive(compPowers(pat,power,comp).map(x=>x*Math.sign(left)),Math.min(LIMITS.xyS,Math.max(.06,Math.abs(left)/(pace*power))));}};
        const walk=await walkPowers(powers,async(power,again,back)=>{const i=powers.indexOf(power),long=()=>pace*power*onTiles(LIMITS.xyS,power);
          say(back(label)||`${label} at ${pct(power)} to measure its speed${again&&','+again}.`);const sent=compPowers(pat,power,comp);
          if(way)await goTo(-long()/2,power,long()*.15);else await drive(sent.map(x=>-x),onTiles(LIMITS.xyS,power)/2);
          const c0=counts(),r=await straightPulse(sent,LIMITS.xyS,true),gone=counts().map((c,j)=>c-c0[j]),m=o.tune.motionOf(r.trace,pat);
          if(gone.every(finite)&&r.ran>=.02){const mean=gone.reduce((sum,x)=>sum+Math.abs(x),0)/gone.length;if(mean>=LIMITS.encTicks){way=gone.map(Math.sign);pace=mean/(power*r.ran);}}
          hit=r.jolt>LIMITS.jolt||!!o.tune.ranInto?.(r.trace);if(hit)log.push({bumped:Math.round(r.jolt),move:id,power});
          // Turned by it, the robot is turned back first, so the way back runs along the way it came.
          if(hit)await trim(turners);
          if(!finite(m.speed)||hit)return false;
          rows[i]={power,speed:inch(m.speed),accel:inch(m.accel),ticks:Math.round(m.speed)};samples[i]={sent,each:m.each};return true;},{misses:powers.length,keepVerified:true});
        await goTo(0,powers[0],pace*powers[0]*LIMITS.xyS*.1);
        out[id]=rows.filter((_,i)=>walk.good[i]);
        axes.push(samples.filter((_,i)=>walk.good[i]));
        if(id==='forward'&&walk.kept>=0)out.speeds=Object.fromEntries(names.map((n,i)=>[n,samples[walk.kept].each[i]]));
        const under=powers.findIndex((_,i)=>i<walk.kept&&!walk.good[i]);
        const missed=walk.issue>=0?walk.words(label):under>=0?`${label} missed at ${pct(powers[under])} twice, so Torque kept ${pct(powers[walk.kept])}.`:'';
        if(missed)out.issue=[out.issue,missed,hit?'The robot ran into something or was bumped, so give it more room.':''].filter(Boolean).join(' ');}
      if(!out.issue){
        out.weak=o.tune.wheelResponse(names,axes);
        if(!out.weak)out.speeds=o.tune.variableSpeeds(names,axes)||out.speeds;
      }
      return out;}

    const motionOut=mot=>({forward:mot.forward,strafe:mot.strafe,unit:finite(o.inPerTick)&&o.inPerTick>0?'in':'ticks',source:o.sim?'simulation':'wheel-encoder-estimate',...(mot.weak?{weak:mot.weak}:{}),...(mot.issue?{issue:mot.issue}:{})});
    async function general(checks,checkResults,reused,progress){const CT=o.tune,phases=[];
      // A continued Run All (o.carry): what a check measured before the drop stands in, only for a check this run does not make.
      const kept=(check,key)=>checks.includes(check)?null:o.carry?.[key]||null;
      let health=null,still0=kept('imu-still','still'),wheelMap=null;
      const enter=id=>{phases.push(id);t0=now();o.phase?.(id);};
      let activeCheck='imu-still',probing=null;
      const begin=id=>{activeCheck=id;checkResults[id]='running';};
      const finish=async(status='completed',detail={},onward=status!=='failed'&&status!=='stopped')=>{
        checkResults[activeCheck]=status;
        if(!o.onCheckComplete)return;
        const since=now();
        try{const saved=await o.onCheckComplete(activeCheck,{status,evidence:evidence(),encoderRoles:Object.fromEntries(names.map(n=>[n,encoderRole(n)])),...(still0?{still:still0}:{}),...(health||{}),...(wheelMap?{wheelMap}:{}),...detail});
          if(saved===false)throw Error('Free up disk space or choose a writable robot file.');}
        catch(error){throw end(`Stopped: Torque could not save this check. ${error?.message||'Check the robot file and try saving again.'}`);}
        if(onward){
          t0+=now()-since;await freshReadings();look();const problem=why(null,0);if(problem)throw end(problem);
        }
      };
      const evidence=()=>({heading:{axis:axisNow,still:still0},encoders:{...encoderEvidence}});
      const fail=async(text,faults=[],extra={})=>{
        if(probing&&!/^Stopped/.test(text))o.clearReusableCheck?.(probing);
        await finish(canceled()?'stopped':'failed',{text,faults,...extra});
        return {ok:false,stopped:canceled(),text:`${text} Chassis settings were kept.`,faults,phases,log,evidence:evidence(),...(health||{}),...(wheelMap?{wheelMap}:{}),...extra};
      };
      const measuredFault=(text,faults=[],extra={})=>fail(text,faults,{...(activeCheck==='wheel-map'?{retryPhase:'corners'}:activeCheck==='directions'?{retryPhase:'hub'}:{}),...extra,recoverable:true});
      const limited=()=>{enter('results');say('');return {ok:true,general:true,phases,log,evidence:evidence(),...(health||{}),...(wheelMap?{wheelMap,names:names.slice(),roles:Object.fromEntries(SLOTS.map((s,i)=>[s.key,names[i]]))}:{})};};
      // A question for the person, from the run's buttons: what they saw. Stop, or leaving the page, ends the run.
      const asked=async(q,choices)=>{const y=yawNow,at=now(),a=choices?await o.choose?.(q,choices):await o.ask?.(q);t0=now();await freshReadings();look();const w=why(null,0);if(w)throw end(w);if(a==='stop'||a===undefined)throw end('Stopped.');await waited(y,at);return a;};
      const watchMove=async kind=>{
        if(!o.beforeObservation)return;const y=yawNow,at=now();
        if(!await o.beforeObservation(kind))throw end(why(null,0)||(canceled()?'Stopped.':'Stopped before the robot moved, because Torque did not get your OK. Run it again when you are ready.'));
        t0=now();await freshReadings();look();const problem=why(null,0);if(problem)throw end(problem);await waited(y,at);
      };
      // A motor as the screen names it while it moves: its configuration name and port, never a wheel Setup may have wrong.
      const label=i=>SLOTS[i].label,motor=n=>{const port=o.portOf?.(n);return port?`${n} (${port})`:n;},motorFault=(name,fault,check)=>({part:name,kind:'motor',fault,check});
      const enc={},turners=[],encoderEvidence={};
      // ---- 1. Checks
      const reportStill=checks.includes('imu-still'),measureMotors=checks.includes('motor-encoder'),measureDirections=checks.includes('directions');
      const motorRecord=reused['motor-encoder'],directionRecord=reused.directions;
      begin(checks[0]);
      const savedAxis=directionRecord?.axis||motorRecord?.axis;
      if(savedAxis&&savedAxis!==axisNow){if(!o.yawFor)return fail('The recorded heading axis is unavailable.');axisNow=savedAxis;yawFn=o.yawFor(axisNow);}
      if(reportStill)enter('checks');else if(measureMotors)enter('wheels');
      say(reportStill?'Keep the robot still while Torque reads the IMU.':'Checking for a steady heading before the wheels move.');still=await readStill();
      if(reportStill)still0=still;
      const ip=CT.imuProblem(still,{noisyDeg:LIMITS.noisyDeg});if(ip)return fail(ip,[{part:o.imuName||'imu',kind:'sensor',fault:ip,check:'Check that the hub is screwed down flat and that the IMU is in the robot’s configuration.'}]);
      if(reportStill){progress.evidence=evidence();await finish();}
      if(!poweredRun)return limited();
      begin(checks.find(id=>id!=='imu-still'));if(reportStill&&measureMotors)enter('wheels');
      // The Hub records current and encoder travel together during each timed pulse.
      // Avoid a second, browser-timed motor pulse over Wi-Fi for that same check.
      const combined=measureMotors&&o.boundedPulse&&o.pulseCurrentSupported===true;
      say(combined?'Checking motor current and encoder travel together.':'Checking that every drive motor is on.');
      if(o.boundedPulse&&o.pulseCurrentSupported===false){
        o.clearReusableCheck?.('motor-encoder');
        return fail('The Torque Debug on the robot cannot measure current during each motor pulse. Torque puts the current one on by itself; run Motor and encoder response again once its readings come.');
      }
      const cut=names.find(n=>link.values?.()?.[`m:${n}:cut`]);
      if(cut){
        o.clearReusableCheck?.('motor-encoder');
        return fail(`Stopped: the hub cut power to ${cut}. Switch off drive power and turn the wheel by hand to feel for binding.`);
      }
      const stillChecking=()=>!stopPressed&&!o.away?.()&&link.running();
      if(!stillChecking())return fail('Motor check stopped.');
      if(combined&&names.some(n=>Math.abs(link.values?.()?.['m:'+n+':power'])>.01))return fail('A drive motor is already running. Stop it before checking the chassis.');
      const on=combined?{ok:true,skipped:true}:await (o.motorsOn?o.motorsOn(names,stillChecking):motorsOn(names,Object.fromEntries(names.map((n,i)=>[n,label(i)])),o.host,stillChecking));
      if(!on.ok&&(!measureMotors||!(on.off?.length||on.unknown?.length))){
        if(on.off?.length)o.clearReusableCheck?.('motor-encoder');
        return fail(on.text,(on.off||[]).map(n=>motorFault(n,'It draws no current.','Check its power cable and that it is in the port Setup → Configure says.')));
      }
      if(!on.skipped)await settle(LIMITS.settleS*2);
      start=look();startT=now();
      let climbed;const ladderNotes=[];
      if(measureMotors){
        probing='motor-encoder';
        const motorFaults=[];
        const encoderNames=names.filter(n=>!['pod','none'].includes(encoderRole(n)));
        climbed=[];
        for(const [i,name] of names.entries()){
          const pat=[0,0,0,0],role=encoderRole(name),port=o.portOf?.(name);
          const wheel=label(i),which=`The ${wheel.toLowerCase()} motor (${[name,port].filter(Boolean).join(', ')})`;
          const imuOnlyMotor=o.noEncoders&&o.imuKind==='module';
          const m={name,label:wheel,setupWheel:SLOTS[i].key,port,breakaway:NaN,amps:NaN,ampsRef:NaN,by:null};
          pat[i]=1;climbed.push(m);o.onWheel?.(name,'testing');
          const deltas=r=>Object.fromEntries(encoderNames.map(n=>{const j=names.indexOf(n);return [n,finite(r.e0[j])&&finite(r.e1[j])?r.e1[j]-r.e0[j]:null];}));
          const diagnostic=(reason,fix)=>({text:reason+' '+fix,fault:motorFault(name,reason,fix)});
          const missingReading=(ticks,f)=>{
            const missing=encoderNames.filter(n=>!finite(ticks[n]));
            if(!missing.length)return null;
            const other=f.seen==='unknown'&&f.other?` The encoder for ${f.other} moved.`:'';
            return diagnostic(`${which} could not verify travel because these drive encoder readings were unavailable: ${missing.join(', ')}.${other}`,
              'Check the encoder cables and their ports in Setup → Configure.');
          };
          const read=async power=>{
            const r=await pulse(pat,LIMITS.pulseS,power,{climb:true});
            const f=CT.encoderFinding(names,i,driveTicks(r.e0),driveTicks(r.e1));
            const current=r.current?.[name]||{result:'unknown',why:'The robot sent no current readings for this motor.'};
            const encoderTicks=finite(r.e0[i])&&finite(r.e1[i])?r.e1[i]-r.e0[i]:null;
            const on=motorCurrentOn(r,name);
            // A missing or shared encoder can leave an IMU-only observation for later heading checks.
            // Only the MotionModule lacks a current sensor. Neither observation completes the electrical check.
            const yawOnly=role!=='drive'&&r.moved==='yaw'&&(on||imuOnlyMotor);
            const by=on&&f.seen==='own'?'encoder':yawOnly&&!['other','ambiguous'].includes(f.seen)?'yaw':null;
            return {r,f,by,on,current,encoderTicks,testedPower:power,rotation:{out:deltas(r),seconds:r.ran}};
          };
          const remember=attempt=>{
            const {current,encoderTicks,testedPower,by,f}=attempt;
            Object.assign(m,{current,encoderTicks,testedPower,by,rotation:attempt.rotation,breakaway:by?testedPower:NaN,amps:current.amps});
            enc[name]=f;
            encoderEvidence[name]=by==='encoder'?{role:'drive',status:'observed',sign:Math.sign(encoderTicks)}:
              {role,status:role==='none'||role==='pod'?'unconfirmed':'unavailable'};
          };
          const returnPulse=async({r,testedPower,rotation})=>{
            turners.push({pattern:pat,dYaw:r.dYaw,power:testedPower,ran:r.ran});
            const reverse=neg(pat),back=await pulse(reverse,r.ran,testedPower);
            turners.push({pattern:reverse,dYaw:back.dYaw,power:testedPower,ran:back.ran});
            Object.assign(rotation,{back:deltas(back),returnSeconds:back.ran,returnCurrent:back.current[name]});
          };
          const checkReturn=({rotation,encoderTicks,testedPower,by})=>{
            if(by!=='encoder')return {ok:true};
            const back=rotation.back[name],f=CT.encoderFinding(names,i,names.map(()=>0),names.map(n=>rotation.back[n]));
            const fault=missingReading(rotation.back,f)||CT.encoderProblem(name,wheel,f,o.portOf);
            if(fault)return {fault};
            const current=rotation.returnCurrent,hasCurrent=verifiedCurrent(current);
            if(hasCurrent&&CT.rotationVerified(name,rotation,encoderNames))return {ok:true};
            if(testedPower!==LIMITS.maxPower&&Math.abs(back)<LIMITS.encTicks&&['on','off'].includes(current?.result))return {};
            return {fault:!hasCurrent?diagnostic(`${which} ${current?.result==='off'?'drew no measurable current':'could not verify current'} during the return pulse at ${pct(testedPower)}.`,
              'Check the motor power cable at the hub and at the motor.'):
              diagnostic(`${which} counted ${encoderTicks} ticks outward and ${back} on return. Its encoder did not confirm the reverse move.`,
                'Check its encoder plug and turn the wheel by hand with power off to feel for binding in either direction.')};
          };
          let fault=null,best=null;
          // A miss is made again at the same power, so the robot goes back to where it was first, whatever the current read.
          const missed=async trial=>{if((trial.on||trial.r.moved)&&!trial.rotation.back)await returnPulse(trial);return false;};
          const found=await walkPowers(LIMITS.ladder,async(p,again)=>{
            say(again?`Trying ${motor(name)} at ${pct(p)}${again}.`:p===LIMITS.climbFrom?`Turning ${motor(name)} at ${pct(p)}.`:`Checking ${motor(name)} again at ${pct(p)}.`);
            const trial=await read(p);
            if(p===LIMITS.climbFrom)m.ampsRef=trial.current.amps;
            fault=missingReading(trial.rotation.out,trial.f)||trial.on&&CT.encoderProblem(name,wheel,trial.f,o.portOf)||null;
            if(fault){trial.by=null;remember(trial);return missed(trial);}
            if(!trial.by){
              remember(trial);
              // Raising drive power cannot fix missing telemetry or a motor still drawing current before its command.
              const noSamples=!trial.current.idle?.length||!(trial.current.during?.length>=2);
              if(p===LIMITS.maxPower||!imuOnlyMotor&&trial.current.result==='unknown'&&(noSamples||/before Torque turned it on/.test(trial.current.why)))return missed(trial);
              return null;
            }
            await returnPulse(trial);
            const pair=checkReturn(trial);
            if(!pair.ok){
              trial.by=null;remember(trial);
              fault=pair.fault||null;return fault?false:null;
            }
            remember(trial);best=trial;return true;
          },{enough:0});
          for(const q of found.kept>0?climbLevels().filter(q=>q>LIMITS.ladder[found.kept-1]&&q<LIMITS.ladder[found.kept]):[]){
            const gentle=await walkPowers([q],async(_,again)=>{
              say(`Finding the least power that turns ${motor(name)}: ${pct(q)}${again&&','+again}.`);
              const trial=await read(q);
              if(missingReading(trial.rotation.out,trial.f)||trial.on&&CT.encoderProblem(name,wheel,trial.f,o.portOf))return missed(trial);
              if(trial.by!==best.by)return null;
              await returnPulse(trial);
              const pair=checkReturn(trial);
              if(pair.ok){remember(trial);return true;}
              return pair.fault?false:null;
            });
            if(gentle.kept>=0)break;
            // Two bad readings on the way down: the power that already turned it is kept, and the result says where the search stopped.
            if(gentle.issue>=0){ladderNotes.push(`${gentle.words(which)} Torque kept ${pct(best.testedPower)}, which turned it. Check its encoder cable.`);break;}
          }
          // Refine the coarse electrical check without replacing its current or port evidence.
          if(o.measureStarts&&m.by==='encoder'&&finite(m.breakaway)){
            let hi=Math.round(m.breakaway*100),lo=Math.max(0,hi-(hi<=20?20:10));
            while(hi-lo>1){
              const mid=Math.ceil((lo+hi)/2);
              say('Minimum spin · '+motor(name)+' · '+mid+'%');
              const trial=await read(mid/100);
              if(missingReading(trial.rotation.out,trial.f)||['other','ambiguous'].includes(trial.f.seen))
                throw end('Wheel feedback changed during the minimum spin check. Check the drive encoder ports.');
              if(trial.by==='encoder'||trial.r.moved)await returnPulse(trial);
              if(trial.by==='encoder'&&checkReturn(trial).ok)hi=mid;
              else lo=mid;
            }
            m.startPower=hi/100;
            say(motor(name)+' turned both ways at '+hi+'%.');
          }
          if(!finite(m.breakaway)&&!fault){
            const at=pct(m.testedPower);
            let reason,fix;
            if(imuOnlyMotor){
              reason=`${which} did not produce a clear turn at ${at}.`;
              fix='Switch off drive power, turn the wheel by hand, and check its motor power connection.';
            }else if(m.current.result==='off'){
              reason=`${which} drew no measurable current at ${at}.`;
              fix='Switch off drive power and reseat its motor power cable at both ends. Check the hub port in Setup → Configure.';
            }else if(m.current.result!=='on'){
              reason=`${which} could not be verified at ${at}. ${m.current.why||'The current reading was inconclusive.'}`;
              fix='Check that Setup → Connect shows the robot connected, then run Motor and encoder response again.';
            }else{
              reason=`${which} drew ${m.current.amps.toFixed(2)} A at ${at}, but its encoder did not show enough movement.`;
              fix='Switch off drive power and turn the wheel by hand. If it spins freely, reseat the encoder cable in the matching motor port.';
            }
            fault={text:reason+' '+fix,fault:motorFault(name,reason,fix)};
          }
          if(fault)motorFaults.push(fault);
          o.onWheel?.(name,CT.wheelGrade(m.breakaway),m.breakaway);
          progress.motors=motorHealth(climbed).motors;progress.evidence=evidence();
          await trim(turners);
        }
        await useAxis();health=motorHealth(climbed);health.notes.push(...ladderNotes);Object.assign(progress,health);
        if(motorFaults.length)return measuredFault(motorFaults.map(bad=>bad.text).join(' ')+ENDS,motorFaults.map(bad=>bad.fault));
        const record={axis:axisNow,motors:health.motors,encoders:structuredClone(encoderEvidence)};
        const verified=validReusableCheck('motor-encoder',record,names,o.encoderRoles);
        if(verified)o.saveReusableCheck?.('motor-encoder',record);
        else o.clearReusableCheck?.('motor-encoder');
        probing=null;
        const missing=names.filter(n=>encoderEvidence[n].status!=='observed');
        const incomplete=`Torque could not confirm drive encoder feedback for ${missing.join(', ')}. Check the encoder connections and assignments in Setup → Configure, then rerun Motor and encoder response.`;
        await finish(verified?'completed':'incomplete',verified?{}:{text:incomplete});
        if(!verified&&o.boundedPulse)return {ok:false,general:true,text:incomplete,phases,log,evidence:evidence(),...health,recoverable:true};
      }else{
        Object.assign(encoderEvidence,structuredClone(motorRecord.encoders));
        climbed=names.map((name,i)=>{const m=motorRecord.motors[name];return {name,label:label(i),setupWheel:m.setupWheel,port:m.port,breakaway:m.breakaway,startPower:m.startPower,amps:m.ampsAtBreakaway,ampsRef:m.ampsAtRef,by:m.movedBy,current:m.current,encoderTicks:m.encoderTicks,rotation:m.rotation,testedPower:m.testedPower};});
        health=motorHealth(climbed);Object.assign(progress,health);
      }
      const measuredNames=names.slice(),patternRows=new Map(),directionSources={};
      const questions={forward:'Did the robot move forward?',left:'Did the robot slide left?',turnLeft:'Did the robot turn left?'};
      let observedHeading=null,trustMount=true,alignedWithSweep=false;
      const sweptPair=pattern=>{
        const physical=measuredNames.map(n=>pattern[names.indexOf(n)]);
        return [patternRows.get(keyOf(physical)),patternRows.get(keyOf(neg(physical)))];
      };
      function learnHeading(pattern,out,back,answer){
        const replay=confirmedVector(out,back);
        observedHeading=headingAnchor(replay,answer);
        // The hub might have shifted since the sweep. Only relabel those older readings if the replay agrees.
        alignedWithSweep=!!observedHeading&&anchoredDirection(observedHeading,confirmedVector(...sweptPair(pattern)))===answer;
      }
      const translation=(out,back,heading)=>trustMount&&confirmedTranslation(out,back)||heading&&anchoredDirection(heading,confirmedVector(out,back));
      const sweptDirection=(pattern,kind)=>{
        const [out,back]=sweptPair(pattern);
        return kind==='turn'?confirmedTurn(out,back,still):translation(out,back,alignedWithSweep&&observedHeading);
      };
      // Every observation includes its return pulse, including a replay. Stop is checked before any further motion.
      async function observe(pattern,move,want,power,seconds,turners){
        const turning=move==='turnLeft',kind=turning?'turn':'go';
        // No one watches an automatic run: the sweep's reading of this pattern, else one more pulse each way read by the IMU
        // (a turn) or the accelerometer (a move). -> {undecided: true} when neither can tell; the caller falls back to Setup.
        if(o.automaticOnly){
          const swept=sweptDirection(pattern,kind),source=turning?'imu':'accelerometer';
          if(swept)return {yes:swept===want,sensed:swept,source};
          // Nothing could read this pulse (no turn sign from gravity; no hub mount and no anchored heading): skip the move.
          const readable=turning?!rows||rows.some(r=>r.turnSign)||o.verifiedLeftAxis===axisNow:!!observedHeading||trustMount&&(!rows||rows.some(r=>r.accelDirection));
          if(!readable)return {undecided:true};
          say(turning?'Checking the turn with the IMU.':'Checking the movement with the accelerometer.');
          const out=await pulse(pattern,seconds,power),reverse=neg(pattern),back=await pulse(reverse,out.ran,power);
          turners.push({pattern,dYaw:out.dYaw,power,ran:out.ran},{pattern:reverse,dYaw:back.dYaw,power,ran:back.ran});
          await trim(turners);
          const sensed=turning?confirmedTurn(out,back,still):translation(out,back,observedHeading);
          return sensed?{yes:sensed===want,sensed,source,out}:{undecided:true};
        }
        for(;;){
          await watchMove(kind);o.onMove?.(turning?'wheel-turn':'wheel-go');
          say(turning?'Turning the robot a little.':'Moving the robot a little.');
          const out=await pulse(pattern,seconds,power);
          const answer=await asked(questions[move],[['yes','Yes'],['no','No'],['retry','Rerun this move']]);
          say('Returning to the starting position.');
          const reverse=neg(pattern),back=await pulse(reverse,out.ran,power);
          turners.push({pattern,dYaw:out.dYaw,power,ran:out.ran},{pattern:reverse,dYaw:back.dYaw,power,ran:back.ran});
          await trim(turners);
          if(answer==='retry')continue;
          if(answer!=='yes'&&answer!=='no')throw end('Stopped.');
          const yes=answer==='yes',sensed=turning?confirmedTurn(out,back,still):translation(out,back,observedHeading);
          if(sensed&&yes!==(sensed===want))return {problem:'The sensor reading and your answer did not agree. You can watch the direction test again.'};
          if(yes&&!turning&&!observedHeading&&out.accelVector&&(!trustMount||!out.hasAccelMount))learnHeading(pattern,out,back,want);
          return {yes,sensed,source:sensed?(turning?'imu':'accelerometer'):o.observer||'driver',out};
        }
      }
      const AUTO_RETRIES=2;let autoRetries=0;
      async function repeatDirections(message){
        // An automatic run checks again by itself, at most AUTO_RETRIES more times, instead of waiting on a button.
        if(!o.retryDirections){
          if(!o.automaticOnly||autoRetries>=AUTO_RETRIES)return false;
          autoRetries++;say(`${message} Torque is checking again (${autoRetries} of ${AUTO_RETRIES}).`);
          t0=now();await freshReadings();look();const problem=why(null,0);if(problem)throw end(problem);
          return true;
        }
        const y=yawNow,at=now(),again=await o.retryDirections(message);t0=now();await freshReadings();look();
        const problem=why(null,0);if(problem)throw end(problem);if(again===true)await waited(y,at);
        return again===true;
      }
      const measureYawPatterns=async(power,seconds,{comparing=false,pairs=PAIRS}={})=>{
        const rows=[];let n=0;
        for(const pair of pairs){
          for(const pattern of pair){
            n++;say(`${comparing?'Comparing wheel directions, pulse':'Test pulse'} ${n} of ${pairs.length*2}.`);
            const r=await pulse(pattern,seconds,power);
            const row={pattern,dYaw:r.dYaw,power,ran:r.ran,travel:travelOf(r),accelDirection:r.accelDirection,accelVector:r.accelVector,turnSign:r.turnSign};
            rows.push(row);patternRows.set(keyOf(pattern),row);
          }
          await trim(rows);
        }
        return rows;
      };
      let rows;
      // ---- 2a. Which motor is on each wheel (DeckChassisTune.wheelPairs, wheelLayouts, wheelAsk): no name is trusted. The first
      // motor with each other one, both ways round, each pulse brought back by the same pulse the other way; then a move or a
      // turn the person says the way of, until one layout is left. The run goes on with the motors on their real wheels (names
      // reordered), as a slide's swap does, and the result keeps the layout for a configuration named to match.
      if(checks.includes('wheel-map')){
        begin('wheel-map');enter('corners');
        if(!names.every(n=>encoderEvidence[n]?.role==='drive'&&encoderEvidence[n].status==='observed'))
          return measuredFault('Torque needs all four drive encoders counting to find which motor is on each wheel. Plug each drive motor’s encoder cable in beside its power cable, then run it again.');
        const Pw=drivePowers(climbed.map(m=>m.breakaway)),Tw=pulseFor(Math.max(...Pw)),pairs=[],back=[],answers=[];let k=0;
        // Test pulses that give no answer are made once more before they fail (here and in the two sweeps below).
        const minYaw=2*threshold(still);let found=null;
        const six=await walkPowers([Math.max(...Pw)],async(_,again)=>{pairs.length=back.length=k=0;
        for(let j=1;j<4;j++){for(const s of [1,-1]){const pat=[1,0,0,0];pat[j]=s;say(`Test pulse ${++k} of 6: ${motor(names[0])} and ${motor(names[j])} together${again&&','+again}.`);
            const r=await pulse(pat,Tw,Pw);pairs.push({j,s,dYaw:r.dYaw,travel:travelOf(r)});back.push({pattern:pat,dYaw:r.dYaw,power:Pw,ran:r.ran});
            const b=await pulse(neg(pat),r.ran,Pw);back.push({pattern:neg(pat),dYaw:b.dYaw,power:Pw,ran:b.ran});}
          await trim(back);}
        found=headingStill(pairs,still)?null:CT.wheelPairs(pairs,{minYaw});return !!(found?.ok||found?.ambiguous);});
        if(!found)return measuredFault(IMU_STILL,[{part:o.imuName||'imu',kind:'sensor',fault:'Its heading did not change while the wheels turned.',check:'Turn the robot by hand and watch its yaw.'}]);
        if(!found.ok&&!found.ambiguous)return measuredFault(`${six.words('The test pulses that find the wheels')} ${found.text}${ENDS}`);
        // These pulses only need the motor names. Take them before asking the driver to watch.
        // The pairs said which way each motor turns the robot (found.rel). With an even number of motors the other way round, a pattern
        // turns it on the spot or moves it straight; the rest turn it half as much and only say again what the pairs did.
        const pure=found.ok?PAIRS.filter(([p])=>p.reduce((t,x,i)=>t*x*(found.rel[i]||1),1)===1):PAIRS;
        if(measureDirections||found.ambiguous||o.acceleration)rows=await measureYawPatterns(Pw,Tw,{comparing:found.ambiguous,pairs:pure});
        let list,clockwise;
        if(found.ok)list=CT.wheelLayouts(found);
        else{
          let sweep;const swept=await walkPowers([Math.max(...Pw)],async(_,again)=>{if(again)rows=await measureYawPatterns(Pw,Tw,{comparing:true});sweep=select(rows,still,'full');return sweep.ok;});
          if(!sweep.ok)return measuredFault(swept.words('The test pulses that compare the wheels')+' Torque could not identify the wheels from their turns. Run Which motor is on each wheel with the wheels on the floor, or check each motor’s port in Setup → Configure. Then run the wheel check again.'+ENDS,[],{rows});
          clockwise=sweep.R;list=CT.wheelLayoutsFromTurn(clockwise);
        }
        const initial=list;let fromSetup=false;
        // Use all unambiguous translations and turns from the sweep before asking anyone to watch.
        function applySweep(){
          const candidates=list,seen=new Set(),observed=[];
          for(const [move,kind] of CT.WHEEL_MOVES)for(const layout of candidates){
            const pattern=CT.wheelPattern(layout,move),key=kind+keyOf(pattern);
            if(seen.has(key))continue;
            seen.add(key);seen.add(kind+keyOf(neg(pattern)));
            const answer=sweptDirection(pattern,kind);if(!answer)continue;
            const narrowed=CT.wheelNarrow(list,pattern,kind,answer);
            if(narrowed.length<list.length)observed.push({move,pattern,answer,source:kind==='turn'?'imu':'accelerometer'});
            list=narrowed;
          }
          if(list.length)answers.push(...observed);
          else{
            list=candidates;observedHeading=null;
            if(trustMount){trustMount=false;applySweep();}
          }
        }
        const measureDirection=async(pattern,kind)=>{
          say(kind==='turn'?'Checking the turn with the IMU.':'Checking the movement with the accelerometer.');
          const out=await pulse(pattern,Tw,Pw),backward=neg(pattern),ret=await pulse(backward,out.ran,Pw);
          back.push({pattern,dYaw:out.dYaw,power:Pw,ran:out.ran},{pattern:backward,dYaw:ret.dYaw,power:Pw,ran:ret.ran});
          await trim(back);
          return {sensed:kind==='turn'?confirmedTurn(out,ret,still):translation(out,ret,observedHeading),vector:kind==='go'&&out.accelVector?confirmedVector(out,ret):null};
        };
        async function findLayout(){
          list=initial;answers.length=0;observedHeading=null;alignedWithSweep=false;trustMount=true;fromSetup=false;applySweep();
          // An automatic run measures at most AUTO_MEASURES moves the sensors could not read before it goes by Setup's names.
          const tried=new Set(),fresh=(pattern,kind)=>!tried.has(kind+keyOf(pattern)),AUTO_MEASURES=3;
          const visible=(pattern,kind)=>kind==='go'&&!!confirmedVector(...sweptPair(pattern))&&fresh(pattern,kind);
          while(list.length>1&&tried.size<2*AUTO_MEASURES){
            const a=(!observedHeading&&CT.wheelAsk(list,visible))||CT.wheelAsk(list,(p,kind)=>kind==='go'&&fresh(p,kind))||CT.wheelAsk(list,fresh);
            if(!a)break;
            const previousHeading=observedHeading,r=await observe(a.pattern,a.move,a.want,Pw,Tw,back);
            if(r.problem)return r.problem;
            if(r.undecided){tried.add(a.kind+keyOf(a.pattern));tried.add(a.kind+keyOf(neg(a.pattern)));continue;}
            list=r.sensed?CT.wheelNarrow(list,a.pattern,a.kind,r.sensed):list.filter(l=>(CT.wheelWent(l,a.pattern)[a.kind]===a.want)===r.yes);
            answers.push({move:a.move,pattern:a.pattern,answer:r.sensed||(r.yes?a.want:'no'),source:r.source});
            if(list.length>1&&observedHeading!==previousHeading)applySweep();
          }
          // The sensors left more than one layout (a symmetric chassis reads the same from either end): Setup → Configure's names.
          if(list.length>1&&o.automaticOnly){
            // Gravity alone gives the accelerometer a handedness, whatever way the hub is mounted: seen from above, left is a
            // quarter turn counter-clockwise from forward. That rules out the mirror images and leaves which way is the front.
            const handed=list.filter(l=>{const vF=confirmedVector(...sweptPair(CT.wheelPattern(l,'forward'))),vL=confirmedVector(...sweptPair(CT.wheelPattern(l,'left')));
              return !vF||!vL||anchoredDirection(headingAnchor(vF,'front'),vL)==='left';});
            if(handed.length)list=handed;
            const named=CT.wheelByRoles(list,{exact:!found.ok});
            if(!named)throw Object.assign(end(WHEEL_UNSURE),{needsObserver:true});
            list=[named];fromSetup=true;
          }
          if(list.length!==1)return CT.WHEEL_FAIL;
          const verification=[];
          for(const [move,kind,want] of CT.WHEEL_CHECK){
            const pattern=CT.wheelPattern(list[0],move);
            const canMeasure=kind==='turn'?o.verifiedLeftAxis===axisNow||rows?.some(r=>r.turnSign):rows?.some(r=>r.accelDirection||r.accelVector);
            const reading=canMeasure?await measureDirection(pattern,kind):{};
            verification.push({move,kind,want,pattern,...reading});
          }
          for(const {move,kind,want,pattern,sensed,vector} of verification){
            const measured=sensed||observedHeading&&vector&&anchoredDirection(observedHeading,vector);
            if(measured&&measured!==want)return 'The measured movement disagreed with the proposed wheel positions. Check the hub mounting and the wheel connections, then repeat the direction test.';
            // Automatic and unmeasured: the layout already says it (from the sensors, or from Setup's names when fromSetup).
            const r=measured?{yes:true,source:kind==='turn'?'imu':'accelerometer'}:o.automaticOnly?{yes:true,source:'setup'}:await observe(pattern,move,want,Pw,Tw,back);
            if(r.problem||!r.yes)return r.problem||CT.WHEEL_WRONG;
            if(r.source!=='setup')answers.push({move,pattern,answer:want,check:true,source:r.source});
            if(kind==='go')directionSources[move]=r.source;
          }
          return null;
        }
        for(let problem;(problem=await findLayout());){
          if(!await repeatDirections(problem))return measuredFault(problem,[],{retryPhase:'corners'});
        }
        const lay=list[0],order=SLOTS.map(s=>lay.at.indexOf(s.key)),was=names.slice();
        wheelMap={...(fromSetup?{note:'The sensors could not tell every wheel apart, because the robot’s sideways movement was too small to measure. Torque took the rest, and which end is the front, from the motor names in Setup → Configure. If the robot drives the wrong way round, select The front is the other end.'}:{}),wheels:SLOTS.map((s,i)=>({key:s.key,label:s.label,name:was[order[i]],portLabel:o.portOf?.(was[order[i]]),forward:lay.f[order[i]]})),imuFlipped:lay.imu===-1,
          moved:order.some((m,i)=>m!==i),before:was,answers,pairs,minYaw,...(found.ok?{across:found.still.map(x=>finite(x)?+x.toFixed(2):x)}:{method:'turn-patterns',clockwise})};
        if(rows)rows=rows.map(r=>({...r,pattern:order.map(i=>r.pattern[i]),power:order.map(i=>r.power[i]),travel:order.map(i=>r.travel[i])}));
        names.splice(0,4,...order.map(m=>was[m]));climbed.sort((a,b)=>names.indexOf(a.name)-names.indexOf(b.name));
        await finish();
      }
      if(!measureDirections&&!directionRecord)return limited();
      const P=drivePowers(climbed.map(m=>m.breakaway)),T=pulseFor(Math.max(...P)),drive=Object.fromEntries(names.map((n,i)=>[n,P[i]]));
      let sel,d,flip=false,turners2,hub,turns,slide={},pendingWheelReview;
      const swaps=[],straight=[],fwdEnc={};let slideFromSweep=false;
      function swapMotors(side){
        names.splice(0,4,...CT.swapSide(names,side));P.splice(0,4,...CT.swapSide(P,side));
        const forward=CT.swapSide(d.forward,side);d=derive(forward.map((f,i)=>i%2?-f:f),kind);
        const at=swaps.indexOf(side);if(at>=0)swaps.splice(at,1);else swaps.push(side);
      }
      // Only observe the final signed moves, after the wheel mapping is resolved.
      const observedPulse=async(id,pattern)=>{
        const finish=o.observeMotion?.(id);
        let r;
        try{return r=await pulse(pattern,T,P);}
        finally{finish?.(r,names);}
      };
      const move=async(id,lbl,pattern)=>{o.onMove?.(id);say(`${lbl}.`);const r=await (activeCheck==='sample-moves'?observedPulse(id,pattern):pulse(pattern,T,P));if(id==='forward')names.forEach((nm,i)=>{if(encoderEvidence[nm]?.role==='drive'&&encoderEvidence[nm].status==='observed'&&finite(r.e0[i])&&finite(r.e1[i]))fwdEnc[nm]=r.e1[i]-r.e0[i];});return r;};
      if(measureDirections){
        probing='directions';begin('directions');enter('hub');
        const swept=await walkPowers([Math.max(...P)],async(_,again)=>{if(again)rows=undefined;rows??=await measureYawPatterns(P,T);sel=select(rows,still,'full');return sel.ok;});
        if(!sel.ok&&headingStill(rows,still))return measuredFault(IMU_STILL,[{part:o.imuName||'imu',kind:'sensor',fault:'Its heading did not change while the wheels turned.',check:'Turn the robot by hand and watch its yaw.'}],{rows,still,drive});
        if(!sel.ok)return measuredFault(`${swept.words('The direction test pulses')} ${sel.text}${ENDS}`,[],{rows,still,drive});
        d=derive(sel.R,kind);
        const cw=[],ccw=[],turn=async p=>{const r=await observedPulse(p===d.cw?'cw':'ccw',p);return {pattern:p,dYaw:r.dYaw,power:P,ran:r.ran};};
        // Turns that do not agree are made once more before the check fails.
        const turnsWalk=await walkPowers([Math.max(...P)],async(_,again)=>{cw.length=ccw.length=0;
          for(let i=0;i<2;i++){say(`Turning clockwise to check${again}.`);const a=await turn(d.cw);cw.push(a.dYaw);say(`Turning counter-clockwise to check${again}.`);const b=await turn(d.ccw);ccw.push(b.dYaw);await trim([a,b]);}
          return validate({cw,ccw,straight:[]},still,sel).ok;});
        if(turnsWalk.issue>=0)return measuredFault(`${turnsWalk.words('The turns that check the directions')} ${validate({cw,ccw,straight:[]},still,sel).problems.join(' ')}${ENDS}`);
        turners2=[{pattern:d.cw,dYaw:cw[0],power:P,ran:T},{pattern:d.ccw,dYaw:ccw[0],power:P,ran:T}];
        if(wheelMap){
          const F=wheelMap.wheels.map(w=>w.forward),same=F.every((f,i)=>f===d.forward[i]),opposite=F.every((f,i)=>f===-d.forward[i]);
          if(!(same||opposite)||opposite!==wheelMap.imuFlipped)return measuredFault('The drive directions do not agree with where Torque found each motor. Check that nothing slipped, then repeat the wheel check.',[],{retryPhase:'corners'});
          if(opposite){flip=true;d=flipped(d);}
          // The mapped directions already agree. Sample moves takes this same pair at P and T,
          // with odometry watching, and verifies the translation. A standalone run still needs it here.
          if(!checks.includes('sample-moves')){
            await move('forward','Drive forward',d.forward);await move('reverse','Drive backward',d.reverse);await trim(turners2);
          }
        }else{
          async function directionPair(pattern,moveId,want){
            const sensed=sweptDirection(pattern,'go');
            if(!sensed)return observe(pattern,moveId,want,P,T,turners2);
            if(sensed!==want)return {yes:false};
            const forward=moveId==='forward';
            const out=await move(moveId,forward?'Drive forward':'Slide left',pattern);
            const back=await move(forward?'reverse':'right',forward?'Drive backward':'Slide right',neg(pattern));
            await trim(turners2);
            const fresh=translation(out,back,observedHeading);
            if(fresh&&fresh!==want)return {problem:'The accelerometer measured different directions on two passes. Check that the hub is secure, then repeat the direction test.'};
            return {yes:true,source:'accelerometer',out};
          }
          async function checkDirections(){
            observedHeading=null;alignedWithSweep=false;trustMount=true;slideFromSweep=false;
            d=derive(sel.R,kind);flip=false;slide={tries:0};
            const forward=sweptDirection(d.forward,'go'),turn=sweptDirection(d.ccw,'turn');
            if(forward==='left'||forward==='right'||turn==='left'&&forward==='back'||turn==='right'&&forward==='front')trustMount=false;
            let confirmedForward=false;
            for(const reverse of [false,true]){
              const candidate=reverse?flipped(d):d;
              let r=await directionPair(candidate.forward,'forward','front');
              if(r.problem)return r.problem;
              // No sensor read the move: forward is Setup's names' forward, the way round the IMU's turn says (with no
              // gravity to sign it, Setup's hub facing: the first candidate).
              if(r.undecided){const t=sweptDirection(candidate.ccw,'turn');if(t==='right'||!t&&reverse)continue;r={yes:true,source:'setup'};}
              if(!r.yes)continue;
              if(sweptDirection(candidate.ccw,'turn')==='right')return 'The gyro measured a right turn with the proposed left-turn settings. Check the drive motor connections, then repeat the direction test.';
              flip=reverse;d=candidate;directionSources.forward=r.source;confirmedForward=true;
              const out=r.out;
              if(out)names.forEach((nm,i)=>{if(encoderEvidence[nm]?.status==='observed'&&finite(out.e0[i])&&finite(out.e1[i]))fwdEnc[nm]=out.e1[i]-out.e0[i];});
              break;
            }
            if(!confirmedForward)return 'A forward move could not be confirmed. Check that the wheels turn freely, then repeat the direction test.';
            // Each plausible front/back swap changes the slide signs on that side. No rules out only the tested pattern.
            const candidates=[[],['left','right'],['left'],['right']].map(sides=>{
              const pattern=d.left.map((v,i)=>sides.includes(i%2?'right':'left')?-v:v);
              return {sides,pattern,sensed:sweptDirection(pattern,'go')};
            });
            const measured=candidates.filter(c=>c.sensed==='left');
            if(measured.length>1)return 'More than one wheel arrangement produced a left slide. Check the hub and all four wheels, then repeat the direction test.';
            for(const {sides,pattern,sensed} of measured.length?measured:candidates){
              slide.tries++;
              let r=await directionPair(pattern,'left','left');if(r.problem)return r.problem;
              // No sensor read the slide: Setup's names, front and back as they are.
              if(r.undecided){if(sides.length)continue;r={yes:true,source:'setup'};}
              if(!r.yes)continue;
              directionSources.left=r.source;slideFromSweep=!!sensed&&sides.length>0;
              for(const side of sides)swapMotors(side);
              return null;
            }
            return 'A left slide could not be confirmed. Check the wheel positions and mecanum rollers, then repeat the direction test.';
          }
          for(let problem;(problem=await checkDirections());){
            if(!await repeatDirections(problem))return measuredFault(problem,[],{retryPhase:'hub'});
          }
        }
        say('Comparing the hub’s facing with Setup → Mechanisms.');
        turns={cw:flip?ccw.map(x=>-x):cw,ccw:flip?cw.map(x=>-x):ccw};
        const direction=validate(turns,still,sel);if(!direction.ok)return measuredFault(direction.problems.join(' '));
        const record={names:names.slice(),signs:d.signs.slice(),axis:axisNow,imuFlipped:flip,headingSign:(o.headingSignFor?.(axisNow)||1)*(flip?-1:1),turns,selection:{margin:Math.min(4,sel.margin),pair:sel.pair},lateralCheck:'left',directionSources:{...directionSources},
          translationFrame:{useMount:trustMount,...(observedHeading?{anchor:observedHeading}:{})}};
        // A run someone watches asks them to confirm a measured front/back swap at the end. An automatic run takes it: the slide,
        // yaw and sign checks decided it, and the result says what changed (generalLines) with Undo.
        if(swaps.length&&o.confirmWheels&&!o.automaticOnly){
          o.clearReusableCheck?.('directions');
          pendingWheelReview=record;
          await finish('incomplete');
        }else{
          o.saveReusableCheck?.('directions',record);
          await finish('completed',{directions:record});
        }
        probing=null;
      }else{
        // A recheck can invalidate the saved directions after the motors have passed. Keep their result.
        activeCheck='directions';
        if(directionRecord.axis!==axisNow){o.clearReusableCheck?.('directions');return fail('The measured heading axis changed. Run the direction check again.');}
        if(o.stillReusable&&!o.stillReusable('directions'))return fail('The saved drive directions changed. Run the direction check again.');
        if(wheelMap&&directionRecord.names.some((n,i)=>n!==names[i])){o.clearReusableCheck?.('directions');return fail('The saved drive directions have the motors on other wheels than Torque just found. Run Drive directions and IMU orientation again.');}
        names.splice(0,4,...directionRecord.names);
        P.splice(0,4,...names.map(n=>drive[n]));
        d=derive(directionRecord.signs.map((f,i)=>i%2?-f:f),kind);
        flip=directionRecord.headingSign!==(o.headingSignFor?.(axisNow)||1);turns=directionRecord.turns;sel=directionRecord.selection;
        if(!wheelMap)for(const move of ['forward',directionRecord.lateralCheck==='left'?'left':'right']){
          const source=directionRecord.directionSources?.[move];
          // A continued run keeps 'setup' too, so it says what a whole run would have said.
          if(['accelerometer','driver','simulator'].includes(source)||o.carry&&source==='setup')directionSources[move]=source;
        }
        if(!wheelMap){
          // Older measurements do not record whether the driver corrected the configured horizontal mounting.
          trustMount=directionRecord.translationFrame?.useMount===true;
          const a=directionRecord.translationFrame?.anchor;
          if(a&&/^[XYZ][+-]$/.test(a.frame)&&finite(a.x)&&finite(a.y)&&Math.abs(Math.hypot(a.x,a.y)-1)<.001)observedHeading=a;
        }
        const direction=validate(turns,still,sel);if(!direction.ok){o.clearReusableCheck?.('directions');return fail(direction.problems.join(' '));}
      }
      hub=o.hub?.({axis:axisNow,flipped:flip})||{text:''};
      turners2=[{pattern:d.cw,dYaw:turns.cw[0]*(flip?-1:1),power:P,ran:T},{pattern:d.ccw,dYaw:turns.ccw[0]*(flip?-1:1),power:P,ran:T}];
      climbed.forEach(m=>{m.label=SLOTS[names.indexOf(m.name)].label;});health=motorHealth(climbed);health.notes.push(...ladderNotes);Object.assign(progress,health);
      // ---- 4. Sample moves
      // Moves that miss twice name where they stopped, and turn tuning still runs after them (X and Y does not). Nothing this run
      // found is kept then. A continued run whose sample moves failed before the drop is held by that the same way.
      let movesWalk=null,movesIssue=!checks.includes('sample-moves')&&o.carry?.results?.['sample-moves']==='failed'?'Forward, reverse, and sideways motion did not go the way it was told before the connection dropped.':'';
      if(movesIssue)progress.checkIssues={'sample-moves':movesIssue};
      if(checks.includes('sample-moves')){
        begin('sample-moves');enter('moves');
        let veered=false;
        movesWalk=await walkPowers([Math.max(...P)],async(_,again)=>{
        // The line says why: a move that turned the robot, or one that did not go where it was told (the accelerometer).
        if(again)say(veered?'A move turned the robot, so Torque makes the four moves once more.':'A move did not go the way it was told, so Torque makes the four moves once more.');
        const podTravel=Object.fromEntries(names.filter(n=>encoderRole(n)==='pod').map(n=>[n,[]])),samples={};straight.length=0;
        for(const [id,lbl,pat] of [['forward','Drive forward',d.forward],['reverse','Drive backward',d.reverse],['left','Slide left',d.left],['right','Slide right',d.right]]){if(!pat)continue;const r=await move(id,lbl,pat);
          samples[id]=r;
          straight.push({id,label:lbl,dYaw:r.dYaw*(flip?-1:1)});
          names.forEach((n,i)=>{if(podTravel[n]&&finite(r.e0[i])&&finite(r.e1[i]))podTravel[n].push(Math.abs(r.e1[i]-r.e0[i]));});}
        const opposite={forward:'reverse',reverse:'forward',left:'right',right:'left'};
        for(const row of straight){
          const measured=translation(samples[row.id],samples[opposite[row.id]],observedHeading);
          if(measured)row.measuredDirection=measured;
        }
        for(const [name,travel] of Object.entries(podTravel)){
          const counted=travel.some(t=>t>=LIMITS.encTicks);
          encoderEvidence[name]={role:'pod',status:counted?'observed':travel.length>=4?'no-counts':'unavailable'};
        }
        await trim(turners2);
        const seen=validate({...turns,straight},still,sel);veered=seen.problems.some(p=>/ turned the robot /.test(p));return seen.ok;
        });
      }
      if(!movesIssue)straight.push(...kept('sample-moves','straight')||[]);
      const val=validate({...turns,straight},still,sel);
      const moveDetail={straight,evidence:{...evidence(),heading:{axis:axisNow,still,turns:{clockwise:turns.cw,counterClockwise:turns.ccw}}}};
      if(!val.ok&&!movesWalk){o.clearReusableCheck?.('directions');return measuredFault(val.problems.join(' '),[],{...moveDetail,retryPhase:'hub'});}
      if(!val.ok){
        o.clearReusableCheck?.('directions');
        movesIssue=`${movesWalk.words(CHECKS.find(c=>c.id==='sample-moves').label)} ${val.problems.join(' ')}`;progress.checkIssues={'sample-moves':movesIssue};
        await finish('failed',{text:movesIssue,...moveDetail},true);
      }else if(movesWalk)await finish('completed',moveDetail);
      // ---- 5. X and Y
      // Before the turn: the balance it finds is part of what every wheel gets (comp), and the exported code turns with it, so the turn is
      // tuned with it too.
      let mot=null,comp=CT.compensation(health.motors);
      // A turn tuned by itself: the balance saved with the settings, by which the exported code turns.
      if(!checks.includes('encoder-speed')){
        if(o.savedWeak){
          // A turn-only rerun must not restore the startup offset discarded by a verified speed fit.
          const {weak,wheels,prior}=o.savedWeak;
          const same=names.every((n,i)=>{const w=wheels?.[SLOTS[i].key];return w?.name===n&&w.driveSign===d.signs[i];});
          if(same&&prior?.kS?.[weak.name]===0&&names.every(n=>prior.balance?.[n]===(n===weak.name&&!weak.limited?1:Math.max(CT.LIMITS.matchedLeast,weak.fraction))))
            comp=CT.compensation(health.motors,null,weak);
        }else if(o.balance)for(const n of names)comp.balance[n]=o.balance[n]??1;
      }
      if(checks.includes('encoder-speed')){
        begin('encoder-speed');enter('xy');const driveCount=Object.values(encoderEvidence).filter(e=>e.role==='drive'&&e.status==='observed').length;
        // The sample moves have just shown forward and sideways going the wrong way, and the speed runs drive those same two.
        const not=movesIssue&&'Torque did not run this check, because the sample moves did not go the way they were told. Fix those first, then run it again.';
        if(not)say(not);else if(driveCount<4)say(o.noEncoders?'This robot has no drive encoders, so Torque cannot measure its X and Y speed.':'Torque needs all four drive encoders for the X and Y encoder estimates.');
        mot=not||driveCount<4?{forward:[],strafe:[],speeds:null,...(not?{issue:not}:{})}:await motion(d,comp,Math.min(...climbed.map(m=>m.breakaway)),turners2);
        comp=CT.compensation(health.motors,mot.speeds,mot.weak);if(!not)await trim(turners2);
        if(mot.weak?.limited||mot.weak?.fraction<.65){
          const {name,fraction}=mot.weak;
          mot.issue=mot.weak.limited?
            `${label(names.indexOf(name))} (${motor(name)}) fell behind at higher power. Torque limited all four wheels to ${pct(Math.max(CT.LIMITS.matchedLeast,fraction))}. Check for drag or mismatched gearing.`:
            `${label(names.indexOf(name))} (${motor(name)}) ran at ${pct(fraction)} of the other wheels’ speed per unit of power. Torque limited the other wheels to ${pct(Math.max(fraction,CT.LIMITS.matchedLeast))} and kept the readings. Check for drag or mismatched gearing.`;
        }
        const short=mot.issue&&!CT.higher({id:'xy',run:{motion:mot}});
        await finish(not||driveCount<4?'unavailable':short?'incomplete':'completed',{motion:mot,...(short?{issue:not||(mot.weak?mot.issue:`${mot.issue} Check the drive encoder cables and that no wheel slips or rubs, then run this check again.`)}:{})});
      }
      // ---- 6. Turn tuning
      let turnRes=kept('turn','turn'),turnMissed='';
      // A carried turn is saved only beside the compensation it was tuned with. The same as now, give or take: that pair is kept. A wheel
      // freed or jammed since: the turn is tuned again, as a check of this run.
      if(turnRes&&!movesIssue){const was=turnRes.comp,had={kS:Object.fromEntries(names.map(n=>[n,was?.kS?.[n]??0])),balance:Object.fromEntries(names.map(n=>[n,was?.balance?.[n]??1]))};
        if(names.some(n=>['kS','balance'].some(k=>Math.abs(comp[k][n]-had[k][n])>.05+1e-9))){checks.push('turn');say('The wheels changed since the turn was tuned, so Torque tunes it again.');}
        else{comp=had;turnRes={...turnRes,comp};}}
      if(checks.includes('turn')){
        begin('turn');enter('turn');
        if(o.tuneTurn){say('Tuning the turn in Torque Debug.');const job=o.tuneTurn({names:names.slice(),powers:d.ccw,axis:axisNow,sign:flip?-1:1,comp});turning=job;
          try{turnRes=await job.done;}finally{turning=null;}if(stopPressed||turnRes?.interrupted)throw end(turnRes?.problem||'Stopped.');
          // A motor cut at a high power, then a lower one that landed: the tuning dealt with it. One still cut stops the next pulse.
          if(turnRes?.best&&!turnRes.headingLost)cutMotor=null;
          t0=now();start=null;trace=[];if(o.yawFor)yawFn=o.yawFor(axisNow);
          if(!turnRes?.headingLost)await freshReadings();
          start=look();startT=now();paused=0;const w=why(null,0);
          if(w&&w!==NO_HEADING&&w!==HUB_DOWN)throw end(w);
          if(w&&!turnRes?.headingLost)turnRes={...turnRes,headingLost:true,failedPower:null,afterTurn:true,issue:w};
          if(turnRes?.headingLost){start=null;turnRes={...turnRes,headingRecovered:await waitForHeading()};}}
        else turnRes=await turnTwin(d,comp,flip?-1:1,Math.min(...climbed.map(m=>m.breakaway)));
        if(!turnRes?.headingLost)await trim(turners2);
        if(turnRes)turnRes={...turnRes,comp};
        // After sample moves that failed, what landed is only a reading: nothing of it is saved, so no words say it was kept.
        if(movesIssue&&turnRes){turnMissed=turnRes.issue?.replace(/,? so (?:Torque stopped there and |Torque tried lower powers and |Torque )?(?:kept \d+%|no power was kept|checked \d+% again and kept it)\.(?=$| \d+% had landed)/,'.')||'';
          turnRes={...turnRes,unsaved:true,issue:[turnMissed,turnRes.best?`${pct(turnRes.best.power)} landed.`:'No power landed.','Nothing is saved until the sample moves pass and Run All is pressed again.'].filter(Boolean).join(' ')};}
        // A tuning that stopped short of 100% (issue: where, and what it kept) passed at the power it kept, once its 45° turns settled there.
        const spun=turnRes?.relative?.turns,settled=spun?.length===2&&spun.every(t=>t.settled);
        if(turnRes?.headingLost){
          await finish('incomplete',{turn:turnRes,issue:turnRes.issue},false);
          look();const w=why(null,0);
          if(stopPressed||w&&w!==NO_HEADING&&w!==HUB_DOWN)throw end(w);
          if(w)turnRes.headingRecovered=false;
        }else await finish(!movesIssue&&turnRes?.best&&(turnRes.issue?settled&&CT.higher({id:'turn',run:{turn:turnRes}}):!turnRes.relative||settled)?'completed':'incomplete',{turn:turnRes,...(movesIssue?{issue:turnRes?.issue}:{})});
      }
      // The moves contradicted the measured directions: turn tuning keeps its own readings, and the directions are not kept.
      if(movesIssue){say('');const tuned=checks.includes('turn');return {ok:false,stopped:canceled(),faults:[],
        text:tuned?[movesIssue,turnMissed,'Torque went on with the turn check, but it saves none of these settings until the sample moves pass. Fix that, then press Run All again.'].filter(Boolean).join(' '):`${movesIssue} Chassis settings were kept.`,phases,log,...health,...(wheelMap?{wheelMap}:{}),...moveDetail,
        ...(turnRes?{turn:turnRes}:{}),...(mot?{motion:motionOut(mot),comp}:{}),checkIssues:progress.checkIssues,retryPhase:'hub',recoverable:true};}
      enter('results');
      if(pendingWheelReview){
        begin('directions');
        say('The movement checks are finished. Check the wheel connections before saving.');
        if((await asked(`Can you confirm the wheel connections? ${SLOTS.map((slot,i)=>`${slot.label}: ${names[i]}`).join(', ')}.`))!=='yes'){
          return fail('Torque needs you to confirm the changed wheel connections. Run Which motor is on each wheel again and answer what you see.');
        }
        o.saveReusableCheck?.('directions',pendingWheelReview);
        await finish('completed',{directions:pendingWheelReview});
      }
      // ---- 7. Results
      say('');
      // Which motor is on each wheel, from before the drop: only when it names the motors as the directions have them.
      const found=kept('wheel-map','wheelMap');if(found?.wheels?.every((w,i)=>w.name===names[i]))wheelMap=found;
      // A continued run whose directions swapped motors before the drop: that swap was verified then.
      const swappedBefore=!!o.carry&&!measureDirections&&names.some((n,i)=>n!==o.names[i]);
      const turnDeg=[...turns.cw,...turns.ccw].reduce((a,b)=>a+Math.abs(b),0)/(turns.cw.length+turns.ccw.length);
      // No completed turn before a sensor outage gives no evidence of overshoot or wheel drag.
      const ratedTurn=turnRes?.headingLost&&!turnRes.best?null:turnRes;
      const score=CT.healthScore({motors:health.motors,straight,turnDeg,turn:ratedTurn?{ok:!!ratedTurn.best,worst:ratedTurn.best?.worst??ratedTurn.rounds?.at(-1)?.worst,tolerance:ratedTurn.tolerance}:null});
      const lateral=!wheelMap&&!measureDirections&&directionRecord.lateralCheck!=='left'?'right':'left';
      const measured={encoders:encoderEvidence,wheels:Object.fromEntries(SLOTS.map((s,i)=>[s.key,{name:names[i],driveSign:d.signs[i],movedBy:health.motors[names[i]].movedBy}])),
        heading:{axis:axisNow,still:still0,turns:{clockwise:turns.cw,counterClockwise:turns.ccw},...(checks.includes('turn')||turnRes?{tuned:!!turnRes?.best}:{})},
        translation:{forward:'confirmed',[lateral]:'confirmed',...(directionSources[lateral]==='accelerometer'?{left:'confirmed',right:'confirmed'}:{}),...(directionSources.forward&&directionSources[lateral]?{sources:directionSources}:{}),wheelCorners:wheelMap?'measured':(swaps.length||swappedBefore)&&o.confirmWheels?'confirmed':'configured',endpoint:null},scoring:'unknown'};
      return {ok:true,general:true,method:'full',R:d.cw,F:d.forward,signs:Object.fromEntries(names.map((nm,i)=>[nm,d.signs[i]])),names:names.slice(),
        roles:Object.fromEntries(SLOTS.map((s,i)=>[s.key,names[i]])),swaps,slideFromSweep,slides:slide.tries||0,imuFlipped:flip,front:true,axis:axisNow,hub,
        confidence:val.confidence,level:val.level,reasons:val.reasons,problems:val.problems,still:still0,rows:rows||[],enc:fwdEnc,encoders:enc,select:sel,log,drive,...health,
        health:score,comp,evidence:measured,...(wheelMap?{wheelMap}:{}),...(mot?{motion:motionOut(mot)}:{}),...(turnRes?{turn:turnRes}:{}),straight,phases};}
    async function runGeneral(){t0=now();
      const reused={};
      // A saved run can survive disconnects and still describe a cable that has since been unplugged.
      const requested=o.boundedPulse&&Array.isArray(o.checks)&&o.checks.some(id=>id!=='imu-still')?['motor-encoder',...o.checks]:o.checks;
      for(const id of ['motor-encoder','directions'])if(!requested?.includes(id)&&validReusableCheck(id,o.reused?.[id],names,o.encoderRoles))reused[id]=o.reused[id];
      const {checks,problem}=normalizeChecks(requested,{reused});
      // A check that finished before the drop (o.carry) is not missing, so a continued run's settings are applied. Only with what
      // it measured (the sample moves' readings, the tuning), never X and Y, of which nothing is carried, and none in a run that
      // will not reach the drive directions.
      const whole=(reused.directions||checks.includes('directions'))&&checks.some(id=>id!=='imu-still');
      const done=id=>whole&&id!=='encoder-speed'&&['completed','incomplete','reused'].includes(o.carry?.results?.[id])&&
        (id!=='sample-moves'||o.carry.straight?.length>0)&&(id!=='turn'||!!o.carry.turn);
      const partial=CHECKS.some(c=>!c.optIn&&applicableChecks({driveEncoders:o.noEncoders?false:o.driveEncoders}).includes(c.id)&&!checks.includes(c.id)&&!done(c.id));
      const checkResults=Object.fromEntries(CHECKS.map(c=>[c.id,checks.includes(c.id)?'not-run':o.carry?.results?.[c.id]||(reused[c.id]?'reused':'skipped')]));
      const scope={checks,checkResults,partial},progress={};
      if(problem)return {ok:false,text:problem,...scope};
      poweredRun=checks.some(id=>id!=='imu-still');
      const off=o.listen?.(frame);
      try{return {...await general(checks,checkResults,reused,progress),...scope};}
      catch(e){if(e?.end){
        const stopped=canceled(),active=checks.find(id=>checkResults[id]==='running');
        if(active)checkResults[active]=e.needsObserver?'blocked':stopped?'stopped':'failed';
        return {ok:false,stopped,needsObserver:!!e.needsObserver,text:`${e.message} Chassis settings were kept.`,lastAction:phase,log,...progress,...scope};
      }throw e;}
      finally{off?.();sendStop();}}
    async function sample(pattern,seconds,power,line){t0=now();poweredRun=true;const off=o.listen?.(frame);
      try{
        // The higher limit requires per-wheel feedback on the Hub. Check the three-decimal
        // command too, so rounding cannot exceed the limit advertised by the helper.
        const perWheel=Array.isArray(power);
        const lineMax=line&&perWheel&&o.chassisPulseLine===true&&finite(o.chassisPulseLineMax)?Math.min(.35,o.chassisPulseLineMax):.25;
        const limit=line||perWheel?lineMax:LIMITS.maxPower;
        const validPower=n=>finite(n)&&n>0&&n<=limit&&Number(n.toFixed(3))<=limit;
        if(perWheel)power=Array.from(power); // Keep these validated values through the wait for a steady heading.
        if(!(o.boundedPulse||o.sim)||!o.listen||names.length!==4||!Array.isArray(pattern)||pattern.length!==4||!Array.from(pattern).every(p=>[-1,0,1].includes(p))||
          !finite(seconds)||seconds<.02||seconds>.5||!(perWheel?power.length===4&&power.every(validPower):validPower(power)))
          throw end('The chassis pulse settings are invalid.');
        if(line&&(!o.boundedPulse||o.chassisPulseLine!==true||o.imuKind==='pinpoint'||!['X','Y','Z'].includes(line.axis)||
          ![1,-1].includes(line.sign)||!finite(line.error)||Math.abs(line.error)>15||!finite(line.goal)||Math.abs(line.goal)<.1||Math.abs(line.goal)>18||
          pattern.includes(0)||!Array.isArray(line.scales)||line.scales.length!==4||!Array.from(line.scales).every(n=>finite(n)&&Math.abs(n)>=1e-6&&Math.abs(n)<=1)))
          throw end('The straight-line pulse settings are invalid.');
        // It may still rock from the move before this one, so a heading that is not steady yet is read again before the check fails.
        let problem='';
        for(let tries=0;tries<3;tries++){still=await readStill();problem=o.tune?.imuProblem?.(still)||(!finite(still.sd)||still.sd>LIMITS.noisyDeg||Math.abs(still.rate)>2?'Keep the robot still until it has a steady heading reading.':'');if(!problem)break;}
        if(problem)throw end(problem);
        start=look();startT=now();
        // Replaying a line after a fault could start it from a different position. On older
        // helpers the four trimmed powers identify the same move without a line command.
        const result=line||perWheel?
          await pulseOnce(pattern,seconds,power,{trace:true,line,retryDisconnect:false}):
          await pulse(pattern,seconds,power,{trace:true});
        return {ok:true,...result};
      }catch(e){if(e?.end)return {ok:false,stopped:canceled(),text:e.message};throw e;}
      finally{off?.();sendStop();}}
    return {go:()=>o.general?runGeneral():go(),sample,stop,state:()=>({phase,armed,log,yaw:yawNow,start})};}

  // ---------------------------------------------------------------- the automatic left turn (Calibrate → Mechanisms)
  // The robot turns itself to its left, with each motor's direction as Electronics checked it, while Torque Debug's readings
  // are kept; measure(samples) (DeckLinks.leftTurn for this sensor) says which axis turned and which way, exactly as the
  // turn by hand would. It stops once measure says turnDeg, or at capS.
  // o: {link: {send, running}, listen(fn) -> off, clock, powers: {name: power} (a left turn, before scaling), power,
  //     measure(samples) -> {ok, turned, ...}, away(), cut() optional (what to say once the hub cut a motor, else ''), motorsOn(names) optional, host, labels}
  // samples are {t (ms), v} as leftTurn reads them. -> Promise<{ok, rec?: measure's answer, text?}>
  async function leftTurnRun(o){const {link,clock}=o,names=Object.keys(o.powers),samples=[],P=Math.min(LIMITS.leftTurnMax,o.power||LIMITS.power),turnDeg=o.turnDeg||45,capS=o.capS||2;
    let armed=false,stopPressed=false;
    // ---- the only two functions that send to the robot here
    const sendPowers=()=>{if(!armed||stopPressed)return false;for(const n of names)link.send(`M\t${n}\t${Math.max(-LIMITS.leftTurnMax,Math.min(LIMITS.leftTurnMax,o.powers[n]*P)).toFixed(3)}`);return true;};
    const sendStop=()=>{armed=false;link.send('X');};
    const ctl={stop(){stopPressed=true;sendStop();}};o.control?.(ctl);
    // Asked in every wait here, not only while it turns: what comes after this run moves the robot too.
    const left=()=>stopPressed?'Stopped.':o.away?.()?'Stopped: Torque was hidden or Calibrate was left. Keep Calibrate visible and run the check again.':null,still=()=>!left();
    const on=await (o.motorsOn?o.motorsOn(names,still):motorsOn(names,o.labels,o.host,still)),gone=left();if(gone||!on.ok)return {ok:false,stopped:stopPressed,text:gone||on.text};
    let heard=null;const off=o.listen((f,v)=>{heard=clock.now();samples.push({t:finite(f?.t)?f.t:clock.now()*1000,v:v||{}});});
    try{await clock.wait(400);// still first, so the turn is measured from rest
      if(!samples.length)return {ok:false,text:'Torque Debug sends no readings, so Torque cannot watch the turn.'};
      // Over Wi-Fi a reading can come late: with nothing powered, a fresh one is waited for.
      for(const until=clock.now()+LIMITS.replyS;clock.now()-heard>LIMITS.capS&&clock.now()<until&&!left()&&link.running();)await clock.wait(20);
      const s0=clock.now();armed=true;let stopped=null;
      try{while(clock.now()-s0<capS){if(stopped=left())break;if(!link.running()){stopped='Stopped: the link to Torque Debug dropped.';break;}
          // Nothing watches the turn without readings.
          if(clock.now()-heard>LIMITS.capS){stopped='Stopped: live readings from Torque Debug stopped. Check that Setup → Connect shows the robot connected, then run this check again.';break;}
          if(stopped=o.cut?.()||null)break;const m=o.measure(samples);if(m.turned>=turnDeg)break;if(m.turned>LIMITS.awayDeg){stopped='Stopped: the robot turned too far.';break;}
          if(!sendPowers()){stopped='Stopped.';break;}await clock.wait(LIMITS.tickMs);}}
      finally{sendStop();}
      if(!stopped){await clock.wait(700);stopped=o.cut?.()||left();}
      if(stopped)return {ok:false,stopped:stopPressed,text:stopped};
      return {ok:true,rec:o.measure(samples)};}
    finally{off?.();sendStop();}}

  return {LIMITS,SLOTS,CHECKS,normalizeChecks,applicableChecks,validReusableCheck,verifiedCurrent,motorCurrentOn,PAIRS,PATTERNS,SINGLES,keyOf,climbLevels,pulseFor,settleFor,motorHealth,drivePowers,samePower,stillOf,joltOf,threshold,corrected,fitK,select,derive,flipped,validate,yawReader,launchDirection,launchVector,confirmedVector,headingAnchor,anchoredDirection,confirmedTranslation,confirmedTurn,motorsOn,createRun,leftTurnRun};
});
