'use strict';
// Setup → Hubs' Take the robot back on the built website, in headless Chrome, with a made-up Control Hub on a made-up cable that another
// Driver Station holds: no USB, ADB or robot is reached. The Robot Controller is tools/ftc-sim.cjs; over Wi-Fi it is tests/fixtures/web-hub.cjs.
// The button shows only then, nothing is sent before the press, the press restarts the app once and Setup reads the robot again.
// Build the site first (npm run package:web). DECK_PLAYWRIGHT=$PWD/.cache/web-tests/node_modules/playwright-core node tests/web-takeover-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs'),{SimController,CONFIG_XML}=require('../tools/ftc-sim.cjs');
const shots=process.env.TORQUE_SHOTS||path.resolve(__dirname,'../test-results/web-takeover');fs.mkdirSync(shots,{recursive:true});
function hub(){
  let down=false;
  const h={log:[],again:'first',toPage:()=>{},sim:new SimController({reject:true,send:b=>h.toPage([...b])}).start(),
    hears(bytes){if(!down)h.sim.receive(Uint8Array.from(bytes));},
    async http(method,p){
      if(p==='/js/rcInfo.json')return {status:200,text:JSON.stringify({networkName:'9999-C-RC',deviceName:'9999-C-RC',isREVControlHub:true,activeConfigName:'competition',
        revHubNamesAndVersions:[{moduleAddress:173,name:'Control Hub',parentSerial:'(embedded)'}]})};
      if(p==='/torque/ping')return {status:200,text:'{"torque":5}'};
      return {status:404,text:''};},
    async push(){},
    async shell(cmd){
      if(cmd.startsWith('am '))h.log.push(cmd);
      if(cmd.startsWith('am force-stop')){down=true;h.sim.peer=false;setTimeout(()=>{down=false;h.sim.reject=h.again==='first';},1500);return '';}
      // A second configuration, so that there is one to make active while the robot is held.
      if(cmd.startsWith('ls -1t /sdcard/FIRST'))return 'competition.xml\nauto.xml\n';if(/^cat '\/sdcard\/FIRST\/(competition|auto)\./.test(cmd))return CONFIG_XML;
      if(cmd.startsWith('cat /proc/net/udp'))return '  2: 2B00A8C0:5194 00000000:0000 07\n';if(cmd.startsWith('getprop sys.boot'))return '1\n';
      if(cmd.startsWith('ip neigh show dev wlan0'))return '192.168.43.4 lladdr aa:bb:cc:dd:ee:ff REACHABLE\n';return '';}};
  return h;
}
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin,h=hub();let browser,wifi;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const errors=[];
    const open=async cable=>{
      const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
      if(wifi)await ctx.route('http://127.0.0.1:8080/**',async r=>{const req=r.request();
        try{const resp=await r.fetch({url:req.url().replace('http://127.0.0.1:8080',wifi.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),hs=resp.headers();
          if(hs['access-control-allow-origin'])hs['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:hs});}catch{await r.abort().catch(()=>{});}});
      await ctx.exposeFunction('hubDo',(what,...a)=>h[what](...a));
      await ctx.addInitScript(plugged=>{
        const f=window.fetch;window.fetch=(u,o)=>{if(o){o={...o};delete o.targetAddressSpace;}return f(u,o);};
        if(window!==top)return;
        // web/usb.js puts its module here as it loads: its cable becomes the made-up one.
        let module,open=null;const fns=new Set(),links=new Set(),emit=why=>{for(const fn of fns)fn({why});};
        window.hubSays=bytes=>{for(const fn of links)fn(Uint8Array.from(bytes));};
        const carrier=()=>({kind:'usb',host:'usb',id:'usb:TESTHUB',serial:'TESTHUB',hooks:{},http:(m,p,b)=>window.hubDo('http',m,p,b),shell:c=>window.hubDo('shell',c),push:p=>window.hubDo('push',p),
          robocol:async()=>{const mine=new Set();return {send:b=>void window.hubDo('hears',[...b]),onPacket(fn){links.add(fn);mine.add(fn);return()=>links.delete(fn);},onClose(){},async close(){for(const fn of mine)links.delete(fn);}};}});
        const fake={supported:true,devices:async()=>plugged?[{serial:'TESTHUB',name:'Control Hub v1.0'}]:[],choose:async()=>null,open:async()=>{if(!open){open=carrier();emit('opened');}return open;},current:()=>open,
          close:()=>{if(!open)return false;open=null;emit('dropped');return true;},onChange:fn=>{fns.add(fn);return()=>fns.delete(fn);}};
        Object.defineProperty(window,'TorqueUsb',{configurable:true,get:()=>module,set(v){module=Object.assign(v,fake);}});
      },cable);
      const page=await ctx.newPage();page.setDefaultTimeout(120000);page.on('pageerror',e=>errors.push(e.message));
      if(cable)h.toPage=bytes=>void page.evaluate(b=>window.hubSays?.(b),bytes).catch(()=>{});
      await page.goto(url);await page.click('#web-browser-store');return page;};
    const shot=async(page,name)=>{
      for(const [width,height] of [[1280,800],[390,844]])for(const mode of ['light','dark']){
        await page.setViewportSize({width,height});await page.evaluate(m=>{document.documentElement.dataset.theme=m;},mode);
        assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('#rs-held, #rs-held *')].filter(e=>e.scrollWidth>e.clientWidth+1&&e.clientWidth).map(e=>e.id||e.tagName)),[],`${name} at ${width} px is too wide`);
        await page.locator('#rs-held').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(shots,`${name}-${width}-${mode}.png`),animations:'disabled'});}
      await page.setViewportSize({width:1280,height:800});};
    const says=(page,t)=>page.waitForFunction(t=>{const e=document.querySelector('#rs-held');return e?.getClientRects().length&&e.textContent.includes(t);},t,{timeout:180000});

    // Drive over the cable names the way out too.
    const drive=await open(true);await drive.click('#open-usb');await drive.locator('#web-hub').getByRole('button',{name:'Done'}).click();
    await drive.waitForFunction(()=>document.querySelector('#station-frame')?.contentDocument?.querySelector('#status-line')?.textContent==='Another Driver Station is connected to this robot. Turn off the Driver Hub, or press Take the robot back in Setup → Hubs.',undefined,{timeout:60000});
    await drive.context().close();
    // Over the cable, another Driver Station holding the robot.
    const page=await open(true),button=page.locator('#rs-held button');
    await page.click('#robot-setup-tab');await page.click('#setup-view [data-flow=setup]');
    await says(page,'most likely a Driver Hub');assert.match(await page.textContent('#rs-held'),/When you press Take the robot back, the op mode running on the robot stops, even if someone is driving it now/);
    assert.equal(await button.textContent(),'Take the robot back');
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('#rs-alerts > *')].find(e=>e.getClientRects().length)?.id),'rs-held','the first thing at the top of Hubs');
    // The scan by itself fails for the same reason; it is said in the one place, and nothing is restarted.
    await page.waitForTimeout(8000);assert.equal((await page.locator('#setup-view').innerText()).match(/Another Driver Station/g).length,1,'said once');
    assert.deepEqual(h.log,[],'nothing is sent before the press');await shot(page,'held');
    assert.match(await page.textContent('#rs-held'),/To hand the robot back afterwards, unplug the USB-C cable\. If you have already turned the other one off, press Check again\./);
    // Something else that needs the robot is refused: said in the block, and no line stays saying that the robot restarts.
    await page.evaluate(()=>{const line=document.querySelector('#rs-status');new MutationObserver(()=>{if(/The robot restarts/.test(line.textContent))window.__made=true;}).observe(line,{childList:true,characterData:true,subtree:true});});
    await page.locator('#setup-view').getByRole('button',{name:'Activate',disabled:false}).click();await page.click('#rs-active-yes');
    await page.waitForFunction(()=>window.__made&&!document.querySelector('#rs-status').textContent,undefined,{timeout:180000});
    assert.deepEqual(h.log,[]);assert.equal(await page.locator('#rs-held').isVisible(),true);
    const expansion=()=>page.evaluate(()=>/Expansion HubsFound on the RS485 cable\.(\d+)/.exec(document.querySelector('#rs-hubs').textContent)?.[1]);
    assert.notEqual(await expansion(),'1','no scan has answered yet');

    // The other station is first again: said in the block, with the button still there. Once pressed is not pressed for ever.
    await button.click();await says(page,'Taking the robot back.');assert.equal(await button.isDisabled(),true);await shot(page,'taking');
    await says(page,'got the robot first again').catch(async e=>{throw Error(`${e.message}\n${await page.textContent('#rs-held')}`);});
    assert.equal(h.log.length,1);await page.waitForTimeout(6000);assert.equal(h.log.length,1,'never again by itself');await shot(page,'failed');

    // It works: one restart, the block goes and Setup reads and scans the robot.
    h.again='waits';const since=h.sim.commands.length;await button.click();await page.locator('#rs-held').waitFor({state:'hidden',timeout:180000});assert.equal(h.log.length,2);
    await page.waitForFunction(()=>/configurations? read in/.test(document.querySelector('#rs-checks').textContent)&&document.querySelector('#rs-plug').textContent.includes('Control Hub TESTHUB connected over USB-C.')&&
      /Expansion HubsFound on the RS485 cable\.1/.test(document.querySelector('#rs-hubs').textContent),undefined,{timeout:180000})
      .catch(async e=>{throw Error(`${e.message}\nSetup did not read the robot again: ${JSON.stringify(await page.evaluate(()=>['#rs-checks','#rs-hubs','#rs-plug','#rs-fail','#rs-status'].map(q=>q+': '+document.querySelector(q)?.textContent.slice(0,300))))}\n${h.log}`);});
    const asked=h.sim.commands.slice(since).map(c=>c.name);
    assert.ok(asked.includes('CMD_DISCOVER_LYNX_MODULES'),'scanned after the press');
    await page.waitForTimeout(4000);assert.equal(await page.locator('#rs-held').isVisible(),false);assert.equal(h.log.length,2);

    // Over Wi-Fi nothing can restart the app, so the block says to close the robot in Drive and connect the cable, with no button.
    wifi=await startWebHub({port:0});
    const air=await open(false);await air.click('#drive-other');await air.click('#other-connection');await air.fill('#robot-url','127.0.0.1');/* the form starts on FTC Control Hub */await air.click('#open-robot');
    await air.waitForSelector('#robot-options',{state:'hidden',timeout:180000});await air.click('#robot-setup-tab');await air.click('#setup-view [data-flow=setup]');
    await air.waitForFunction(()=>/configurations? read in/.test(document.querySelector('#rs-checks').textContent),undefined,{timeout:180000});assert.equal(await air.locator('#rs-held').isVisible(),false,'not while the robot is this one’s');
    wifi.robot.sim.reject=true;await air.click('#rs-read');await says(air,'press Close robot in Drive, then connect the Control Hub to this computer with a USB-C cable.');assert.equal(await air.locator('#rs-held button').isVisible(),false);await shot(air,'wifi');
    assert.deepEqual(errors,[]);console.log('web-takeover-ui: passed');
  }finally{h.sim.stop();await browser?.close();server.close();await wifi?.close();}
})().catch(e=>{console.error(e);process.exit(1);});
