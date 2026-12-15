'use strict';
require('./no-robot.cjs');
const {station}=require('./chassis-file-progress-ui.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-sync-'));let app;
 try{
   let s=await station(path.join(dir,'one'),path.join(dir,'a.json'),{});app=s.app;
   await s.page.locator('[data-hub-sync]').filter({hasText:'Control Hub ready'}).waitFor();
   await s.page.locator('#cal-debug[data-debug-run=running]').waitFor({state:'attached'});
   await s.page.locator('#cal-imucal [data-fca-rerun=checks]:enabled').click();
   await s.page.waitForFunction(()=>document.querySelector('[data-phase=checks]')?.dataset.state==='done');
   let record;
   for(let i=0;i<100;i++){record=await app.evaluate(()=>global.__record);if(record?.progress?.rows.checks?.state==='done')break;await s.page.waitForTimeout(150);}
   assert.equal(record?.progress?.rows.checks?.state,'done');
   await app.close();app=null;
   s=await station(path.join(dir,'two'),path.join(dir,'b.json'),{record});app=s.app;
   await s.page.locator('#cal-imucal [data-phase=checks][data-state=done]').waitFor();
   assert.equal(await app.evaluate(()=>global.__pulses.length),0);
   assert.deepEqual(s.errors,[]);
   console.log('A new station restored the measured checkpoint from its mock USB hub without commanding motion.');
 }catch(e){if(app){const p=await app.firstWindow();console.error((await p.locator('#cal-imucal').innerText()).slice(0,800),await app.evaluate(()=>global.__sync));}throw e;}finally{if(app)await app.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
