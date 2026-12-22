'use strict';
// Settings → Connect a robot to Wi-Fi on the built website, in headless Chrome, with a made-up Control Hub on a made-up cable: no USB, ADB or
// robot is reached. The hub's side is here: OnBot Java, the Robot Controller app's Driver Station (tools/ftc-sim.cjs) and Torque's helper.
// Build the site first (npm run package:web). DECK_PLAYWRIGHT=$PWD/.cache/web-tests/node_modules/playwright-core node tests/web-hub-wifi-ui.cjs
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{SimController}=require('../tools/ftc-sim.cjs');
const shots=process.env.TORQUE_SHOTS||path.resolve(__dirname,'../test-results/web-hub-wifi');fs.mkdirSync(shots,{recursive:true});
const NAME='Pit <b>& Lab</b>',PASS='made-up-pass-81',AT='10.0.0.9';
const OWN={state:'own',step:'own',name:null,trying:null,address:null,hotspot:true};
const on=address=>[{step:'leave',hotspot:false},{step:'look'},{step:'join'},{step:'address'},{state:'on',step:'on',name:NAME,address}];
const failed=(problem,seen=[])=>[{step:'leave',hotspot:false},{step:'join'},{step:'back'},{...OWN,problem,seen}];

function hub(){
  let file=null,built=0,running=false,walk=[];const files={};
  let now={version:1,...OWN,problem:'',gaveUp:'',ready:true,peer:false,opMode:false,seen:[],log:['1.0 start']};
  const h={tests:0,posts:[],moves:[],set:s=>{now={...now,...s};},toPage:()=>{},
    sim:new SimController({send:b=>h.toPage([...b])}).start(),
    async http(method,p,body){
      if(p==='/js/rcInfo.json')return {status:200,text:'{"networkName":"9999-C-RC","deviceName":"9999-C-RC","isREVControlHub":true}'};
      if(p==='/torque/wifi'){
        if(!running)return {status:404,text:''};
        if(method==='POST'){h.posts.push(body);walk=h.moves.shift()||[];now={...now,problem:'',state:'moving',log:[...now.log,'2.0 moved']};}
        else if(walk.length)now={...now,...walk.shift()};
        return {status:200,text:JSON.stringify(now)};}
      // Torque's Wi-Fi link is on this hub already.
      if(p==='/torque/ping')return {status:200,text:'{"torque":4}'};
      if(p==='/java/build/status')return {status:200,text:JSON.stringify({completed:true,running:false,startTimestamp:built||-1,successful:true})};
      if(p==='/java/build/start')return {status:200,text:String(++built)};
      if(p.startsWith('/java/file/get'))return file===null?{status:404,text:''}:{status:200,text:file};
      if(p.startsWith('/java/file/save')){file=decodeURIComponent(body.slice(5));return {status:200,text:'{}'};}
      if(p==='/java/file/delete'){file=null;return {status:200,text:'{}'};}
      return {status:404,text:''};},
    async push(p,text){files[p]=text;if(p.includes('cable-test'))h.tests++;},
    async shell(cmd){
      if(cmd.startsWith('getprop ro.product.model'))return 'Control Hub\n1.1.6\n7.1.2\nversionName=12.0\n';
      if(cmd.startsWith('cat /proc/net/udp'))return '  2: 2B00A8C0:5194 00000000:0000 07\n';
      if(cmd.startsWith('cat '))return files[cmd.slice(4)]??'';
      if(cmd.startsWith('am force-stop'))running=file!==null;
      return '';}};
  // The simulator's Robot Controller doesn't answer this question, which a real one does.
  const handle=h.sim.handle.bind(h.sim);h.sim.handle=(name,extra)=>name==='CMD_REQUEST_UI_STATE'?h.sim.command('CMD_NOTIFY_INIT_OP_MODE',h.sim.opMode):handle(name,extra);
  return h;
}

