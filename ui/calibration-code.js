// Calibrate → Chassis tuning → Code: each check as Java with this robot's own names, and the lines the robot is at. The powers and
// times are the ones in the commands Torque sends to Torque Debug (feed), so the page never shows a power that was not sent.
(function(root){
  'use strict';
  const VARS=['frontLeft','frontRight','backLeft','backRight'];
  const WHAT={
    wheels:['Turn one motor at a time, each way, and read every encoder.',[.2,0,0,0]],
    corners:['Turn two motors together. How far the robot turns says which corner each one is on.',[.2,.2,0,0]],
    hub:['Turn the robot a little each way. The IMU says which way every motor turns and how the hub is facing.',[-.3,.3,-.3,.3]],
    moves:['Drive forward, back, left and right. The robot must go that way without turning.',[.3,.3,.3,.3]],
    xy:['Drive each way at two powers and count the encoders for the robot’s speed.',[.3,.3,.3,.3]],
    odometry:['Move the robot and compare the odometry sensor with the move.',[.3,.3,.3,.3]]
  };
  // Checks that give no motor power, and the ones made of turns to an angle.
  const STILL=['checks','devices','test:imu-still'],TURNS=['turn','test:relative-turn'];
  const num=v=>(Object.is(v,-0)?0:v).toFixed(2),str=t=>JSON.stringify(String(t??''));
  const fresh=()=>({phase:'',label:'',at:'',powers:null,ms:150,turn:null,power:.75,probe:.3});

  // What one thing Torque sent or said means for the code. Returns the new state, or the same one when nothing changed.
  function feed(s,e){
    if(e.start)return fresh();
    if(e.phase)return e.phase===s.phase?s:{...s,phase:e.phase,label:e.label||'',at:STILL.includes(e.phase)?'read':'',powers:null};
    if(e.end)return {...s,at:''};
    if(e.done)return s.at==='power'?{...s,at:'stop'}:s.at==='stop'?{...s,at:'read'}:s;
    if(e.say!==undefined){
      const t=String(e.say),pct=/(\d+)%/.exec(t),p=pct?+pct[1]/100:null;
      // On the hub the job says what it is doing; the simulated robot's turn is run by the page, in its own words.
      if(s.phase!=='turn')return s;
      const at=/turn each way/.test(t)?'relative':/direction at|way the heading counts/.test(t)?'way':/least power/.test(t)?'least':/makes these turns again/.test(t)?'turns':
        /how fast it turns/.test(t)?'spin':/quick check|round \d+ of|by the tuned numbers/.test(t)?'turns':s.at;
      return {...s,at,...(p&&at==='way'?{probe:p}:p&&(at==='spin'||at==='turns')?{power:p}:{})};
    }
    const f=String(e.send||'').split('\t');
    if(f[0]==='U'){const turn={};for(let i=12;i+1<f.length;i+=2)turn[f[i]]=Number(f[i+1].split(':')[0]);return {...s,turn,...(f[1]==='angles-auto'?{at:'relative'}:{})};}
    if(TURNS.includes(s.phase))return s;
    if(f[0]==='A'&&f.length===12){const powers={};for(let i=4;i<12;i+=2)powers[f[i]]=Number(f[i+1]);return {...s,powers,ms:Number(f[2]),at:'power'};}
    if(f[0]==='M'){
      const p=Number(f[2]);if(s.at==='power'&&s.powers?.[f[1]]===p)return s;
      // A motor sent on its own after a stop starts the next move: the last one's powers are over.
      const powers={...(s.at==='power'?s.powers:{}),[f[1]]:p},on=Object.values(powers).some(v=>v!==0);
      return on?{...s,powers,at:'power'}:s.at==='power'?{...s,at:'stop'}:s;}
    if(f[0]==='X')return s.at==='power'?{...s,at:'stop'}:s;
    return s;
  }

  // robot: {name, imu, pinpoint, motors: [{name, port}] front left, front right, back left, back right}. s: feed's state, or null
  // for a check that is not running (the code as it starts). Returns [{text, on}], or [] when the check has no code of its own.
  function lines(phase,robot,s=null){
    const motors=robot?.motors||[];
    if(phase==='results'||motors.length!==4||motors.some(m=>!m?.name))return [];
    const at=s?.phase===phase?s.at:'',out=[],add=(text='',on=false)=>out.push({text,on:!!on});
    const heading=robot.pinpoint?'imu.getHeading(AngleUnit.DEGREES)':'imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES)';
    const read=(text,on)=>{if(robot.pinpoint)add('imu.update();',on);add(text,on);};
    const still=STILL.includes(phase);
    const cls=robot.pinpoint?'GoBildaPinpointDriver':'IMU';
    add(`${cls} imu = hardwareMap.get(${cls}.class, ${str(robot.imu)});`);
    if(!still)motors.forEach((m,i)=>add(`DcMotorEx ${VARS[i]} = hardwareMap.get(DcMotorEx.class, ${str(m.name)});${m.port?` // ${m.port}`:''}`));
    add();
    if(still){
      add('// No motor gets power. The heading must hold still.');
      add('ElapsedTime timer = new ElapsedTime();');add('List<Double> readings = new ArrayList<>();');
      add('while (timer.seconds() < 1.2) {',at==='read');
      if(robot.pinpoint)add('    imu.update();',at==='read');
      add(`    readings.add(${heading});`,at==='read');add('    sleep(50);',at==='read');add('}');
      return out;
    }
    if(TURNS.includes(phase)){
      const turn=s?.turn,sign=[-1,1,-1,1],power=num(s?.power??.75);
      if(phase==='turn'){
      add('// Which way the heading counts');
      add(`turn(${num(s?.probe??.3)});`,at==='way');add('while (Math.abs(heading()) < 10) sleep(10);',at==='way');add('turn(0);');add();
      add('// The least power that turns it');add('double least = 0.04;');
      add('while (!turning()) {');add('    least += 0.01;',at==='least');add('    turn(least);',at==='least');add('    sleep(120);',at==='least');add('}');add('turn(0);');add();
      add('// How fast it turns at this power, and how far it rolls on');
      add(`double power = ${power};`,at==='spin');add('turn(power);',at==='spin');add('sleep(600);',at==='spin');add('turn(0);',at==='spin');
      add('double slowFrom = Range.clip(1.25 * coast + 0.1 * speed, 30, 150);');add('double brake = 0.45 * power / speed;');add();
      add('// Four turns, checked against the angle asked for');
      add('for (double target : new double[]{90, 0, -90, 0}) {',at==='turns');add('    while (!there(target)) {',at==='turns');
      add('        double left = target - heading();',at==='turns');
      add('        turn(power * Range.clip(left / slowFrom, -1, 1) - brake * turnRate());',at==='turns');
      add('        sleep(10);',at==='turns');add('    }');add('    turn(0);');add('}');add();
      }
      add('// The turn autonomous uses, 45° each way');add('turnBy(45);',at==='relative');add('turnBy(-45);',at==='relative');add();
      add('void turn(double p) {');
      motors.forEach((m,i)=>{const k=turn&&Number.isFinite(turn[m.name])?turn[m.name]:sign[i];add(`    ${VARS[i]}.setPower(${Math.abs(k)===1?(k<0?'-p':'p'):`${num(k)} * p`});`);});
      add('}');
      return out;
    }
    const [what,example]=WHAT[phase]||['Move the robot a little and check what its sensors read.',[.3,.3,.3,.3]],powers=s?.phase===phase?s.powers:null;
    add('// '+what);
    add(`int[] before = {${VARS.map(v=>v+'.getCurrentPosition()').join(', ')}};`);read(`double from = ${heading};`);add();
    motors.forEach((m,i)=>{const p=powers?powers[m.name]??0:example[i];add(`${VARS[i]}.setPower(${num(p)});`,at==='power'&&p!==0);});
    add(`sleep(${Math.round(s?.phase===phase?s.ms:150)});`,at==='power');add();
    VARS.forEach(v=>add(`${v}.setPower(0);`,at==='stop'));add();
    add(`int[] after = {${VARS.map(v=>v+'.getCurrentPosition()').join(', ')}};`,at==='read');
    read(`double turned = ${heading} - from;`,at==='read');
    return out;
  }
  const api={feed,lines,fresh};
  root.DeckCalibrationCode=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis==='object'?globalThis:this);
