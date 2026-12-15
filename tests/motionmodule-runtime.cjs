'use strict';
// Torque's MotionModule link (src/motionmodule-link.cjs) against MotionModule's own Flask app as its installed runtime runs it,
// with simulated GPIO (tests/motionmodule-runtime.py): Torque's program put on with the team's hardware.py, selected, driven
// through /api/drive/control at up to 100 %, stopped, the team's program selected again, and Export's autonomous sent as its own
// folder. Needs MotionModule's source beside this repository and Flask in .cache/motionmodule-test-deps
// (python3 -m pip install --target .cache/motionmodule-test-deps "Flask>=3.1,<4" smbus2 pyserial).
require('./no-robot.cjs');process.env.DECK_NO_MOTIONMODULE='1';
const path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const MM=require('../src/motionmodule-link.cjs');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,what,ms=8000){const end=Date.now()+ms;while(Date.now()<end){try{const v=await fn();if(v)return v;}catch{}await wait(50);}throw Error('Timed out: '+what);}
(async()=>{
  const server=spawn(process.env.DECK_PYTHON||'python3',[path.join(__dirname,'motionmodule-runtime.py')],{env:process.env,stdio:['ignore','pipe','pipe']});
  let url='',stderr='';server.stderr.on('data',d=>stderr+=d);server.stdout.on('data',d=>{for(const line of d.toString().split(/\r?\n/)){try{url=JSON.parse(line).url||url;}catch{}}});
  try{
    await until(()=>url,'MotionModule runtime: '+stderr,20000);const host=new URL(url).host,state=async()=>(await fetch(url+'/__test_state')).json();
    assert.equal((await MM.find({saved:host}))?.host,host,'found at the saved address');
    const c=MM.client(host);
    // 1. Not on it yet: it goes on, with the team's hardware.py, and MotionModule restarts with it selected.
    assert.equal((await MM.ownCurrent(c,{})).current,false);let previous=null;
    const put=await MM.deployOwn(c,{remember:p=>previous=p});
    assert.deepEqual(previous,{program:'teleop/Mecanum',mode:'teleop'});assert.equal((await state()).active,'teleop/Torque');
    assert.equal((await MM.ownCurrent(c,{stamp:put.stamp})).current,true);
    // 2. Live: the manifest has the sample's wheel names, M goes through Torque's program, limited to 100 %.
    let manifest=null;const frames=[];const run=MM.runDebug(host,{c,mode:'own',onManifest:m=>manifest=m,onFrame:f=>frames.push(f)});
    await until(()=>manifest,'manifest');assert.deepEqual(manifest.motors.slice(0,4),['front_left','rear_left','front_right','rear_right']);
    assert.equal(run.send('M\tfront_right\t1'),true);
    await until(async()=>(await state()).outputs['3']===1.0,'front_right at 100 %');
    // Held past MotionModule's 500 ms watchdog: still on, because Torque sends it again.
    await wait(900);assert.equal((await state()).outputs['3'],1.0,'held through the watchdog');
    await until(()=>frames.at(-1)?.m?.[2]?.[2]===1.0,'frames show it');
    // Through the program directly: its own clamp holds too.
    await c.post('/api/drive/control',{name:'m1',value:1});assert.equal((await state()).outputs['1'],1.0,'robot.py limits to 100 % itself');
    assert.equal(run.send('X'),true);await until(async()=>Object.values((await state()).outputs).every(v=>v===0),'X stops every motor');
    run.send('M\trear_left\t-0.4');await until(async()=>(await state()).outputs['2']===-0.4,'rear_left');
    run.stop();assert.equal(await run.ended,'stopped');assert.ok(Object.values((await state()).outputs).every(v=>v===0),'stopped when the run ends');
    // Quiet: MotionModule's watchdog stops a motor Torque stops sending.
    await c.post('/api/drive/control',{name:'m4',value:0.3});await wait(800);assert.equal((await state()).outputs['4'],0,'watchdog');
    // 3. The team's program again.
    assert.deepEqual(await MM.selectBack(c,previous),{changed:true});assert.equal((await state()).active,'teleop/Mecanum');
    // 4. Export → Autonomous: its own folder, selected after the restart. (Never over a folder Torque did not put there: tests/motionmodule-link.test.cjs.)
    const auto=await MM.deployAutonomous(c,{route:'Left side',files:{'autonomous.py':'def create_autonomous(module, drive):\n    class R:\n        def run(self, stop):\n            pass\n    return R()\n'}});
    assert.equal(auto.id,'autonomous/Left_side');assert.equal((await state()).active,'autonomous/Left_side');
    assert.equal((await state()).hardware,false,'simulator must never open GPIO');
    console.log('PASS: MotionModule runtime: Torque program deployed with the team hardware.py and selected, live manifest and frames, 100 % limit in Torque and in robot.py, held through the watchdog, X and end stop, watchdog stop, team program selected again, autonomous folder sent.');
  }catch(e){console.error(stderr.slice(-3000));throw e;}
  finally{server.kill();}
})().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