(async()=>{
  const server=serve(process.env.TORQUE_WEB_DIR||undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',h=hub();let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
    // This computer reaches the robot at its second address only.
    await ctx.route('http://10.0.0.10:8080/**',r=>r.fulfill({status:200,headers:{'access-control-allow-origin':'*','content-type':'application/json'},body:'{"torque":4}'}));
    await ctx.exposeFunction('hubDo',(what,...a)=>h[what](...a));
    await ctx.exposeFunction('hubHears',bytes=>h.sim.receive(Uint8Array.from(bytes)));
    await ctx.addInitScript(()=>{
      const f=window.fetch;window.fetch=(u,o)=>{if(o){o={...o};delete o.targetAddressSpace;}return f(u,o);};
      if(window!==top)return;
      // web/usb.js puts its module here as it loads: its cable becomes the made-up one. As the real one, it closes when nothing uses it.
      let module,open=null;const fns=new Set(),emit=why=>{for(const fn of fns)fn({why});},links=new Set();
      window.hubSays=bytes=>{for(const fn of links)fn(Uint8Array.from(bytes));};
      const plugged=()=>localStorage.getItem('test-hub')==='in';
      const gone=()=>Object.assign(Error('The Control Hub disconnected.'),{code:'disconnected'});
      const ask=(...a)=>plugged()?window.hubDo(...a):Promise.reject(gone());
      const carrier=()=>({kind:'usb',host:'usb',id:'usb:TESTHUB',serial:'TESTHUB',http:(m,p,b)=>ask('http',m,p,b),shell:c=>ask('shell',c),push:(p,b)=>ask('push',p,new TextDecoder().decode(b)),
        robocol:async()=>{const mine=new Set();return {send:b=>void window.hubHears([...b]),onPacket(fn){links.add(fn);mine.add(fn);return()=>links.delete(fn);},onClose(){},async close(){for(const fn of mine)links.delete(fn);}};}});
      const fake={supported:true,devices:async()=>plugged()?[{serial:'TESTHUB',name:'Control Hub v1.0'}]:[],choose:async()=>{window.chosen=(window.chosen||0)+1;return null;},
        open:async()=>{if(!plugged())throw gone();if(!open){open=carrier();emit('opened');}return open;},current:()=>open,
        close:()=>{if(!open)return false;open=null;emit('dropped');return true;},onChange:fn=>{fns.add(fn);return()=>fns.delete(fn);}};
      Object.defineProperty(window,'TorqueUsb',{configurable:true,get:()=>module,set(v){module=Object.assign(v,fake);}});
      window.cable=on=>{localStorage.setItem('test-hub',on?'in':'out');if(!on)open=null;emit(on?'plugged':'unplugged');};
    });
    page=await ctx.newPage();page.setDefaultTimeout(30000);
    h.toPage=bytes=>void page.evaluate(b=>window.hubSays?.(b),bytes).catch(()=>{});
    const errors=[],said=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>said.push(m.text()));
    const sees=s=>page.locator('#hub-wifi '+s).waitFor(),hidden=s=>page.locator('#hub-wifi '+s).waitFor({state:'hidden'}),click=s=>page.locator('#hub-wifi '+s).click();
    const until=(s,t)=>page.waitForFunction(([s,t])=>{const e=document.querySelector('#hub-wifi '+s);return e?.getClientRects().length&&e.textContent.includes(t);},['#hub-wifi-'+s,t]);
    // At both sizes nothing scrolls sideways, and nothing in the section scrolls by itself.
    const shot=async name=>{
      for(const [width,height] of [[1280,800],[390,844]])for(const mode of name==='form'||name==='on'?['light','dark']:['dark']){
        await page.setViewportSize({width,height});await page.evaluate(m=>{document.documentElement.dataset.theme=m;},mode);
        const wide=await page.evaluate(()=>[document.documentElement,document.querySelector('#settings-view'),...document.querySelectorAll('#hub-wifi *')]
          .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1&&!e.matches('input,.sr-only')).map(e=>e.id||e.tagName));
        assert.deepEqual(wide,[],`${name} at ${width} px is too wide`);
        assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('#hub-wifi *')].filter(e=>/auto|scroll/.test(getComputedStyle(e).overflowY)).map(e=>e.id||e.tagName)),[],'no scroll inside the scroll');
        await page.screenshot({path:path.join(shots,`${name}-${width}-${mode}.png`),animations:'disabled'});}
      await page.setViewportSize({width:1280,height:800});};
    const robots=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('torque-web:robots')||'{"robots":[]}').robots.filter(r=>!r.url.includes('usb.control-hub')));
    const settings=async()=>{await page.click('#more');await page.click('#menu-settings');};
    const join=async()=>{await page.fill('#hub-wifi-name',NAME);await page.fill('#hub-wifi-password',PASS);await page.press('#hub-wifi-password','Enter');};
    await page.goto(url);await page.click('#web-browser-store');await settings();
    assert.deepEqual(await page.locator('[data-settings-section]').evaluateAll(l=>l.map(b=>b.textContent).slice(2,5)),['Saved robots','Connect a robot to Wi-Fi','Driver Station']);

    // No hub: only the prompt. Closing Chrome's list without a hub says nothing.
    await page.click('[data-settings-section=robot-wifi]');await until('plug','Plug the Control Hub into this computer');await hidden('#hub-wifi-form');await hidden('#hub-wifi-back');
    await click('#hub-wifi-choose');await page.waitForFunction(()=>window.chosen===1);await sees('#hub-wifi-plug');await hidden('#hub-wifi-notice');await shot('plug');

    // Plugged in: the test runs by itself, once, however often the page lets go of the hub, and then the form is there.
    await page.evaluate(()=>window.cable(true));await until('cable','Passed.');await sees('#hub-wifi-form');await sees('#hub-wifi-back');await hidden('#hub-wifi-plug');
    await page.waitForTimeout(7000);assert.equal(h.tests,1,'one cable test');await shot('form');

    // An incomplete form is said and not sent.
    await page.press('#hub-wifi-name','Enter');await until('notice','Type the name');
    await page.fill('#hub-wifi-name',NAME);await page.fill('#hub-wifi-password','short');await page.press('#hub-wifi-password','Enter');await until('notice','8 to 63 characters');assert.equal(h.posts.length,0);

    // An op mode stops it before anything is asked.
    h.sim.setOpMode('TeamAuto','running');await join();await until('notice','An op mode is running.');assert.equal(h.posts.length,0);h.sim.setOpMode('$Stop$Robot$','stopped');

    // A wrong password: the helper goes on first, each step shows, and the reason is the first thing under the title.
    await page.evaluate(()=>{window.stepsSeen=[];new MutationObserver(()=>{for(const li of document.querySelectorAll('#hub-wifi-steps li'))if(!window.stepsSeen.includes(li.textContent))window.stepsSeen.push(li.textContent);})
      .observe(document.querySelector('#hub-wifi-steps'),{childList:true});});
    h.moves.push(failed('password'));await join();
    assert.equal(await page.inputValue('#hub-wifi-password'),'','the field is cleared as it is read');
    await sees('#hub-wifi-steps');await page.waitForFunction(()=>window.stepsSeen.some(s=>s.startsWith('Joining')));await shot('steps');
    await until('notice',`${NAME} did not accept that password. Check it and try again. The robot is back on its own Wi-Fi.`);
    assert.deepEqual(await page.evaluate(()=>window.stepsSeen),['Getting the robot ready.','Putting Torque’s Wi-Fi helper on the robot. This takes about a minute, the first time only.','Building it with the robot’s OnBot Java.',
      'Restarting the Robot Controller app.','Leaving the robot’s own Wi-Fi.',`Joining ${NAME}.`,'Going back to the robot’s own Wi-Fi.']);
    assert.ok(await page.evaluate(()=>{const n=document.querySelector('#hub-wifi-notice');return n.matches('.notice.bad')&&n===document.querySelector('#hub-wifi .settings-group-body').firstElementChild&&!n.querySelector('p b');}));
    assert.equal(await page.inputValue('#hub-wifi-password'),'');assert.equal(await page.inputValue('#hub-wifi-name'),NAME);await shot('wrong-password');

    // A name the robot can't see: the ones it does see fill the field.
    h.moves.push(failed('not-found',['Lab 2','A very long Wi-Fi name, 32 bytes']));await join();await until('notice','can’t see a Wi-Fi called');await shot('not-found');
    await click('#hub-wifi-seen button >> nth=0');assert.equal(await page.inputValue('#hub-wifi-name'),'Lab 2');
    // What no sentence covers comes with the robot's own log.
    h.moves.push(failed('odd'));await join();await until('notice','The robot could not change its Wi-Fi (odd).');await click('#hub-wifi-details summary');await until('details','moved');await shot('details');

    // It joins: the address, one saved robot, and a word that this computer can't reach it.
    h.moves.push(on(AT));await join();await until('on',`The robot is on ${NAME}.`);await until('on',AT);
    await until('notice',`This computer can’t reach the robot at ${AT}.`);await hidden('#hub-wifi-form');await shot('on');
    let kept=await robots();assert.deepEqual(kept.map(r=>[r.name,r.url,r.ssid,r.kind]),[[NAME,`http://${AT}:8080/`,NAME,'ftc']]);
    await click('#hub-wifi-copy');assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),AT);

    // Unplugged to be driven, its address stays; plugged in again it is read again, at the address it has now, as the same saved robot.
    await page.evaluate(()=>window.cable(false));await hidden('#hub-wifi-back');await until('on',AT);
    h.set({address:'10.0.0.10'});await page.evaluate(()=>window.cable(true));await until('on','10.0.0.10');await until('reach','This computer reaches the robot over Wi-Fi.');await hidden('#hub-wifi-notice');
    const again=await robots();assert.deepEqual(again.map(r=>[r.id,r.url]),[[kept[0].id,'http://10.0.0.10:8080/']]);

    // A reload comes back to this section.
    await page.reload();await page.click('#web-continue-work');await page.locator('[data-settings-section=robot-wifi][aria-pressed=true]').waitFor();
    await until('saved',`This robot joins ${NAME} each time it starts.`);await until('on','10.0.0.10');await shot('saved-on');

    // At a later start its Wi-Fi was gone: why, and the way to try again.
    await page.click('[data-settings-section=robots]');h.set({...OWN,name:NAME,problem:'lost'});await page.click('[data-settings-section=robot-wifi]');
    await until('notice','went away, so the robot went back to its own Wi-Fi.');await until('saved','It is on its own Wi-Fi now.');await shot('saved-own');
    h.moves.push(on('10.0.0.10'));await click('#hub-wifi-again');await until('reach','This computer reaches the robot');assert.equal(h.posts.at(-1),'do=again');

    // The way back, from the robot's Wi-Fi to only its own.
    h.moves.push([{step:'back'},{...OWN}]);await click('#hub-wifi-back button');await until('notice','The robot is back on its own Wi-Fi only.');
    assert.equal(h.posts.at(-1),'do=forget');await sees('#hub-wifi-form');await hidden('#hub-wifi-on');await hidden('#hub-wifi-saved');await shot('back');
    assert.equal((await robots()).length,1);

    // The password went into the join requests and nowhere else.
    assert.equal(h.posts.filter(b=>b.includes(PASS)).length,4);assert.ok(h.posts.every(b=>!b.includes(PASS)||b.startsWith('do=join&')));
    const left=await page.evaluate(()=>[document.documentElement.outerHTML,JSON.stringify({...localStorage}),JSON.stringify({...sessionStorage}),...[...document.querySelectorAll('input')].map(i=>i.value)].join('\n'));
    assert.ok(!left.includes(PASS)&&!said.join('\n').includes(PASS),'the password is nowhere on the page, in storage or in the console');
    assert.deepEqual(errors,[]);
    console.log('web-hub-wifi-ui: passed');
  }catch(e){await page?.screenshot({path:path.join(shots,'failure.png')}).catch(()=>{});console.error(await page?.locator('#hub-wifi').innerText().catch(()=>''));throw e;}
  finally{await browser?.close();server.close();h.sim.stop();}
})().catch(e=>{console.error(e);process.exit(1);});
