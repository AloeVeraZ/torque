'use strict';
require('./no-robot.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../ui/sim-config.js'),W=require('../ui/sim-wiring.js'),S=require('../ui/swerve-checks.js');
const layouts=['coaxSwerve2','kiwiSwerve','coaxSwerve','diffSwerve2','diffSwerve3','diffSwerve'];
const rad=Math.PI/180,map=(mods,f)=>Object.fromEntries(mods.map((m,i)=>[m.key,f(m,i)]));
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' vs '+b);

// An isolated clock and encoder bench. Drive distance is the integral of
// wheel speeds with a short coast after power-off. A turn uses each
// wheel's tangential velocity at its own radius to advance the IMU.
function bench(drivetrain,opt={}){
  const robot=C.robot({drivetrain},'ftc'),modules=W.swerveFeedback({robot}).modules;
  const positions=C.moduleLayout(robot),centre=C.turnCentre(robot),signs=map(modules,(_,i)=>i%2?1:-1);
  const angles=map(modules,()=>0),counts=map(modules,()=>0),commands=[],listeners=new Set(),words=[];
  const zero=()=>map(modules,()=>0);
  let time=0,power=zero(),coast=zero(),x=0,y=0,h=0,frame=0;
  const values=()=>{
    const v={};
    for(const m of modules){
      const count=opt.frozen===m.key?0:opt.oneTick===m.key?Math.sign(counts[m.key]):Math.round(counts[m.key]);
      const n=count*signs[m.key],steer=m.second?Math.round(angles[m.key]*10):0;
      v['m:'+m.drive.name+':pos']=1700+steer+n;
      if(m.second)v['m:'+m.second.name+':pos']=-1230+steer-(opt.silentB===m.key?0:n);
    }
    if(opt.missing)delete v['m:'+modules[0].drive.name+':pos'];
    return v;
  };
  const link={values,listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);}};
  const sleep=async ms=>{
    time+=ms;
    const ds=positions.map(p=>{
      const speed=power[p.key]||coast[p.key];
      const d=28*ms/1000*(opt.response?.(p.key,speed)??speed);
      counts[p.key]+=d*100;
      return {f:d*Math.cos(angles[p.key]*rad),l:d*Math.sin(angles[p.key]*rad),p};
    });
    coast=zero();
    if(opt.floor){
      const turning=ds.some(d=>Math.abs(d.f-ds[0].f)>.001||Math.abs(d.l-ds[0].l)>.001);
      if(turning)h+=ds.reduce((s,{p,l,f})=>s+(p.x*l-p.y*f)/(p.x*p.x+p.y*p.y),0)/ds.length/rad;
      else{x+=ds[0].f;y+=ds[0].l;}
    }
    if(opt.lostAt&&time>=opt.lostAt)return;
    const f={t:time};frame++;
    if(opt.frame)opt.frame(f,frame);
    for(const fn of listeners)fn(f,values());
  };
  const c={modules,positions,centre,floor:!!opt.floor,independent:!!opt.external,link,sleep,now:()=>time,stopped:()=>time>=opt.stopAt,
    sign:m=>signs[m.key],angle:m=>angles[m.key]+(opt.driftAt&&time>=opt.driftAt?(opt.drift??15):0),
    steer:target=>{if(!opt.unsettled)Object.assign(angles,target);},
    drive(target,v,thrust){power=thrust;commands.push({at:time,thrust});},
    off(){if(opt.floor&&Object.values(power).some(Boolean))coast=power;power=zero();},
    standMs:()=>400,travelMs:()=>1200,inPerTick:.01,shares:map(modules,()=>1),maxPower:.35,goal:4,
    say:s=>words.push(s),sensor:()=>()=>({heading:opt.heading?.(h,time)??h,pose:opt.external&&!(time>=opt.lostPose)?{x:x*(opt.tracking??1),y,h}:null})};
  const inactive=()=>{assert.equal(listeners.size,0);assert.deepEqual(power,zero());};
  return {c,commands,words,inactive};
}

