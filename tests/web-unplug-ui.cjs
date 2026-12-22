'use strict';
// The website, Drive on a simulated Control Hub over a simulated cable (web/usb.js's TorqueUsb stood in for in the page, carried to
// tests/fixtures/web-hub.cjs): an op mode runs, the cable is pulled, and Drive carries on over the same robot's Wi-Fi at 192.168.43.1.
// The robot has stopped the op mode, the status line says so, and nothing starts it again. Then the same with nothing on the Wi-Fi: Drive
// says it is looking, then waits for the cable as before.
// node tests/web-unplug-ui.cjs <site folder>
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs');
const HUB='http://192.168.43.1:8080',LOOKING='The cable was unplugged. Looking for the robot over Wi-Fi.';
// In the page: a cable whose Driver Station link is a station of its own on the simulated hub's helper, as the hub's USB relay is.
const cable=()=>{
  const heard=new Set(),links=new Set(),UP='  2: 2B00A8C0:5194 00000000:0000 07\n';let on=true;
  const at=(p,o={})=>fetch('http://192.168.43.1:8080'+p,{method:'POST',...o});
  const carrier={kind:'usb',host:'usb',id:'usb:HUB1',serial:'HUB1',hooks:{},async shell(cmd){if(!on)throw Error('Gone.');return /net\/udp/.test(cmd)?UP:'';},async push(){throw Error('No writes here.');},
    async http(method,p){const r=await at('/torque/rc?path='+encodeURIComponent(p),{method});return {status:r.status,text:await r.text()};},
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
  let v;Object.defineProperty(window,'TorqueUsb',{configurable:true,get:()=>v,set(x){v=Object.assign(x,fake);}});
};
(async()=>{
  if(!fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin')))throw Error('The simulator’s JDK (sim-runtime/java) is not built here.');
  const hub=await startWebHub({port:0}),server=serve(process.argv[2]||process.env.TORQUE_WEB_DIR||undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin;let browser;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    for(const wifi of [true,false]){
      const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);let pulled=false;
      await ctx.route(HUB+'/**',async r=>{const req=r.request(),overCable=/s=cable/.test(req.url());
        try{if(pulled&&(!wifi||overCable))throw Error('not there');const resp=await r.fetch({url:req.url().replace(HUB,hub.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
          if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
      await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o){o={...o};delete o.targetAddressSpace;}return f(u,o);};});await ctx.addInitScript(cable);
      const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(90000);page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url);await page.click('#web-browser-store');await page.waitForFunction(()=>window.deck?.page&&typeof state==='object').catch(e=>{throw Error(e.message+' '+errors);});await page.evaluate(()=>window.deck.page('connect'));await page.evaluate(()=>window.deck.page('drive'));
      const ds=page.frameLocator('#station-frame'),line=ds.locator('#status-line'),says=(text,ms=20000)=>line.filter({hasText:text}).waitFor({timeout:ms});
      const station=()=>page.waitForFunction(()=>document.querySelector('#station-frame')?.contentDocument?.querySelector('#link-text')?.textContent==='Robot Connected');
      await station();await page.waitForTimeout(1500);// the hub has said who it is over the cable
      for(let i=0;i<40&&!await ds.locator('#picker-list button').count();i++){await ds.locator('#teleop-list').click();await page.waitForTimeout(500);}await ds.locator('#picker-list button').first().click();await ds.locator('#main-action').click();
      const state=s=>page.waitForFunction(s=>document.querySelector('#station-frame')?.contentDocument?.body.dataset.robotState===s,s);
      await state('init');await ds.locator('#main-action').click();await state('running');assert.equal(hub.robot.sim.opState,'running');
      const started=[],set=hub.robot.sim.setOpMode;hub.robot.sim.setOpMode=function(name,s,...a){if(s!=='stopped')started.push(name);return set.call(this,name,s,...a);};
      pulled=true;const at=Date.now();await page.evaluate(()=>window.__pull());
      await says(LOOKING,8000);
      if(wifi){
        await says('Connected over Wi-Fi. The robot stopped its op mode when the cable was unplugged. To run it again, choose it and press INIT.');await station();
        console.log(`carried on over Wi-Fi after ${Date.now()-at} ms`);assert.ok(Date.now()-at>=3000);
        assert.equal((await page.evaluate(()=>window.deck.bootstrap())).state.url,'http://192.168.43.1/');
        if(process.env.SHOT)await page.screenshot({path:process.env.SHOT});
        const wide=await page.evaluate(()=>{const e=document.querySelector('#station-frame').contentDocument.documentElement;return e.scrollWidth-e.clientWidth;});assert.ok(wide<=0,'nothing scrolls sideways');
      }else{
        await says('Plug in the Control Hub with USB-C.',20000);assert.ok(Date.now()-at>=9000);
        assert.equal((await page.evaluate(()=>window.deck.bootstrap())).state.url,'http://usb.control-hub/','it still waits for the cable');
      }
      await page.waitForTimeout(3000);assert.equal(hub.robot.sim.opState,'stopped');assert.deepEqual(started,[],'nothing started on the robot by itself');
      hub.robot.sim.setOpMode=set;assert.deepEqual(errors,[]);await ctx.close();await new Promise(r=>setTimeout(r,3500));
    }
    console.log('web-unplug-ui: passed');
  }finally{await browser?.close();server.close();await hub.close();}
})().catch(e=>{console.error(e);process.exit(1);});
