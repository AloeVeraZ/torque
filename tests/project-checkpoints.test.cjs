'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {ProjectCheckpoints}=require('../src/project-checkpoints.cjs');
test('checkpoints follow the selected local file across restarts, preserve its CAD and never follow paths from a project',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'torque-project-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const a=path.join(dir,'team.json'),b=path.join(dir,'copy.json'),read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
  const json=JSON.stringify({deckSimulation:2,modelData:'CAD fixture',layouts:[{name:'Autonomous'}],calibration:{},robot:{}});
  const p=new ProjectCheckpoints(dir);
  await p.save('preset:startermecanum',a,json);
  const write=(host,id,step)=>host.write({setupId:id,file:a,robot:{drivetrain:'mecanum'},calibration:{step}});
  await Promise.all([write(p,'preset:startermecanum',1),write(p,'preset:startermecanum',2)]);
  const saved=await read(a);assert.equal(saved.calibration.step,2);assert.equal(saved.modelData,'CAD fixture');assert.deepEqual(saved.layouts,[{name:'Autonomous'}]);
  const restarted=new ProjectCheckpoints(dir);await write(restarted,'preset:startermecanum',3);
  await fs.copyFile(a,b);restarted.bind('two',b);await write(restarted,'two',4);
  assert.equal((await read(a)).calibration.step,3);assert.equal((await read(b)).calibration.step,4);
  assert.equal(await write(restarted,'unknown',0),null);
  await fs.writeFile(b,json+'  ');await assert.rejects(write(restarted,'two',5),/changed outside/);
  assert.deepEqual((await read(b)).calibration,{});
  // Reopening that same file as a fresh local setup transfers its binding.
  restarted.bind('three',b);assert.equal(await write(restarted,'two',6),null);
  await write(restarted,'three',7);await restarted.flush();assert.equal((await read(b)).calibration.step,7);
});
