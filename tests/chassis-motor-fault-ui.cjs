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
    await page.locator('#cal-imucal [data-fca=start]:enabled').click();
    const row=(phase,state)=>page.locator('#cal-imucal [data-phase='+phase+']'+(state?'[data-state='+state+']':''));
    await row('checks','done').waitFor();
    const picture=page.locator('[data-run-still]:visible img');
    await picture.waitFor();
    await picture.evaluate(img=>img.decode());
    const original=await picture.elementHandle(),bounds=await picture.boundingBox();
    const frame=await page.locator('[data-run-still]').boundingBox();
    assert.ok(bounds.width>=frame.width-2&&bounds.height>=frame.height-2);
    await page.locator('[data-run-wheels] [data-grade]').first().waitFor();
    assert.ok(await original.evaluate(img=>img.isConnected&&img===document.querySelector('[data-run-still] img')));
    assert.equal(await page.locator('[data-run-model] canvas:visible').count(),0);
    if(process.env.DECK_SHOTS){await fs.mkdir(process.env.DECK_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.DECK_SHOTS,'static-wheel-preview.png')});}
    const expand=page.getByRole('button',{name:'Expand preview'}),full=page.getByRole('dialog',{name:'Motor and encoder response'});
    await expand.click();await full.waitFor();
    assert.ok(await full.getByRole('button',{name:'Stop',exact:true}).isVisible());
    if(process.env.DECK_SHOTS)await page.screenshot({path:path.join(process.env.DECK_SHOTS,'expanded-wheel-preview.png')});
    const size=await full.boundingBox(),viewport=await page.evaluate(()=>[innerWidth,innerHeight]);
    assert.ok(Math.abs(size.width-viewport[0])<2&&Math.abs(size.height-viewport[1])<2,JSON.stringify({size,viewport}));
    await page.keyboard.press('Escape');await full.waitFor({state:'hidden'});
    await expand.click();
    await row('wheels','failed').waitFor({timeout:100000});
    await full.waitFor({state:'hidden'});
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
    await prompt.getByRole('button',{name:'Close',exact:true}).click();
    await app.evaluate(()=>{global.__faults={};global.__encoderPorts={2:3,3:2};});
    await row('wheels').locator('[data-fca-rerun]').click();await prompt.waitFor({timeout:85000});
    await prompt.getByRole('heading',{name:'Encoder ports don’t match'}).waitFor();
    const pairs=prompt.locator('tbody tr');
    assert.deepEqual(await pairs.evaluateAll(rows=>rows.map(r=>[...r.querySelectorAll('strong,small')].map(el=>el.textContent))),[
      ['back_left','Control Hub port 2','back_right','Control Hub port 3'],
      ['back_right','Control Hub port 3','back_left','Control Hub port 2']]);
    const inspect=prompt.getByRole('button',{name:'Inspect back_right in Debug',exact:true});
    assert.ok(await inspect.isEnabled());assert.equal(await prompt.locator('.text-button').count(),0);
    if(process.env.DECK_SHOTS)await prompt.screenshot({path:path.join(process.env.DECK_SHOTS,'crossed-ports.png')});
    await inspect.focus();await page.keyboard.press('Enter');
    await page.locator('#cal-debug [data-device="back_right"].debug-flash').waitFor();
    assert.deepEqual(errors,[]);
    console.log('All four ports checked. Two separate faults located, repair passed, and wheel mapping caught a new cable fault before combined motion.');
  }finally{await app.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
