'use strict';
// The website, Drive on a simulated Control Hub over a simulated cable (web/usb.js's TorqueUsb stood in for in the page, carried to
// tests/fixtures/web-hub.cjs): an op mode runs, the cable is pulled, and Drive carries on over the same robot's Wi-Fi at 192.168.43.1.
// The robot has stopped the op mode, a notice says so, and nothing starts it again; the cable takes over again once that Wi-Fi is lost.
// Then with nothing on the Wi-Fi: Drive says it is looking, then how to connect, and connects when the Wi-Fi comes. Then on Setup, where
// the "disconnected" dialog closes by itself. Then with changes in Configure Robot that nobody saved, and with a restart still owed; with the robot
// gone back to its own Wi-Fi; and unplugged before the hub said who it is.
// node tests/web-unplug-ui.cjs <site folder>   SHOTS=<folder> keeps screenshots at 1280x800 and 390x844.
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs');
const HUB='http://192.168.43.1:8080',LOOKING='The cable was unplugged. Looking for the robot over Wi-Fi.';
const ENDED='The robot stopped its op mode when the cable was unplugged. To run it again, choose it and press INIT.';
// In the page: a cable whose Driver Station link is a station of its own on the simulated hub's helper, as the hub's USB relay is.
const cable=()=>{
  const heard=new Set(),links=new Set(),UP='  2: 2B00A8C0:5194 00000000:0000 07\n';let on=true;
  const at=(p,o={})=>fetch('http://192.168.43.1:8080'+p,{method:'POST',...o});
  const carrier={kind:'usb',host:'usb',id:'usb:HUB1',serial:'HUB1',hooks:{},async shell(cmd){if(!on)throw Error('Gone.');return /net\/udp/.test(cmd)?UP:'';},async push(){throw Error('No writes here.');},
    async http(method,p){const r=await at('/torque/rc?cable=1&path='+encodeURIComponent(p),{method});return {status:r.status,text:await r.text()};},
    async robocol(){if(!on)throw Error('Plug in the Control Hub with USB-C.');
      const packets=new Set(),ends=new Set();let out=[],open=true;const end=()=>{if(!open)return;open=false;links.delete(end);for(const fn of ends)fn();};links.add(end);
      const post=async()=>{const body=new Uint8Array(out.flatMap(b=>[b.length>>8,b.length&255,...b]));out=[];const b=new Uint8Array(await(await at('/torque/robocol?s=cable',{body})).arrayBuffer());
        for(let i=0;open&&i+2<=b.length;){const n=b[i]*256+b[i+1];for(const fn of packets)fn(b.slice(i+2,i+2+n));i+=2+n;}};
      // As web/wifi.js: one poll held open, and what is written meanwhile goes beside it, one send at a time.
      let sending=false;const flush=async()=>{if(sending)return;sending=true;try{while(open&&out.length)await post();}catch{}sending=false;};
      (async()=>{while(open)try{await post();}catch{await new Promise(r=>setTimeout(r,100));}})();
      return {send:b=>{if(open){out.push(b);void flush();}},onPacket(fn){packets.add(fn);return()=>packets.delete(fn);},onClose(fn){ends.add(fn);},async close(){end();}};}};
  const fake={supported:true,devices:async()=>on?[{serial:'HUB1',name:'Control Hub'}]:[],choose:async()=>null,open:async()=>{if(!on)throw Error('Plug in the Control Hub with USB-C.');return carrier;},
    close:()=>false,current:()=>on?carrier:null,onChange(fn){heard.add(fn);return()=>heard.delete(fn);}};
  window.__pull=()=>{on=false;for(const why of ['dropped','unplugged'])for(const fn of heard)fn({why});for(const end of [...links])end();};
  window.__plug=()=>{on=true;for(const fn of heard)fn({why:'plugged'});};
  let v;Object.defineProperty(window,'TorqueUsb',{configurable:true,get:()=>v,set(x){v=Object.assign(x,fake);}});
};
(async()=>{
  if(!fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin')))throw Error('The simulator’s JDK (sim-runtime/java) is not built here.');
  const hub=await startWebHub({port:0}),server=serve(process.argv[2]||process.env.TORQUE_WEB_DIR||undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin;let browser;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    for(const pass of ['wifi','later','setup','edit','moved','starting']){
      const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
      // What the hub can be reached by. first: what the robot was doing as the first Wi-Fi Driver Station packet left after a pull.
      let cableIn=true,wifi=pass!=='starting',first=null,named=pass!=='starting';
      await ctx.route(HUB+'/**',async r=>{const req=r.request(),overCable=/[?&](s=cable|cable=1)/.test(req.url());
        // A STOP from the new station can't pass for the robot's own.
        if(!cableIn&&!overCable&&/torque\/robocol/.test(req.url()))first??=hub.robot.sim.opState;
        try{if(overCable&&!named&&/rcInfo/.test(req.url()))throw Error('starting');if(overCable?!cableIn:!wifi)throw Error('not there');const resp=await r.fetch({url:req.url().replace(HUB,hub.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
          if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
      let home=false;if(pass==='moved')await ctx.route('http://10.0.0.10:8080/**',async r=>{const req=r.request();
        try{if(!home)throw Error('gone');const resp=await r.fetch({url:req.url().replace('http://10.0.0.10:8080',hub.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
          if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
      await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o){o={...o};delete o.targetAddressSpace;}return f(u,o);};});await ctx.addInitScript(cable);
      const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(90000);page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url);await page.click('#web-browser-store');await page.waitForFunction(()=>window.deck?.page&&typeof state==='object').catch(e=>{throw Error(e.message+' '+errors);});await page.evaluate(()=>window.deck.page('connect'));await page.evaluate(()=>window.deck.page('drive'));
      const ds=page.frameLocator('#station-frame'),line=ds.locator('#status-line'),note=ds.locator('#carried-note'),says=(text,ms=30000)=>line.filter({hasText:text}).waitFor({timeout:ms});
      // Both widths, then back: nothing scrolls sideways and the whole sentences show.
      const shot=async name=>{for(const [w,h] of [[390,844],[1280,800]]){await page.setViewportSize({width:w,height:h});await page.waitForTimeout(300);
        const wide=await page.evaluate(()=>[document,document.querySelector('#station-frame').contentDocument].map(d=>d.documentElement.scrollWidth-d.documentElement.clientWidth));assert.ok(Math.max(...wide)<=0,`${name} at ${w}: nothing scrolls sideways (${wide})`);
        for(const at of [line,ds.locator('#carried-text')])if(await at.isVisible())assert.ok(await at.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1),`${name} at ${w}: nothing is clipped`);
        if(process.env.SHOTS){await ds.locator('.status-top').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(process.env.SHOTS,`${name}-${w}.png`)});}}};
      const station=()=>page.waitForFunction(()=>document.querySelector('#station-frame')?.contentDocument?.querySelector('#link-text')?.textContent==='Robot Connected');
      // The address in the bar: waitForFunction does not wait on a promise, so window.deck can't be asked.
      const onUrl=address=>page.waitForFunction(a=>document.querySelector('#current-url').textContent===a,address);
      const robotState=s=>page.waitForFunction(s=>document.querySelector('#station-frame')?.contentDocument?.body.dataset.robotState===s,s);
      const pull=()=>{cableIn=false;return page.evaluate(()=>window.__pull());};
      await station();await page.waitForTimeout(1500);// the hub has said who it is over the cable, but in 'starting'
      const network=await ds.locator('#network').textContent(),dsName=await ds.locator('#ds-name').textContent();
      const started=[],set=hub.robot.sim.setOpMode;
      const watch=()=>{hub.robot.sim.setOpMode=function(name,s,...a){if(s!=='stopped')started.push(name);return set.call(this,name,s,...a);};};
      const init=async()=>{const first=ds.locator('#picker-list button').first();for(let i=0;i<40&&!await first.isVisible();i++){await ds.locator('#teleop-list').click();await page.waitForTimeout(500);}
        await first.click();await ds.locator('#main-action').click();await robotState('init');};
      const run=async()=>{await init();await ds.locator('#main-action').click();await robotState('running');assert.equal(hub.robot.sim.opState,'running');};
      if(pass==='wifi'){
        await run();
        watch();const at=Date.now();await pull();
        await says(LOOKING,15000);
        await says('Connected over Wi-Fi.');await station();await note.filter({hasText:ENDED}).waitFor();
        console.log(`carried on over Wi-Fi after ${Date.now()-at} ms`);assert.ok(Date.now()-at>=3000);
        await onUrl('http://192.168.43.1/');
        assert.equal(first,'stopped','the robot had stopped its op mode before Torque spoke to it over Wi-Fi');
        assert.deepEqual([await ds.locator('#network').textContent(),await ds.locator('#ds-name').textContent()],[network,dsName],'the header keeps the robot’s name and network');
        await shot('connected');
        // The cable back while Wi-Fi works: it stays. Then that Wi-Fi goes: the cable takes its place.
        cableIn=true;await page.evaluate(()=>window.__plug());await page.waitForTimeout(3000);await onUrl('http://192.168.43.1/');
        // Initializing an op mode takes the notice away.
        assert.ok(await note.isVisible());assert.deepEqual(started,[],'nothing started by itself');hub.robot.sim.setOpMode=set;
        await init();await note.waitFor({state:'hidden'});await ds.locator('#abort').click();await robotState('stopped');
        wifi=false;await onUrl('http://usb.control-hub/');await station();await says('Robot is stopped');
        // Pulled again: its Close button takes it away too, and the status line stays.
        wifi=true;await run();watch();await pull();await note.filter({hasText:ENDED}).waitFor();await ds.locator('#carried-close').click();await note.waitFor({state:'hidden'});await says('Connected over Wi-Fi.');
      }else if(pass==='later'){
        // Drive's other page stops saying the robot is still connected.
        const back=on=>page.waitForFunction(on=>document.querySelector('#connect-back').hidden!==on,on);
        await page.evaluate(()=>window.deck.page('connect'));await back(true);
        watch();wifi=false;const at=Date.now();await pull();await back(false);await page.evaluate(()=>window.deck.page('drive'));await says(LOOKING,15000);await shot('looking');
        await says('Plug in the Control Hub with USB-C, or join its Wi-Fi.',60000);assert.ok(Date.now()-at>=9000);await onUrl('http://usb.control-hub/');
        wifi=true;await says('Connected over Wi-Fi.',60000);await station();await onUrl('http://192.168.43.1/');assert.ok(!await note.isVisible(),'no op mode was on, so no notice');
        // A later drop: the carried words are not said again.
        wifi=false;await says('Looking for robot');wifi=true;await station();await says('Robot is stopped');
      }else if(pass==='edit'){
        const motor=ds.locator('.cfg-device-name').first(),save=ds.getByRole('button',{name:'Save',exact:true}),toast=t=>page.locator('#toast').filter({hasText:t}).waitFor();
        const editor=async()=>{await page.evaluate(()=>window.deck.configureRobot());await ds.getByRole('button',{name:'Edit',exact:true}).first().click();
          for(const n of [/^Control Hub Portal/,/^Control Hub/,/^Motors/])await ds.locator('.cfg-entry').filter({hasText:n}).first().click();await motor.fill('intakeNew');};
        const unplugged=async()=>{await pull();await toast('Your configuration changes are not saved. Plug the cable back in to save them, or press Cancel in Configure Robot to carry on over Wi-Fi.');};
        await editor();await unplugged();if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,'unsaved.png')});await page.waitForTimeout(6000);
        await onUrl('http://usb.control-hub/');assert.equal(await motor.inputValue(),'intakeNew','the changes are still there');
        // A level up with the cable out, then plugged back in: Save works again.
        await ds.locator('#page-back').click();assert.ok(await save.isDisabled());cableIn=true;await page.evaluate(()=>window.__plug());await station();
        await ds.locator('#page-actions button:enabled').filter({hasText:/^Save$/}).click();await ds.locator('.cfg-row').first().waitFor();
        // Saved, and the restart still owed as the cable comes out: the new Driver Station says so, over Wi-Fi and back on the cable.
        const owed=()=>note.filter({hasText:/The robot needs a restart( to use “.+”)?\. If you have not switched it off and on since, choose Restart Robot in the three-dot menu\./}).waitFor();
        await pull();await onUrl('http://192.168.43.1/');await station();await owed();await shot('owed');
        cableIn=true;await page.evaluate(()=>window.__plug());wifi=false;await onUrl('http://usb.control-hub/');await station();await owed();wifi=true;await page.waitForTimeout(1500);
        // Given up with Cancel: Drive carries on.
        await editor();await unplugged();await ds.getByRole('button',{name:'Cancel',exact:true}).click();await ds.getByRole('button',{name:'Discard',exact:true}).click();
        await onUrl('http://192.168.43.1/');await station();await says('Connected over Wi-Fi.');
      }else if(pass==='moved'){
        // Drive on the home Wi-Fi; the robot goes back to its own, and so does this computer.
        cableIn=false;wifi=false;await page.evaluate(()=>{window.__pull();return window.deck.close();});home=true;
        await page.evaluate(()=>window.deck.open({url:'http://10.0.0.10',kind:'ftc',name:'Home'}));await station();await page.waitForTimeout(1500);
        home=false;await says('Looking for robot');wifi=true;await onUrl('http://192.168.43.1/');await station();
      }else if(pass==='starting'){
        await pull();await page.waitForTimeout(4000);wifi=true;await onUrl('http://192.168.43.1/');await station();
      }else{
        await page.evaluate(()=>window.deck.page('setup'));await page.waitForTimeout(5000);
        await page.evaluate(()=>{const d=document.querySelector('#hub-dropped');new MutationObserver(()=>{if(d.open)window.__asked=true;}).observe(d,{attributes:true});});
        watch();await pull();await onUrl('http://192.168.43.1/');
        await page.waitForFunction(()=>!document.querySelector('#hub-dropped').open);
        assert.equal(await page.evaluate(()=>window.__asked),true,'the dialog had opened, and closed by itself');
      }
      await page.waitForTimeout(3000);assert.equal(hub.robot.sim.opState,'stopped');assert.deepEqual(started,[],'nothing of the team’s started on the robot by itself');
      hub.robot.sim.setOpMode=set;assert.deepEqual(errors,[]);await ctx.close();await new Promise(r=>setTimeout(r,3500));
    }
    console.log('web-unplug-ui: passed');
  }finally{await browser?.close();server.close();await hub.close();}
})().catch(e=>{console.error(e);process.exit(1);});
