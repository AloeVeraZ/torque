'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const I=require('../ui/imu-drive-cal.js');

const names=['lf','rf','lb','rb'],forward=[-1,1,-1,1];
const line={axis:'Z',sign:1,error:3,goal:4,scales:[-.02,.02,-.02,.02]};
const proof={distance:4,turn:2.6,correction:.015,reached:true};

// A fake Torque Debug link. Only the matching pulse ID supplies the stop time and line readings.
async function sample({pattern=forward,power=.25,request=line,options={},reply={}}={}){
  const sent=[],values={'i:imu:yaw':0,'i:imu:age':0};
  let ms=0,listener,cp;
  const clock={now:()=>ms/1000,wait:async dt=>{ms+=dt;listener({t:ms,cp},values);}};
  const link={running:()=>true,values:()=>values,send(command){
    sent.push(command);
    if(command.startsWith('A\t'))cp={id:Number(command.split('\t')[1]),done:true,problem:'',
      samples:[[0,0,0,0,0],[.143,-200,200,-200,200]],line:proof,...reply};
    return true;
  }};
  const run=I.createRun({names,clock,link,imuKind:'hub',imuName:'imu',yaw:I.yawReader('hub','imu'),
    general:true,boundedPulse:true,chassisPulseLine:true,listen(fn){listener=fn;return ()=>{listener=null;};},...options});
  const result=await run.sample(pattern,.3,power,request===null?undefined:request);
  assert.equal(listener,null);
  assert.equal(sent.at(-1),'X');
  return {result,pulses:sent.filter(c=>c!=='X').map(c=>c.split('\t'))};
}

test('line pulses pass signed wheel powers and calibration to the Hub and return the actual stop time',async()=>{
  const {result,pulses}=await sample({power:[.22,.25,.21,.24]});
  assert.equal(result.ok,true,result.text);
  assert.equal(pulses.length,1);
  const [command,id,ms,target,...fields]=pulses[0];
  assert.deepEqual([command,ms,target],['A','300','imu:imu']);assert.ok(Number.isInteger(+id));
  assert.deepEqual(fields.slice(0,8).map((v,i)=>i%2?Number(v):v),['lf',-.22,'rf',.25,'lb',-.21,'rb',.24]);
  assert.deepEqual(fields.slice(8,10),['line','Z']);
  assert.deepEqual(fields.slice(10).map(Number),[1,3,4,-.02,.02,-.02,.02]);
  assert.deepEqual(result.line,proof);assert.equal(result.ran,.143);
});

test('only feedback lines with an advertised maximum can trim individual wheels above 25%',async()=>{
  for(const max of [.3,.35,.8]){
    const top=Math.min(max,.35),power=[.25,.28,top,.27];
    const {result,pulses}=await sample({power,options:{chassisPulseLineMax:max}});
    assert.equal(result.ok,true,result.text);assert.equal(pulses.length,1);
    assert.deepEqual(pulses[0].slice(4,12).filter((v,i)=>i%2).map(Number),[-.25,.28,-top,.27]);
    assert.equal(pulses[0][12],'line');assert.deepEqual(result.line,proof);
  }
  const power=[.25,.25,.31,.25],options={chassisPulseLineMax:.35};
  for(const input of [
    ...[undefined,null,'0.35',Infinity,NaN,.25,.3].map(max=>({options:{chassisPulseLineMax:max}})),
    {options:{chassisPulseLineMax:.9},power:[.25,.25,.351,.25]},
    {options:{chassisPulseLineMax:.3099},power:[.25,.25,.3098,.25]},
    {options:{...options,chassisPulseLine:false}},{options:{...options,pulseMax:.3}},
    {options,request:null},{options,power:.31}
  ]){
    const {result,pulses}=await sample({power,...input});
    assert.deepEqual(pulses,[],JSON.stringify(input));assert.equal(result.ok,false);
  }
});

test('a reverse line carries its signed goal, even when the Hub times out short of it',async()=>{
  const back={distance:-2.8,turn:-1,correction:.01,reached:false};
  const {result,pulses}=await sample({pattern:forward.map(v=>-v),request:{...line,goal:-4,error:-3},
    reply:{line:back,samples:[[0,0,0,0,0],[.3,140,-140,140,-140]]}});
  assert.equal(result.ok,true,result.text);
  assert.deepEqual(pulses[0].slice(4,12).filter((v,i)=>i%2).map(Number),[.25,-.25,.25,-.25]);
  assert.deepEqual(pulses[0].slice(14).map(Number),[1,-3,-4,...line.scales]);
  assert.deepEqual(result.line,back);
});

test('invalid line settings and unsupported helpers never start a motor',async()=>{
  const malformed=[{axis:'Q'},{axis:'Z\t1'},{sign:0},{error:NaN},{error:15.1},{error:-15.1},
    {goal:0},{goal:-.09},{goal:18.1},{goal:-19},{scales:[.02,.02,.02]},{scales:[.02,.02,.02,0]},{scales:[.02,NaN,.02,.02]},{scales:[.02,.02,.02,2]}];
  for(const input of [
    {options:{chassisPulseLine:false}},{options:{boundedPulse:false,sim:true}},{options:{imuKind:'pinpoint'}},
    {pattern:[-1,0,-1,1]},{pattern:[-1,.5,-1,1]},
    ...[.26,[.25,.25,.26,.25],[.2,.2,.2],[.2,.2,0,.2],[.2,-.2,.2,.2],[.2,.2,.2,Infinity]].map(power=>({power})),
    ...malformed.map(fields=>({request:{...line,...fields}}))
  ]){
    const {result,pulses}=await sample(input);
    assert.deepEqual(pulses,[],JSON.stringify(input));assert.equal(result.ok,false);
  }
});

test('line pulses require Hub evidence and never replay a partially driven move after a watchdog cut',async()=>{
  for(const reply of [{line:undefined},{line:{...proof,distance:null}},{line:{...proof,turn:NaN}},
    {line:{...proof,correction:Infinity}},{line:{...proof,reached:undefined}},{id:-1},
    {samples:[[0,0,0,0,0],[null,-10,10,-10,10]]},{samples:[[0,0,0,0,0],[1,-10,10,-10,10]]},
    {problem:'Torque Debug disconnected.',samples:[[0,0,0,0,0],[.02,-10,10,-10,10]]}]){
    const {result,pulses}=await sample({reply});
    assert.equal(pulses.length,1);assert.equal(result.ok,false,JSON.stringify(reply));
  }
});

test('ordinary pulses still work at their original power and duration without line support',async()=>{
  const {result,pulses}=await sample({options:{chassisPulseLine:false},request:null,power:.4,reply:{line:undefined}});
  assert.equal(result.ok,true,result.text);assert.equal(result.ran,.3);
  assert.equal(pulses.length,1);assert.equal(pulses[0].length,12);
});

test('bounded wheel trims do not add a line command to an older helper',async()=>{
  const {result,pulses}=await sample({options:{chassisPulseLine:false},request:null,power:[.2,.21,.22,.23],reply:{line:undefined}});
  assert.equal(result.ok,true,result.text);
  assert.equal(pulses.length,1);assert.equal(pulses[0].length,12);
  assert.deepEqual(pulses[0].slice(4).filter((v,i)=>i%2).map(Number),[-.2,.21,-.22,.23]);
});