for(const key of layouts){
  test(key+' computes opposite turn tangents for its own module locations',()=>{
    const {modules,positions,centre}=bench(key).c,table=S.layout(modules,positions,centre);
    assert.equal(Object.keys(table).length,modules.length);
    const radius=Math.max(...positions.map(p=>Math.hypot(p.x,p.y)));
    for(const p of positions){
      const a=table[p.key];assert.ok(Math.abs(a.angle)<=90&&Math.abs(a.turn)<=1&&a.turn!==0);
      close(a.turn*Math.cos(a.angle*rad),-p.y/radius);
      close(a.turn*Math.sin(a.angle*rad),p.x/radius);
    }
  });
  test(key+' checks every pod on the stand in both directions, detecting a 40% wheel',async()=>{
    for(const limited of [null,false,true]){
      const weak=C.modulesOf(key).at(-1).key;
      const {c,commands,words,inactive}=bench(key,{response:(k,p)=>k!==weak||limited===null?p:limited?Math.sign(p)*Math.min(.4,Math.abs(p)):p*.4});
      const r=await S.balance({...c,...S.create(c)});inactive();
      assert.equal(r.state,'done',r.text);assert.equal(r.kept,.45);
      assert.equal(r.warning,limited!==null);
      assert.deepEqual(r.rows.map(t=>t.direction*t.power),[.25,-.25,.35,-.35,.45,-.45]);
      for(const m of c.modules){
        const expected=limited===null||!limited&&m.key===weak?1:.4;
        assert.ok(Math.abs(expected-r.balance[m.key])<.005,r.text);
      }
      assert.ok(words.length>=6);
      assert.ok(commands.length&&commands.every(x=>Object.values(x.thrust).every(v=>Math.abs(v)<=.45)));
    }
  });
  test(key+' executes paired floor moves with drive-only and independent positions',async()=>{
    for(const external of [false,true])for(const kind of ['forward','left','turn']){
      const {c,commands,inactive}=bench(key,{external,floor:true});const run={...c,...S.create(c)};
      assert.equal((await S.still(run)).state,'done');assert.equal(commands.length,0);
      const r=await S.pairs(run,kind);inactive();
      assert.equal(r.state,'done',r.text);assert.ok(r.kept>=.25,r.text);
      if(kind==='left')assert.deepEqual(r.readings.map(x=>x.power),[.25,.30,.35]);
      for(const pair of r.readings){
        assert.equal(pair.legs.length,2);
        for(const leg of pair.legs){
          assert.equal(leg.external,external);assert.equal(leg.estimate.unit,'in');
          if(kind==='turn')assert.ok(Math.abs(leg.heading)>40);
          else assert.ok(Math.abs(leg.measured-4)<.6);
        }
      }
      assert.ok(commands.length&&commands.every(x=>Object.values(x.thrust).every(v=>Math.abs(v)<=.35)));
    }
  });
}

test('an invalid layout or repeated drive port cannot start a pulse',()=>{
  const {c,commands}=bench('diffSwerve3',{floor:true});
  assert.throws(()=>S.layout(c.modules.slice(0,1),c.positions),/pod count/);
  assert.throws(()=>S.layout(c.modules,c.positions.slice(0,1)),/position/);
  const at=c.positions.map(p=>({...p,x:1,y:2}));assert.throws(()=>S.layout(c.modules,at),/share a position/);
  assert.throws(()=>S.create({...c,sign:()=>0}),/directions/);
  c.modules[1].second.name=c.modules[0].drive.name;
  assert.throws(()=>S.create(c),/different name/);
  assert.equal(commands.length,0);
});

