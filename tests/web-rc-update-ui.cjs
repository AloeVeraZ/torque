'use strict';
// Drive → the Driver Station's menu → Update Robot Controller on the built website, with a fake Control Hub behind navigator.usb (ADB over
// WebUSB, answered in the page): the file is asked for, a wrong one is refused, the right one is copied and installed, an Android Studio
// build is removed only after its own press, a cable pulled half way says so, and over Wi-Fi it says to plug the hub in.
// Nothing here reaches a robot or GitHub.   node tests/web-rc-update-ui.cjs [site folder]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const results=path.resolve(__dirname,'../test-results/web-rc-update');fs.mkdirSync(results,{recursive:true});
const APK=Buffer.alloc(3e6+17,7),SUM=createHash('sha256').update(APK).digest('hex'),LINK='https://github.com/FIRST-Tech-Challenge/FtcRobotController/releases/download/v13.0/FtcRobotController-release.apk';

// Runs in the page: a Control Hub's ADB over WebUSB. What it is asked goes to __hub.log; its Robot Controller app listens only once one is installed.
function fakeHub(){
  if(window.top!==window)return;
  const h=window.__hub={log:[],bytes:0,up:false,flags:'',version:'12.0',pullAt:0,connected:true};
  const text=s=>new TextEncoder().encode(s),said=b=>new TextDecoder().decode(b),A={CNXN:0x4e584e43,OPEN:0x4e45504f,OKAY:0x59414b4f,CLSE:0x45534c43,WRTE:0x45545257};
  let queue=[],waiting=[],head=null,next=1;const open=new Map();
  const give=b=>{const w=waiting.shift();if(w)w.ok({status:'ok',data:new DataView(b.buffer)});else queue.push(b);};
  const send=(cmd,a,b,data=new Uint8Array(0))=>{const p=new DataView(new ArrayBuffer(24));[cmd,a,b,data.length,data.reduce((x,y)=>x+y,0),~cmd].forEach((v,i)=>p.setUint32(i*4,v>>>0,true));give(new Uint8Array(p.buffer));if(data.length)give(data.slice());};
  const shell=cmd=>{h.log.push(cmd);
    if(cmd.includes('/proc/net/udp'))return h.up?'  2: 2B00A8C0:5194 00000000:0000 07\n':'';
    if(cmd.startsWith('dumpsys package'))return h.version?`    versionCode=60 minSdk=24\n    versionName=${h.version}\n    pkgFlags=[ HAS_CODE ${h.flags}]\n`:'Unable to find package\n';
    if(cmd.startsWith('pm path'))return h.version?'package:/data/app/base.apk\n':'';
    if(cmd.startsWith('getprop'))return '1\n';if(cmd.startsWith('stat'))return '3000017\n';
    if(cmd.startsWith('pm uninstall')){h.version='';h.flags='';return 'Success\n';}
    if(cmd.startsWith('pm install')){h.version='13.0';h.away?.();if(h.pullInstall){h.pullInstall=false;setTimeout(h.pull,200);return null;}return 'Success\n';}
    if(cmd.startsWith('am force-stop')&&cmd.includes('am start')&&h.version==='13.0')h.up=true;
    return '';};
  // The sync service: SEND path, DATA…, DONE, each a name and a length.
  const sync=(s,data)=>{s.rest=new Uint8Array([...(s.rest||[]),...(s.skip?[]:data)]);
    if(s.skip){const n=Math.min(s.skip,data.length);h.bytes+=n;s.skip-=n;s.rest=data.slice(n);}
    while(!s.skip&&s.rest.length>=8){const id=said(s.rest.slice(0,4)),n=new DataView(s.rest.buffer,s.rest.byteOffset).getUint32(4,true);
      if(id==='SEND'){if(s.rest.length<8+n)return;h.log.push('push '+said(s.rest.slice(8,8+n)).split(',')[0]);s.rest=s.rest.slice(8+n);}
      else if(id==='DATA'){const got=Math.min(n,s.rest.length-8);h.bytes+=got;s.skip=n-got;s.rest=s.rest.slice(8+got);}
      else if(id==='DONE'){s.rest=s.rest.slice(8);send(A.WRTE,s.id,s.to,new Uint8Array([...text('OKAY'),0,0,0,0]));}
      else{s.rest=s.rest.slice(8);send(A.CLSE,s.id,s.to);}}};
  const packet=(cmd,a,b,data)=>{
    // A Control Hub answers with the size it was asked for when that is less than its own: web/usb.js knows its answer by it.
    if(cmd===A.CNXN){open.clear();send(A.CNXN,0x01000000,Math.min(b,262144),text('device::ro.product.name=hub;'));return;}
    if(cmd===A.OPEN){const name=said(data).replace(/\0$/,''),s={id:next++,to:a,name};
      if(name.startsWith('tcp:8080'))return send(A.CLSE,0,a);
      open.set(s.id,s);send(A.OKAY,s.id,a);
      if(name.startsWith('exec:')){const relay=name.includes('app_process'),out=relay?'ready\n':shell(name.slice(5));if(out===null)return; /* still running */ if(out)send(A.WRTE,s.id,a,text(out));if(!relay)send(A.CLSE,s.id,a);}
      return;}
    const s=open.get(b);if(!s)return;
    if(cmd===A.WRTE){send(A.OKAY,s.id,a);if(s.name.startsWith('sync:'))sync(s,data);if(h.pullAt&&h.bytes>=h.pullAt)h.pull();}
    if(cmd===A.CLSE){open.delete(b);send(A.CLSE,s.id,a);}};
  const alternate={alternateSetting:0,interfaceClass:255,interfaceSubclass:66,interfaceProtocol:1,endpoints:[{endpointNumber:1,direction:'in',type:'bulk',packetSize:512},{endpointNumber:2,direction:'out',type:'bulk',packetSize:512}]};
  const iface={interfaceNumber:0,claimed:false,alternate,alternates:[alternate]},configuration={configurationValue:1,interfaces:[iface]};
  const lost=()=>new DOMException('The device was disconnected.','NetworkError');
  const raw={vendorId:0x2207,productId:0x0011,productName:'Control Hub v1.0',manufacturerName:'REV Robotics',serialNumber:'FAKEHUB',opened:false,configuration,configurations:[configuration],
    async open(){raw.opened=true;},async close(){raw.opened=false;iface.claimed=false;queue=[];head=null;for(const w of waiting.splice(0))w.no(lost());},async reset(){},async selectConfiguration(){},async claimInterface(){iface.claimed=true;},async selectAlternateInterface(){},
    // Each packet comes in a task of its own, as over USB: a CLSE read in the same turn as its OKAY is lost before the library has the socket.
    async transferIn(){if(!h.connected)throw lost();await new Promise(r=>setTimeout(r));const b=queue.shift();return b?{status:'ok',data:new DataView(b.buffer)}:new Promise((ok,no)=>waiting.push({ok,no}));},
    async transferOut(_,data){if(!h.connected)throw lost();const b=new Uint8Array(data.buffer??data,data.byteOffset??0,data.byteLength).slice();if(!b.length)return;
      if(!head){const v=new DataView(b.buffer);head={cmd:v.getUint32(0,true),a:v.getUint32(4,true),b:v.getUint32(8,true),n:v.getUint32(12,true)};if(head.n)return;}
      const {cmd,a,b:to,n}=head;head=null;await new Promise(r=>setTimeout(r));packet(cmd,a,to,n?b:new Uint8Array(0));}};
  const tell=type=>navigator.usb.dispatchEvent(Object.assign(new Event(type),{device:raw}));
  h.pull=()=>{h.connected=false;h.pullAt=0;for(const w of waiting.splice(0))w.no(lost());tell('disconnect');};
  h.plug=()=>{h.connected=true;raw.opened=false;iface.claimed=false;queue=[];head=null;tell('connect');};
  navigator.usb.getDevices=async()=>h.connected?[raw]:[];
}

