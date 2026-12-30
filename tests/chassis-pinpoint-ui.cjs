'use strict';
require('./no-robot.cjs');
const {station}=require('./chassis-file-progress-ui.cjs');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'torque-pinpoint-'));
  const {app,page,errors}=await station(dir,path.join(dir,'robot.json'));
  try{
    page.setDefaultTimeout(18000);
    const pose=(x,y,h)=>app.evaluate((_,v)=>{global.__pinpoint=v;},{x:x*25.4,y:y*25.4,h,ex:350*x,ey:350*y,status:'READY'});
    await pose(0,0,0);
    await page.exposeFunction('mockPose',pose);
    await app.evaluate(()=>{global.__online=true;});
    await page.locator('#cal-imucal [data-fca=start]:enabled').waitFor();
    await page.evaluate(()=>{
      DeckImuDriveCal.createRun=o=>({stop(){},async go(){
        const checkResults={},wait=()=>new Promise(resolve=>setTimeout(resolve,130));
        for(const [phase,check] of Object.entries(DeckCalibrationHistory.phaseChecks)){
          if(!o.checks.includes(check))continue;
          o.phase(phase);
          const moves=phase==='hub'?[['cw',0,0,-25],['ccw',0,0,25]]:phase==='moves'?
            [['forward',8,0,0],['reverse',-8,0,0],['left',0,8,0],['right',0,-8,0]]:[];
          for(const [id,x,y,h] of moves){
            await mockPose(0,0,0);await wait();
            const end=o.observeMotion(id);
            await mockPose(x,y,h);await wait();
            end({dYaw:h,e0:[0,0,0,0],e1:[400,400,400,400]},o.names);
          }
          checkResults[check]='completed';await o.onCheckComplete(check,{status:'completed'});
        }
        return {ok:true,general:true,partial:true,checks:o.checks,checkResults};
      }});
    });
    await page.click('#cal-imucal [data-fca-rerun=odometry]');
    await page.click('dialog[data-fca-clearance] [value=run]');
    await page.locator('#cal-imucal [data-fca=stop]').waitFor();
    await page.locator('#cal-imucal [data-fca=start]:enabled').waitFor();
    const cal=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration);
    assert.equal(cal.tuningProgress['control-hub'].rows.odometry.state,'done',await page.innerText('#cal-imucal'));
    assert.equal(cal.chassis.odometryChecks.checks.length,6);
    assert.equal(await page.locator('dialog[data-fca-input]').count(),0);
    await page.click('#cal-imucal [data-fca-detail=odometry]');
    const report=await page.innerText('[data-fca-detail-view=odometry]');
    assert.match(report,/goBILDA Pinpoint.*Absolute scale was kept/s);
    for(const [move,x,y] of [['forward',8,0],['backward',-8,0],['left',0,8],['right',0,-8]]){
      assert.ok(report.includes(`${move} · X ${x} in, Y ${y} in, heading 0° · Pinpoint X pod ${350*x}, Pinpoint Y pod ${350*y} ticks`),report);
    }
    assert.deepEqual(errors,[]);
    console.log('Pinpoint readings followed all six moves, saved and reopened without operator measurements.');
  }finally{await app.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