test('a still check requires live and stationary IMU data and never powers a motor',async()=>{
  for(const opt of [{lostAt:200},{stopAt:160},{frame:f=>{delete f.t;}},{heading:()=>NaN},{heading:(_,t)=>t*.002},
    {frame:f=>f.t=1},{frame:(f,k)=>{if(k===5)f.t=0;}},{frame:(f,k)=>{if(k===6)f.hubUnresponsive=true;}}]){
    const {c,commands,inactive}=bench('coaxSwerve2',opt);
    await assert.rejects(S.still(c),/reading|IMU|still|[Ss]topped/);inactive();assert.equal(commands.length,0);
  }
});

test('failed preflight never drives, interrupted moves cut power and remove the listener',async()=>{
  for(const [opt,why,started] of [
    [{frame:f=>{delete f.t;}},/reading/,false],[{heading:()=>NaN},/heading|IMU/i,false],
    [{external:true,lostPose:120},/heading|position/i,false],[{external:true,lostPose:400},/position|heading/i,true],
    [{missing:true},/encoder/,false],[{unsettled:true},/settle/,false],[{lostAt:160},/paused/,false],
    [{stopAt:120},/stopped/,false],[{stopAt:400},/stopped/,true],[{lostAt:400},/paused/,true],
    [{driftAt:400},/steering angle/,true],[{frame:(f,k)=>{if(k===10)f.hubUnresponsive=true;}},/Control Hub/,true],
    [{frame:(f,k)=>{if(k===10)f.t+=350;}},/paused/,true],[{response:()=>0},/did not confirm/,true],
    [{external:true,tracking:0},/disagree/,true],[{heading:(_,t)=>t>360?20:0},/expected path/,true]
  ]){
    const {c,commands,inactive}=bench('coaxSwerve',{floor:true,...opt});
    await assert.rejects(S.create(c).leg({power:.25,direction:1,kind:opt.unsettled?'left':'forward',goal:4}),why);
    inactive();assert.equal(commands.length>0,started,JSON.stringify(opt));
  }
});

test('no higher power follows a failed pair and a partial stand check stops the run',async()=>{
  const {c}=bench('diffSwerve3'),levels=[];
  const result=await S.balance({...c,leg:async({power,direction})=>{
    levels.push(power);return {seconds:1,ticks:map(c.modules,()=>direction*Math.min(.35,power)*1000)};
  }});
  assert.ok(result.warning);assert.equal(result.kept,.35);assert.equal(result.failedPower,.45);assert.equal(levels.length,6);
  const half=bench('diffSwerve2',{silentB:'right'});
  await assert.rejects(S.balance({...half.c,...S.create(half.c)}),/both motors/);half.inactive();
  const stalled=bench('kiwiSwerve',{response:(key,p)=>key==='front'?0:p});
  const fail=await S.balance({...stalled.c,...S.create(stalled.c)});
  assert.equal(fail.state,'failed');assert.equal(fail.rows.length,1);stalled.inactive();
});

test('a later speed miss keeps the lower verified step, and overshoot and undershoot adjust each direction separately',async()=>{
  const attempts=[],config={goal:4,maxPower:.35,say:()=>{},leg:async leg=>{
    attempts.push(leg);
    return {seconds:.6,heading:0,measured:4+leg.direction*.15,side:0};
  }};
  const result=await S.pairs(config,'forward');assert.ok(result.warning);assert.equal(result.kept,.25);assert.equal(result.failedPower,.30);
  assert.deepEqual(attempts.map(p=>p.power),[.25,.25,.30,.30]);
  assert.ok(attempts[2].trim>attempts[0].trim&&attempts[3].trim<attempts[1].trim);
  await assert.rejects(S.pairs({...config,maxPower:.20},'forward'),/stand/);
  await assert.rejects(S.pairs({...config,leg:async()=>({seconds:.6,heading:0,measured:9,side:0})},'forward'),/too far/);
});

