'use strict';
// Control Hub tools on the built website, in headless Chrome, with a made-up Control Hub on a made-up cable: no USB, ADB or
// robot is reached. The hub's side is here: OnBot Java, the Robot Controller app's Driver Station (tools/ftc-sim.cjs) and Torque's helper.
// Build the site first (npm run package:web), or name its folder as the first argument. DECK_PLAYWRIGHT=$PWD/.cache/web-tests/node_modules/playwright-core node tests/web-hub-wifi-ui.cjs
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{SimController}=require('../tools/ftc-sim.cjs');
const shots=process.env.TORQUE_SHOTS||path.resolve(__dirname,'../test-results/web-hub-wifi');fs.mkdirSync(shots,{recursive:true});
const NAME='Pit <b>& Lab</b>',PASS='made-up-pass-81',AT='10.0.0.9';
const OWN={state:'own',step:'own',name:null,trying:null,address:null,hotspot:true};
const on=(address,more={})=>[{step:'leave',hotspot:false},{step:'look'},{step:'join'},{step:'address'},{state:'on',step:'on',name:NAME,address,hotspot:false,...more}];
const failed=(problem,seen=[])=>[{step:'leave',hotspot:false},{step:'join'},{step:'back'},{...OWN,problem,seen}];
// The helper file's two lines Torque knows its own by.
const HELPER=fs.readFileSync(path.join(__dirname,'../src/onbot/TorqueWifi.java'),'utf8'),JAR='/sdcard/FIRST/java/build/jars/onBotJavaJar-1/OnBotJava.jar\n';
const SRC='/sdcard/FIRST/java/src/TorqueWifi.java',STATE='/sdcard/FIRST/settings/torque/wifi.properties';

function hub(){
  let built=0,walk=[];const files={};
  let now={version:Number(/static final int VERSION = (\d+)/.exec(HELPER)[1]),...OWN,problem:'',gaveUp:'',kept:null,ready:true,peer:false,opMode:false,seen:[],log:['1.0 start']};
  // file: TorqueWifi.java in OnBot Java. mute: the helper's page is gone. sick: how often the app answers HTTP 500. unbuilt: the team
  // has code it has not built. note: Torque's note about a Wi-Fi; full: the storage takes no change to it. away: the robot's own Wi-Fi
  // does not come back. pull: the cable goes as the next build starts.
  const h={builds:()=>built,note:false,full:false,away:false,pull:null,hold:null,deaf:0,linked:true,linkFile:null,breaks:false,failed:false,file:null,running:false,mute:false,sick:0,unbuilt:false,tests:0,posts:[],moves:[],shells:[],set:s=>{now={...now,...s};},toPage:()=>{},
    sim:new SimController({send:b=>h.toPage([...b])}).start(),
    async http(method,p,body){
      if(p==='/js/rcInfo.json')return h.sick-->0?{status:500,text:''}:{status:200,text:'{"networkName":"9999-C-RC","deviceName":"9999-C-RC","isREVControlHub":true}'};
      if(p==='/torque/wifi'){
        if(method==='GET'&&h.deaf){h.deaf--;return {status:404,text:''};}
        if(!h.running||h.mute)return {status:404,text:''};
        if(method==='POST'){h.posts.push(body);walk=h.moves.shift()||[];now={...now,problem:'',kept:null,state:'moving',log:[...now.log,'2.0 moved']};}
        // As the helper's save(): with nothing to remember it takes its own note off.
        else if(walk.length){now={...now,...walk.shift()};if(now.state==='own'&&!now.name&&!now.trying&&!h.full)h.note=false;}
        return {status:200,text:JSON.stringify(now)};}
      // Torque's Wi-Fi link is on this hub already, unless a test takes it off.
      if(p==='/torque/ping')return h.linked?{status:200,text:'{"torque":6}'}:{status:500,text:''};
      if(p==='/java/build/status'){await h.hold;return {status:200,text:JSON.stringify({completed:true,running:false,startTimestamp:built||-1,successful:!h.failed})};}
      if(p==='/java/build/start'){const pull=h.pull;h.pull=null;await pull?.();h.failed=h.breaks;return {status:200,text:String(++built)};}
      if(p.includes('TorqueLink')&&p.startsWith('/java/file/get'))return h.linkFile===null?{status:404,text:''}:{status:200,text:h.linkFile};
      if(p.startsWith('/java/file/save?f=/src/TorqueLink')){h.linkFile=decodeURIComponent(body.slice(5));return {status:200,text:'{}'};}
      if(p==='/java/file/delete'&&decodeURIComponent(body).includes('TorqueLink')){h.linkFile=null;return {status:200,text:'{}'};}
      if(p.startsWith('/java/file/get'))return h.file===null?{status:404,text:''}:{status:200,text:h.file};
      if(p.startsWith('/java/file/save')){h.file=decodeURIComponent(body.slice(5));return {status:200,text:'{}'};}
      if(p==='/java/file/delete'){h.file=null;return {status:200,text:'{}'};}
      return {status:404,text:''};},
    async push(p,text){files[p]=text;if(p.includes('cable-test'))h.tests++;},
    async shell(cmd){
      h.shells.push(cmd);
      if(cmd.startsWith('getprop ro.product.model'))return 'Control Hub\n1.1.6\n7.1.2\nversionName=12.0\n';
      if(cmd.startsWith('cat /proc/net/udp'))return '  2: 2B00A8C0:5194 00000000:0000 07\n';
      if(cmd.startsWith('cat '))return files[cmd.slice(4)]??'';
      if(cmd.startsWith('am force-stop')){h.running=h.file!==null;now.version=Number(/static final int VERSION = (\d+)/.exec(h.file)?.[1])||now.version;h.linked||=h.linkFile!==null&&!h.failed;}
      const java=h.file===null?'':SRC+'\n',note=h.note?STATE+'\n':'';
      if(cmd===`ls ${SRC} ${STATE} 2>/dev/null`)return java+note;
      if(cmd===`ls ${STATE} 2>/dev/null`)return note;
      if(cmd.startsWith('rm -f '+STATE)){if(!h.full)h.note=false;return h.note?note:'';}
      if(cmd.startsWith('grep -E '))return h.note?'name=Lab\n':'';
      if(cmd.startsWith("grep '^name='"))return h.full?'name=Lab\n':'';
      if(h.unbuilt&&cmd.startsWith('ls -1td'))return JAR;
      if(h.unbuilt&&cmd.includes('! -name'))return h.unbuilt==='old'?'old\n':'/sdcard/FIRST/java/src/TeamAuto.java\n';
      if(cmd==='ip -4 addr')return h.away?'3: wlan0\n':'3: wlan0\n    inet 192.168.43.1/24 brd 192.168.43.255\n';
      return '';}};
  return h;
}

