'use strict';
// Swerve drive checks. The stand run uses wheel counts only. A fresh, explicit
// floor confirmation gates every set of ground moves. No retry replays a pulse.
(function(root,factory){
  const api=factory(name=>typeof require==='function'?require('./'+name+'.js'):null);
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.DeckSwerveChecks=api;
})(globalThis,req=>{
  const deps=()=>globalThis.DeckSwerveMeasure||req('swerve-measure');
  const finite=Number.isFinite,pct=x=>Math.round(100*x)+'%',clip=(x,a,b)=>Math.max(a,Math.min(b,x));
  const map=(modules,f)=>Object.fromEntries(modules.map(m=>[m.key,f(m)]));
  const wrap=x=>x-360*Math.round(x/360);
  function layout(modules,positions,centre={x:0,y:0}){
    if(![2,3,4].includes(modules.length)||new Set(modules.map(m=>m.key)).size!==modules.length)throw Error('Check the swerve pod count in Setup.');
    const points=modules.map(m=>{
      const p=positions.find(q=>q.key===m.key),x=p?.x-centre.x,y=p?.y-centre.y;
      if(!finite(x)||!finite(y)||Math.hypot(x,y)<.1)throw Error('Check the pod positions in Setup. Each must be away from the turn centre.');
      return {key:m.key,x,y,r:Math.hypot(x,y)};
    });
    if(points.some((p,i)=>points.slice(0,i).some(q=>Math.hypot(p.x-q.x,p.y-q.y)<.1)))throw Error('Two pods share a position in Setup.');
    const radius=Math.max(...points.map(p=>p.r));
    return map(points,p=>{
      let angle=Math.atan2(p.x,-p.y)*180/Math.PI,way=1;
      // The same tangent can be reached by rolling backwards through a shorter steering turn.
      if(Math.abs(angle)>90){angle-=Math.sign(angle)*180;way=-1;}
      return {angle,r:p.r,turn:way*p.r/radius,forward:-p.y/radius,left:p.x/radius};
    });
  }
  async function balance(c){
    const M=deps(),{modules}=c,rows=[];
    let fit=null;
    for(const power of [.25,.35,.45]){
      for(const direction of [1,-1]){
        c.say(`Checking ${modules.length} drive pods at ${pct(power)}, ${direction>0?'forward':'reverse'}.`);
        const row=await c.leg({power,direction,kind:'stand'});
        rows.push({power,direction,ticks:row.ticks,seconds:row.seconds});
        fit=M.balance(modules,rows);
        if(fit.unsafe||fit.failedPower!=null||!fit.ok&&!fit.pending)break;
      }
      if(!fit.ok||fit.pending||fit.unsafe||fit.failedPower!=null)break;
    }
    const issue=fit.problem||'A drive encoder did not confirm the commanded movement.';
    if(!fit.ok||fit.unsafe||fit.pending)return {state:'failed',text:issue,rows};
    const weak=modules.find(m=>m.key===fit.weak);
    const text=[fit.failedPower?`Missed at ${pct(fit.failedPower)}, kept ${pct(fit.kept)}.`:
      `All ${modules.length} drive encoders checked in both directions through ${pct(fit.kept)}.`,
      weak?`${weak.name} ${fit.limited?'reached its speed limit':'ran at '+pct(fit.fraction)+' of the expected speed'}. Check for drag. Torque reduced drive power to match.`:'',
      fit.failedPower?fit.problem:''].filter(Boolean).join(' ');
    return {state:'done',warning:!!weak||!!fit.failedPower,text,rows,kept:fit.kept,failedPower:fit.failedPower,balance:fit.balance};
  }
  // Run the test against the live encoder and angle streams. No pulse starts on
  // a previously cached sample or survives a missing sensor, motor cut or Stop.
  function create(c){
    const {modules,positions,centre,now,sleep,stopped,link,angle,steer,drive,off,sign}=c;
    const M=deps(),keys=modules.map(m=>m.key),hardware=modules.flatMap(m=>[m.drive.name,...(m.second?[m.second.name]:[])]);
    if(new Set(hardware).size!==hardware.length)throw Error('Every drive motor needs a different name in Setup.');
    const signs=map(modules,sign);
    if(!Object.values(signs).every(s=>Math.abs(s)===1))throw Error('Check wheel directions and steering first.');
    const check=()=>{if(stopped())throw Error('Swerve check stopped.');};
    const current=()=>{check();return {...link.values()};};
    const ticks=(v,b)=>map(modules,m=>{
      const n=M.driveTicks(m,v,signs[m.key],b);
      if(!finite(n))throw Error(m.name+' drive encoder is unavailable.');
      return n;
    });
    const table=c.floor?layout(modules,positions,centre):null;
    // Every floor move gets a new reference, including a zeroed tracker.
    async function leg({kind,power,direction,goal=0,trim=0}){
      const floor=kind!=='stand',turn=kind==='turn',left=kind==='left';
      if(turn&&![20,30,45,90].includes(goal))throw Error('Unsupported swerve turn angle.');
      const targets=map(modules,m=>turn?table[m.key].angle:left?90:0);
      let last=now(),frames=0,frameTime,problem='',heading=0,pose=null;
      const sensor=floor?c.sensor():null;
      const listen=link.listen((frame,v)=>{
        if(problem)return;
        try{
          if(!finite(frame.t)||frame.hubUnresponsive)throw Error('The Control Hub stopped sending motor readings.');
          if(finite(frame.t)&&frame.t===frameTime)return;
          if(frame.t<frameTime||frames&&frame.t-frameTime>300)throw Error('Live readings paused during the swerve check.');
          last=now();frames++;frameTime=frame.t;
          if(sensor){
            ({heading,pose}=sensor(frame,v));
            if(!finite(heading)||c.independent&&(!pose||![pose.x,pose.y,pose.h].every(finite)))throw Error('Position or heading readings stopped.');
          }
        }catch(e){problem=e.message;off();}
      });
      function fresh(){
        check();
        if(problem||now()-last>300)throw Error(problem||'Live readings paused during the swerve check.');
      }
      const angles=v=>map(modules,m=>angle(m,v));
      const aligned=a=>keys.every(k=>finite(a[k])&&Math.abs(wrap(a[k]-targets[k]))<=7);
      try{
        const started=now();
        let steadyFrom=null,anchor=null;
        ticks(current());
        while(true){
          fresh();
          const v=current();
          steer(targets,v);
          const a=angles(v);
          // A wheel swinging through the requested angle is still steering.
          // Require it to hold that angle over multiple fresh readings.
          if(!aligned(a))anchor=null;
          else if(!anchor||keys.some(k=>Math.abs(wrap(a[k]-anchor[k]))>3)){
            anchor=a;steadyFrom=last;
          }else if(frames>=3&&last-started>=300&&last-steadyFrom>=180)break;
          if(now()-started>3000)throw Error('A module did not settle at its requested angle. Check steering first.');
          await sleep(40);
        }
        const before=current(),a=angles(before),start=now(),h0=heading,base=pose,n0=frames;
        const duration=floor?(turn?(goal===90?3500:1800):c.travelMs(power)):c.standMs(power);
        let delta=0,estimate=null,measured=0,side=0;
        let lastAngles=a,lastCounts=map(modules,()=>0);
        function sample(v){
          const counts=ticks(v,before);
          if(!floor)return counts;
          const nextAngles=angles(v);
          if(!aligned(nextAngles))throw Error('A steering angle left its target. Check the pod before driving again.');
          // Project only the distance driven since the previous sample. Include
          // any steering drift and rotate into the starting frame, as the
          // independent tracking source does. This includes the unpowered coast.
          const next=heading-h0,mid=(delta+next)*Math.PI/360;
          const step=M.estimate({modules,positions,centre,inPerTick:c.inPerTick,heading:next-delta,
            angles:map(modules,({key:k})=>lastAngles[k]+wrap(nextAngles[k]-lastAngles[k])/2),
            ticks:map(modules,({key:k})=>counts[k]-lastCounts[k])});
          if(!step.ok)throw Error(step.problem);
          estimate={...step,turn:next,wheelTurn:(estimate?.wheelTurn??0)+step.wheelTurn,
            forward:(estimate?.forward??0)+step.forward*Math.cos(mid)-step.left*Math.sin(mid),
            left:(estimate?.left??0)+step.left*Math.cos(mid)+step.forward*Math.sin(mid),
            spread:Math.max(estimate?.spread??0,step.spread)};
          lastAngles=nextAngles;lastCounts=counts;delta=next;
          const primary=left?'left':'forward',cross=left?'forward':'left';
          measured=direction*(base?(left?pose.y-base.y:pose.x-base.x):estimate[primary]);
          side=base?(left?pose.x-base.x:pose.y-base.y):estimate[cross];
          if(![delta,measured,side].every(finite))throw Error('Missing position or heading readings.');
          if(turn){
            if(direction*delta< -4||direction*delta>goal+13||Math.hypot(measured,side)>3)throw Error('The turn moved the wrong way or strayed from its centre.');
          }else{
            if(Math.abs(delta)>10||Math.abs(side)>1.75||measured<-.5||measured>goal+2)throw Error('The robot left the expected path. Check steering and drive directions.');
            const travel=direction*estimate[primary];
            if(Math.abs(travel-measured)>Math.max(1.5,Math.abs(measured)*.5))throw Error('The drive and tracking sensors disagree. Check the odometry setup.');
            if(travel>1.25&&keys.some(k=>direction*counts[k]*c.inPerTick<travel*.2))throw Error('A pod stopped rolling. Check the wheels and drive encoders.');
          }
          return counts;
        }
        while(now()-start<duration){
          fresh();
          const v=current(),elapsed=now()-start;
          if(!floor&&!aligned(angles(v)))throw Error('A steering angle left its target. Check the pod before driving again.');
          if(floor){
            sample(v);
            if(turn?direction*delta>=goal-trim:measured>=goal-trim)break;
            if(elapsed>360&&(turn?direction*delta<2:measured<.1))throw Error('The sensors did not confirm movement.');
          }
          const rate=turn?Math.min(power,.15+.005*Math.max(0,goal-direction*delta)):floor?Math.min(power,.2+elapsed/120*(power-.2)):power;
          const thrust=map(modules,m=>{
            if(!floor)return power*direction;
            const g=table[m.key],yaw=clip(-.008*delta,-.04,.04);
            const d=turn?direction*rate*g.turn:direction*rate+yaw*(left?g.left:g.forward);
            return clip(d,-power,power)*c.shares[m.key];
          });
          drive(targets,v,thrust);await sleep(40);
        }
        const seconds=(now()-start)/1000;
        off();
        const coast=now(),n1=frames;
        let prior=ticks(current(),before),steady=0;
        while(now()-coast<1000){
          await sleep(60);fresh();
          const counts=sample(current());
          steady=keys.every(k=>Math.abs(counts[k]-prior[k])<=2)?steady+1:0;
          prior=counts;
          if(steady>=2&&frames-n1>=3&&now()-coast>=240)break;
        }
        if(steady<2||frames<=n0||frames-n1<3)throw Error('The drive encoders did not settle. Check the modules.');
        const lag=(count,inches)=>count<=0||(count+2)*c.inPerTick<.2*inches;
        if(turn&&keys.some(k=>lag(direction*prior[k]*Math.sign(table[k].turn),table[k].r*Math.abs(delta)*Math.PI/180)))throw Error('A pod did not confirm the turn. Check its drive encoder.');
        if(turn&&Math.abs(estimate.wheelTurn-delta)>Math.max(10,Math.abs(delta)*.6))throw Error('The IMU and wheel turns disagree. Check the drive scale and steering angles.');
        if(floor&&turn&&direction*delta<2)throw Error('The IMU did not confirm the turn.');
        if(floor&&!turn&&(measured<.1||keys.some(k=>lag(direction*prior[k],measured))))throw Error('A drive encoder or position sensor did not confirm travel.');
        if(!floor){
          const end=current();
          for(const m of modules)if(!finite(M.standTicks(m,end,signs[m.key],before)))throw Error(m.name+' drive counts disagree. Check both motors and their encoders.');
        }
        return {ticks:prior,seconds,measured,side,heading:delta,estimate,external:!!base};
      }finally{off();listen?.();}
    }
    return {leg};
  }
  // Use a separate, stationary sample before powering a floor check. Require
  // actual updates throughout the interval and reject a moving or stale IMU.
  async function still(c){
    const sensor=c.sensor(true),samples=[];let last=c.now(),why='',stamp;
    const off=c.link.listen((f,v)=>{
      if(why||stamp!=null&&stamp===f.t)return;
      try{
        if(!finite(f.t)||f.hubUnresponsive||f.t<stamp||f.t-stamp>300)throw Error('Heading readings paused.');
        const {heading}=sensor(f,v);
        if(!finite(heading))throw Error('Check the IMU in Setup.');
        samples.push(heading);last=c.now();stamp=f.t;
      }catch(e){why=e.message;}
    });
    try{
      for(const start=c.now();c.now()-start<1000;){
        if(c.stopped())throw Error('Stopped.');
        if(why||c.now()-last>300)throw Error(why||'The heading sensor stopped sending readings.');
        await c.sleep(40);
      }
      if(why||samples.length<5)throw Error(why||'Too few IMU readings to drive.');
      const span=Math.max(...samples)-Math.min(...samples);
      if(span>1.5)throw Error('Keep the robot still and check the Hub orientation.');
      return {state:'done',span,text:`Heading varied by ${span.toFixed(2)}° at rest.${c.source?' Travel uses '+c.source+'.':''}`};
    }finally{off();}
  }
  async function pairs(c,kind,degrees=45,levels=[.25,.30,.35]){
    const turn=kind==='turn',goal=turn?degrees:c.goal;
    const readings=[];
    let kept=0,speed=0,failedPower=null;
    // A high-braking module can stop immediately. Keep the initial turn
    // cutoff inside the acceptance band even with no coast, then learn it.
    const trim=Array(2).fill(turn?2:goal*.1);
    for(const power of levels){
      if(![.25,.30,.35].includes(power)||!(power<=c.maxPower))break;
      const legs=[];
      for(const direction of [1,-1]){
        const i=legs.length;
        c.say(`${turn?'Turning '+goal+'°':kind==='left'?'Sideways':'Straight'} at ${pct(power)} · ${i?'return':'out'}`);
        const leg=await c.leg({kind,power,direction,goal,trim:trim[i]});
        const distance=turn?direction*leg.heading:leg.measured;
        const error=distance-goal;
        if(!finite(error)||distance<goal*.35||distance>goal*1.5)throw Error('Travel differed too far from the requested move. Check the wheels, feedback and scale.');
        trim[i]=clip(trim[i]+.65*error,0,.3*goal);
        legs.push({...leg,error});
      }
      const rate=legs.reduce((s,l)=>s+(turn?Math.abs(l.heading):l.measured),0)/legs.reduce((s,l)=>s+l.seconds,0);
      const tolerance=turn?3:Math.max(.5,.1*goal);
      const pass=legs.every(l=>Math.abs(l.error)<=tolerance&&(turn||Math.abs(l.side)<=.5&&Math.abs(l.heading)<=3))&&
        Math.abs(legs[0].error-legs[1].error)<=tolerance&&Math.abs(legs[0].heading+legs[1].heading)<=3&&
        (turn||Math.abs(legs[0].side+legs[1].side)<=.5)&&finite(rate)&&rate>speed;
      readings.push({power,legs,pass,rate,goal});
      if(!pass){failedPower=power;break;}
      kept=power;speed=rate;
    }
    const pair=readings.find(p=>p.power===kept)||readings[0];
    if(!pair)throw Error('The drive did not pass at 25% on the stand.');
    const values=pair.legs.map(l=>turn?l.heading.toFixed(1)+'°':l.measured.toFixed(1)+' in').join(' and ');
    const last=failedPower?`Missed at ${pct(failedPower)}. ${kept?'Kept '+pct(kept)+'.':'No speed verified.'}`:`Passed through ${pct(kept)}.`;
    const note=turn?'IMU turns':pair.legs[0].external?'Tracked travel':'Estimated travel';
    return {state:'done',warning:!!failedPower,text:`${last} ${note} ${values} for a ${goal}${turn?'°':' in'} target.`,kept,failedPower,readings};
  }
  // Vary only one thing at a time. Short moves validate braking at the
  // baseline. Compare speeds over the same 45° arc, then check a longer pivot.
  async function turns(c){
    const angles=[];
    const check=async (deg,power)=>{
      const out=await pairs(c,'turn',deg,[power]);
      const pair=out.readings[0];
      angles.push({deg,power,pass:pair.pass,headings:pair.legs.map(l=>+l.heading.toFixed(2))});
      return pair.pass;
    };
    for(const deg of [20,30]){
      if(!await check(deg,.25))return {state:'done',warning:true,angles,readings:[],kept:0,failedPower:.25,
        text:'Missed the '+deg+'° check at 25%. No speed verified. Larger turns skipped.'};
    }
    const out=await pairs(c,'turn');
    if(!out.warning){
      const passed=await check(90,out.kept);
      if(!passed)out.warning=true;
      out.text+=passed?' Passed 90° both ways.':' Missed 90°. Kept the verified 45° result.';
    }else out.text+=' Skipped 90° after the miss.';
    return {...out,angles};
  }
  return {balance,create,layout,pairs,turns,still};
});
