'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const I=require('../ui/imu-drive-cal.js');

const bias={right:-.12,forward:.07,up:.98};
const rest=Array.from({length:8},()=>({...bias}));
const motion=(right,forward)=>Array.from({length:7},(_,i)=>({
  right:bias.right+right,forward:bias.forward+forward,up:bias.up,elapsed:(i+1)*.02
}));

test('robot-frame launch and reverse identify all four directions after removing the rest offset',()=>{
  for(const [dir,r,f] of [['left',-.18,0],['right',.18,0],['front',0,.18],['back',0,-.18]]){
    const outbound=I.launchDirection(rest,motion(r,f),.15,-1),reverse=I.launchDirection(rest,motion(-r,-f),.15,2);
    assert.equal(outbound,dir);
    assert.equal(I.confirmedTranslation({accelDirection:outbound},{accelDirection:reverse}),dir);
    assert.equal(I.confirmedTranslation({accelDirection:outbound},{accelDirection:outbound}),null);
    assert.equal(I.confirmedTranslation({accelDirection:outbound},{}),null);
  }
});

test('weak motion, mixed axes, bad timing, rotation, one impact and braking alone are inconclusive',()=>{
  const forward=motion(0,.25),zero=motion(0,0);
  for(const samples of [motion(0,.015),motion(.2,.14),forward.slice(4),forward.slice(0,2),
    zero.map((s,i)=>i===2?forward[i]:s),forward.map(s=>({...s,rotating:true})),forward.map(s=>({...s,up:1.35})),
    zero.concat(forward.map(s=>({...s,elapsed:.15+s.elapsed}))),forward.map(s=>({...s,right:null}))]){
    assert.equal(I.launchDirection(rest,samples,.15,0),null);
  }
  assert.equal(I.launchDirection(rest,forward,.15,10),null);
  assert.equal(I.launchDirection([...rest,{...bias,right:0}],forward,.15,0),null);
});

test('turns need an absolute heading sign, opposite return and adequate repeatability',()=>{
  const turn=(dYaw,turnSign)=>({dYaw,turnSign});
  assert.equal(I.confirmedTurn(turn(10,1),turn(-12,1)),'left');
  assert.equal(I.confirmedTurn(turn(10,-1),turn(-12,-1)),'right');
  for(const [a,b] of [[turn(10,null),turn(-12,null)],[turn(10,1),turn(12,1)],[turn(10,1),turn(-1,1)],
    [turn(10,1),turn(-5,1)],[turn(10,1),turn(-10,-1)]]){
    assert.equal(I.confirmedTurn(a,b),null);
  }
});

test('the same physical left turn has opposite body Z on an inverted hub',()=>{
  for(const [roll,body] of [[0,1],[180,-1]]){
    const read=I.yawReader('hub','imu',{axis:'Z',sign:1});
    const values=yaw=>({'i:imu:yaw':yaw,'i:imu:pitch':0,'i:imu:roll':roll});
    read(values(10),0);
    assert.ok(Math.abs(read(values(40),.2)-body*30)<1e-6);
    assert.equal(I.confirmedTurn({dYaw:body*30,turnSign:body},{dYaw:-body*30,turnSign:body}),'left');
  }
});

test('one observed translation orients clean unlabelled launch pairs, including an inverted or sideways hub',()=>{
  for(const axis of ['X','Y','Z'])for(const sign of [1,-1]){
    const i='XYZ'.indexOf(axis),gravity=[0,0,0];gravity[i]=sign;
    const sample=(x,y,elapsed)=>{
      const raw=gravity.slice();raw[(i+1)%3]+=x;raw[(i+2)%3]+=y*sign;
      return {raw,gravity,axis,elapsed};
    };
    const rest=Array.from({length:8},()=>sample(0,0,0)),angle=.72;
    const vector=(x,y)=>I.launchVector(rest,Array.from({length:7},(_,i)=>sample(.25*x,.25*y,(i+1)*.02)),.15,0);
    const directions={front:[Math.cos(angle),Math.sin(angle)],right:[Math.sin(angle),-Math.cos(angle)],
      back:[-Math.cos(angle),-Math.sin(angle)],left:[-Math.sin(angle),Math.cos(angle)]};
    const measured=Object.fromEntries(Object.entries(directions).map(([d,[x,y]])=>[d,I.confirmedVector({accelVector:vector(x,y)},{accelVector:vector(-x,-y)})]));
    for(const dir of Object.keys(directions)){
      const anchor=I.headingAnchor(measured[dir],dir);
      for(const [other,v] of Object.entries(measured))assert.equal(I.anchoredDirection(anchor,v),other);
      assert.equal(I.anchoredDirection(anchor,vector(Math.cos(angle+.6),Math.sin(angle+.6))),null,'diagonal relative to robot');
      assert.equal(I.anchoredDirection(anchor,{...measured.front,frame:'changed'}),null);
    }
    assert.equal(I.confirmedVector({accelVector:measured.front},{accelVector:measured.right}),null);
    assert.equal(I.headingAnchor(measured.front,'none'),null);
    const bump=Array.from({length:7},(_,i)=>({...sample(.2,0,(i+1)*.02),gravity:[.1,.1,.1]}));
    assert.equal(I.launchVector(rest,bump,.15,0),null,'gravity tilted before the sensor read the launch');
  }
});

test('a bounded pulse uses its own clock, excludes brake frames and rejects a repeated sensor sample',async()=>{
  for(const mode of ['live','replayed','old hub','gravity only']){
    let now=0,listener,cp;
    const values=()=>({'i:imu:yaw':0,'i:imu:age':0});
    const clock={now:()=>now,wait:async ms=>{
      const until=now+ms/1000;
      while(now<until-1e-8){
        now=Math.min(until,now+.02);
        const elapsed=cp?now-cp.at:0;
        if(cp){cp.samples.push([elapsed,0,0,0,0]);cp.done=elapsed>=.19;}
        const reading={t:100+now,right:0,forward:cp?(cp.done?-.5:.2):0,up:1,axisGravity:-1};
        if(mode==='replayed'&&cp)reading.t=100+cp.at;
        if(mode==='gravity only')reading.forward=null;
        listener?.({t:now*1000,cp}, {...values(),reading});
      }
    }};
    const link={values,running:()=>true,send:line=>{
      if(line.startsWith('A\t'))cp={id:+line.split('\t')[1],at:now,startTime:mode==='old hub'?undefined:100+now,done:false,samples:[]};
      return true;
    }};
    const run=I.createRun({general:true,boundedPulse:true,names:['lf','rf','lb','rb'],imuName:'imu',imuKind:'hub',yaw:I.yawReader('hub','imu'),
      acceleration:v=>v.reading,headingSignFor:()=>1,clock,link,listen:fn=>{listener=fn;return ()=>{listener=null;};}});
    const out=await run.sample([1,1,1,1],.2,.25);
    assert.ok(out.ok,out.text);assert.equal(out.turnSign,-1);
    assert.equal(out.accelDirection,mode==='live'?'front':null,mode);
  }
});