test('turns must be consistent with the IMU and every module must confirm rotation',async()=>{
  for(const [opt,why] of [[{frozen:'frontLeft'},/pod|encoder/i],[{heading:h=>h*3},/disagree/],[{heading:h=>-h},/wrong way|confirm/]]){
    const {c,inactive}=bench('coaxSwerve',{floor:true,...opt});
    await assert.rejects(S.create(c).leg({kind:'turn',direction:1,power:.25,goal:45,trim:4}),why);
    inactive();
  }
});

test('a confirmed weak module is balanced on the subsequent floor drive',async()=>{
  for(const key of layouts){
    const slow=C.modulesOf(key).at(-1).key,response=(name,power)=>name===slow?.4*power:power;
    const stand=bench(key,{response});
    const fit=await S.balance({...stand.c,...S.create(stand.c)});stand.inactive();
    assert.equal(fit.state,'done');assert.ok(fit.warning);
    const {c,commands,inactive}=bench(key,{floor:true,response});
    c.shares=fit.balance;
    const leg=await S.create(c).leg({kind:'forward',direction:1,power:.25,goal:2,trim:.15});inactive();
    assert.ok(leg.measured>1.8&&leg.measured<2.3);
    assert.ok(Math.abs(leg.heading)<.05);assert.ok(Math.abs(leg.side)<.01);
    for(const {thrust} of commands)for(const m of c.modules){
      const power=thrust[m.key];assert.ok(power>0&&power<=.25);
      assert.ok(Math.abs(response(m.key,power)-response(slow,thrust[slow]))<.001,'allow encoder count rounding');
    }
  }
});

test('one valid tick and then silence cannot pass a turn or a short translation',async()=>{
  for(const kind of ['turn','left','forward'])for(const key of layouts){
    const oneTick=C.modulesOf(key)[0].key;
    const {c,inactive}=bench(key,{floor:true,oneTick});
    await assert.rejects(S.create(c).leg({kind,direction:1,power:.25,goal:kind==='turn'?45:1,trim:kind==='turn'?4:.2}),/pod|wheel|encoder|travel|centre/i);
    inactive();
  }
});

test('the estimate follows the measured steering angle while rolling and checks alignment during coast',async()=>{
  for(const key of layouts){
    const r=bench(key,{floor:true,driftAt:410,drift:5});
    const leg=await S.create(r.c).leg({kind:'forward',direction:1,power:.25,goal:4,trim:.25});
    assert.ok(leg.side>.22&&leg.side<.36,String(leg.side));r.inactive();
    const coast=bench(key,{floor:true,driftAt:1000});
    await assert.rejects(S.create(coast.c).leg({kind:'forward',direction:1,power:.25,goal:4,trim:.25}),/steering angle/);
    coast.inactive();
  }
});

test('only a stable 45° sweep unlocks the longer pivot, with no power above stand results',async()=>{
  for(const maxPower of [.25,.35])for(const miss of ['',20,30,45,90]){
    const calls=[];
    const out=await S.turns({maxPower,say(){},async leg({goal,power,direction}){
      calls.push([goal,power,direction]);
      const error=goal===miss&&(goal!==45||power===maxPower)?4:0;
      return {heading:direction*(goal+error),seconds:goal/(150*power)};
    }});
    assert.ok(calls.every(([,power])=>power<=maxPower));
    assert.equal(calls.some(([g])=>g===90),!miss||miss===90);
    assert.equal(out.kept,miss===20||miss===30?0:miss===45?(maxPower===.25?0:.30):maxPower);
    assert.equal(out.warning,!!miss);
    for(let i=0;i<calls.length;i+=2)assert.deepEqual(calls[i+1],[...calls[i].slice(0,2),-1]);
  }
});

test('a short turn cannot use the long pivot cutoff, even with a bad IMU',async()=>{
  const {c,inactive}=bench('kiwiSwerve',{floor:true,heading:h=>h>0?36:0});
  await assert.rejects(S.create(c).leg({kind:'turn',direction:1,power:.25,goal:20}),/wrong way|centre/);
  inactive();
});
