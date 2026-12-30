(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.DeckSwerveMeasure=api;})(typeof globalThis==='object'?globalThis:this,()=>{
  'use strict';
  // Swerve calibration measurements only. No commands, connection or saved state.
  const finite=Number.isFinite,signOK=x=>x===1||x===-1,rad=Math.PI/180;
  const keysOK=modules=>Array.isArray(modules)&&modules.length>=2&&modules.length<=4&&
    modules.every(m=>typeof m?.key==='string'&&m.key)&&new Set(modules.map(m=>m.key)).size===modules.length;
  const median=a=>{const s=a.slice().sort((x,y)=>x-y);return (s[(s.length-1)>>1]+s[s.length>>1])/2;};
  const range=a=>Math.max(...a)-Math.min(...a);
  const mapOf=(modules,f)=>Object.fromEntries(modules.map((m,i)=>[m.key,f(m,i)]));
  const layoutProblem='Select two, three or four distinct swerve modules in Setup.';

  // Torque Debug reads raw encoder counts. A differential module's common
  // motion steers it, and the difference rolls it. Match ROLL_COUNT_SIGN
  // in the exported drive, including motors whose counts run backwards.
  function driveSign(m,pod,reversed=false){
    const signs=m?.second?[pod?.diffDrive,pod?.diffSteer,pod?.diffTune?.tickSign]:[reversed?-1:1,pod?.enc??1];
    return signs.every(signOK)?signs.reduce((a,b)=>a*b,1):null;
  }
  function driveTicks(m,values,sign=1,before,stand=false){
    if(!signOK(sign)||!m?.drive?.name)return null;
    const read=name=>{
      const k='m:'+name+':pos',v=values?.[k],old=before?.[k];
      if(!Number.isInteger(v))return null;
      // Subtract each motor before combining a differential pair so that
      // either SDK counter can cross its signed 32-bit rollover.
      return before===undefined?v:Number.isInteger(old)?(v-old)|0:null;
    };
    const a=read(m.drive.name);
    if(a===null)return null;
    if(!m.second)return sign*a;
    if(!m.second.name||m.second.name===m.drive.name)return null;
    const b=read(m.second.name);
    if(b===null)return null;
    // On a stand with zero steering, both motors must count oppositely.
    // A dead encoder otherwise looks exactly like a pod at half speed.
    if(stand&&(a*b>=0||Math.min(Math.abs(a),Math.abs(b))<=Math.max(2,.2*Math.max(Math.abs(a),Math.abs(b)))))return null;
    return sign*(a-b)/2;
  }

  const standTicks=(m,values,sign,before)=>before==null?null:driveTicks(m,values,sign,before,true);

  // One sample in robot axes, as in the FTC swerve localizer. Measured pod
  // angles are degrees left from forward, heading is the signed IMU change
  // in degrees. Positions and centre (moduleLayout and turnCentre) are in
  // inches. Without a distance scale, report only mean module travel in ticks.
  function estimate({modules,positions,angles,ticks,inPerTick,heading,centre={x:0,y:0}}={}){
    const fail=problem=>({ok:false,problem});
    if(!keysOK(modules))return fail(layoutProblem);
    const scaled=inPerTick!=null,placed=scaled&&positions!=null,imu=heading!=null;
    if(imu&&!finite(heading))return fail('Wait for a fresh heading reading.');
    if(placed&&(!finite(centre?.x)||!finite(centre?.y)))return fail('Check the steering centre in Setup.');
    const rows=[];
    for(const {key,name} of modules){
      const angle=angles?.[key],count=ticks?.[key],scale=scaled?(typeof inPerTick==='number'?inPerTick:inPerTick[key]):1;
      if(!finite(count)||!finite(angle))return fail('Check the drive encoder and steering angle on '+(name||key)+'.');
      if(!finite(scale)||scale<=0)return fail('Check the drive distance scale on '+(name||key)+'.');
      const p=Array.isArray(positions)?positions.find(m=>m?.key===key):positions?.[key];
      if(placed&&(!finite(p?.x)||!finite(p?.y)))return fail('Place the '+(name||key)+' module in Setup.');
      rows.push({x:placed?p.x-centre.x:0,y:placed?p.y-centre.y:0,u:count*scale*Math.cos(angle*rad),v:count*scale*Math.sin(angle*rad)});
    }
    // Least-squares wheel rotation after removing the centroid's translation.
    // Two distinct positions are enough, even for modules on one axle.
    const sum=f=>rows.reduce((a,r)=>a+f(r),0),mean=k=>sum(r=>r[k])/rows.length;
    const x=mean('x'),y=mean('y'),u=mean('u'),v=mean('v'),r2=sum(r=>(r.x-x)**2+(r.y-y)**2);
    if(placed&&r2<1e-6)return fail('Check the swerve module locations in Setup.');
    const wheelTurn=placed?sum(r=>(r.x-x)*(r.v-v)-(r.y-y)*(r.u-u))/r2/rad:null;
    const turn=imu?heading:wheelTurn,dh=(turn??0)*rad;
    const forward=u+y*dh,left=v-x*dh;
    const spread=Math.max(...rows.map(r=>Math.hypot(r.u+r.y*dh-forward,r.v-r.x*dh-left)));
    if(![forward,left,spread,dh].every(finite))return fail('The swerve readings are outside the measurement range.');
    return {ok:true,problem:'',forward,left,turn,wheelTurn,spread,unit:scaled?'in':'ticks',source:imu?'drive-encoders-imu':'drive-encoders'};
  }

  // Stand test. Each record is one direction at one power. The runner
  // supplies signed drive travel and the magnitude of the actual drive
  // command after mixing (the differential pair's difference, not its sum).
  // Compare speed per unit duty, so a wheel already being trimmed does
  // not look weak merely because it was sent less power.
  function sample(modules,row){
    const power=row?.power,dir=row?.direction,seconds=row?.seconds;
    if(!(finite(power)&&power>0&&power<=1&&signOK(dir)&&finite(seconds)&&seconds>0))return {problem:'Check the test power, direction and time.'};
    const gains=[],speeds=[],duties=[];
    for(const m of modules){
      const count=row.ticks?.[m.key],sent=row.sent==null?power:row.sent[m.key],name=m.name||m.key;
      if(!finite(count)||!finite(sent)||!sent||Math.abs(sent)>1)return {problem:'Check the drive readings on '+name+'.'};
      if(dir*count<=2)return {problem:name+(dir*count< -2?' counted backwards. Check its drive direction.':' did not count enough travel. Check the wheel and encoder.')};
      const speed=dir*count/seconds,duty=Math.abs(sent),gain=speed/duty;
      if(!finite(gain))return {problem:'Check the encoder timing on '+name+'.'};
      gains.push(gain);speeds.push(speed);duties.push(duty);
    }
    const lo=Math.min(...gains),i=gains.indexOf(lo),peers=gains.filter((_,j)=>j!==i),ratio=lo/median(peers);
    if(ratio<.2)return {problem:(modules[i].name||modules[i].key)+' barely moved. Check for binding or a disconnected encoder.'};
    return {dir,power,speeds,duties,gains,i,ratio,agree:range(peers)<=.05*Math.max(...peers),even:range(gains)<=.05*Math.max(...gains)};
  }

  // The same outlier must occur in both directions. A proportional loss
  // persists over multiple powers. A ceiling appears only after the wheels
  // matched at a lower power, so limit every wheel equally in that case.
  function correction(modules,legs){
    if(legs.length<4)return null;
    const first=legs.findIndex(l=>!l.even);
    if(first<0||first%2)return null;
    const out=legs.slice(first),i=out[0].i,limited=first>0;
    if(!out.every(l=>l.i===i&&l.agree&&l.ratio<=.9))return null;
    if(limited&&legs.some(l=>range(l.duties)>.001))return null;
    const shares=out.map(l=>l.ratio*(limited?l.duties[i]:1));
    if(range(shares)>.05)return null;
    const fraction=+median(shares).toFixed(3),share=Math.max(.4,fraction);
    return {weak:modules[i].key,fraction,limited,balance:mapOf(modules,(_,j)=>!limited&&i===j?1:share)};
  }

  // May be called after each leg. Escalate only when the pair is complete
  // and accepted. Even on a hard stop keep the completed lower result for
  // review; unsafe always forbids another pulse.
  function balance(modules,rows){
    const result={ok:false,problem:'',unsafe:false,pending:false,balance:{},weak:null,fraction:null,limited:false,kept:null,failedPower:null};
    const fail=(problem,failedPower,unsafe=true)=>({...result,problem,failedPower,unsafe});
    if(!keysOK(modules))return fail(layoutProblem,null);
    result.balance=mapOf(modules,()=>1);
    if(!Array.isArray(rows)||!rows.length)return fail('No drive readings yet.',null,false);
    const legs=[];
    for(let i=0;i<rows.length;i+=2){
      const power=rows[i]?.power,a=sample(modules,rows[i]);
      if(a.problem)return fail(a.problem,power??null);
      if(power<=result.kept)return fail('Use increasing power for each pair of moves.',power);
      if(i+1===rows.length)return {...result,pending:true};
      const b=sample(modules,rows[i+1]);
      if(b.problem)return fail(b.problem,power);
      if(a.power!==b.power||a.dir===b.dir)return fail('Measure both directions at the same power.',power);
      const disagreement=a.gains.findIndex((g,j)=>Math.abs(g-b.gains[j])>.25*Math.max(g,b.gains[j]));
      if(disagreement>=0)return fail((modules[disagreement].name||modules[disagreement].key)+' responded differently in reverse. Check for drag.',power,false);
      if(legs.length){
        const previous=legs.slice(-2);
        for(const leg of [a,b]){
          const last=previous.find(l=>l.dir===leg.dir);
          const slow=leg.speeds.findIndex((v,j)=>v<=last.speeds[j]);
          if(slow>=0)return fail((modules[slow].name||modules[slow].key)+' did not gain speed at '+Math.round(power*100)+'% power.',power,false);
        }
      }
      legs.push(a,b);
      result.kept=power;result.ok=true;
      Object.assign(result,correction(modules,legs)||{weak:null,fraction:null,limited:false,balance:mapOf(modules,()=>1)});
    }
    return result;
  }
  return {driveSign,driveTicks,standTicks,estimate,balance};
});
