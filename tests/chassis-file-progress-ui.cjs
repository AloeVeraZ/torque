'use strict';
// Save a robot before tuning, unplug its fixture mid-run, then open its file on a second driver station.
const {env:robotFreeEnv}=require('./no-robot.cjs');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));

async function station(data,file,usbFixture){
  const env=robotFreeEnv({DECK_HEADLESS:'1',DECK_DATA_DIR:data});delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
    await app.evaluate(({BrowserWindow,dialog,ipcMain},[file,usbFixture])=>{
      for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);
      global.__chassisFile=file;global.__online=!!usbFixture;global.__saved=0;global.__usbSerial=usbFixture?'TESTHUB1':null;global.__record=usbFixture?.record||null;global.__sync=[];
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[global.__chassisFile]});
      dialog.showSaveDialog=async()=>{global.__saved++;return {canceled:false,filePath:global.__chassisFile};};
      const motors=['front_left','front_right','back_left','back_right'];
      const xml=()=>'<Robot type="FirstInspires-FTC"><LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173"><LynxModule name="Control Hub" port="173">'+motors.map((n,i)=>'<goBILDA5202SeriesMotor name="'+n+'" port="'+i+'" />').join('')+'<ControlHubImuBHI260AP name="imu" port="0" bus="0" />'+(global.__pinpoint?'<goBILDAPinpoint name="pinpoint" port="0" bus="1" />':'')+'</LynxModule></LynxUsbDevice></Robot>';
      const emit=data=>{for(const w of BrowserWindow.getAllWindows())w.webContents.send('robot-link-debug',data);};
      let timer,clock=0,pulse=null;
      const positions=motors.map(()=>0),powers=motors.map(()=>0);
      global.__pulses=[];global.__faults={};
      ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action,data)=>{
        const ok=value=>({ok:true,value});
        const usb=global.__usbSerial&&global.__online?{found:true,serial:global.__usbSerial}: {found:false};
        if(action==='detect')return ok({usb,wifi:global.__online&&!global.__usbSerial?{robot:true,reachable:true,host:'127.0.0.1',ssid:'FTC-fixture-RC'}:{robot:false}});
        if(action==='usb-status')return ok(usb);
        if(action==='usb-watch')return ok({seq:1,devices:[],usb:false,hub:null,adb:{running:true,devices:[]},status:usb});
        if(action==='debug-stop'){clearInterval(timer);return ok(true);}
        if(!global.__online)return {ok:false,error:'Fixture disconnected'};
        if(action==='debug-send'){
          const [command,...v]=String(data?.line||'').split('\t');
          if(command==='M')powers[motors.indexOf(v[0])]=Number(v[1]);
          if(command==='X'){powers.fill(0);global.__neutral=(global.__neutral||0)+1;}
          if(command==='A'){
            const order=[v[3],v[5],v[7],v[9]],indices=order.map(n=>motors.indexOf(n));
            const sent=[v[4],v[6],v[8],v[10]].map(Number),index=sent.findIndex(p=>p!==0);
            const motor=indices[index],fault=global.__faults[motor],start=indices.map(i=>positions[i]);
            // An unplugged motor can still have its encoder back-driven. A stalled one draws current.
            for(const [j,i] of indices.entries())if(global.__faults[i]!=='stalled'){
              const channel=global.__encoderPorts?.[i]??i;
              positions[channel]+=Math.sign(sent[j])*80;
              if(channel!==i)positions[i]+=Math.sign(sent[j])*30; // passive floor travel also crosses the 20-tick threshold
            }
            global.__pulses.push({ports:indices.filter((_,j)=>sent[j]!==0),power:sent[index]});
            const amps=fault==='unplugged'?.002:.6;
            pulse={id:Number(v[0]),done:true,problem:'',current:{index,idle:.002,during:[amps,amps,amps]},
              samples:[[0,...start],[Number(v[1])/1000,...indices.map(i=>positions[i])]]};
          }
          return ok(true);
        }
        if(action==='tuning-read'||action==='tuning-write'){
          if(data.serial!==global.__usbSerial||data.host!=='usb')throw Error('Wrong hub');
          global.__sync.push(action);
          if(action==='tuning-write')global.__record=data.record;
          return ok({record:global.__record});
        }
        if(action==='read-all'||action==='read-usb')return ok({serial:global.__usbSerial,active:{name:'robot'},configurations:['robot'],files:{robot:xml()}});
        if(action==='debug-current')return ok({current:true,opMode:'TorqueDebug-fixture'});
        if(action==='debug-start'){
          clearInterval(timer);
          setTimeout(()=>emit({manifest:{deck:'debug',version:1,motors,servos:[],crservos:[],analog:[],digital:[],touch:[],cameras:[],
            i2c:[{n:'imu',k:'imu',h:173,b:0},...global.__pinpoint?[{n:'pinpoint',k:'pinpoint',h:173,b:1}]:[]],chassisPulse:true,chassisPulseCurrent:true,chassisPulseMax:1,motorPorts:motors.map((_,i)=>'Control Hub port '+i),hubs:[{n:'Control Hub',address:173,parent:true}]}}),100);
          timer=setInterval(()=>{if(global.__online)emit({frame:{t:clock+=20,loop:10,v:12.6,m:motors.map((_,i)=>[positions[i],0,powers[i],powers[i]&&global.__faults[i]!=='unplugged'?.6:.002,0,clock]),cp:pulse,
            s:[],c:[],a:[],d:[],touch:[],b:[],on:global.__pinpoint?[1,1]:[1],i:[{v:{yaw:global.__yaw??12,pitch:0,roll:0,wx:0,wy:0,wz:0}},...global.__pinpoint?[{at:clock,age:0,v:global.__pinpoint}]:[]]}});},20);
        }
        if(action==='scan')return ok({portals:[{serial:'(embedded)',modules:[{address:173,parent:true}]}],others:[]});
        if(action==='hub-usb-drops'||action==='check')return ok([]);
        if(action==='limelight')return ok({status:null});
        return ok(true);
      });
    },[file,usbFixture]);
    await page.evaluate(()=>window.deck.page('calibrate'));
    await page.locator('#cal-imucal [data-fca=start]').waitFor();
    return {app,page,errors};
  }catch(e){await app.close();throw e;}
}
async function savedRow(file,id,state,dropped){
  const end=Date.now()+20000;
  while(Date.now()<end){
    const text=await fs.readFile(file,'utf8').catch(()=>null);
    const row=text&&JSON.parse(text).calibration?.tuningProgress?.['control-hub']?.rows[id];
    if(row?.state===state&&row.dropped===dropped)return;
    await wait(100);
  }
  throw Error('The robot file did not receive the '+id+' checkpoint ('+state+').');
}
const savedChecks=page=>page.locator('#cal-imucal [data-phase=checks][data-state=done]');
module.exports={station,savedRow};
if(require.main===module)(async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'torque-file-progress-'));
  const student=path.join(directory,'Student robot.json'),copied=path.join(directory,'Robot copied to B.json');
  const stations=[];
  try{
    const a=await station(path.join(directory,'station-a'),student);stations.push(a);
    // The optional kit run also exercises checkpointing a project with its bundled CAD.
    if(process.env.DECK_TEST_KIT!=='1'){
      const startingRobot=await a.page.evaluate(()=>{
        const {setups,...project}=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));
        return {...project,deckSimulation:2,model:null,robotPreset:null,needsCad:false,robot:{...project.robot,appearance:'plain'}};
      });
      const firstFile=path.join(directory,'Classroom robot.json');await fs.writeFile(firstFile,JSON.stringify(startingRobot));
      await a.app.evaluate((_,file)=>{global.__chassisFile=file;},firstFile);
      await a.page.click('#sim-open');await a.page.locator('#sim-setup strong').filter({hasText:'Classroom robot'}).waitFor();
      await a.app.evaluate((_,file)=>{global.__chassisFile=file;},student);
    }
    await a.page.click('#sim-save');
    await a.app.evaluate(()=>{global.__online=true;});
    await a.page.locator('#cal-imucal [data-fca=start]:enabled').click();
    await a.page.getByRole('button',{name:'Space is clear · start'}).click();
    await a.page.waitForSelector('#cal-imucal [data-phase=wheels][data-state=now]');
    // The robot goes, and Torque Debug's link with it.
    await a.app.evaluate(({BrowserWindow})=>{global.__online=false;for(const w of BrowserWindow.getAllWindows())w.webContents.send('robot-link-debug',{ended:'lost'});});
    await savedRow(student,'checks','done');
    // A drop is a failure, not a person's cancel, and its mark is what Continue Run All goes by.
    await savedRow(student,'wheels','failed','all');
    await a.page.locator('#cal-gate-sim').waitFor({state:'visible'});
    const cut=a.page.locator('#cal-imucal [data-fca-dropped]');
    assert.match(await cut.innerText(),/^Run All stopped at Motor and encoder response because the connection to the robot dropped\. Connect the robot again, then press Continue Run All\./);
    assert.match(await a.page.locator('#cal-imucal [data-phase=wheels]').innerText(),/failed: the connection to the robot dropped during this check/);
    assert.equal(await a.app.evaluate(()=>global.__saved),1,'checkpoints update the already chosen file');
    await savedChecks(a.page).waitFor();
    await a.page.locator('#cal-imucal [data-fca-detail=checks]').click();
    assert.match(await a.page.locator('[data-fca-detail-view=checks]').innerText(),/Drift/i);
    await a.app.evaluate(()=>{global.__online=true;});
    await a.page.locator('#cal-gate-sim').waitFor({state:'hidden'});
    await savedChecks(a.page).waitFor();
    await fs.copyFile(student,copied);
    const b=await station(path.join(directory,'station-b'),copied);stations.push(b);
    assert.equal(await savedChecks(b.page).isVisible(),false);
    await b.page.click('#sim-open');await b.page.locator('#sim-setup strong').filter({hasText:'Robot copied to B'}).waitFor();
    await savedChecks(b.page).waitFor();
    await b.page.locator('#cal-imucal [data-phase=wheels][data-state=failed]').waitFor();
    await b.page.locator('[data-fca-rerun=checks]').click();
    assert.match(await b.page.locator('[data-fca-rechecked]').innerText(),/passed using saved readings/i);
    if(process.env.DECK_SHOTS){await fs.mkdir(process.env.DECK_SHOTS,{recursive:true});await b.page.screenshot({path:path.join(process.env.DECK_SHOTS,'copied-file-offline.png')});}
    const imported=await b.page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId);
    const shared=await b.page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).tuningId);
    const original=JSON.parse(await fs.readFile(copied,'utf8'));
    assert.equal(shared,original.tuningId||original.setupId,'the USB checkpoint key survives a file transfer');
    assert.notEqual(imported,original.setupId,'file bindings remain local');
    await b.page.click('#sim-setup');await b.page.locator('#sim-setup-list [data-setup-id]:not([aria-selected=true])').first().click();
    await savedChecks(b.page).waitFor({state:'hidden'});
    await b.page.click('#sim-setup');await b.page.locator('#sim-setup-list [data-setup-id="'+imported+'"]').click();
    await savedChecks(b.page).waitFor();
    const beforeSim=await b.page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.tuningProgress['control-hub']);
    const practice=b.page.locator('[data-fca-rerun=wheels]');assert.equal(await practice.innerText(),'Run in simulation');
    await practice.click();await b.page.locator('[data-cal-exit-sim]').waitFor();
    await b.page.locator('#cal-imucal [data-phase=wheels][data-state=done]').waitFor({timeout:90000});
    await b.page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.tuningProgress.simulation?.rows.wheels?.state==='done');
    await b.page.click('[data-cal-exit-sim]');await savedChecks(b.page).waitFor();
    const afterSim=await b.page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.tuningProgress['control-hub']);
    assert.deepEqual(afterSim,beforeSim,'offline simulation preserves the physical measurements');
    assert.deepEqual([...a.errors,...b.errors],[]);console.log('Chassis checkpoint survived Wi-Fi loss, reconnect, a file copy to a fresh profile and switching robots.');
  }finally{for(const {app} of stations.reverse())await app.close();await fs.rm(directory,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1);});
