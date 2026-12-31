(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.DeckCalibrationFile=api;
})(globalThis,()=>{
  'use strict';
  const format='Torque calibration',version=1;
  const ranges={shortTop:[.25,1],rampTime:[.06,.32],decel:[300,1400],coastTime:[.025,.18],leftLong:[-2,2],rightLong:[-2,2],minRolling:[.025,.25],leftLead:[-2,4],rightLead:[-2,4],approach:[.25,.8],top:[.15,1],least:[.03,.25],slowFrom:[20,150],brake:[0,.01],done:[.5,10],lag:[.005,.2],readMs:[0,1000]};
  const valid=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
  const turnFields=t=>Object.fromEntries(Object.entries(ranges).filter(([k,r])=>valid(t?.[k],...r)).map(([k])=>[k,t[k]]));
  // Keep the numeric report separate from the small set of settings we can apply.
  function numbers(v,depth=0){
    if(Number.isFinite(v))return v;
    if(!v||typeof v!=='object'||depth>=6)return;
    if(Array.isArray(v))return v.slice(0,100).map(x=>numbers(x,depth+1)).filter(x=>x!==undefined);
    const pairs=Object.entries(v).filter(([k])=>/^[a-zA-Z][\w-]{0,48}$/.test(k))
      .map(([k,x])=>[k,numbers(x,depth+1)]).filter(([,x])=>x!==undefined);
    if(pairs.length)return Object.fromEntries(pairs);
  }
  const stamp=p=>{
    const c=p.calibration?.chassis;
    return JSON.stringify([p.robot.drivetrain,p.robot.driveRpm,p.robot.wheelDiameterMm,p.robot.wheelPos,c?.byGeneral?.at,c?.turnTune,c?.comp?.at,c?.motion?.at]);
  };
  function settings(p,file){
    if(file?.format!==format||file.version!==version)throw Error('Choose a Torque calibration file (.torquecal).');
    if(p.controller!=='ftc'||file.drivetrain!==p.robot.drivetrain)throw Error('Choose a calibration for the same drivetrain as this robot.');
    const out={},s=file.settings;
    if(s?.turn){
      const t=turnFields(s.turn);
      if(['top','least','slowFrom','brake','done'].some(k=>t[k]===undefined)||t.minRolling>t.approach||t.approach>t.top||t.least>t.top)throw Error('Invalid turn settings.');
      if(s.turn.rampTime!==undefined&&(!t.rampTime||!t.decel||!t.shortTop||t.shortTop>t.top))throw Error('Invalid pivot ramp.');
      if(s.turn.decel!==undefined&&(!t.decel||!t.coastTime||!t.minRolling||!t.approach||
          ['left','right'].some(d=>!valid(t[d+'Lead']+t[d+'Long'],-2,4))))throw Error('Invalid IMU braking settings.');
      out.turn=t;
    }
    if(s?.wheels&&file.drivetrain==='mecanum'){
      out.wheels={};
      for(const key of ['frontLeft','frontRight','backLeft','backRight']){
        const w=s.wheels[key];
        if(!valid(w?.balance,.4,1)||!valid(w.kS,0,.6))throw Error('Invalid wheel settings.');
        out.wheels[key]={balance:w.balance,kS:w.kS};
      }
    }
    for(const axis of ['forward','strafe'])if(s?.[axis]!==undefined){
      if(!valid(s[axis],.1,300))throw Error('Invalid drive speed.');
      out[axis]=s[axis];
    }
    if(!Object.keys(out).length)throw Error('This report has no compatible autonomous settings. Choose another file or continue with defaults.');
    return out;
  }
  function active(p){
    const f=p.calibration?.chassis?.portable;
    if(f&&f.stamp===stamp(p))try{return settings(p,f);}catch{}
    return null;
  }
  function create(p){
    const c=p.calibration?.chassis||{},g=c.byGeneral?.source==='control-hub'?c.byGeneral:null;
    const tests={},s=active(p)||{};
    const rows=p.calibration?.tuningProgress?.['control-hub']?.rows||{};
    for(const [id,fields] of Object.entries({checks:['still','axis'],wheels:['motors','comp'],corners:['wheelMap'],hub:['axis','signs'],moves:['straight'],xy:['motion'],results:['health']})){
      const run=rows[id]?.run;
      if(run)tests[id]=numbers(Object.fromEntries(fields.map(k=>[k,run[k]])));
    }
    for(const row of Object.values(rows))for(const t of row?.run?.tests||[]){
      if(/^[a-z][a-z0-9-]+$/.test(t.id)&&t.readings)tests[t.id]=numbers(t.readings);
    }
    const profiles=c.turnTune,t=profiles?.[profiles.use||'standard']||profiles?.standard||profiles||g?.turnProfile;
    if(t?.at&&!t.none&&!t.powerOnly&&!profiles?.turnedRight&&!profiles?.leftChanged&&t.source!=='simulation'&&c.byGeneral?.source!=='simulation'){
      tests.turn=numbers(t);
      const fields=turnFields(t);
      if(['top','least','slowFrom','brake','done'].every(k=>k in fields))s.turn??=fields;
    }
    if(c.headingFinish&&!active(p)?.turn){
      const finish=globalThis.DeckSimFtc?.nativeTurn(p,globalThis.DeckChassisCal?.turnOf(c));
      if(finish?.which==='heading-finish')s.turn=turnFields(finish);
    }
    if(g){
      tests.speed=numbers(c.motion);
      const wheels={};
      for(const key of ['frontLeft','frontRight','backLeft','backRight']){
        const n=g.evidence?.wheels?.[key]?.name,balance=c.comp?.balance?.[n],kS=c.comp?.kS?.[n];
        if(n&&valid(balance,.4,1)&&valid(kS,0,.6))wheels[key]={balance,kS};
      }
      if(Object.keys(wheels).length===4&&p.robot.drivetrain==='mecanum')s.wheels??=wheels;
      const speeds=globalThis.DeckAutoCalibration?.simulationDrive(p);
      for(const axis of ['forward','strafe'])if(speeds?.[axis])s[axis]??=speeds[axis];
    }
    return {format,version,drivetrain:p.robot?.drivetrain,settings:s,tests};
  }
  function apply(p,text){
    if(text.length>2000000)throw Error('The calibration file is too large.');
    const s=settings(p,JSON.parse(text));
    const c=(p.calibration??={}).chassis??={};
    c.portable={format,version,drivetrain:p.robot.drivetrain,settings:s,stamp:stamp(p)};
    return s;
  }
  return {create,active,apply};
});
