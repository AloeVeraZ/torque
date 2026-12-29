'use strict';
// The website, Setup with a simulated Control Hub on a simulated cable (web/usb.js's TorqueUsb stood in for in the page, over the
// robot simulator's own configurations):
//  1. names, ports and hubs saved in Configure with no robot survive the first connection, to a hub with an older configuration
//     and to one with none; Put on the robot sends them, also when the robot is slow to say so; Use the robot’s configuration takes the robot's;
//  2. a built-in demo never owns a hub, and a robot made after the hub was first plugged in, or while it is, gets it and keeps it;
//  3. a second, unknown hub changes nothing in the open robot until the student says whose it is;
//  4. a hub another program holds is not called connected, and a note to plug it in goes once it is read;
//  5. an app update holding the hub is a wait, and Setup reads the hub by itself afterwards;
//  6. Export's Send to robot is not left waiting after a read made while Export shows;
//  7. until the robot says which configuration is active, none is called active and Save writes nothing.
// Build the site first (npm run package:web). DECK_PLAYWRIGHT=$PWD/.cache/web-tests/node_modules/playwright-core node tests/web-setup-connect-ui.cjs [site folder]
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{SimController}=require('../tools/ftc-sim.cjs');
const xml=(names,extra='')=>`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<Robot type="FirstInspires-FTC">
    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">
        <LynxModule name="Control Hub" port="173">
${names.map((n,i)=>`            <goBILDA5202SeriesMotor name="${n}" port="${i}" />`).join('\n')}
            <ControlHubImuBHI260AP name="imu" port="0" bus="0" />
${extra}        </LynxModule>
    </LynxUsbDevice>
</Robot>
`;
const PINPOINT='            <goBILDAPinpoint name="odo" port="0" bus="2" />\n',BUSY='The robot is busy. Wait for the current operation to finish.';
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
  // One fresh browser and hub for each part. hubs: the hub's configurations; h.said: the active one the robot still reports after a change.
  const part=async(label,configurations,fn,folder=false)=>{
    let toPage=()=>{};const sim=new SimController({send:b=>toPage([...b]),configurations,active:configurations[0]?.name||'No Config Set'}).start();
    const h={sim,name:'9999-C-RC',said:null,hears(b){sim.receive(Uint8Array.from(b));},push(){},
      http(m,p){if(p==='/js/rcInfo.json')return {status:200,text:JSON.stringify({networkName:h.name,deviceName:h.name,isREVControlHub:true,activeConfigName:h.said||sim.active})};if(p==='/torque/ping')return {status:200,text:'{"torque":6}'};return {status:404,text:''};},
      shell(c){if(c.startsWith('ls -1t /sdcard/FIRST'))return sim.configurations.map(x=>x.name+'.xml\n').join('');const m=/^cat '\/sdcard\/FIRST\/(.+)\.xml'/.exec(c);if(m)return sim.configurations.find(x=>x.name===m[1])?.xml||'';
        if(c.startsWith('cat /proc/net/udp'))return '  2: 2B00A8C0:5194 00000000:0000 07\n';return c.startsWith('getprop sys.boot')?'1\n':'';}};
    const ctx=await browser.newContext({viewport:{width:1280,height:800}}),errors=[];
    try{await isolate(ctx,url);await ctx.exposeFunction('hubDo',(w,...a)=>h[w](...a));
      await ctx.addInitScript(()=>{if(window!==top)return;let module,open=null;const fns=new Set(),links=new Set(),emit=why=>{for(const fn of fns)fn({why});};
        window.__plugged=false;window.__serial='HUBONE';window.__fail=null;window.plug=on=>{window.__plugged=on;if(!on){open=null;emit('dropped');emit('unplugged');}else emit('plugged');};window.hubSays=b=>{for(const fn of links)fn(Uint8Array.from(b));};
        const carrier=()=>({kind:'usb',host:'usb',id:'usb:'+window.__serial,serial:window.__serial,hooks:{},http:async(m,p)=>{while(window.__until&&!window.__until())await new Promise(r=>setTimeout(r,2));return window.hubDo('http',m,p);},shell:c=>window.hubDo('shell',c),push:()=>window.hubDo('push'),
          robocol:async()=>{const mine=new Set();return {send:b=>void window.hubDo('hears',[...b]),onPacket(fn){links.add(fn);mine.add(fn);return()=>links.delete(fn);},onClose(){},async close(){for(const fn of mine)links.delete(fn);}};}});
        const fake={supported:true,devices:async()=>window.__plugged?[{serial:window.__serial,name:'Control Hub v1.0'}]:[],choose:async()=>null,current:()=>open,
          open:async()=>{if(!window.__plugged)throw Object.assign(Error('Plug in the Control Hub with USB-C and press Connect USB, or join its Wi-Fi.'),{code:'disconnected'});if(window.__fail)throw Object.assign(Error(window.__fail),{code:'busy'});if(!open){open=carrier();emit('opened');}return open;},
          close:()=>{if(!open)return false;open=null;emit('dropped');return true;},onChange:fn=>{fns.add(fn);return()=>fns.delete(fn);}};
        Object.defineProperty(window,'TorqueUsb',{configurable:true,get:()=>module,set(v){module=Object.assign(v,fake);}});});
      if(folder)await ctx.addInitScript(()=>{
        window.showDirectoryPicker=()=>navigator.storage.getDirectory();
      });
      const page=await ctx.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>void d.accept());
      toPage=b=>void page.evaluate(b=>window.hubSays?.(b),b).catch(()=>{});await page.goto(url);await page.click('#web-browser-store');if(folder)await page.click('#web-create-confirm');
      const t={h,page,wait:ms=>page.waitForTimeout(ms),text:s=>page.locator(s).textContent(),
        // The open robot as saved: its name, its hubs, and what Setup calls and wires each drive motor.
        state:()=>page.evaluate(()=>{const p=JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')),w=p.robot.wiring||{};
          return {open:p.setupName,own:p.hubs||[],unsent:p.planUnsent||null,loc:p.sensors.localization,read:p.calibration?.hub?.readout?.map(d=>d.name)||null,expansion:w.hubs?.expansion?.address||null,demo:p.setups.find(s=>s.id==='preset:startermecanum')?.data?.hubs||[],
            fl:`${p.robot.devices?.frontLeft?.name||'frontLeft'} ${w.devices?.['robot.frontLeft']?.hub}:${w.devices?.['robot.frontLeft']?.port}`,fr:p.robot.devices?.frontRight?.name||'frontRight'};}),
        soon:async(what,fn,ms=30000)=>{const end=Date.now()+ms;let last;while(Date.now()<end){try{last=await fn();if(last===true)return;}catch(e){last=e.message;}await page.waitForTimeout(150);}throw Error(`${label}: not within ${ms} ms: ${what} (${JSON.stringify(last)}; ${JSON.stringify(await t.state())}; ${await t.text('#rs-plug')})`);},
        plug:async(on,serial,name)=>{if(name)h.name=name;await page.evaluate(([v,s])=>{if(s)window.__serial=s;window.plug(v);},[on,serial]);if(!on){await page.waitForTimeout(300);await page.evaluate(()=>document.querySelector('#hub-dropped[open]')?.close());}},
        setup:async step=>{if(!await page.locator('#setup-view').isVisible())await page.click('#robot-setup-tab');if(step)await page.click(`#setup-view [data-flow=${step}]`);},
        connected:()=>t.soon('connected',async()=>/connected over USB-C/.test(await t.text('#rs-plug'))),
        named:async name=>{await page.fill('#web-setup-name',name);await page.locator('dialog[open].web-utility button[type=submit]').click();await t.soon('robot '+name,async()=>(await t.state()).open===name);},
        make:async name=>{await page.click('#sim-setup-new');await t.named(name);}};
      await fn(t);assert.deepEqual(errors,[],label);console.log('  '+label);
    }finally{sim.stop();await ctx.close();}};
  // A plan made with no robot: the front left motor on an Expansion Hub at port 0, every motor renamed.
  const plan=async t=>{const {page}=t;await t.setup('connect');await t.make('Planned');await t.setup('setup');await page.click('#rs-wire-more-expansion');await t.setup('configure');await page.locator('.ce-main button',{hasText:/Motors/}).first().click();
    for(const [i,n] of ['driveNW','driveNE','driveSW','driveSE'].entries()){await page.locator('.ce-main input[id^=ce-name-]').nth(i).fill(n);await page.keyboard.press('Tab');}await page.click('[data-ce-save]');await t.soon('saved',async()=>(await t.state()).fr==='driveNE');
    await page.click('[data-ce-back]');await page.locator('#rs-step-configure [data-ce-hub]',{hasText:/Expansion/}).first().click();await page.locator('.ce-main button',{hasText:/Motors/}).first().click();
    await page.click('.ce-main [data-ce-type="0"]');await page.click('.ce-menu [data-pick="goBILDA5202SeriesMotor"]');await page.locator('.ce-main input[id^=ce-name-]').first().fill('armMotor');await page.keyboard.press('Tab');
    await page.selectOption('.ce-main select[data-ce-use^="motor|0|"]','robot.frontLeft');await page.click('[data-ce-save]:not([disabled])');await t.soon('the plan',async()=>(await t.state()).fl==='armMotor expansion:0');
    // The motor left on the old port is no part of Setup any more: Save says so, and Cancel goes on without it.
    await t.soon('what was not kept',async()=>/driveNW is not a part of this robot/.test(await t.text('.ce-note')));await page.click('[data-ce-cancel]');await t.setup('setup');};
  const OLD=[{name:'competition',xml:xml(['frontLeft','frontRight','backLeft','backRight'])}];
  try{
    await part('1. a plan and an older configuration',OLD,async t=>{await plan(t);await t.plug(true);await t.connected();await t.wait(6000);
      let s=await t.state();assert.equal(s.fl,'armMotor expansion:0');assert.equal(s.fr,'driveNE');assert.equal(s.unsent,true);assert.deepEqual(s.read,['frontLeft','frontRight','backLeft','backRight','imu'],'what the hub says is still kept');
      assert.match(await t.text('#rs-unsent'),/names and ports that are not on this robot yet/);assert.equal(await t.page.locator('#rs-unsent').isVisible(),true);await t.page.screenshot({path:process.env.SHOT||undefined});
      // The robot restarts and still reports the old configuration for a moment: that read must not take the plan back.
      t.h.said='competition';await t.page.click('[data-cfg=virtual-push]');await t.soon('sent',async()=>t.h.sim.configurations.length===2);await t.page.locator('#rs-active-no').click();
      assert.match(t.h.sim.configurations.find(c=>c.name==='Planned').xml,/armMotor/);s=await t.state();assert.equal(s.fl,'armMotor expansion:0');assert.equal(s.unsent,'Planned');
      t.h.said=null;await t.page.click('#rs-read');await t.soon('on the robot',async()=>(await t.state()).unsent===null);await t.wait(4000);s=await t.state();assert.equal(s.fl,'armMotor expansion:0');assert.equal(s.fr,'driveNE');assert.equal(await t.page.locator('#rs-unsent').isVisible(),false);
      await t.page.evaluate(()=>window.deck.page('calibrate'));await t.wait(3000);assert.equal((await t.state()).fl,'armMotor expansion:0','Calibrate keeps it too');});
    await part('1. a plan replaced by the robot’s',OLD,async t=>{await plan(t);await t.plug(true);await t.connected();await t.page.click('#rs-unsent-use:not([disabled])');await t.soon('the robot’s names',async()=>(await t.state()).fl==='frontLeft control:0');assert.equal((await t.state()).unsent,null);});
    await part('1. a plan and a hub with no configuration',[],async t=>{await plan(t);await t.plug(true);await t.connected();await t.wait(6000);const s=await t.state();assert.equal(s.fl,'armMotor expansion:0');assert.equal(s.fr,'driveNE');});
    await part('1. picked in Configure, not saved',OLD,async t=>{const {page}=t;await t.setup('connect');await t.make('Planned');await t.setup('setup');await page.click('#rs-wire-more-expansion');await t.setup('configure');await page.locator('#rs-step-configure [data-ce-hub]',{hasText:/Expansion/}).first().click();await page.locator('.ce-main button',{hasText:/Motors/}).first().click();
      await page.click('.ce-main [data-ce-type="0"]');await page.click('.ce-menu [data-pick="goBILDA5202SeriesMotor"]');await page.locator('.ce-main input[id^=ce-name-]').first().fill('armMotor');await page.keyboard.press('Tab');await page.selectOption('.ce-main select[data-ce-use^="motor|0|"]','robot.frontLeft');
      await t.soon('Setup has it',async()=>(await t.state()).fl==='armMotor expansion:0');await t.setup('setup');await t.plug(true);await t.connected();await t.wait(4000);assert.equal((await t.state()).fl,'armMotor expansion:0');assert.equal(await page.locator('#rs-unsent').isVisible(),true);});
    await part('1. a plan undone',OLD,async t=>{const {page}=t;await t.setup('connect');await t.make('Planned');await t.wait(1500);await t.setup('configure');await page.locator('.ce-main button',{hasText:/Motors/}).first().click();await page.locator('.ce-main input[id^=ce-name-]').first().fill('driveNW');await page.keyboard.press('Tab');await page.click('[data-ce-save]');
      await t.soon('saved',async()=>(await t.state()).unsent===true);await t.setup('setup');await page.evaluate(()=>document.activeElement?.blur());await page.keyboard.press('Control+z');await t.soon('undone',async()=>(await t.state()).unsent===null);await t.plug(true);await t.connected();await t.soon('the robot’s names',async()=>(await t.state()).fl==='frontLeft control:0');});
    // The same motor names on other wheels: Electronics' guess from the names (m1 is the front left one) must not come back after the plan is on the robot.
    await part('1. a plan with the robot’s names on other wheels',[{name:'competition',xml:xml(['m1','m2','m3','m4'])}],async t=>{const {page}=t;await t.setup('connect');await t.make('Planned');await t.setup('configure');await page.locator('.ce-main button',{hasText:/Motors/}).first().click();
      for(const [i,n] of ['m3','m4','m1','m2'].entries()){await page.locator('.ce-main input[id^=ce-name-]').nth(i).fill(n);await page.keyboard.press('Tab');}await page.click('[data-ce-save]');await t.soon('saved',async()=>(await t.state()).fr==='m4');const {fl}=await t.state();
      const same=async when=>{const s=await t.state();assert.equal(s.fl,fl,when);assert.equal(s.fr,'m4',when);},calibrate=async()=>{await page.evaluate(()=>window.deck.page('calibrate'));await t.wait(4000);};
      await t.setup('setup');await t.plug(true);await t.connected();await calibrate();await same('before it is sent');await t.setup('setup');
      await page.click('[data-cfg=virtual-push]');await t.soon('sent',async()=>t.h.sim.configurations.length===2);await page.locator('#rs-active-no').click().catch(()=>{});await t.soon('on the robot',async()=>{if((await t.state()).unsent===null)return true;await page.click('#rs-read',{timeout:2000}).catch(()=>{});return false;});
      await t.wait(3000);await same('once it is on the robot');await calibrate();await same('in Calibrate');});
    const TWO=[{name:'competition',xml:xml(['fl','fr','bl','br'],PINPOINT)}];
    await part('2. a new robot gets the hub',TWO,async t=>{await t.setup('setup');await t.plug(true);await t.connected();await t.wait(1500);let s=await t.state();assert.deepEqual(s.demo,[],'the demo owns nothing');
      await t.make('Team bot');await t.soon('the hub is Team bot’s',async()=>(await t.state()).own.includes('s:HUBONE'));s=await t.state();assert.equal(s.fl,'fl control:0');assert.equal(s.loc,'fused');
      await t.plug(false);await t.plug(true);await t.connected();await t.wait(4000);assert.equal((await t.state()).open,'Team bot');});
    await part('2. a robot made with the hub unplugged',TWO,async t=>{await t.setup('setup');await t.plug(true);await t.connected();await t.wait(1500);await t.plug(false);await t.make('Team bot');await t.setup('setup');
      await t.plug(true);await t.connected();await t.wait(4000);const s=await t.state();assert.equal(s.open,'Team bot');assert.deepEqual(s.own,['s:HUBONE','n:9999-C-RC']);});
    await part('3. another Control Hub',[{name:'competition',xml:xml(['fl','fr','bl','br'])}],async t=>{const ask=t.page.locator('#hub-other'),first=structuredClone(t.h.sim.configurations);await t.setup('setup');await t.make('Season bot');await t.setup('setup');await t.plug(true);await t.connected();
      await t.soon('Season bot has the hub',async()=>(await t.state()).own.length===2);const before=await t.state(),other=async()=>{await t.plug(false);t.h.sim.configurations=[{name:'competition',xml:xml(['aa','bb','cc','dd'],PINPOINT)}];await t.plug(true,'HUBTWO','1111-RC');await ask.waitFor();};
      await other();if(process.env.SHOT)await t.page.screenshot({path:process.env.SHOT.replace('.png','-ask.png')});assert.deepEqual(await t.state(),before,'nothing goes into Season bot');await ask.getByText('Not now').click();await t.wait(7000);
      assert.equal(await ask.isVisible(),false,'asked once');assert.deepEqual(await t.state(),before,'Not now changes nothing');assert.match(await t.text('#rs-plug'),/press Check again/);
      // Calibrate's Set up from the Control Hub asks the same before it reads anything in.
      await t.page.evaluate(()=>window.deck.page('calibrate'));await t.soon('the button is on',()=>t.page.evaluate(()=>{const b=document.querySelector('#cal-hub-setup');if(b.disabled)return false;b.click();return true;}));await ask.waitFor();assert.deepEqual(await t.state(),before,'Calibrate asks first');await ask.getByText('Not now').click();
      await t.soon('Calibrate says so',()=>t.page.evaluate(()=>/nothing was changed/.test(document.querySelector('#cal-hub-status').textContent)));assert.deepEqual(await t.state(),before,'Not now in Calibrate changes nothing');await t.setup('setup');
      // Check again asks again; a new robot takes the hub, and Season bot keeps its own.
      await t.page.click('#rs-read');await ask.waitFor();await ask.getByText('New robot',{exact:true}).click();await t.named('Practice bot');await t.connected();await t.soon('the new robot has it',async()=>(await t.state()).own.join()==='s:HUBTWO,n:1111-RC');assert.equal((await t.state()).loc,'fused');
      await t.plug(false);t.h.sim.configurations=first;await t.plug(true,'HUBONE','9999-C-RC');await t.soon('Season bot opens for its hub',async()=>(await t.state()).open==='Season bot');await t.connected();assert.deepEqual(await t.state(),before);
      // A replaced hub: Season bot takes it.
      await t.plug(false);await t.plug(true,'HUBNEW','2222-RC');await ask.waitFor();await ask.locator('[value=this]').click();await t.connected();await t.soon('Season bot takes the replaced hub',async()=>(await t.state()).own.includes('s:HUBNEW'));assert.equal((await t.state()).open,'Season bot');});
    // The hub plugged in is Practice bot's (or nobody's), and a robot with another hub is opened by hand, from the list or a file.
    await part('3. a robot with another hub, opened by hand',[{name:'competition',xml:xml(['fl','fr','bl','br'])}],async t=>{const {page}=t,ask=page.locator('#hub-other');
      const saved=name=>page.evaluate(n=>{const p=JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')),d=p.setupName===n?p:p.setups.find(s=>s.name===n).data;return [(d.hubs||[]).join(),d.robot.devices?.frontLeft?.name,d.sensors.localization].join('|');},name);
      const pick=async name=>{await page.click('#sim-setup');await page.locator('#sim-setup-list [data-setup-id]',{hasText:name}).first().click();await t.soon(name+' is open',async()=>(await t.state()).open===name);},other=n=>[{name:'competition',xml:xml(n,PINPOINT)}];
      const season='s:HUBONE,n:9999-C-RC|fl|encoders',practice='s:HUBTWO,n:1111-RC|drive1|fused';
      await t.setup('setup');await t.make('Season bot');await t.setup('setup');await t.plug(true);await t.connected();await t.soon('its hub',async()=>await saved('Season bot')===season);
      const file=await page.evaluate(()=>JSON.stringify({deckSimulation:2,...JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')),setups:[]}));
      await t.plug(false);await t.make('Practice bot');await t.setup('setup');t.h.sim.configurations=other(['drive1','drive2','drive3','drive4']);await t.plug(true,'HUBTWO','1111-RC');await t.connected();await t.soon('its hub',async()=>await saved('Practice bot')===practice);
      const kept=async when=>{assert.equal(await saved('Season bot'),season,when);assert.equal(await saved('Practice bot'),practice,when);};
      await pick('Season bot');await ask.waitFor();await kept('picked from the list');await ask.getByText('Not now').click();await t.wait(6000);await kept('Not now');assert.equal(await ask.isVisible(),false,'asked once');
      await page.click('#rs-read');await ask.waitFor();await kept('asked again');assert.equal((await t.state()).open,'Season bot');
      await ask.getByRole('button',{name:'Open “Practice bot”'}).click();await t.soon('Practice bot opens',async()=>(await t.state()).open==='Practice bot');await t.connected();await kept('back on Practice bot');
      // A read of the hub on its way as the file opens ends while that robot is still loading: it must not go into it.
      await page.evaluate(()=>{window.__until=()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).setupName==='Backup bot';});await page.click('#rs-read:not([disabled])');
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#sim-open').first().evaluate(b=>b.click())]);await chooser.setFiles({name:'Backup bot.json',mimeType:'application/json',buffer:Buffer.from(file)});
      await ask.waitFor();await page.evaluate(()=>{window.__until=null;});await kept('a file opened');assert.equal(await saved('Backup bot'),season,'the file keeps its own names');await ask.getByText('Not now').click();
      // A hub no robot knows, Not now, then the other robot from the list; then that robot takes it.
      await t.plug(false);await pick('Practice bot');t.h.sim.configurations=other(['m1','m2','m3','m4']);await t.plug(true,'HUBTHREE','3333-RC');await ask.waitFor();await ask.getByText('Not now').click();
      await pick('Season bot');await ask.waitFor();await kept('an unknown hub');await ask.locator('[value=this]').click();await t.connected();await t.soon('Season bot takes it',async()=>/^s:HUBTHREE,n:3333-RC,s:HUBONE.*\|m1\|fused$/.test(await saved('Season bot')));assert.equal(await saved('Practice bot'),practice);});
    await part('4. a hub another program holds, and the note',TWO,async t=>{const {page}=t,says=()=>t.text('#rs-conn-status'),note=()=>t.text('#rs-conn-note'),done=()=>page.locator('#sim-setup-step-connect').getAttribute('data-state');
      await t.setup('connect');await page.click('#rs-conn-usb');await t.soon('the note',async()=>/^Plug in the Control Hub/.test(await note()));await page.evaluate(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();});
      await page.evaluate(()=>{window.__fail='Another program has the Control Hub\'s USB connection. Close it, then try again.';});await t.plug(true);await t.soon('not connected',async()=>await says()==='The Control Hub is plugged in, but Torque can’t open it.');assert.notEqual(await done(),'done');assert.match(await note(),/^Another program has/,'the reason, not the note before it');
      await t.plug(false);await t.soon('the reason goes with the hub',async()=>await note()===''&&/^Not connected/.test(await says()));await t.plug(true);await t.soon('held again',async()=>/^Another program has/.test(await note()));
      await page.evaluate(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();window.__fail=null;});await page.click('#rs-conn-usb');
      await t.soon('connected',async()=>await says()==='Connected to the Control Hub “9999-C-RC” over USB.');assert.equal(await done(),'done');assert.equal(await note(),'','no note is left');});
    // The hub answers before its Robot Controller app does: the newest file is only a guess, never marked, saved over or made active unasked.
    await part('7. the active configuration is not known yet',[{name:'newest',xml:xml(['0','1','2','3'])},...OLD],async t=>{const {page}=t,row=n=>page.locator('.rs-config',{hasText:n});t.h.said='no such file';await t.setup('setup');await t.plug(true);await t.connected();
      const saves=()=>t.h.sim.commands.filter(c=>c.name==='CMD_SAVE_CONFIGURATION').length;await t.soon('it says so',async()=>/has not said which configuration is active yet/.test(await t.text('#rs-configs')));assert.equal(await page.locator('#rs-configs .rs-pill.ok').count(),0);assert.equal(await row('newest').locator('[data-cfg=activate]').isDisabled(),false);
      await t.setup('configure');assert.equal(await t.text('.ce-config span'),'Configuration');await page.locator('.ce-main button',{hasText:/Motors/}).first().click();await page.locator('.ce-main input[id^=ce-name-]').first().fill('arm');await page.keyboard.press('Tab');
      await page.click('[data-ce-save]');await t.soon('refused',async()=>/has not said which configuration is active yet, so nothing was written/.test(await t.text('.ce-note')));assert.equal(saves(),0);
      // The robot has said by now that it is the other one: the draft goes only if the student says so (here: no).
      t.h.said='competition';await t.setup('setup');await page.click('#rs-read');await t.soon('marked',async()=>/Active/.test(await row('competition').textContent())&&await row('competition').locator('.rs-pill.ok').count()===1);await t.setup('configure');
      page.removeAllListeners('dialog');let asked='';page.on('dialog',d=>{asked=d.message();void d.dismiss();});await page.click('[data-ce-save]');await t.soon('asked',async()=>/Nothing was written/.test(await t.text('.ce-note')));assert.match(asked,/“competition” is the robot’s active configuration now/);assert.equal(saves(),0);});
    await part('5. busy is a wait',TWO,async t=>{await t.setup('setup');await t.page.evaluate(b=>{window.__fail=b;},BUSY);await t.plug(true);await t.soon('it waits',async()=>await t.text('#rs-plug')===BUSY);assert.equal(await t.page.locator('#rs-fail').isVisible(),false);
      await t.page.evaluate(()=>{window.__fail=null;});await t.connected();});
    await part('6. Export after a read',TWO,async t=>{await t.setup('connect');await t.make('Team bot');await t.page.evaluate(()=>window.deck.page('export'));await t.page.click('[data-export-tab=teleop]');
      await t.plug(true);await t.soon('Export has the robot',async()=>/^Connected to 9999-C-RC/.test(await t.text('#export-link')));await t.wait(1000);
      const off=await t.page.evaluate(()=>[...document.querySelectorAll('#export-teleop button')].filter(b=>/Torque is busy/.test(b.title+b.textContent)).length+(/Torque is busy with the robot/.test(document.querySelector('#export-teleop').innerText)?1:0));assert.equal(off,0,'nothing still waits');});
    await part('8. folder writes complete before a send',OLD,async t=>{
      const {page}=t;
      await t.setup('connect');await t.make('Team bot');await page.click('#export-tab');await page.click('#export-tab-teleop');
      await t.plug(true);await t.soon('Export has the robot',async()=>/^Connected to 9999-C-RC/.test(await t.text('#export-link')));
      await page.click('[data-rt-view=send]');
      await page.evaluate(()=>{
        const link=window.deck.robotLink,save=window.TorqueWorkspace.saveArtifact;
        window.steps=[];window.failWrite=true;
        window.TorqueWorkspace.saveArtifact=async job=>{
          if(window.failWrite)throw Error('Folder is full.');
          const result=await save(job);
          window.steps.push([job.category,result.path,job.bytes]);
          return result;
        };
        window.deck.robotLink=async(action,data)=>{
          if(action!=='send')return link(action,data);
          window.steps.push(['send',...Object.values(data.files)]);
          return {built:true,seconds:1};
        };
      });
      const send=async()=>{await page.click('[data-rt=send]:enabled');await page.click('[data-rt-go]');};
      await send();await page.getByText(/Folder is full/).first().waitFor();
      assert.deepEqual(await page.evaluate(()=>window.steps),[]);
      await page.evaluate(()=>{window.failWrite=false;});await send();
      await page.waitForFunction(()=>window.steps.length===2);
      const [saved,sent]=await page.evaluate(()=>window.steps);
      assert.equal(saved[0],'TeleOp');assert.ok(saved[1].startsWith('Team bot/TeleOp/'));assert.equal(sent[0],'send');assert.equal(saved[2],sent[1]);
    },true);
    console.log('web-setup-connect-ui: passed');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