(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin;let browser,p,wifi,station;const errors=[];
  try{
    browser=await chromium.launch({...(process.env.TORQUE_CHROMIUM?{executablePath:process.env.TORQUE_CHROMIUM}:{channel:'chrome'}),env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const start=async(size={width:1280,height:800})=>{const ctx=await browser.newContext({viewport:size});await isolate(ctx,url);
      await ctx.route('https://api.github.com/**',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify({tag_name:'v13.0',assets:[{name:'FtcRobotController-release.apk',size:APK.length,digest:'sha256:'+SUM,browser_download_url:LINK}]})}));
      const page=await ctx.newPage();page.setDefaultTimeout(90000);page.on('pageerror',e=>errors.push(e.message));p=page;return ctx;};
    const ds=()=>p.frameLocator('#station-frame');station=async()=>(await p.$('#station-frame'))?.contentFrame();const shot=name=>p.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    const press=async()=>{await ds().locator('#ds-more').click();await ds().locator('#menu-update-rc').click();};
    const dialog=()=>ds().locator('#rc-dialog'),notice=()=>ds().locator('#rc-notice'),log=()=>p.evaluate(()=>__hub.log.filter(l=>/^(pm (un)?install|push|rm|am force)/.test(l)));
    const noOverflow=async()=>assert.ok(await ds().locator('#rc-dialog').evaluate(d=>d.scrollWidth<=d.clientWidth&&document.documentElement.scrollWidth<=innerWidth),'the dialog fits');
    // The dialog on a laptop's screen and on a phone's, then back to the size it had.
    const sizes=async name=>{const was=p.viewportSize();for(const [width,height] of [[1280,800],[390,844]]){await p.setViewportSize({width,height});await noOverflow();await shot(name+'-'+width);}await p.setViewportSize(was);};
    const choose=async bytes=>{const [picker]=await Promise.all([p.waitForEvent('filechooser'),ds().locator('#rc-ok').click()]);await picker.setFiles({name:'FtcRobotController-release.apk',mimeType:'application/vnd.android.package-archive',buffer:bytes});};

    // Over the cable, on a small window: asked for the file, a wrong one refused, the right one installed.
    const usb=await start({width:768,height:540});await p.addInitScript(fakeHub);
    await p.goto(url);await p.click('#web-browser-store');await p.waitForSelector('#station-frame:not([hidden])');
    await press();await dialog().waitFor();
    assert.equal(await ds().locator('#rc-title').innerText(),'Update to Robot Controller 13.0');assert.equal(await notice().isHidden(),true);
    assert.match(await ds().locator('#rc-text').innerText(),/The Control Hub has Robot Controller 12\.0\. Download the new one \(3 MB\), then choose the downloaded file\./);
    const link=ds().getByRole('link',{name:'Download FtcRobotController-release.apk from FIRST'});assert.equal(await link.getAttribute('href'),LINK);
    await noOverflow();await shot('file');await sizes('file');assert.deepEqual(await log(),[]);
    // The progress card, up for minutes during an install, covers no button on a laptop's screen or a phone's.
    // Cancel ends the update a frame or more later, which hides the card: waited for, or it would hide the one shown by hand here.
    await ds().locator('#rc-cancel').click();await (await station()).waitForFunction(()=>!document.getElementById('system-action').disabled);
    for(const [width,height] of [[1280,800],[390,844]]){await p.setViewportSize({width,height});
      const under=await ds().locator('body').evaluate(()=>{const bar=document.getElementById('progress');bar.hidden=false;document.getElementById('progress-text').textContent='Installing Robot Controller 13.0…';
        const a=bar.getBoundingClientRect();return [...document.querySelectorAll('button')].filter(b=>{const r=b.getBoundingClientRect();return r.width&&b.checkVisibility()&&r.left<a.right&&r.right>a.left&&r.top<a.bottom&&r.bottom>a.top;}).map(b=>b.id||b.textContent);});
      await shot('progress-'+width);assert.deepEqual(under,[],'covered at '+width);
      const box=await ds().locator('#progress').boundingBox();assert.ok(box&&box.x+box.width<=width&&box.y+box.height<=height&&box.y>height/2,'the card is at the foot of the screen at '+width+': '+JSON.stringify(box));}
    await ds().locator('body').evaluate(()=>{document.getElementById('progress').hidden=true;});await press();await dialog().waitFor();
    // Chrome tells a dialog it closed with its next frame, which on a busy computer can be after the dialog has opened again. Made so here:
    // the first close arrives two seconds late, and must not cancel what is asked next.
    await dialog().evaluate(d=>d.addEventListener('close',e=>{e.stopImmediatePropagation();setTimeout(()=>{d.dispatchEvent(new Event('close'));window.lateClose=true;},2000);},{once:true,capture:true}));
    await choose(Buffer.from('something else'));await notice().waitFor();await (await station()).waitForFunction(()=>window.lateClose);
    assert.match(await notice().innerText(),/not FIRST’s .*nothing was sent to the robot/);assert.match(await notice().getAttribute('class'),/\bbad\b/);await noOverflow();await sizes('wrong-file');assert.deepEqual(await log(),[]);
    // The copy can be over before a look for its words, and the toast gone again on a busy computer: every line of both is kept.
    await ds().locator('body').evaluate(()=>{window.said=[];for(const id of ['progress-text','ds-toast']){const el=document.getElementById(id);new MutationObserver(()=>window.said.push(el.textContent)).observe(el,{childList:true,characterData:true,subtree:true});}});
    await choose(APK);
    await (await station()).waitForFunction(()=>window.said.includes('Robot Controller 13.0 is installed. The robot reconnects by itself.'));
    assert.ok((await ds().locator('body').evaluate(()=>window.said)).includes('Copying to the Control Hub 100%'),'the bar followed the copy');
    // Drive's own Driver Station finds the app that was just started, and stops saying it isn't running.
    await ds().locator('body').getByText(/Robot Controller app isn’t running|Robot Controller app isn't running/).waitFor({state:'hidden'});await shot('installed');
    const REMOTE='/data/local/tmp/torque-robot-controller.apk',did=await log();
    assert.deepEqual(did.slice(0,5),[`rm -f ${REMOTE}`,'push '+REMOTE,'am force-stop com.qualcomm.ftcrobotcontroller','pm install -r -g '+REMOTE,`rm -f ${REMOTE}`]);assert.match(did[5],/^am force-stop .*; am start /);
    assert.ok(await p.evaluate(()=>__hub.bytes)>=APK.length,'the whole file went over the cable');
    await usb.close();

    // An Android Studio build: its own press first, and Cancel changes nothing. Then a cable pulled during the copy.
    const old=await start();await p.addInitScript(fakeHub);await p.addInitScript(()=>{if(window.__hub)__hub.flags='DEBUGGABLE ';});
    await p.goto(url);await p.click('#web-browser-store');await p.waitForSelector('#station-frame:not([hidden])');
    await press();await ds().locator('#dialog-text').getByText(/removes that app first, and with it any team code built in Android Studio/).waitFor();await shot('remove');
    await ds().locator('#dialog-cancel').click();assert.equal(await dialog().isVisible(),false);assert.deepEqual(await log(),[]);
    await press();await ds().getByRole('button',{name:'Remove and update'}).click();await dialog().waitFor();
    assert.match(await ds().locator('#rc-text').innerText(),/Then it removes the old app, installs the new one over the USB cable/);await p.evaluate(()=>{__hub.pullAt=1e6;});
    await choose(APK);await notice().getByText(/ended before the whole file was copied, so its Robot Controller app was not changed/).waitFor();
    assert.equal(await ds().locator('#rc-file').isHidden(),true);await noOverflow();await shot('pulled');
    assert.ok(!(await log()).some(l=>/^(pm|am)/.test(l)),'the app was neither closed nor removed');
    await ds().locator('#rc-ok').click();await dialog().waitFor({state:'hidden'});
    await old.close();

    // A cable pulled while it installs ends the command with no words: said as the cable, never as the hub's refusal. The hub finished
    // all the same, so the next press finds the new app, removes the copy and starts it.
    const cut=await start();await p.addInitScript(fakeHub);
    await p.goto(url);await p.click('#web-browser-store');await p.waitForSelector('#station-frame:not([hidden])');
    assert.match(await p.locator('#web-maintenance').textContent(),/open the Driver Station’s menu and press Update Robot Controller/,'Hub updates and backups names it');
    await press();await dialog().waitFor();await p.evaluate(()=>{__hub.pullInstall=true;});await choose(APK);
    await notice().getByText(/ended while the app was being installed, so the update may not have finished/).waitFor();await shot('pulled-install');
    await ds().locator('#rc-ok').click();await dialog().waitFor({state:'hidden'});
    await p.evaluate(()=>{__hub.log.length=0;__hub.plug();});
    await ds().locator('body').evaluate(()=>{window.said=[];const el=document.getElementById('ds-toast');new MutationObserver(()=>window.said.push(el.textContent)).observe(el,{childList:true,characterData:true,subtree:true});});
    await press();await (await station()).waitForFunction(()=>window.said.includes('The Robot Controller app is up to date (13.0).'));
    const after=await log();assert.equal(after[0],'rm -f /data/local/tmp/torque-robot-controller.apk');assert.ok(after.some(l=>/am start /.test(l)),'the app that was left closed runs again');
    await cut.close();

    // No app at all (cut between the removal and the install): Drive says so, and the menu it names works.
    const bare=await start();await p.addInitScript(fakeHub);await p.addInitScript(()=>{if(window.__hub)__hub.version='';});
    await p.goto(url);await p.click('#web-browser-store');await p.waitForSelector('#station-frame:not([hidden])');
    await ds().locator('body').getByText('This Control Hub has no Robot Controller app. Open Drive, open the Driver Station’s menu and press Update Robot Controller.').waitFor({timeout:180000});await shot('no-app');
    await press();await dialog().waitFor();assert.match(await ds().locator('#rc-text').innerText(),/The Control Hub has no Robot Controller app\./);
    await ds().locator('body').evaluate(()=>{window.said=[];const el=document.getElementById('ds-toast');new MutationObserver(()=>window.said.push(el.textContent)).observe(el,{childList:true,characterData:true,subtree:true});});
    // Setup is opened while it installs: the end is said there too, not only in Drive's hidden page.
    await p.evaluate(()=>{__hub.away=()=>void window.deck.page('setup');window.told=[];const el=document.querySelector('#toast');new MutationObserver(()=>window.told.push(el.textContent)).observe(el,{childList:true,characterData:true,subtree:true});});
    await choose(APK);await (await station()).waitForFunction(()=>window.said.some(t=>t.startsWith('Robot Controller 13.0 is installed.')));
    await p.waitForFunction(()=>window.told.some(t=>t.startsWith('Robot Controller 13.0 is installed.')));
    await bare.close();

    // Over Wi-Fi: the words say to plug it in.
    if(fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin'))){
      wifi=await startWebHub({port:0});const ctx=await start();
      await ctx.route('http://127.0.0.1:8080/**',async r=>{const req=r.request();try{const resp=await r.fetch({url:req.url().replace('http://127.0.0.1:8080',wifi.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
        if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
      await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o&&/^http:\/\/127\.0\.0\.1:8080\//.test(String(u?.url||u))){o={...o};delete o.targetAddressSpace;}return f(u,o);};});
      await p.goto(url);await p.click('#web-browser-store');await p.click('#drive-other');await p.click('#other-connection');await p.fill('#robot-url','127.0.0.1');
      await p.evaluate(()=>{document.querySelector('#robot-ftc').checked=true;});await p.click('#open-robot');await p.waitForSelector('#station-frame:not([hidden])');
      await press();await notice().waitFor();assert.equal(await notice().innerText(),'Plug the Control Hub in with USB-C to update it.');await noOverflow();await sizes('wifi');
    }else console.log('Skipped the Wi-Fi part: the simulator’s JDK (sim-runtime/java) is not built here.');
    assert.deepEqual(errors,[]);console.log('web-rc-update-ui: passed');
  }catch(e){await p?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});console.error(errors,await p?.evaluate(()=>window.__hub?.log.filter(l=>!l.startsWith('cat '))).catch(()=>null),
    await (await station?.())?.evaluate(()=>({bar:window.said,toast:document.querySelector('#ds-toast')?.textContent,dialog:[...document.querySelectorAll('dialog[open]')].map(d=>d.innerText)})).catch(()=>null));throw e;}
  finally{await browser?.close();server.close();await wifi?.close();}
})().catch(e=>{console.error(e);process.exit(1);});
