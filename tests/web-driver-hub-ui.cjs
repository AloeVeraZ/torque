'use strict';
// Self Inspect → Inspect Driver Station on the built website, with a fake Control Hub and a fake Driver Hub behind navigator.usb (ADB over WebUSB,
// answered in the page): the press opens the browser's list, the Driver Hub asks on its screen and Torque waits, then its rows, and a problem.
// Each read and failure by itself is tests/driver-hub.test.cjs. Nothing here reaches a real device.   node tests/web-driver-hub-ui.cjs [site folder]
const {env}=require('./no-robot.cjs'),{isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core'),{serve}=require('../tools/web.cjs'),R=require('../ui/ftc/driver-hub-read.js');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),results=path.resolve(__dirname,'../test-results/web-driver-hub');fs.mkdirSync(results,{recursive:true});
const SAYS={mfr:'REV Robotics',mdl:'Driver Hub',os:'10',sdk:'29',dhOs:'1.2.0',dhOsNum:'21',am:'0',bt:'0',loc:'3',p2p:'24038-DS',groups:'',battery:'  level: 91\n  scale: 100\n',pkg:'    versionName=12.0\n',rc:'',
  wifi:'Wi-Fi is enabled\nmWifiInfo SSID: 24038-RC, BSSID: 00:11:22:33:44:55, Supplicant state: COMPLETED\nWifiConfigManager - Configured networks Begin ----\nID: 0 SSID: "24038-RC" PROVIDER-NAME: null\nID: 1 SSID: "School Guest" PROVIDER-NAME: null\nWifiConfigManager - Configured networks End ----\n'};
// Each command ends by saying it finished (web/driver-hub.js).
const ANSWERS=Object.fromEntries(Object.entries(R.READ).map(([k,cmd])=>[cmd+'; echo torque-ok',SAYS[k]+'torque-ok\n']));

// Runs in the page. The Control Hub answers nothing but lets anyone in; the Driver Hub knows no computer until __dh.allow() taps Allow.
function fakeHubs(answers){
  if(window.top!==window)return;
  const text=s=>new TextEncoder().encode(s),A={CNXN:0x4e584e43,AUTH:0x48545541,OPEN:0x4e45504f,OKAY:0x59414b4f,CLSE:0x45534c43,WRTE:0x45545257};
  const dh=window.__dh={asked:[],ran:[],picks:'dh',opened:false,waiting:false,allow:null};
  const adb=({vendorId,productId,productName,serialNumber,secure})=>{
    let queue=[],waiting=[],head=null,next=1,opens=0;const open=new Map();
    const give=b=>{const w=waiting.shift();if(w)w.ok({status:'ok',data:new DataView(b.buffer)});else queue.push(b);};
    const send=(cmd,a,b,data=new Uint8Array(0))=>{const p=new DataView(new ArrayBuffer(24));[cmd,a,b,data.length,data.reduce((x,y)=>x+y,0),~cmd].forEach((v,i)=>p.setUint32(i*4,v>>>0,true));give(new Uint8Array(p.buffer));if(data.length)give(data.slice());};
    // A Control Hub answers with the size it was asked for when that is less than its own: web/usb.js knows its answer by it.
    const hello=(most=262144)=>send(A.CNXN,0x01000000,Math.min(most,262144),text('device::ro.product.name=hub;'));
    const packet=(cmd,a,b,data)=>{
      if(secure&&dh.deaf)return;// out of step: opened again without a reset, it hears nothing (web/usb.js inStep)
      if(cmd===A.CNXN){open.clear();return secure?send(A.AUTH,1,0,new Uint8Array(20).fill(7)):hello(b);}
      // 2 is a signature it does not know; 3 is the public key, which puts the question on its screen.
      if(cmd===A.AUTH){if(a===3){dh.waiting=true;dh.allow=()=>{dh.known=true;hello();};}else if(dh.known)hello();else send(A.AUTH,1,0,new Uint8Array(20).fill(7));return;}
      if(cmd===A.OPEN){const name=new TextDecoder().decode(data).replace(/\0$/,''),id=next++;
        if(!/^(exec|shell):/.test(name))return send(A.CLSE,0,a);
        open.set(id,a);send(A.OKAY,id,a);const ran=name.replace(/^\w+:/,'');if(secure)dh.ran.push(ran);const out=secure?answers[ran]||'':'';
        // A moment later, as a real hub does: an answer in the same turn closes the stream before Tango reads it.
        setTimeout(()=>{if(out)send(A.WRTE,id,a,text(out));send(A.CLSE,id,a);},5);return;}
      if(cmd===A.CLSE&&open.delete(b))send(A.CLSE,b,a);};
    const alternate={alternateSetting:0,interfaceClass:255,interfaceSubclass:66,interfaceProtocol:1,endpoints:[{endpointNumber:1,direction:'in',type:'bulk',packetSize:512},{endpointNumber:2,direction:'out',type:'bulk',packetSize:512}]};
    const iface={interfaceNumber:0,claimed:false,alternate,alternates:[alternate]},configuration={configurationValue:1,interfaces:[iface]};
    const lost=()=>new DOMException('The device was disconnected.','NetworkError');
    const raw={vendorId,productId,productName,manufacturerName:'REV Robotics',serialNumber,opened:false,configuration,configurations:[configuration],
      async open(){raw.opened=true;if(secure){dh.opened=true;dh.deaf=opens++>0;}},async close(){raw.opened=false;iface.claimed=false;if(secure)dh.opened=false;queue=[];head=null;for(const w of waiting.splice(0))w.no(lost());},
      async reset(){if(dh.stuck)throw lost();opens=0;dh.resets=(dh.resets||0)+1;},async selectConfiguration(){},async claimInterface(){iface.claimed=true;},async selectAlternateInterface(){},
      transferIn(){const b=queue.shift();return b?Promise.resolve({status:'ok',data:new DataView(b.buffer)}):new Promise((ok,no)=>waiting.push({ok,no}));},
      async transferOut(_,data){const b=new Uint8Array(data.buffer??data,data.byteOffset??0,data.byteLength).slice();if(!b.length)return;
        if(!head){const v=new DataView(b.buffer);head={cmd:v.getUint32(0,true),a:v.getUint32(4,true),b:v.getUint32(8,true),n:v.getUint32(12,true)};if(head.n)return;}
        const {cmd,a,b:to,n}=head;head=null;await new Promise(r=>setTimeout(r));packet(cmd,a,to,n?b:new Uint8Array(0));}};
    return raw;
  };
  const control=adb({vendorId:0x2207,productId:0x0011,productName:'Control Hub v1.0',serialNumber:'FAKEHUB'});
  const driver=adb({vendorId:0x2207,productId:0x0017,productName:'Driver Hub',serialNumber:'FAKEDH',secure:true}),phone={...driver,vendorId:0x18d1,productId:1,productName:'Pixel 8',serialNumber:'PHONE'};
  let allowed=false;
  // Tango announces the picked device itself, and the browser's own event takes only a real one.
  window.USBConnectionEvent=class extends Event{constructor(type,{device}){super(type);this.device=device;}};
  dh.unplug=()=>{allowed=false;};
  navigator.usb.getDevices=async()=>allowed?[control,driver]:[control];
  navigator.usb.requestDevice=async options=>{dh.asked.push({press:navigator.userActivation.isActive,classCode:options.filters[0].classCode,without:options.exclusionFilters});
    if(dh.picks==='phone')return phone;allowed=true;return driver;};
}

(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';let browser,p;const errors=[];
  try{
    browser=await chromium.launch({...(process.env.TORQUE_CHROMIUM?{executablePath:process.env.TORQUE_CHROMIUM}:{channel:'chrome'}),env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    for(const [size,viewport] of [['desktop',{width:1280,height:800}],['narrow',{width:390,height:844}]]){
      const ctx=await browser.newContext({viewport});await isolate(ctx,url);
      p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(60000);await p.addInitScript(fakeHubs,ANSWERS);
      await p.goto(url);await p.click('#web-browser-store');await p.waitForSelector('#station-frame:not([hidden])');
      const ds=p.frameLocator('#station-frame'),report=ds.locator('#inspect-report'),has=text=>report.getByText(text).first().waitFor();
      const shot=async name=>{assert.ok(await ds.locator('body').evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflows');await p.screenshot({path:path.join(results,`${size}-${name}.png`),animations:'disabled'});};
      const titled=async()=>assert.ok(await ds.locator('#page-title').evaluate(h=>h.scrollWidth<=h.clientWidth),size+': the report’s title is cut off');
      await ds.locator('#ds-more').click();await ds.locator('#menu-inspect').click();await ds.locator('#inspect-ds').click();
      await has('press Choose Driver Hub');await titled();await shot('none');
      const choose=ds.getByRole('button',{name:'Choose Driver Hub'});
      await choose.click();await report.locator('.notice.warn').getByText('tick Always allow from this computer, then tap Allow').waitFor();await shot('waiting');
      // The browser's list was opened by the press itself, by the ADB interface, without the Control Hub.
      assert.deepEqual(await p.evaluate(()=>__dh.asked),[{press:true,classCode:255,without:[{vendorId:0x2207,productId:0x0011}]}]);
      await p.waitForFunction(()=>__dh.waiting);await p.evaluate(()=>__dh.allow());
      await has('1 thing fails inspection');await has(/School Guest/);await has(/R711\.D/);await has('1.2.0');await has('91%');await has('12.0.0');await has('Nothing on it was changed.');await shot('rows');
      // Every command it ran is one of the shared reads, and it let go of the Driver Hub.
      assert.deepEqual((await p.evaluate(()=>__dh.ran)).sort(),Object.keys(ANSWERS).sort());await p.waitForFunction(()=>!__dh.opened);
      // Read again with the cable still in: out of step now, a USB reset and a second try read it. Where the browser can't reset, it says to replug.
      const again=ds.getByRole('button',{name:'Refresh'});await again.click();await p.waitForFunction(()=>__dh.resets===1);await has('1 thing fails inspection');await p.waitForFunction(()=>!__dh.opened);
      await p.evaluate(()=>{__dh.stuck=true;});await again.click();await has('The Driver Hub didn’t answer over USB. Unplug its USB cable, plug it back in, then press Refresh.');await p.waitForFunction(()=>!__dh.opened);await p.evaluate(()=>{__dh.stuck=false;});
      // A problem is the first and only thing under the title.
      await p.evaluate(()=>{__dh.picks='phone';});await choose.click();await report.locator('.notice.bad').getByText('“Pixel 8” isn’t a REV Driver Hub.').waitFor();
      assert.equal(await report.locator(':scope > *').count(),1);await titled();await shot('problem');
      // Unplugged, then Refresh: Torque's own report, which says first that no Driver Hub was read.
      const first=report.locator(':scope > :first-child.notice.warn'),refresh=ds.getByRole('button',{name:'Refresh'});
      await p.evaluate(()=>__dh.unplug());await refresh.click();await first.getByText('Torque has not read a Driver Hub.').waitFor();await has('Torque on this computer');await shot('unplugged');
      // A browser without USB: why, first, over the same rows, and no button that cannot work.
      await p.evaluate(()=>Object.defineProperty(navigator,'usb',{value:undefined,configurable:true}));await refresh.click();
      await first.getByText('open Torque in Google Chrome or Microsoft Edge').waitFor();await has('Torque on this computer');assert.equal(await choose.count(),0);assert.equal(await refresh.count(),1);await shot('no-usb');
      // The Robot Controller's report has no Driver Hub to choose.
      await ds.locator('#page-back').click();await ds.locator('#inspect-rc').click();await report.waitFor();assert.equal(await choose.count(),0);
      await ctx.close();
    }
    assert.deepEqual(errors,[]);console.log('web-driver-hub-ui: passed');
  }catch(e){await p?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});console.error(errors);throw e;}
  finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