// --disconnect runs the setup and disconnect dialogs, without the long Wi-Fi recovery cases.
async function run(disconnect){
  const server=serve(process.argv.slice(2).find(a=>a!=='--disconnect')||process.env.TORQUE_WEB_DIR,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',h=hub(),heard=[],air=new SimController({send:b=>heard.push(b)}).start();let browser,page,noLink=false,near=false;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
    // This computer reaches the robot at its second address only, where Drive has a Driver Station link to a second made-up app.
    await ctx.route('http://10.0.0.10:8080/**',async r=>{
      const headers={'access-control-allow-origin':'*','content-type':'application/json'};
      if(!r.request().url().includes('/torque/robocol'))return r.fulfill({status:200,headers,body:noLink?'{"torque":0}':'{"torque":6}'});
      const body=r.request().postDataBuffer()||Buffer.alloc(0);
      for(let i=0;i+2<=body.length;){const n=body.readUInt16BE(i);air.receive(Uint8Array.from(body.subarray(i+2,i+2+n)));i+=2+n;}
      await new Promise(ok=>setTimeout(ok,100));
      await r.fulfill({status:200,headers,body:Buffer.concat(heard.splice(0).map(b=>Buffer.from([b.length>>8,b.length&255,...b])))}).catch(()=>{});});
    await ctx.route(`http://${AT}:8080/**`,r=>near?r.fulfill({status:200,headers:{'access-control-allow-origin':'*'},body:'{"torque":6}'}):r.abort());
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
        robocol:async()=>{if(window.tabHeld)throw Object.assign(Error('Another Torque tab has the Control Hub. Close that tab, or use the robot there.'),{code:'tab'});const mine=new Set();return {send:b=>void window.hubHears([...b]),onPacket(fn){links.add(fn);mine.add(fn);return()=>links.delete(fn);},onClose(){},async close(){for(const fn of mine)links.delete(fn);}};}});
      const fake={supported:true,devices:async()=>plugged()?[{serial:'TESTHUB',name:'Control Hub v1.0'}]:[],choose:async()=>{window.chosen=(window.chosen||0)+1;return plugged()?'TESTHUB':null;},
        open:async()=>{if(!plugged())throw gone();if(!open){open=carrier();emit('opened');}return open;},current:()=>open,
        close:()=>{if(!open)return false;open=null;emit('dropped');return true;},onChange:fn=>{fns.add(fn);return()=>fns.delete(fn);}};
      Object.defineProperty(window,'TorqueUsb',{configurable:true,get:()=>module,set(v){module=Object.assign(v,fake);}});
      window.cable=on=>{localStorage.setItem('test-hub',on?'in':'out');if(!on)open=null;emit(on?'plugged':'unplugged');};
    });
    // The page's own waits (ten tries of a silent helper, a rescue) run long on a busy computer.
    page=await ctx.newPage();page.setDefaultTimeout(90000);
    h.toPage=bytes=>void page.evaluate(b=>window.hubSays?.(b),bytes).catch(()=>{});
    const errors=[],said=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>said.push(m.text()));
    const sees=s=>page.locator('#hub-wifi '+s).waitFor(),hidden=s=>page.locator('#hub-wifi '+s).waitFor({state:'hidden'}),click=s=>page.locator('#hub-wifi '+s).click();
    const until=(s,t)=>page.waitForFunction(([s,t])=>{const e=document.querySelector('#hub-wifi '+s);return e?.getClientRects().length&&e.textContent.includes(t);},['#hub-wifi-'+s,t]);
    const dialog=page.locator('dialog#hub-wifi:modal');
    const closeWifi=async()=>{await page.click('#hub-wifi-close');await dialog.waitFor({state:'hidden'});};
    // At both sizes the outer dialog may scroll vertically, never sideways.
    const shot=async name=>{
      for(const [width,height] of [[1280,800],[390,844]])for(const mode of ['light','dark']){
        await page.setViewportSize({width,height});await page.evaluate(m=>{document.documentElement.dataset.theme=m;},mode);
        const wide=await page.evaluate(()=>[document.documentElement,document.querySelector('#setup-view'),...document.querySelectorAll('#hub-wifi,#hub-wifi *')]
          .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1&&!e.matches('input,.sr-only')).map(e=>e.id||e.tagName));
        assert.deepEqual(wide,[],`${name} at ${width} px is too wide`);
        assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('#hub-wifi *')].filter(e=>/auto|scroll/.test(getComputedStyle(e).overflowY)).map(e=>e.id||e.tagName)),[],'no scroll inside the scroll');
        await page.screenshot({path:path.join(shots,`${name}-${width}-${mode}.png`),animations:'disabled'});}
      await page.setViewportSize({width:1280,height:800});};
    const robots=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('torque-web:robots')||'{"robots":[]}').robots.filter(r=>!r.url.includes('usb.control-hub')));
    const wifi=async()=>{
      await page.click('#robot-setup-tab');await page.click('#sim-setup-step-connect');
      await page.click('.setup-connect button.wifi-setup');
    };
    const join=async()=>{await sees('#hub-wifi-form button:enabled');await page.fill('#hub-wifi-name',NAME);await page.fill('#hub-wifi-password',PASS);await page.press('#hub-wifi-password','Enter');};
    await page.goto(url);await page.click('#web-browser-store');
    if(disconnect){
      page.setDefaultTimeout(15000);
      const drive='#connect-view .wifi-disconnect',setup='.setup-connect .wifi-disconnect';
      const choose=async root=>{
        const n=await page.evaluate(()=>window.chosen||0);
        await page.click(root);
        assert.equal(await page.evaluate(()=>window.chosen),n+1,'opens the USB picker once, even for a paired Hub');
      };
      // Cancel, then select a Hub that was never set up for another network.
      await choose(drive);assert.equal(await page.isVisible('#hub-wifi'),false);assert.equal(h.tests,0);
      await page.evaluate(()=>window.cable(true));
      await choose(drive);await dialog.waitFor();await sees('#hub-wifi-none');await hidden('#hub-wifi-form');await hidden('#hub-wifi-back');
      assert.deepEqual(h.posts,[]);assert.equal(h.builds(),0);
      await closeWifi();
      Object.assign(h,{file:HELPER,running:true,note:true});h.set(on('10.0.0.10').at(-1));
      await choose(drive);await until('back',NAME);await hidden('#hub-wifi-saved');await hidden('#hub-wifi-on');await hidden('#hub-wifi-form');
      assert.equal(await page.innerText('#hub-wifi-back button'),'Disconnect and forget network');
      assert.deepEqual(h.posts,[],'selecting the device alone does not disconnect it');
      await shot('disconnect-drive');

      // The selected Hub went away before confirmation. A different paired Hub must not inherit the operation.
      await page.evaluate(()=>{
        window.TorqueUsb.close();
        window.TorqueUsb.devices=async()=>[{serial:'OTHERHUB',name:'Control Hub v1.0'}];
      });
      await click('#hub-wifi-back button');await sees('#hub-wifi-notice');
      assert.deepEqual(h.posts,[]);assert.equal(h.builds(),0);assert.equal(h.file,HELPER);assert.equal(h.note,true);

      // Reopen in Setup with the original device, confirm once and verify the actual cleanup.
      await closeWifi();await page.reload();await page.click('#robot-setup-tab');await page.click('#sim-setup-step-connect');
      await choose(setup);await until('back',NAME);await hidden('#hub-wifi-form');await hidden('#hub-wifi-saved');
      assert.equal(await page.locator('#hub-wifi-back p b').count(),0,'the network name is plain text');
      await shot('disconnect-setup');
      h.moves.push([{step:'back'},{...OWN}]);await click('#hub-wifi-back button');
      await until('notice','The robot is back on its own Wi-Fi only');
      assert.deepEqual(h.posts,['do=forget']);assert.equal(h.file,null);assert.equal(h.note,false);assert.equal(h.builds(),1);
      assert.ok(await dialog.isVisible());await hidden('#hub-wifi-back');await hidden('#hub-wifi-form');
      await closeWifi();

      // Opening setup from a USB selection presents the credentials in a modal.
      const credentials=async()=>{
        await dialog.waitFor();await sees('#hub-wifi-form');
        assert.ok(await dialog.getByLabel('Wi-Fi name (SSID)',{exact:true}).isVisible());
        assert.ok(await dialog.getByLabel('Password',{exact:true}).isVisible());
        assert.equal(await page.getAttribute('#hub-wifi-password','type'),'password');
        assert.equal(await page.inputValue('#hub-wifi-password'),'');
      };
      await choose('.setup-connect button.wifi-setup');await credentials();
      await page.fill('#hub-wifi-password',PASS);await closeWifi();
      assert.equal(await page.inputValue('#hub-wifi-password'),'','closing clears an unsubmitted password');
      assert.deepEqual(h.posts,['do=forget'],'closing did not start a join');
      await page.click('#drive-tab');await choose('#connect-view button.wifi-setup');await credentials();
      await shot('setup-drive');
      h.moves.push(on('10.0.0.10'));await join();await until('on','10.0.0.10');await hidden('#hub-wifi-form');
      assert.deepEqual(h.posts,['do=forget',`do=join&name=${encodeURIComponent(NAME)}&password=${encodeURIComponent(PASS)}`]);
      assert.equal(await page.inputValue('#hub-wifi-password'),'');
      await closeWifi();
      // The menu also goes through the picker and shows inputs even on a paired Hub with a saved network.
      await page.click('#more');await choose('#web-wifi-setup');await credentials();
      await until('saved',NAME);await until('on','10.0.0.10');await shot('setup-saved');
      await closeWifi();assert.equal(h.posts.length,2);
      assert.deepEqual(errors,[]);console.log('web-hub-wifi-ui: setup and disconnect passed');return;
    }
    await wifi();
    assert.deepEqual(await page.locator('[data-settings-section]').evaluateAll(l=>l.map(b=>b.textContent).slice(2,5)),['Driver Station','About']);

    const offered=()=>page.locator('#hub-wifi-back').isVisible(),back=()=>click('#hub-wifi-back button');
    const says=t=>until('notice',t),red=()=>page.evaluate(()=>{const n=document.querySelector('#hub-wifi-notice');return n.matches('.notice.bad')&&n===document.querySelector('#hub-wifi .settings-group-body').firstElementChild&&!n.querySelector('p b');});
    const tried=async(move,words,shotName)=>{h.moves.push(move);await join();await says(words);assert.ok(await red(),words);await sees('#hub-wifi-form');if(shotName)await shot(shotName);};

    // No hub: only the prompt. Closing Chrome's list without a hub says nothing.
    await page.waitForFunction(()=>window.chosen===1);
    await hidden('#hub-wifi-form');await hidden('#hub-wifi-notice');
    assert.equal(await page.locator('#hub-wifi-choose').count(),0);
    h.sick=1;await page.evaluate(()=>window.cable(true));await wifi();
    await page.waitForFunction(()=>window.chosen===2);await says('The Robot Controller app on this robot isn’t answering.');await until('cable','Did not pass.');
    await hidden('#hub-wifi-form');await hidden('#hub-wifi-back');await shot('test-failed');
    // Tested again it passes, once, however often the page lets go of the hub, and then the form is there.
    await click('#hub-wifi-test');await until('cable','Passed.');await sees('#hub-wifi-form');
    await page.waitForTimeout(7000);assert.equal(h.tests,2,'one cable test a try');assert.equal(await offered(),false,'a hub that never had any of it has nothing to go back from');
    // The caution is in sight before Connect.
    assert.ok(await page.evaluate(()=>{const c=document.querySelector('#hub-wifi-form .notice.warn'),b=document.querySelector('#hub-wifi-form button');
      return c.getClientRects().length&&c.textContent.startsWith('Anyone on this Wi-Fi can drive the robot')&&c.getBoundingClientRect().bottom<=b.getBoundingClientRect().top;}));
    await until('form','The first time, Torque adds its Wi-Fi helper and its Wi-Fi link to OnBot Java, builds your code and restarts the Robot Controller app.');
    await shot('form');

    // An incomplete form is said and not sent.
    await page.press('#hub-wifi-name','Enter');await says('Type the Wi-Fi’s name.');
    await page.fill('#hub-wifi-name',NAME);await page.press('#hub-wifi-password','Enter');await says('The robot is not put on a Wi-Fi without one');
    await page.fill('#hub-wifi-password','short');await page.press('#hub-wifi-password','Enter');await says('8 to 63 characters');assert.equal(h.posts.length,0);

    // On a phone the validation notice scrolls into the visible area of the dialog.
    await page.setViewportSize({width:390,height:844});await page.fill('#hub-wifi-name','');await click('#hub-wifi-form button');await says('Type the Wi-Fi’s name.');
    assert.ok(await dialog.evaluate(d=>{
      const box=d.getBoundingClientRect(),notice=d.querySelector('#hub-wifi-notice').getBoundingClientRect();
      return notice.top>=box.top-1&&notice.bottom<=box.bottom+1;
    }),'the notice fits in view');await page.setViewportSize({width:1280,height:800});

    // An op mode stops it before anything is asked.
    h.sim.setOpMode('TeamAuto','running');await join();await says('An op mode is running on the robot, so nothing was changed.');assert.equal(h.posts.length,0);await shot('op-mode');h.sim.setOpMode('$Stop$Robot$','stopped');
    // One that starts while the helper is built: by then something was changed, and that is said.
    h.pull=()=>h.sim.setOpMode('TeamAuto','running');await join();await says('Torque’s Wi-Fi helper is on the robot now, but its Wi-Fi was not changed.');
    assert.ok(!(await page.textContent('#hub-wifi-said')).includes('nothing was changed'));assert.equal(h.posts.length,0);await shot('op-mode-after');h.sim.setOpMode('$Stop$Robot$','stopped');h.file=null;

    // A result that lands while the person is elsewhere is said there, and is still here when they come back, that once.
    h.unbuilt=true;let release;h.hold=new Promise(r=>{release=r;});await join();await until('steps','Getting the robot ready.');
    await closeWifi();await page.click('#drive-tab');release();await page.locator('#toast').filter({hasText:'has code in OnBot Java that isn’t built yet'}).waitFor();
    const reopen=async()=>{await wifi();};
    await reopen();await until('cable','Passed.');await sees('#hub-wifi-form');await says('has code in OnBot Java that isn’t built yet');
    await closeWifi();await page.click('#drive-tab');await reopen();await until('cable','Passed.');await hidden('#hub-wifi-notice');h.unbuilt=false;h.hold=null;

    // Files saved at the Unix epoch, without a reliable build time after reboot.
    let promptCount=0;
    page.once('dialog',async d=>{promptCount++;assert.match(d.message(),/all saved OnBot Java/);await d.dismiss();});
    h.unbuilt='old';const buildsBefore=h.builds();await join();await says('file dates are unreliable');
    assert.equal(promptCount,1);assert.equal(h.builds(),buildsBefore);assert.equal(h.file,null);assert.equal(h.posts.length,0);h.unbuilt=false;

    // A wrong password: the helper goes on first, each step shows, and the reason is the first thing under the title.
    await page.evaluate(()=>{window.stepsSeen=[];new MutationObserver(()=>{for(const li of document.querySelectorAll('#hub-wifi-steps li'))if(!window.stepsSeen.includes(li.textContent))window.stepsSeen.push(li.textContent);})
      .observe(document.querySelector('#hub-wifi-steps'),{childList:true});});
    // Held at Joining for as long as its four pictures take.
    const slow=failed('password');slow.splice(2,0,...Array(20).fill({}));
    h.unbuilt='old';
    page.once('dialog',async d=>{promptCount++;await d.accept();});
    h.moves.push(slow);await join();
    assert.equal(await page.inputValue('#hub-wifi-password'),'','the field is cleared as it is read');
    await sees('#hub-wifi-steps');await page.waitForFunction(()=>window.stepsSeen.some(s=>s.startsWith('Joining')));await shot('steps');assert.equal(promptCount,2);h.unbuilt=false;
    await says(`${NAME} refused this password. Check it and try again. Another Wi-Fi with the same name and a different password gives the same result. The robot is back on its own Wi-Fi.`);
    assert.deepEqual(await page.evaluate(()=>window.stepsSeen),['Getting the robot ready.','Putting Torque’s Wi-Fi helper on the robot. This takes about a minute.','Building it with the robot’s OnBot Java.',
      'Restarting the Robot Controller app.','Leaving the robot’s own Wi-Fi.',`Joining ${NAME}.`,'Going back to the robot’s own Wi-Fi.']);
    assert.ok(await red());assert.equal(await page.inputValue('#hub-wifi-password'),'');assert.equal(await page.inputValue('#hub-wifi-name'),NAME);
    assert.ok(await offered(),'the helper is on the hub now');await shot('wrong-password');
    await until('back','Torque removes the auto-join helper and rebuilds OnBot Java. Keep USB-C connected until this finishes. The Hub may restart.');
    await page.waitForFunction(()=>document.activeElement?.id==='hub-wifi-password');

    await tried(failed('not-found',['Lab 2','A very long Wi-Fi name, 32 bytes']),'The robot sees: Lab 2, A very long Wi-Fi name, 32 bytes.','not-found');
    // An iPhone's hotspot has a curly apostrophe, which nobody types: the robot's own spelling goes in the field.
    h.moves.push(failed('not-found',['Lab 2','Sam’s iPhone']));await page.fill('#hub-wifi-name',"Sam's iPhone");await page.fill('#hub-wifi-password',PASS);await page.press('#hub-wifi-password','Enter');
    await says('The robot sees Sam’s iPhone, spelled a little differently from what you typed. Torque put that name in the field.');assert.equal(await page.inputValue('#hub-wifi-name'),'Sam’s iPhone');await shot('near-name');
    await tried(failed('open'),'has no password. The robot is not put on such a Wi-Fi','open');
    await tried(failed('taken'),'that something other than this Robot Controller app saved, and Android will not let Torque change it, so your password could not be put in.');
    await tried([...failed('no-join').slice(0,3),{...OWN,problem:'no-join',kept:'Old lab'}],'The Control Hub still holds Old lab, which something other than this Robot Controller app saved.','kept-failed');
    // What no sentence covers comes with the robot's own log.
    await tried(failed('odd'),'The robot could not change its Wi-Fi (odd).');await click('#hub-wifi-details summary');await until('details','moved');await shot('details');

    // The cable out after the move began.
    h.moves.push([{step:'leave',hotspot:false},{step:'join'},...Array(60).fill({})]);await join();await until('steps','Joining');await page.evaluate(()=>window.cable(false));
    await says('The USB cable came out while the robot was changing its Wi-Fi. The robot carries on by itself. Plug the cable in again to see where it is.');assert.ok(await red());await sees('#hub-wifi-plug');await shot('cable-out');
    // Plugged in again the move is followed to its end, and why a first join failed is still told. Those words go with the cable.
    h.set({...OWN,problem:'password'});await page.evaluate(()=>window.cable(true));await says(`${NAME} refused this password.`);await sees('#hub-wifi-form');
    await page.evaluate(()=>window.cable(false));await hidden('#hub-wifi-notice');
    h.set({...OWN,problem:''});await page.evaluate(()=>window.cable(true));await sees('#hub-wifi-form');await hidden('#hub-wifi-notice');

    // It joins: the address, one saved robot, and a word that this computer can't reach it.
    h.moves.push(on(AT,{ready:false}));await join();await until('on',`The robot is on ${NAME}.`);await until('on',AT);
    await until('on','Your Driver Hub cannot connect while the robot is on');await until('on','The robot keeps this address unless another device takes it.');await until('ready','The robot is getting ready.');
    await says(`This computer can’t reach the robot at ${AT}.`);await hidden('#hub-wifi-form');await shot('on');
    h.set({ready:true});await hidden('#hub-wifi-ready');
    // With the cable out and a look at another tab, the address, its buttons and the words stay, with the way to a second hub under them. Chrome's list closed leaves them too.
    await page.evaluate(()=>{window.cable(false);document.dispatchEvent(new Event('visibilitychange'));});await until('plug','Plug in the Control Hub');

    for(const s of ['#hub-wifi-drive','#hub-wifi-copy','#hub-wifi-empty'])await sees(s);await until('on',AT);await says(`This computer can’t reach the robot at ${AT}.`);await shot('on-unplugged');
    assert.ok(await page.evaluate(()=>document.querySelector('#hub-wifi-on').getBoundingClientRect().bottom<=document.querySelector('#hub-wifi-plug').getBoundingClientRect().top));
    // Blocked in Chrome, that is what is said; once the robot answers the words go by themselves.
    await page.evaluate(()=>{const ask=navigator.permissions.query.bind(navigator.permissions);navigator.permissions.query=async d=>/local-network/.test(d.name)?{state:window.lan||'granted'}:ask(d);window.lan='denied';});
    await says('Your browser is blocking Torque from devices on this network.');await page.evaluate(()=>{window.lan='granted';});await says(`This computer can’t reach the robot at ${AT}.`);
    near=true;await until('reach','This computer reaches the robot over Wi-Fi.');await hidden('#hub-wifi-notice');near=false;
    let kept=await robots();assert.deepEqual(kept.map(r=>[r.name,r.url,r.ssid,r.kind]),[[NAME,`http://${AT}:8080/`,NAME,'ftc']]);
    await click('#hub-wifi-copy');assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),AT);

    // Unplugged to be driven, its address stays; plugged in again it is read again, at the address it has now, as the same saved robot.
    await page.evaluate(()=>window.cable(false));await hidden('#hub-wifi-back');await until('on',AT);
    h.set({address:'10.0.0.10',kept:'Old lab'});await page.evaluate(()=>window.cable(true));await until('on','10.0.0.10');await until('reach','This computer reaches the robot over Wi-Fi.');await hidden('#hub-wifi-notice');
    await until('kept','The Control Hub still holds Old lab, which something other than this Robot Controller app saved. Android will not let Torque take it out. The robot does not join it by itself.');await shot('kept-other');
    const again=await robots();assert.deepEqual(again.map(r=>[r.id,r.url]),[[kept[0].id,'http://10.0.0.10:8080/']]);
    const station=page.frameLocator('#station-frame'),connected=()=>station.locator('#link-text').filter({hasText:'Robot Connected'}).waitFor();
    await click('#hub-wifi-drive');await dialog.waitFor({state:'hidden'});await connected();const tests=h.tests;
    await wifi();await says('Drive is connected to a robot over Wi-Fi. Press Close robot in Drive, then test again.');
    await hidden('#hub-wifi-form');await hidden('#hub-wifi-saved');await hidden('#hub-wifi-back');await hidden('#hub-wifi-cable');await shot('drive-open');
    await click('#hub-wifi-test');await says('Drive is connected to a robot over Wi-Fi.');assert.equal(h.tests,tests,'the cable is not taken');
    await closeWifi();await page.click('#drive-tab');await connected();await station.locator('#ds-close').click();
    await wifi();await until('cable','Passed.');await until('saved','each time it starts');
    // A move that changes nothing on a robot that is on a Wi-Fi never says it is on its own.
    await sees('#hub-wifi-form');await click('#hub-wifi-other');await hidden('#hub-wifi-form');await click('#hub-wifi-other');await sees('#hub-wifi-form');
    h.moves.push([{state:'on',step:'on',name:NAME,address:'10.0.0.10',hotspot:false,problem:'save'}]);await join();
    await says(`The robot is still on ${NAME}.`);assert.ok(!(await page.textContent('#hub-wifi-said')).includes('own Wi-Fi'));await shot('still-on');
    // The cable out and back from another tab: whether this computer reaches the robot is asked again, and why the join failed stays.
    // The fake robot may answer before the browser paints the checking text.
    // Observe it from the first change, then wait for the successful result.
    await page.evaluate(()=>{
      window.cable(false);
      const line=document.querySelector('#hub-wifi-reach');line.textContent='';
      window.checkingSeen=false;
      const watch=new MutationObserver(()=>{
        if(line.getClientRects().length&&line.textContent.startsWith('Checking that')){window.checkingSeen=true;watch.disconnect();}
      });
      watch.observe(line,{childList:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await until('reach','This computer reaches the robot over Wi-Fi.');
    assert.ok(await page.evaluate(()=>window.checkingSeen),'rechecked after the cable came out');
    await says(`The robot is still on ${NAME}.`);await page.evaluate(()=>localStorage.setItem('test-hub','in'));

    // Reopening after a reload shows the saved network and how to change it.
    h.set({kept:null});await page.reload();assert.ok(await page.isHidden('#hub-wifi'));await wifi();
    await until('saved',`This robot joins ${NAME} each time it starts.`);await until('saved','every few minutes while nobody is connected to it');await until('saved','Before you leave for an event, press Go back');await until('on','10.0.0.10');await hidden('#hub-wifi-kept');await shot('saved-on');
    await sees('#hub-wifi-form');await until('forgets',`makes the robot forget ${NAME} first`);await shot('another');

    // At a later start its Wi-Fi was gone: why, and the way to try again. Then one that turned it away twice, which asks for the password.
    const read=async status=>{await closeWifi();h.set({...OWN,name:NAME,problem:'',gaveUp:'',...status});await wifi();};
    await read({problem:'password',gaveUp:'password'});await says('turned the robot away twice in a row');await sees('#hub-wifi-form');assert.equal(await page.inputValue('#hub-wifi-name'),NAME);await shot('gave-up');
    // Its own Wi-Fi turned on by something else, read later: not said to have been while joining.
    await read({problem:'hotspot'});await says(`Something turned the robot’s own Wi-Fi on, so the robot is on it again. Press Join now to put it on ${NAME}.`);
    await read({problem:'lost'});await says('was gone for half a minute');await shot('saved-own');
    // A cable another tab holds stops the press, and nothing is closed.
    await page.evaluate(()=>{window.tabHeld=true;const l=window.TorqueLeaving;window.TorqueLeaving=(...a)=>{window.closed=true;return l(...a);};});
    const posts=h.posts.length;await click('#hub-wifi-again');await says('Another Torque tab has the Control Hub.');
    assert.equal(h.posts.length,posts);assert.equal(await page.evaluate(()=>!!window.closed),false,'nothing is closed');await page.evaluate(()=>{window.tabHeld=false;});
    // The app restarting on the way: said, then followed while the robot tries by itself.
    h.moves.push([{step:'leave',hotspot:false},{...OWN,name:NAME,step:'start'}]);await click('#hub-wifi-again');
    await says(`The Robot Controller app restarted on the way. The robot tries ${NAME} by itself`);await shot('restarted');
    h.set({state:'on',step:'on',hotspot:false,address:'10.0.0.10'});await until('on','10.0.0.10');await until('reach','This computer reaches the robot');await hidden('#hub-wifi-notice');
    await read({problem:'lost'});await says('was gone for half a minute');
    h.moves.push(on('10.0.0.10'));await click('#hub-wifi-again');await until('reach','This computer reaches the robot');assert.equal(h.posts.at(-1),'do=again');
    await read({step:'start'});await until('cable','Passed.');h.set({state:'on',step:'on',hotspot:false,address:'10.0.0.10'});await until('on','10.0.0.10');

    // An older helper on a robot that is on its Wi-Fi: replaced on a press, with no password asked for.
    await hidden('#hub-wifi-again');const now=h.file;h.file=HELPER.replace(/VERSION = \d+/,'VERSION = 3');
    await read({state:'on',step:'on',hotspot:false,address:'10.0.0.10',version:3});await sees('#hub-wifi-again');assert.equal(await page.innerText('#hub-wifi-again'),'Update Wi-Fi helper');await until('on','The address can change when the router restarts.');assert.doesNotMatch(await page.innerText('#hub-wifi-saved'),/every few minutes/);await shot('saved-old-helper');
    h.moves.push(on('10.0.0.10'));await click('#hub-wifi-again');await until('reach','This computer reaches the robot');assert.equal(h.posts.at(-1),'do=again');assert.equal(h.file,now);await hidden('#hub-wifi-again');

    // The way back. An app the helper does not know, a network Android keeps, then done.
    const claims=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('torque-web:hub-wifi-robots')||'{}'));
    assert.equal((await robots()).length,1);
    h.moves.push([{step:'back'},{...OWN,trying:NAME,problem:'app'}]);await back();await says('does not know this version of the Robot Controller app, so it left Android’s Wi-Fi alone.');
    assert.ok(await offered());assert.ok(h.file,'the helper stays');
    // Back on its own Wi-Fi, the saved robot at the old address is taken out.
    await page.waitForFunction(()=>!localStorage.getItem('torque-web:robots').includes('10.0.0.10'));assert.deepEqual(await claims(),{});
    await closeWifi();await wifi();await says('so it left Android’s Wi-Fi alone. Update the Robot Controller app');
    h.moves.push([{step:'back'},{...OWN,trying:NAME,problem:'kept'}]);await back();await says(`The hub still holds ${NAME} and its password`);
    assert.equal(h.posts.at(-1),'do=forget');assert.ok(await offered(),'it can be pressed again');assert.ok(h.file,'the helper stays');await shot('back-android');
    await closeWifi();await wifi();await says(`The hub still holds ${NAME} from before.`);assert.ok(await offered());
    h.moves.push([{step:'back'},{...OWN}]);await back();await says('The robot is back on its own Wi-Fi only, and Torque’s Wi-Fi helper is off it.');await says(`If other people were on ${NAME}`);
    await sees('#hub-wifi-form');await hidden('#hub-wifi-on');await hidden('#hub-wifi-saved');await hidden('#hub-wifi-back');assert.equal(h.file,null);await shot('back-done');
    assert.equal((await robots()).length,0);

    // A robot without Torque's Wi-Fi link gets it in the same press. A saved robot the person named stays after Go back.
    h.linked=false;h.moves.push(on('10.0.0.10'));await join();await until('on','10.0.0.10');await until('reach','This computer reaches the robot');assert.ok(h.linkFile&&h.linked);
    const [mine]=await robots();await page.evaluate(r=>window.deck.save({...r,name:'Our robot'}),mine);
    h.moves.push([{step:'back'},{...OWN}]);await back();await says('The robot is back on its own Wi-Fi only');
    assert.deepEqual((await robots()).map(r=>[r.id,r.name]),[[mine.id,'Our robot']]);assert.deepEqual(await claims(),{});

    // Another hub's saved robot, at an address the router has handed on to this one, is neither claimed nor rewritten.
    await page.evaluate(id=>localStorage.setItem('torque-web:hub-wifi-robots',JSON.stringify({OTHERHUB:id})),mine.id);
    const there=async name=>{await closeWifi();h.set({state:'on',step:'on',name,address:'10.0.0.10',hotspot:false,problem:'',ready:true});
      await wifi();await until('reach','This computer reaches the robot');};
    await there(NAME);assert.deepEqual(await claims(),{OTHERHUB:mine.id});assert.equal((await robots()).length,1);
    await there('Other lab');const two=await robots(),made=(await claims()).TESTHUB;
    assert.equal(two.length,2);assert.ok(made&&made!==mine.id);assert.equal(two.find(r=>r.id===mine.id).ssid,NAME);
    // The hub's address saved before Torque knew what is there (no kind) is that robot, not a second one.
    await page.evaluate(async()=>{for(const r of JSON.parse(localStorage.getItem('torque-web:robots')).robots)await window.deck.remove(r.id);localStorage.setItem('torque-web:hub-wifi-robots','{}');await window.deck.save({url:'10.0.0.10',name:'',kind:'auto'});});
    const [plain]=await robots();assert.notEqual(plain.kind,'ftc');await there(NAME);assert.deepEqual((await robots()).map(r=>[r.id,r.url,r.kind]),[[plain.id,'http://10.0.0.10:8080/','ftc']]);

    // One read that fails does not end the wait for a robot to be ready. One that never is ready is said.
    const getting=async()=>{await closeWifi();h.set({ready:false});await wifi();await until('ready','The robot is getting ready.');await until('reach','This computer reaches the robot');};
    await getting();h.deaf=1;for(let i=0;i<300&&h.deaf;i++)await page.waitForTimeout(100);assert.equal(h.deaf,0);h.set({ready:true});await hidden('#hub-wifi-ready');
    await getting();await page.waitForFunction(()=>document.querySelector('#hub-wifi-said').textContent==='The robot is still not ready. Switch it off and on, then open this page again.',null,{timeout:150000});
    noLink=true;await closeWifi();h.set({ready:true});await wifi();
    await says('open Setup once, and Torque puts it on. The Robot Controller app restarts then, so the robot may stay on its own Wi-Fi. Come back here and press Join now.');noLink=false;
    h.set({...OWN,problem:''});await closeWifi();await wifi();await sees('#hub-wifi-form');

    // The team has code it has not built: the file stays, and it is not called done.
    h.file=HELPER;h.running=true;h.unbuilt=true;await read({name:NAME});await until('saved','each time it starts');
    h.moves.push([{step:'back'},{...OWN}]);await back();await says('is still in OnBot Java');assert.ok(!(await page.textContent('#hub-wifi-said')).includes('helper is off'));assert.ok(await offered());await shot('back-left');

    // A helper that does not answer: the cable alone brings the robot's own Wi-Fi back.
    h.unbuilt=false;h.mute=true;await closeWifi();await wifi();await sees('#hub-wifi-back button');
    await back();await says('Torque’s Wi-Fi helper did not answer, so the hub may still hold the password');assert.ok(h.shells.some(c=>c.startsWith('am force-stop')&&c.includes('svc wifi disable')));await shot('back-unknown');
    await hidden('#hub-wifi-saved');await hidden('#hub-wifi-on');await hidden('#hub-wifi-back');

    // Storage that will not give up the note: said, with the button it names still there.
    const stage=async more=>{Object.assign(h,{file:HELPER,running:true,mute:false,unbuilt:false,note:true,full:false,away:false},more);await read({name:NAME});await until('saved','each time it starts');};
    await stage({full:true});h.mute=true;h.unbuilt=true;await back();await says(`The robot may join ${NAME} again at its next start.`);
    assert.ok(!(await page.textContent('#hub-wifi-said')).includes('does nothing by itself'));assert.ok(await offered());await shot('back-file');

    // The cable out while the helper is coming off: its own words, not that the robot carries on.
    await stage({});h.pull=()=>page.evaluate(()=>window.cable(false));h.moves.push([{step:'back'},{...OWN}]);await back();
    await says('The USB cable came out while Torque was taking its Wi-Fi helper off the robot. Plug it in again and press Go back to the robot’s own Wi-Fi once more.');
    // The helper took its own note and the file is gone: nothing on the hub asks for the button, and it is there all the same.
    assert.deepEqual([h.file,h.note],[null,false]);
    await page.evaluate(()=>window.cable(true));await says('The USB cable came out before Torque had finished.');assert.ok(await offered());await shot('cut-back');
    const before=h.builds();h.moves.push([{step:'back'},{...OWN}]);await back();await says('The robot is back on its own Wi-Fi only');await hidden('#hub-wifi-back');assert.ok(h.builds()>before,'built without the helper');
    // What a helper goes on naming with nothing saved: an old 'stuck' says nothing, and a Wi-Fi it still holds is told.
    await read({name:null,gaveUp:'stuck'});await until('cable','Passed.');await sees('#hub-wifi-form');await hidden('#hub-wifi-notice');
    await read({name:null,trying:NAME,problem:'leftover',gaveUp:'stuck'});await says(`The hub still holds ${NAME} from before.`);

    // A hub that has to be restarted: after it is plugged in again the words and the button are there, and the note goes on that press.
    await stage({away:true});h.mute=true;await back();
    await page.waitForFunction(()=>document.querySelector('#hub-wifi-said').textContent.startsWith('Torque is restarting the Control Hub'),null,{timeout:90000});
    await page.evaluate(()=>window.cable(false));Object.assign(h,{away:false,running:false});await page.evaluate(()=>window.cable(true));
    await says('press Go back to the robot’s own Wi-Fi once more to finish.');assert.ok(await offered());await shot('rebooted');
    await back();await says('To take it out, connect the robot to that Wi-Fi once more, then press Go back to the robot’s own Wi-Fi.');assert.ok(await offered());assert.equal(h.note,true);

    // A link whose build leaves OnBot Java broken is still said when the robot has joined, with what else is said.
    Object.assign(h,{file:HELPER,running:true,mute:false,note:false,linked:false,linkFile:null,breaks:true});h.set({...OWN,problem:''});
    await page.reload();await wifi();await sees('#hub-wifi-form');noLink=true;h.moves.push(on('10.0.0.10'));await join();
    // Setup would not try the link again this visit, so it is not said to.
    const setupOnce=()=>page.evaluate(()=>document.querySelector('#hub-wifi-said').textContent.includes('open Setup once'));
    await says('Fix it and press Build in OnBot Java, then open Setup and plug the cable in again.');await says('OnBot Java on this robot does not build, even without Torque’s Wi-Fi link. Your op modes may be missing.');assert.ok(await red());assert.equal(await setupOnce(),false);

    // The same for a TorqueLink.java that is the team's own: it stays as it is, and the page says what to rename.
    Object.assign(h,{linkFile:'public class TorqueLink {}',breaks:false,failed:false});h.set({...OWN,problem:''});
    await page.reload();await wifi();await sees('#hub-wifi-form');h.moves.push(on('10.0.0.10'));await join();
    await says('has a file of yours called TorqueLink.java');assert.equal(await setupOnce(),false);assert.equal(h.linkFile,'public class TorqueLink {}');
    // Opened again, when the link is no longer tried, it still says the same.
    await closeWifi();await wifi();await until('reach','This computer reaches the robot');
    await says('has a file of yours called TorqueLink.java');assert.equal(await setupOnce(),false);

    // Code that does not build stops the join. Fixed and built, the same press puts the link on too, without a reload.
    Object.assign(h,{file:null,running:false,linkFile:null,failed:true});h.set({...OWN,problem:''});
    await page.reload();await wifi();await sees('#hub-wifi-form');await join();await says('doesn’t build');assert.equal(h.linkFile,null);
    h.failed=noLink=false;h.moves.push(on('10.0.0.10'));await join();await until('reach','This computer reaches the robot');
    assert.ok(h.linkFile);await hidden('#hub-wifi-notice');

    // The password went into the join requests and nowhere else.
    assert.ok(h.posts.filter(b=>b.startsWith('do=join&')).length>=6&&h.posts.every(b=>b.startsWith('do=join&')===b.includes(PASS))&&!h.shells.join('\n').includes(PASS));
    const left=await page.evaluate(()=>[document.documentElement.outerHTML,JSON.stringify({...localStorage}),JSON.stringify({...sessionStorage}),...[...document.querySelectorAll('input')].map(i=>i.value)].join('\n'));
    assert.ok(!left.includes(PASS)&&!said.join('\n').includes(PASS),'the password is nowhere on the page, in storage or in the console');
    assert.deepEqual(errors,[]);
    console.log('web-hub-wifi-ui: passed');
  }catch(e){await page?.screenshot({path:path.join(shots,'failure.png')}).catch(()=>{});console.error(await page?.locator('#hub-wifi').innerText().catch(()=>''));throw e;}
  finally{await browser?.close();server.close();h.sim.stop();air.stop();}
}
run(true).then(()=>{if(!process.argv.includes('--disconnect'))return run(false);}).catch(e=>{console.error(e);process.exit(1);});
