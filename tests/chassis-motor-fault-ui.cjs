'use strict';
// Exercise the live-calibration UI against a local Torque Debug fixture, including a cable change after a pass.
require('./no-robot.cjs');
const {station}=require('./chassis-file-progress-ui.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'torque-motor-fault-'));
  const {app,page,errors}=await station(dir,path.join(dir,'robot.json'));
  try{
    await app.evaluate(()=>{global.__faults={0:'unplugged',3:'stalled'};global.__online=true;});
    await page.locator('[data-hardware-check=imu-still]:enabled').waitFor();
    await page.waitForSelector('#cal-debug[data-debug-run=running]',{state:'attached'});
    await page.click('[data-hardware-clear]');
    for(const id of ['imu-still','motor-encoder','wheel-map'])await page.check('[data-hardware-check='+id+']');
    await page.click('[data-hardware-general]');
    const row=(phase,state)=>page.locator('#cal-imucal [data-phase='+phase+']'+(state?'[data-state='+state+']':''));
    await row('checks','done').waitFor();
    await row('wheels','failed').waitFor({timeout:100000});
    await row('corners','blocked').waitFor();
    const why=await row('wheels').getAttribute('title');
    assert.match(why,/front_left[^.]*port 0[^.]*current/i);
    assert.match(why,/back_right[^.]*port 3[^.]*drew/i);
    const pulses=await app.evaluate(()=>global.__pulses);
    assert.deepEqual([...new Set(pulses.flatMap(p=>p.ports))].sort(),[0,1,2,3]);
    assert.ok(pulses.every(p=>p.ports.length===1),'no combined-wheel motion with an unverified motor');
    const prompt=page.locator('dialog.debug-prompt[open]');
    assert.match(await prompt.innerText(),/port 0/);assert.match(await prompt.innerText(),/port 3/);
    await prompt.getByRole('button',{name:'Close',exact:true}).click();
    await row('wheels').getByRole('button',{name:'Motor and encoder response',exact:true}).click();
    const details=page.locator('[data-fca-detail-view=wheels]:visible');
    assert.match(await details.innerText(),/Powered current/);
    assert.match(await details.innerText(),/Encoder travel/);
    if(process.env.DECK_SHOTS){await fs.mkdir(process.env.DECK_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.DECK_SHOTS,'motor-ports.png')});}
    await app.evaluate(()=>{global.__faults={};});
    await row('wheels').locator('[data-fca-rerun]').click();
    await row('wheels','done').waitFor({timeout:85000});
    await app.evaluate(()=>{global.__faults={2:'unplugged'};global.__pulses=[];});
    await row('corners').locator('[data-fca-rerun]').click();
    await row('wheels','failed').waitFor({timeout:85000});
    assert.match(await row('wheels').getAttribute('title'),/back_left[^.]*port 2[^.]*current/i);
    assert.ok((await app.evaluate(()=>global.__pulses)).every(p=>p.ports.length===1));
    assert.deepEqual(errors,[]);
    console.log('All four ports checked. Two separate faults located, repair passed, and wheel mapping caught a new cable fault before combined motion.');
  }finally{await app.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
