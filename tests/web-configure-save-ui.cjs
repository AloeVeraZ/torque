'use strict';
// The website, on a simulated Control Hub over Wi-Fi (tests/fixtures/web-hub.cjs: the real TorqueLink.java in front of the robot
// simulator), in Setup → Configure:
//  1. a device name typed and Save pressed straight away with the mouse (no Tab first) saves on that first press. Before, leaving
//     the name redrew the editor under the pointer, so the press did nothing, and Save was still disabled as it went down;
//  2. the same when the draft already had a change;
//  3. Cancel pressed straight after typing puts the name back;
//  4. a save the robot read back but whose restart it never answered is saved, and says to restart the robot;
//  5. a device renamed keeps its Robot uses it as until and after Save; a role picked on a second port says the first lost it;
//  6. a save the robot answers too late is saved when the robot has it; a robot gone says the changes are still here;
//  7. a file that changed on the robot since Torque read it is not written over, and the robot's version can be shown;
//  8. From Setup opens and stays open with a robot connected; 9. a deleted active configuration leaves Configure;
//  10. with no robot, what Setup did not keep is named, and a renamed part of the robot is kept;
//  11. a save that landed unanswered does not block the next; 12. another active configuration is shown, and never replaced unasked;
//  13. an active configuration Torque could not read is not called none; 14. a failed Auto-configure keeps its draft and its reason,
//      and what is added to that draft since; 15. another robot's hub over Wi-Fi changes nothing in the open robot until the student says whose it is.
// Build the site first (npm run package:web). DECK_PLAYWRIGHT=$PWD/.cache/web-tests/node_modules/playwright-core node tests/web-configure-save-ui.cjs [site folder]
// The site always asks the robot at 127.0.0.1:8080 and TorqueLink answers only Torque's own origins, so the browser's requests to
// 8080 are carried to the fixture's own port as if from the local copy's origin; and Chrome refuses a loopback robot asked for as
// a local-network one, so that one fetch option is left out for 127.0.0.1:8080 only. Nothing else of the site is changed.
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs'),R=require('../ui/ftc/robocol.js');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  if(!fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin')))throw Error('The simulator’s JDK (sim-runtime/java) is not built here.');
  const hub=await startWebHub({port:0}),sim=hub.robot.sim,server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin;let browser;
  // 4: the robot takes every command but never answers a restart.
  // 6: lateSave: the robot's answer to a save is lost; gone: the robot hears nothing at all.
  // 11, 14: goneAfterSave: the robot takes the save and is then silent; goneOnSave: it never hears a save. 13: unread: the active file comes back empty.
  let quietRestart=false,lateSave=false,gone=false,goneAfterSave=false,goneOnSave=false,unread=false;const receive=sim.receive.bind(sim),send=sim.send,handle=sim.handle.bind(sim);
  sim.handle=(name,extra)=>{if(unread&&name==='CMD_REQUEST_PARTICULAR_CONFIGURATION'&&JSON.parse(extra).name===sim.active)return sim.command(name+'_RESP','');const out=handle(name,extra);if(goneAfterSave&&name==='CMD_SAVE_CONFIGURATION'){goneAfterSave=false;gone=true;}return out;};
  sim.receive=bytes=>{if(gone)return;if(goneOnSave){try{if(R.decode(bytes).name==='CMD_SAVE_CONFIGURATION')return;}catch{}}if(quietRestart){try{const p=R.decode(bytes);if(p.type===R.Msg.COMMAND&&p.name==='CMD_RESTART_ROBOT')return;}catch{}}return receive(bytes);};
  sim.send=bytes=>{if(lateSave){try{const p=R.decode(bytes);if(p.type===R.Msg.COMMAND&&p.acknowledged&&p.name==='CMD_SAVE_CONFIGURATION')return;}catch{}}return send(bytes);};
  const saves=()=>sim.commands.filter(c=>c.name==='CMD_SAVE_CONFIGURATION');
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    // 15: hubName: the Wi-Fi name the robot's web server says.
    let hubName='9999-C-RC';const errors=[],onHub=async()=>{const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
      await ctx.route('http://127.0.0.1:8080/**',async r=>{const req=r.request();
        try{const resp=await r.fetch({url:req.url().replace('http://127.0.0.1:8080',hub.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
          if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h,...(/rcInfo\.json/.test(req.url())?{body:(await resp.text()).replaceAll('9999-C-RC',hubName)}:{})});}catch{await r.abort().catch(()=>{});}});
      await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o&&/^http:\/\/127\.0\.0\.1:8080\//.test(String(u?.url||u))){o={...o};delete o.targetAddressSpace;}return f(u,o);};});
      const page=await ctx.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));return page;};
    const byAddress=async page=>{await page.click('#drive-other');await page.click('#other-connection');await page.fill('#robot-url','127.0.0.1');await page.evaluate(()=>{document.querySelector('#robot-ftc').checked=true;});await page.click('#open-robot');};
    const page=await onHub();await page.goto(url);await page.click('#web-browser-store');await byAddress(page);
    await page.click('#robot-setup-tab',{timeout:60000});await page.waitForSelector('#setup-view [data-cfg=edit]',{timeout:60000});
    await page.click('#setup-view [data-flow=configure]');await page.waitForSelector('[data-ce-save]');
    await page.locator('.ce-main button',{hasText:/Motors/}).first().click();
    const name=i=>page.locator('.ce-main input[id^=ce-name-]').nth(i),note=()=>page.locator('.ce-note').textContent();
    // A real press: down and up where the button is now, as a hand does. locator.click() would wait for Save to be enabled.
    const press=async sel=>{let b=null;for(let i=0;i<100&&!b;i++){b=await page.locator(sel).boundingBox().catch(()=>null);if(!b)await wait(50);}assert.ok(b,`${sel} is on the screen`);await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await wait(80);await page.mouse.up();};
    const typeIn=async(i,text)=>{await name(i).click();await page.keyboard.press('ControlOrMeta+A');await page.keyboard.type(text);};
    const saved=async n=>{for(let i=0;i<200&&saves().length<n;i++)await wait(50);assert.equal(saves().length,n,`save ${n} reached the robot on the first press`);await page.waitForFunction(()=>/Saved/.test(document.querySelector('.ce-note').textContent));return saves().at(-1).extra;};
    const role=port=>page.locator(`.ce-main select[data-ce-use^="motor|${port}|"]`).inputValue();
    // 5. Renamed, the port is still the front right drive motor; Cancel puts it back.
    assert.equal(await role(1),'robot.frontRight');await typeIn(1,'rightFrontRenamed');await page.keyboard.press('Tab');await page.waitForSelector('[data-ce-save]:not([disabled])');
    assert.equal(await role(1),'robot.frontRight','renaming keeps what the robot uses it as');await page.click('[data-ce-cancel]');
    // 5. A role another port has: the port that loses it is named.
    await page.selectOption('.ce-main select[data-ce-use^="motor|2|"]','robot.backRight');await page.waitForFunction(()=>/no longer the back right drive motor/.test(document.querySelector('.ce-note').textContent));
    assert.match(await note(),/motor port 3 is no longer the back right drive motor\./);assert.equal(await role(2),'robot.backRight');assert.equal(await role(3),'');
    await page.selectOption('.ce-main select[data-ce-use^="motor|3|"]','robot.backRight');await page.selectOption('.ce-main select[data-ce-use^="motor|2|"]','robot.backLeft');
    // 1. Nothing changed yet, so Save is disabled until the name is typed.
    assert.equal(await page.locator('[data-ce-save]').isDisabled(),true,'nothing to save at first');
    await typeIn(0,'elbow');assert.equal(await page.locator('[data-ce-save]').isDisabled(),false,'typing makes Save ready');
    await press('[data-ce-save]');assert.match(await saved(1),/name="elbow"/);assert.equal(await role(0),'robot.frontLeft','still the front left drive motor once saved');
    // 2. A name taken with Tab first, then another typed and Save pressed.
    await typeIn(0,'shoulder');await page.keyboard.press('Tab');await page.waitForSelector('[data-ce-save]:not([disabled])');
    await typeIn(1,'winch');await press('[data-ce-save]');const x=await saved(2);assert.match(x,/name="shoulder"/);assert.match(x,/name="winch"/);
    // 3. Cancel straight after typing.
    await typeIn(0,'oops');await press('[data-ce-cancel]');await wait(400);
    assert.equal(await name(0).inputValue(),'shoulder','Cancel took the typed name back');assert.equal(await page.locator('[data-ce-save]').isDisabled(),true);assert.equal(saves().length,2);
    // 3b. A gear picked from its list, then Save pressed once. Chrome's native list often keeps the release to itself, so the page
    // hears the press go down and never come up: the pick must still count as the end of the press.
    {const sel='.ce-main select[data-ce-gear="0"]';await page.locator(sel).dispatchEvent('pointerdown');await page.selectOption(sel,'19.2:1');
      await press('[data-ce-save]');assert.match(await saved(3),/name="shoulder"/);}
    // 4. Saved and read back, but the restart after it is never answered.
    quietRestart=true;await typeIn(0,'elbow');await press('[data-ce-save]');
    await page.waitForFunction(()=>/restart the robot to use it/.test(document.querySelector('.ce-note').textContent),null,{timeout:30000});
    assert.equal(saves().length,4);assert.match(await note(),/^Saved\./);quietRestart=false;
    // 6. The robot saves it but its answer never comes: read back, it is saved.
    lateSave=true;await typeIn(0,'wrist');await press('[data-ce-save]');await page.waitForFunction(()=>/^Saved/.test(document.querySelector('.ce-note').textContent),null,{timeout:40000});
    assert.equal(saves().length,5);assert.equal(await page.locator('[data-ce-save]').isDisabled(),true,'nothing left to save');lateSave=false;
    // The robot gone without Torque noticing yet: the changes stay, and the message says so.
    gone=true;await typeIn(0,'hand');await press('[data-ce-save]');await page.waitForFunction(()=>/Your changes are still here/.test(document.querySelector('.ce-note').textContent),null,{timeout:60000});
    assert.equal(await name(0).inputValue(),'hand','the typed name is kept');assert.equal(saves().length,5);gone=false;
    // 7. The robot's file changed since Torque read it (a Driver Hub, or another robot with a file of that name): nothing is written.
    let dialogs=[],yes=false;page.on('dialog',d=>{dialogs.push(d.message());void (yes?d.accept():d.dismiss());});
    const says=re=>page.waitForFunction(s=>new RegExp(s).test(document.querySelector('.ce-note')?.textContent),re.source,{timeout:40000}),file=()=>sim.configurations.find(c=>c.name===sim.active);
    const change=(from,to)=>{file().xml=file().xml.replace(`name="${from}"`,`name="${to}"`);assert.match(file().xml,new RegExp(`name="${to}"`));};
    change('winch','theirs');await press('[data-ce-save]');await says(/Press Cancel in Configure to see the robot’s version/);
    assert.match(dialogs.join(),/is not the one Torque read/);assert.equal(saves().length,5);assert.match(file().xml,/name="theirs"/);assert.equal(await name(0).inputValue(),'hand','the changes stay');
    await press('[data-ce-cancel]');await page.waitForFunction(()=>[...document.querySelectorAll('.ce-main input[id^=ce-name-]')].some(i=>i.value==='theirs'));
    // Shown at once when the student says so, and a save from there goes through.
    await typeIn(0,'hand');change('theirs','again');yes=true;await press('[data-ce-save]');await says(/Configure shows the robot’s version now/);assert.equal(saves().length,5);
    await page.locator('.ce-main button',{hasText:/Motors/}).first().click();assert.equal(await name(1).inputValue(),'again');await typeIn(0,'arm');await press('[data-ce-save]');const last=await saved(6);assert.match(last,/name="arm"/);assert.match(last,/name="again"/);
    // 8. Edit on From Setup opens it though a robot is connected, and it stays; Edit on the robot's own row opens that again.
    const active=sim.active,config=()=>page.locator('[data-ce-config]').inputValue(),hubs=()=>page.click('#setup-view [data-flow=setup]'),said=()=>page.locator('#rs-fail').textContent();
    await hubs();await page.click('[data-cfg=virtual-edit]');await page.waitForSelector('[data-ce-config]');await wait(3500);const own=await config();assert.notEqual(own,active);assert.equal(await page.locator('.ce-config span').textContent(),'From Setup');
    // Its unsaved changes are never left out of what goes on the robot without a word, and are asked about before it closes.
    await page.locator('.ce-main button',{hasText:/Motors/}).first().click();await typeIn(0,'mine');await page.keyboard.press('Tab');await hubs();await page.click('[data-cfg=virtual-push]');assert.match(await said(),/Save or cancel your changes in Configure first/);assert.equal(saves().length,6);
    dialogs=[];await page.click(`[data-cfg=edit][data-name="${active}"]`);await page.waitForFunction(n=>document.querySelector('[data-ce-config]')?.value===n,active);assert.match(dialogs.join(),/are not saved\. Discard them/);
    const motors=()=>page.locator('.ce-main button',{hasText:/Motors/}).first().click(),configure=()=>page.click('#setup-view [data-flow=configure]'),stays=/Your changes are still here/;
    // 11. The save lands but the robot goes silent before it answers. Changed further, the next save goes through with no question.
    await motors();dialogs=[];goneAfterSave=true;await typeIn(0,'landed');await press('[data-ce-save]');await says(stays);assert.match(file().xml,/name="landed"/);gone=false;
    await typeIn(1,'further');await press('[data-ce-save]');const both=await saved(8);assert.match(both,/name="landed"/);assert.match(both,/name="further"/);assert.deepEqual(dialogs,[]);
    // Nor after Cancel: the file on the robot is still Torque's own save. Cancel soon shows what the robot has.
    goneAfterSave=true;await typeIn(0,'late');await press('[data-ce-save]');await says(stays);gone=false;await press('[data-ce-cancel]');await typeIn(1,'after');await press('[data-ce-save]');assert.match(await saved(10),/name="after"/);assert.deepEqual(dialogs,[]);
    goneAfterSave=true;await typeIn(0,'unheard');await press('[data-ce-save]');await says(stays);gone=false;await press('[data-ce-cancel]');await page.waitForFunction(()=>document.querySelector('.ce-main input[id^=ce-name-]')?.value==='unheard',null,{timeout:40000});
    // 12. Another configuration made active in Drive's Configure Robot: Setup shows it. One made active behind Torque's back is asked about.
    sim.configurations.push({name:'second',xml:file().xml});await page.evaluate(()=>window.deck.configureRobot());
    {const f=page.frameLocator('#station-frame'),row=f.locator('.cfg-row',{hasText:'second'});await row.getByRole('button',{name:'Activate'}).click({timeout:40000});await row.locator('.tag.ok').waitFor();await f.locator('#page-back').click();}
    await page.click('#robot-setup-tab');await hubs();await page.locator('.rs-config.active',{hasText:'second'}).waitFor({timeout:60000});
    await configure();await page.waitForFunction(()=>document.querySelector('[data-ce-config]')?.value==='second');await motors();sim.active=active;yes=false;dialogs=[];const count=saves().length;await typeIn(0,'other');await press('[data-ce-save]');await says(/Nothing was written\. Your changes are still here/);
    assert.match(dialogs.join(),new RegExp(`“${active}” is the robot’s active configuration now`));assert.equal(saves().length,count);assert.equal(sim.active,active);yes=true;
    await press('[data-ce-cancel]');await page.waitForFunction(n=>document.querySelector('[data-ce-config]')?.value===n,active,{timeout:60000});
    // 13. The active configuration cannot be read: it says so, and Auto-configure makes no new one in its place.
    unread=true;await hubs();await page.click('#rs-read');await configure();await page.click('[data-ce-back]').catch(()=>{});await page.evaluate(()=>window.DeckAutoConfigure());assert.equal(sim.active,active);assert.match(await said(),/Torque could not read “.+”, the robot’s active configuration\. Press Check again/);
    unread=false;await hubs();await page.click('#rs-read');await page.waitForFunction(()=>!document.querySelector('#rs-read').disabled,null,{timeout:40000});
    // 9. The active configuration deleted: Configure does not go on showing it.
    sim.configurations.splice(0,sim.configurations.length,file());await page.click('#rs-read');await page.waitForFunction(()=>document.querySelectorAll('#rs-configs [data-cfg=delete]').length===1,null,{timeout:40000});
    await page.click(`[data-cfg=delete][data-name="${active}"]`);await page.waitForFunction(()=>/has no active configuration/.test(document.querySelector('.ce-none')?.textContent),null,{timeout:40000});
    // 14. Auto-configure's first configuration does not reach the robot: it stays in Configure with the reason.
    await configure();goneOnSave=true;await page.evaluate(()=>void window.DeckAutoConfigure());await says(stays);await wait(4000);assert.match(await note(),stays);assert.equal(sim.configurations.length,0);goneOnSave=gone=false;
    // What the student adds to it stays theirs: Save asks before it takes another configuration's place, and Auto-configure pressed again asks and sends it.
    await motors();for(const [port,n] of [[0,'myLeft'],[1,'myRight']]){await page.click(`[data-ce-type="${port}"]`);await page.click('.ce-menu [data-pick="goBILDA5202SeriesMotor"]');await page.locator('#ce-name-'+port).fill(n);await page.keyboard.press('Tab');}
    await page.evaluate(()=>{window.deckHoldAuto=true;});/* Torque Debug does not start by itself here: Auto-configure waits for it */
    {const before=sim.active,tried=saves().length;sim.configurations.push({name:'comp',xml:last.slice(last.indexOf('<'))});sim.active='comp';yes=false;
      for(const read of [false,true]){dialogs=[];if(read){await hubs();await page.click('#rs-read:not([disabled])');await page.locator('.rs-config.active',{hasText:'comp'}).waitFor({timeout:40000});await configure();}
        await press('[data-ce-save]');await says(/Nothing was written\. Your changes are still here/);assert.match(dialogs.join(),/“comp” is the robot’s active configuration now/);assert.equal(sim.active,'comp');assert.equal(saves().length,tried);}
      sim.configurations.splice(0);sim.active=before;yes=true;dialogs=[];await hubs();await page.click('#rs-read:not([disabled])');await page.locator('.rs-config',{hasText:'comp'}).waitFor({state:'detached',timeout:40000});await configure();}
    await page.evaluate(()=>void window.DeckAutoConfigure());await page.click('#rs-auto-confirm [data-auto-answer=save]',{timeout:40000});for(let i=0;i<300&&!sim.configurations.length;i++)await wait(100);
    assert.match(sim.configurations[0].xml,/name="myLeft"/);assert.match(sim.configurations[0].xml,/name="myRight"/);assert.deepEqual(dialogs,[]);
    // 15. Over Wi-Fi too, another robot's hub goes into the open robot only once the student says so; the name alone tells it.
    await page.context().close();
    {const p=await onHub(),ask=p.locator('#hub-other'),project=()=>p.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>/simulation-project/.test(k))))),state=async()=>{const v=await project();return JSON.stringify([v.setupName,v.hubs||[],v.robot.devices,v.robot.wiring,v.sensors.localization]);};
      const until=async(what,fn)=>{for(let i=0;i<300;i++){if(await fn().catch(()=>false))return;await wait(150);}throw Error(`15: not in time: ${what}: ${await state()}; ${await p.locator('#rs-plug').textContent()}`);},owns=n=>until('owns '+n,async()=>((await project()).hubs||[]).includes('n:'+n));
      // After the first time Torque connects to it again by itself.
      const again=async first=>{await p.goto(url);if(first)await byAddress(p);else await wait(3000);await p.click('#robot-setup-tab',{timeout:60000});};
      await p.goto(url);await p.click('#web-browser-store');await p.click('#robot-setup-tab');await p.click('#setup-view [data-flow=connect]');await p.click('#sim-setup-new');await p.fill('#web-setup-name','Season bot');await p.locator('dialog[open].web-utility button[type=submit]').click();await until('Season bot',async()=>(await project()).setupName==='Season bot');
      await again(true);await owns('9999-C-RC');assert.equal(await ask.isVisible(),false,'a robot with no hub yet takes this one');const before=await state(),check=async()=>{await p.click('#setup-view [data-flow=setup]');await p.click('#rs-read:not([disabled])');};
      // The computer moved to another hub's Wi-Fi unseen: the same address, so the same connection. Check again asks before anything goes in.
      hubName='1111-RC';sim.configurations[0].xml=sim.configurations[0].xml.replace('myLeft','fl_m').replace('myRight','fr_m');await check();await ask.waitFor({timeout:40000});assert.equal(await state(),before,'nothing goes in on the same connection');await ask.getByText('Not now').click();
      await again();await ask.waitFor({timeout:60000});assert.equal(await state(),before,'nothing goes in before the answer');
      await ask.getByText('Not now').click();await wait(7000);assert.equal(await ask.isVisible(),false,'asked once');assert.equal(await state(),before);
      await p.click('#setup-view [data-flow=setup]');await p.click('#rs-read');await ask.waitFor();await ask.locator('[value=this]').click();await owns('1111-RC');await again();await until('read',async()=>/connected over Wi-Fi/.test(await p.locator('#rs-plug').textContent()));await wait(4000);assert.equal(await ask.isVisible(),false,'settled for good');
      // A new robot takes the hub it is made on; Season bot, opened by hand over it, keeps its own names until it is answered.
      const season=async()=>{const v=await project(),d=v.setupName==='Season bot'?v:v.setups.find(s=>s.name==='Season bot').data;return JSON.stringify([d.robot.devices,d.robot.wiring]);},own=await season();
      await p.click('#setup-view [data-flow=connect]');await p.click('#sim-setup-new');await p.fill('#web-setup-name','Practice bot');await p.locator('dialog[open].web-utility button[type=submit]').click();await until('Practice bot has it',async()=>{const v=await project();return v.setupName==='Practice bot'&&(v.hubs||[]).includes('n:1111-RC');});
      sim.configurations[0].xml=sim.configurations[0].xml.replace('fl_m','left_front_drive');await p.click('#setup-view [data-flow=setup]');await p.click('#rs-read:not([disabled])');await until('Practice bot is read',async()=>/left_front_drive/.test(JSON.stringify((await project()).robot.devices)));
      // The same unseen move, to the hub Season bot has: asked too, and back on its own hub Practice bot goes on with no question.
      {const mine=await state();hubName='9999-C-RC';await check();await ask.waitFor({timeout:40000});assert.equal(await ask.locator('[value=new]').textContent(),'Open “Season bot”');assert.equal(await state(),mine);await ask.getByText('Not now').click();
        hubName='1111-RC';await check();await until('Practice bot on its own hub',async()=>/connected over Wi-Fi/.test(await p.locator('#rs-plug').textContent()));assert.equal(await ask.isVisible(),false);assert.equal(await state(),mine);}
      await p.click('#sim-setup');await p.locator('#sim-setup-list [data-setup-id]',{hasText:'Season bot'}).first().click();await ask.waitFor({timeout:40000});assert.equal(await ask.locator('[value=new]').textContent(),'Open “Practice bot”');assert.equal(await season(),own);await p.context().close();}
    // 10. No robot: a device that is no part of Setup's robot is named as not kept, and stays unsaved. A renamed motor is kept.
    {const alone=await browser.newContext({viewport:{width:1280,height:800}});await isolate(alone,url);const p=await alone.newPage();p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message));
      await p.goto(url);await p.click('#web-browser-store');await p.click('#robot-setup-tab');await p.click('#setup-view [data-flow=configure]');await p.waitForSelector('[data-ce-save]');
      const told=()=>p.waitForFunction(()=>/^(Saved|Torque)/.test(document.querySelector('.ce-note').textContent)).then(()=>p.locator('.ce-note').textContent());
      await p.locator('.ce-main button',{hasText:/Motors/}).first().click();await p.locator('.ce-main input[id^=ce-name-]').first().fill('zebra');await p.keyboard.press('Tab');await p.click('[data-ce-save]');assert.match(await told(),/^Saved the names/);
      await p.click('[data-ce-back]');await p.locator('.ce-main button',{hasText:/Servos/}).click();await p.click('[data-ce-type="4"]');await p.click('.ce-menu [data-pick="Servo"]');await p.keyboard.type('claw');await p.keyboard.press('Tab');await p.click('[data-ce-save]');
      assert.equal(await told(),'Torque saved the rest. claw is not a part of this robot, so it was not kept. Add it in Setup → Mechanisms. To go on without what was not kept, press Cancel.');assert.equal(await p.locator('[data-ce-save]').isDisabled(),false,'still unsaved');
      await p.click('[data-ce-cancel]');await p.waitForFunction(()=>!document.querySelector('.ce-main input[id^=ce-name-]'));await p.click('[data-ce-back]');await p.locator('.ce-main button',{hasText:/Motors/}).first().click();assert.equal(await p.locator('.ce-main input[id^=ce-name-]').first().inputValue(),'zebra');
      // The robot's own Pinpoint renamed is a part of it: kept, over a reload too, and still its odometry.
      await p.click('[data-ce-back]');await p.locator('.ce-main button',{hasText:/I2C Bus 1/}).click();const odo=p.locator('.ce-main input.ce-name').first(),as=()=>p.locator('.ce-main [data-ce-role]').first().inputValue();assert.equal(await as(),'odometry');
      await odo.fill('odoComp');await p.keyboard.press('Tab');assert.equal(await as(),'odometry','renamed, not saved yet');await p.click('[data-ce-save]');assert.match(await told(),/^Saved the names/);assert.equal(await as(),'odometry');
      await p.reload();await p.click('#robot-setup-tab');await p.click('#setup-view [data-flow=configure]');await p.locator('.ce-main button',{hasText:/I2C Bus 1/}).click();assert.equal(await odo.inputValue(),'odoComp');
      // Moved to another bus it is kept there. A motor's type, the shared goBILDA one again too; what Setup has no place for is named, and is Setup's own again after Cancel.
      const list=re=>p.locator('.ce-main button',{hasText:re}).first().click(),type=async(port,t)=>{await p.click(`[data-ce-type="${port}"]`);await p.click(`.ce-menu [data-pick="${t}"]`);},put=async()=>{await p.click('[data-ce-save]:not([disabled])');return told();},
        again=async()=>{await p.reload();await p.click('#robot-setup-tab');await p.click('#setup-view [data-flow=configure]');await p.waitForSelector('.ce-main');},tagOf=port=>p.locator(`[data-ce-type="${port}"]`).getAttribute('data-tip-tag');
      await p.click('.ce-main [data-ce-remove]');await p.click('[data-ce-back]');await list(/I2C Bus 2/);await p.click('[data-ce-add]');await p.locator('.ce-main [data-ce-i2c]').first().click();await p.click('.ce-menu [data-pick="goBILDAPinpoint"]');await odo.fill('pinpoint');await p.keyboard.press('Tab');assert.match(await put(),/^Saved the names/);
      await again();await list(/I2C Bus 2/);assert.equal(await odo.inputValue(),'pinpoint');assert.equal(await as(),'odometry');await p.click('[data-ce-back]');await list(/Motors/);
      for(const t of ['RevRoboticsCoreHexMotor','goBILDA5202SeriesMotor']){await type(2,t);assert.match(await put(),/^Saved the names/,t);await again();await list(/Motors/);assert.equal(await tagOf(2),t);}
      const last3=await p.locator('#ce-name-3').inputValue(),back=async()=>{await p.click('[data-ce-cancel]');await p.waitForFunction(n=>document.querySelector('#ce-name-3')?.value===n,last3);};
      await p.selectOption('.ce-main select[data-ce-gear="0"]','19.2:1');assert.match(await put(),/the gearbox of zebra was not kept/);await back();assert.equal(await p.locator('.ce-main select[data-ce-gear="0"]').inputValue(),'');
      await type(3,'');assert.match(await put(),new RegExp(`${last3} is still a part of this robot, so it stays in Setup`));await back();
      await type(1,'RevRoboticsUltraplanetaryHDHexMotor');assert.match(await put(),/^Torque saved the rest\. The type of .+ was not kept, because Setup has another one\./);await back();
      // A drive motor's Encoder cable plugged in tick is kept, on and off. A mechanism motor's, turned off, is named and is on again after Cancel.
      const tick=port=>p.locator(`[data-ce-encoder="${port}"]`),was=await tick(0).isChecked();
      for(const on of [!was,was]){await tick(0).setChecked(on,{force:true});await wait(300);if(await p.locator('[data-ce-save]').isEnabled())assert.match(await put(),/^Saved the names/,`tick ${on}`);/* else Setup has it already */await again();await list(/Motors/);assert.equal(await tick(0).isChecked(),on);}
      const bot=require('../ui/sim-test-robot.js').setup();bot.robot=require('../ui/sim-config.js').robot(bot.robot,'ftc');bot.mechanisms=require('../ui/sim-mechanisms.js').sanitize(bot.mechanisms);await p.click('#setup-view [data-flow=connect]');await p.click('#sim-setup-new');await p.fill('#web-setup-name','Mechanism bot');await p.locator('dialog[open].web-utility button[type=submit]').click();await wait(1500);await p.addInitScript(b=>{if(sessionStorage.withMechanisms)return;sessionStorage.withMechanisms='1';const k=Object.keys(localStorage).find(k=>/simulation-project/.test(k)),v=JSON.parse(localStorage.getItem(k));
        for(const o of [v,v.setups.find(s=>s.id===v.setupId)?.data])if(o){o.mechanisms=b.mechanisms;o.robotPreset=null;if(o.robot)o.robot.wiring=b.robot.wiring;}localStorage.setItem(k,JSON.stringify(v));},bot);
      await again();await p.locator('[data-ce-hub]').last().click();await list(/Motors/);const port=await p.locator('.ce-main input[id^=ce-name-]').evaluateAll(l=>l.find(x=>x.value==='intake')?.id.slice(8));assert.ok(port,'the intake motor is there');
      assert.equal(await tick(port).isChecked(),true);await tick(port).setChecked(false,{force:true});assert.match(await put(),/Encoder cable plugged in is still on for intake in Setup/);assert.equal(await p.locator('[data-ce-save]').isDisabled(),false,'still unsaved');
      await p.click('[data-ce-cancel]');await p.waitForFunction(n=>document.querySelector(`[data-ce-encoder="${n}"]`)?.checked,port);await alone.close();}
    assert.deepEqual(errors,[]);
    console.log('web-configure-save-ui: passed');
  }finally{await browser?.close();server.close();await hub.close();}
})().catch(e=>{console.error(e);process.exit(1);});
