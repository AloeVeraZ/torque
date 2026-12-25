'use strict';
require('./no-robot.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const {createDrive}=require('../src/remote-drive.cjs');
const {fixture}=require('./fixtures/remote-sim.cjs');
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const neutral=()=>({axes:[0,0,0,0],buttons:Array(17).fill(0)});
async function driver(t,mode){
  const robot=fixture();
  let time=1000,stops=0,ticket;
  const drive=createDrive({...robot,teleop:mode||robot.teleop,now:()=>time,onStop:()=>stops++});
  t.after(()=>{drive.disconnect();robot.sim.stop();});
  async function request(action='input',pads=[neutral(),null],proof=ticket){
    const state=await drive.handle({action,ticket:proof,pads});
    ticket=state.ticket;
    await turn();await turn();await turn();
    return state;
  }
  await request('connect');
  return {request,sim:robot.sim,stops:()=>stops,advance:ms=>time+=ms};
}
test('the driver server refuses tools, missing fake transport and arbitrary actions',async t=>{
  assert.throws(()=>createDrive({...fixture(),teleop:'TorqueDebug'}),/TeleOp/);
  assert.throws(()=>createDrive({...fixture(),transport:null}),/simulated transport/);
  const {request,stops,sim}=await driver(t);
  await assert.rejects(request('restart'),/Unsupported/);
  assert.equal(stops(),1);assert.equal(sim.opState,'stopped');
});
test('an autonomous name cannot pass the TeleOp selection',async t=>{
  const {request,sim}=await driver(t,'Red Auto');
  assert.equal((await request()).ready,false);
  await assert.rejects(request('init'),/TeleOp/);
  assert.equal(sim.opState,'stopped');
});
test('centered controls and confirmed initialization are required',async t=>{
  for(const [action,pads] of [['init',[null,null]],['init',[{...neutral(),axes:[1,0,0,0]},null]],['start',[neutral(),null]]]){
    const {request,sim}=await driver(t);
    await assert.rejects(request(action,pads),/center/);
    assert.equal(sim.opState,'stopped');
  }
});
test('each input requires the last challenge, stale and malformed frames end the session',async t=>{
  for(const kind of ['expired','repeated','range','disconnect','stop']){
    const {request,advance,sim,stops}=await driver(t);
    const before=await request('init');await request('start');
    assert.equal(sim.opState,'running');
    if(kind==='expired')advance(501);
    if(kind==='stop')await request('stop');
    else{
      const pad=neutral();
      if(kind==='range')pad.axes[2]=1.01;
      await assert.rejects(request('input',[kind==='disconnect'?null:pad,null],kind==='repeated'?before.ticket:undefined));
    }
    assert.equal(stops(),1);assert.equal(sim.opState,'stopped');
    await assert.rejects(request('start'),/expired/);
    assert.equal(sim.opState,'stopped');
  }
});
test('a silent guest times out with no additional requests',async t=>{
  const {request,advance,sim,stops}=await driver(t);
  await request('init');await request('start');advance(500);
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(stops(),1);assert.equal(sim.opState,'stopped');
});

// The guest's page (web/remote/drive.js) with a fake page and host: what it sends for a pad.
test('the drive page takes a pad with no Guide button, and still sends 17 buttons',async()=>{
  const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),elements={},sent=[];let tickets=0;
  const element=id=>elements[id]??={textContent:'',disabled:false,hidden:false};
  const pad={index:0,id:'16 button pad',connected:true,mapping:'standard',axes:[0,0,0,0],buttons:Array.from({length:16},()=>({value:0}))};
  const context={AbortController,AbortSignal,setTimeout,clearTimeout,performance,location:{assign(){}},
    document:{hidden:false,hasFocus:()=>true,getElementById:element,addEventListener(){}},window:{addEventListener(){}},navigator:{getGamepads:()=>[pad]},
    fetch:async(_,o)=>{const body=JSON.parse(o.body);sent.push(body);return {status:200,json:async()=>({ticket:'t'+ ++tickets,connected:true,ready:true,phase:'stopped',mode:'TeleOp',telemetry:[]})};}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/remote/drive.js'),'utf8'),context);
  element('drive-connect').onclick();await new Promise(r=>setTimeout(r,120));
  const input=sent.find(b=>b.pads),status=element('drive-status').textContent;element('drive-stop').onclick();
  assert.equal(status,'Confirm the area is clear before pressing INIT.');assert.equal(input.pads[0].buttons.length,17);assert.equal(input.pads[0].buttons[16],0);
});
