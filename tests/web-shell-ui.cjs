'use strict';
// Browser-only Drive, Settings and dialogs. Serve a local build with fake devices and robot tabs.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-shell');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,p;
  try{
    const executablePath=process.env.TORQUE_CHROMIUM;
    browser=await chromium.launch({...(executablePath?{executablePath}:{channel:'chrome'}),env:env(),args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:768,height:540}});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      Object.defineProperty(navigator,'wakeLock',{value:{
        async request(){throw new DOMException('Denied','NotAllowedError');}
      }});
    });
    p=await ctx.newPage();
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(8000);
    const click=s=>p.locator(s).click(), visible=s=>p.locator(s).waitFor();
    const menu=async id=>{await click('#more');await click('#'+id);};
    const until=(s,t)=>p.waitForFunction(([s,t])=>document.querySelector(s)?.textContent.includes(t),[s,t]);
    const shot=async name=>{
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflows');
      await p.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    };
    const settings=async key=>{
      await click('[data-settings-section='+key+']');
      await visible('[data-settings-section='+key+'][aria-pressed=true]');
      assert.ok(await p.locator('[data-settings-panel='+key+']:visible').count());
    };
    await p.goto(url);await click('#web-browser-store');await visible('#open-wifi');
    await click('#open-usb');await until('#web-hub p','permissions');await click('#web-done');
    // Headless Chrome can deny full screen even with a trusted click.
    await menu('menu-fullscreen');
    await p.waitForFunction(()=>document.fullscreenElement||!document.querySelector('#toast').hidden);
    await p.locator('#menu').waitFor({state:'hidden'});
    if(await p.evaluate(()=>!!document.fullscreenElement)){
      await menu('menu-fullscreen');await p.waitForFunction(()=>!document.fullscreenElement);
    }else await until('#toast','full screen');
    await menu('menu-keyboard');await click('#menu-motion');await p.keyboard.press('Escape');
    await click('#drive-other');await click('#drive-ip');
    await click('#touch-keyboard [aria-label=a]');await click('#touch-keyboard [aria-label=Done]');
    assert.equal(await p.inputValue('#drive-ip'),'a');
    await p.fill('#drive-ip','');await click('#other-connection');await visible('#drive-ip-error');
    // A linked controller discovered by name, or saved with a port, still opens its own Driver Station.
    await p.evaluate(()=>{window.realLink=simulation.link;window.realOpen=window.open;
      window.open=url=>{window.openedOther=url;return {opener:null};};});
    for(const host of ['motionmodule.local','127.0.0.1:8100']){
      await p.evaluate(host=>{simulation.link=()=>({via:'mm',address:host});},host);
      await click('#drive-hub');await click('#drive-other');
      assert.equal(await p.inputValue('#drive-ip'),host);
      await p.press('#drive-ip','Enter');
      await p.waitForFunction(host=>window.openedOther==='http://'+host+'/driver-station',host);
      await p.locator('#other-connection:enabled').waitFor();
    }
    await p.evaluate(async()=>{
      simulation.link=window.realLink;window.open=window.realOpen;
      for(const r of state.robots.filter(r=>r.url.endsWith('/driver-station')))await window.deck.remove(r.id);
    });
    // The Virtual keyboard in a number box: a point and a minus sign stay while the number is half typed, and Done tells the page once.
    await click('#simulate-tab');await click('#sim-tab-run');await p.getByRole('button',{name:'TeleOp',exact:true}).click();await p.getByText('TeleOp period').click();
    const seconds=p.locator('#sim-teleop-seconds'),press=async(...names)=>{for(const name of names)await p.locator('#touch-keyboard').getByRole('button',{name,exact:true}).click();};
    await seconds.evaluate(box=>{window.told=[];box.addEventListener('change',()=>window.told.push(box.value));});await seconds.click();
    await press('Backspace','Backspace','Backspace','Backspace','Symbols','-','ABC','5');assert.equal(await seconds.inputValue(),'-5');
    await press('Backspace','Backspace','1','2','.','5');assert.equal(await seconds.inputValue(),'12.5');
    await press('Done');assert.deepEqual(await p.evaluate(()=>window.told),['12.5']);await click('#drive-tab');
    await menu('menu-keyboard');await click('#menu-settings');
    await settings('appearance');await click('#mode-pick [data-mode=dark]');
    await click('#colours-app [data-id=purple]');await click('#themes-app [data-id=dev]');
    await click('#themes-app [data-id=torque]');await click('#colours-app [data-id=add]');
    await p.fill('#colour-name','Class colours');await click('#colour-save');
    await until('#colours-app','Class colours');
    const [colour]=await Promise.all([p.waitForEvent('download'),click('#colours-app [data-action=export]')]);
    await click('#colours-app [data-id=add]');
    await p.setInputFiles('#colour-file-input',await colour.path());
    await until('#colour-editor-error','already in');await click('#colour-cancel');
    await settings('text');await click('#fonts [data-id=dyslexic]');
    await settings('station');await click('#colours-station [data-id=orange]');await click('#themes-station [data-id=dev]');
    assert.equal(await p.locator('[data-settings-section=driving],[data-settings-section=robots],#menu-library').count(),0);
    await menu('keep-awake');
    assert.equal(await p.getAttribute('#keep-awake','aria-checked'),'false');
    assert.equal(await p.evaluate(()=>localStorage.getItem('deck-keep-awake')),'off');
    await click('#keep-awake');await until('#toast','screen awake');
    await click('#menu-shortcuts');await visible('#shortcuts-dialog');await p.keyboard.press('Escape');
    await settings('about');await click('#about-credits');await click('#credits-dialog [data-close]');
    await click('#web-device-settings');await click('#web-device-settings-dialog form button');
    await click('#drive-tab');await click('#web-storage-label');await click('#web-folder-done');
    await click('#manage-robots');await click('#add-saved-robot');await p.fill('#robot-name','Practice');
    await p.fill('#web-robot-ssid','A'.repeat(33));await click('#save-robot');await until('#robot-form-error','32 bytes');
    await p.fill('#web-robot-ssid','TEAM');await click('#save-robot');await click('#robot-list .edit');
    await p.fill('#robot-name','Practice Hub');await click('#save-robot');await until('#robot-list','Practice Hub');
    await shot('saved');
    await click('#network-chip');await click('#web-network-copy');await until('#wifi-scan-message','copied');
    assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),'TEAM');
    await p.evaluate(()=>{
      navigator.clipboard.writeText=async()=>{throw new DOMException('Denied','NotAllowedError');};
      window.fakeOpen=window.open;window.openCalls=0;window.open=()=>{window.openCalls++;return null;};
    });
    await click('#web-network-copy');await until('#wifi-scan-message','Could not copy');
    await click('#web-network-open');await until('#wifi-scan-message','Torque could not reach the robot at 192.168.43.1');
    // A robot never opens in a new tab: with none answering, the message says so and nothing is opened.
    assert.deepEqual(await p.evaluate(()=>[window.openCalls,window.lastRobotTab]),[0,undefined]);await p.evaluate(()=>{window.open=window.fakeOpen;});
    await p.keyboard.press('Escape');await click('#drive-tab');await until('main','Robot page unavailable');await until('main','Torque could not reach the robot at 192.168.43.1');
    // A robot that never connected stays in Drive → Manage robots, as on the desktop, but never in Drive's Recent robots.
    assert.equal(await p.locator('#recent-robots').isHidden(),true);await click('#close-page');await visible('#recent-title');
    assert.equal(await p.locator('#recent-robots button').count(),0);await shot('drive');
    await click('#manage-robots');await click('#robot-list .delete');await visible('#library-empty');
    // Web dashboards remain available in Settings, outside the Control Hub list.
    await click('#drive-tab');
    for(let i=1;i<=6;i++){
      // A station left open on the last robot hides Drive's connect panel: close it first.
      if(await p.locator('#close-page').isVisible())await click('#close-page');
      await p.evaluate(i=>window.deck.open({url:'practice'+i+'.invalid',kind:'web'}),i);
      await p.locator('#robot-options').waitFor({state:'hidden'});
    }
    assert.equal(await p.locator('#recent-robots strong').count(),0);
    assert.equal(await p.locator('#recent-robots small').count(),0);
    await click('#drive-tab');await click('#manage-robots');await p.fill('#library-search','practice1');await until('#robot-list','practice1.invalid');
    assert.equal(await p.locator('#robot-list article').count(),1);
    await p.fill('#library-search','');
    // Two robots named after the same Wi-Fi are told apart by their addresses, under the Wi-Fi button.
    for(const at of ['10.0.0.10','10.0.0.11']){
      await click('#add-saved-robot');await click('#robot-kind-other');await p.fill('#robot-url',at);await p.fill('#web-robot-ssid','LAB');await click('#save-robot');
      await p.locator('#robot-options').waitFor({state:'hidden'});
      await p.locator('#robot-list article').filter({hasText:at}).getByRole('button',{name:'Connect'}).click();
      await p.waitForFunction(at=>state.robots.some(r=>r.url.includes(at)&&r.lastOpened),at);
    }
    await click('#drive-tab');await click('#drive-other');
    assert.ok(await p.locator('#recent-robots').isHidden());
    await click('#network-chip');assert.deepEqual((await p.locator('#web-network-robot option').allTextContents()).sort(),['LAB · 10.0.0.10','LAB · 10.0.0.11']);await p.keyboard.press('Escape');
    // Cancel and Escape in Connect by address stop the attempt: the form opened again works, keeps what is typed and stays open.
    await ctx.route(/^http:\/\/10\.0\.0\.(50|99):8080\//,()=>{});// robots that never answer
    const tryRobot=async at=>{await p.evaluate(()=>showRobotForm(false));assert.ok(await p.locator('#open-robot').isEnabled(),'the form opens ready');
      await p.fill('#robot-url',at);await click('#open-robot');await p.waitForFunction(()=>!document.querySelector('#drive-view').hidden);};
    const noRobot=async()=>{await visible('#drive-other');assert.ok(await p.locator('#drive-view').isHidden(),'Drive shows neither the cancelled robot nor its error');};
    await tryRobot('10.0.0.99');await click('#cancel-robot-edit');await noRobot();
    await tryRobot('10.0.0.50');await p.waitForTimeout(3500);// the first attempt has ended, the second still waits
    assert.ok(await p.locator('#open-robot').isDisabled(),'the first attempt does not free the second one’s button');
    await p.keyboard.press('Escape');await noRobot();
    await p.evaluate(()=>showRobotForm(false));await p.fill('#robot-url','10.0.0.51');await p.waitForTimeout(7000);
    assert.deepEqual(await p.evaluate(()=>[document.querySelector('#robot-options').open,document.querySelector('#robot-url').value,document.querySelector('#open-robot').disabled,document.querySelector('#robot-form-error').hidden]),[true,'10.0.0.51',false,true]);
    // Cancelled before Drive even starts loading, a robot still never opens, in a tab or in Drive, and is not saved.
    await ctx.route(/^http:\/\/10\.0\.0\.52:8080\//,()=>{});await click('#robot-kind-other');await p.fill('#robot-url','10.0.0.52');
    const tabs=ctx.pages().length;await click('#open-robot');await click('#cancel-robot-edit');await p.waitForTimeout(3000);await noRobot();
    assert.deepEqual([ctx.pages().length,await p.evaluate(()=>state.robots.some(r=>r.url.includes('10.0.0.52')))],[tabs,false]);
    // A robot Drive couldn't reach is not open: once its address is corrected, its button tries the new one.
    await ctx.route(/^http:\/\/10\.0\.0\.(53|54):8080\//,r=>r.abort());
    await click('#drive-tab');await click('#manage-robots');await click('#add-saved-robot');await p.fill('#robot-url','10.0.0.53');await p.fill('#robot-name','Moved bot');await click('#save-robot');
    const moved=p.locator('#robot-list article').filter({hasText:'Moved bot'}),connect=moved.getByRole('button',{name:'Connect',exact:true});
    await connect.click();await until('#page-status-message','10.0.0.53');await p.locator('#retry').waitFor();await click('#robots-page');await click('#manage-robots');
    await moved.getByRole('button',{name:'Edit'}).click();await p.fill('#robot-url','10.0.0.54');await click('#save-robot');
    await connect.click();await until('#page-status-message','could not reach the robot at 10.0.0.54');
    await click('#robots-page');await click('#manage-robots');await moved.getByRole('button',{name:'Delete'}).click();await click('#drive-tab');await noRobot();
    await click('#drive-other');await p.fill('#drive-ip','192.168.1');await click('#other-connection');
    await until('#drive-ip-error','Enter an IP address like 192.168.43.1.');await noRobot();
    await menu('bug-quick');await p.fill('#bug-title','Test report');await p.fill('#bug-body','Details');
    await p.setInputFiles('#bug-file',path.resolve(__dirname,'../ui/icon.png'));await visible('#bug-images img');
    await click('#bug-send');await until('#bug-status','open in a new tab');await click('#bug-cancel');
    await click('#more');
    await visible('#menu');
    assert.equal(await p.locator('#menu-updates').count(),0);
    assert.ok(await p.locator('#web-packages').isVisible());
    assert.ok(await p.locator('#web-backup').isVisible());
    await visible('#menu-restart');
    await p.keyboard.press('Escape');
    for(const n of [1,2]){
      await click('#controller-'+n);await visible('#controller-visual svg');
      await shot('controller-'+n);
      assert.ok(await p.evaluate(()=>document.querySelector('.controller-test-grid').getBoundingClientRect().bottom<=
        document.querySelector('.controller-foot').getBoundingClientRect().top),'Controller diagram overlaps help');
      if(n===1){
        assert.equal(await p.getAttribute('#input-source [data-source=keyboard]','aria-pressed'),'true');
        await click('#input-source [data-source=controller]');
      }
      await click('#controller-calibration-tab');await visible('#controller-calibration-view');
      await click('#controller-input-tab');await click('#input-source [data-source=keyboard]');
      await click('#keybind-edit');await visible('#keybind-editor');
      if(n===1){
        await p.fill('#keybind-name','Class keys');await click('#keybind-save-as');
        await until('#keybind-status','Saved as Class keys');
        await click('[data-input=ls-up]');await p.keyboard.press('u');await until('#keybind-status','is now');
        const [keys]=await Promise.all([p.waitForEvent('download'),click('#keybind-export')]);
        await click('#keybind-import');await until('#keybind-status','Allow local file access');
        await p.evaluate(text=>{
          window.showOpenFilePicker=async()=>[{getFile:async()=>new File([text],'keys.json')}];
        },fs.readFileSync(await keys.path(),'utf8'));
        await click('#keybind-import');await until('#keybind-status','Imported as');
        await click('#keybind-delete');await click('#keybind-delete');await until('#keybind-status','Deleted');
      }
      await click('#keybind-edit');await click('#controller-done');
    }
    await p.setViewportSize({width:1024,height:600});
    await p.keyboard.press('Alt+Shift+Digit2');await settings('appearance');
    await click('#themes-app [data-id=dev]');await settings('station');
    assert.equal(await p.locator('#settings-view').evaluate(el=>el.scrollTop),0);
    await shot('station');
    // The Virtual keyboard: what was typed is saved however the box is left, once, Enter in a big box is a new line, and Esc closes only the keyboard.
    await menu('menu-keyboard');
    await p.evaluate(()=>{const d=document.createElement('dialog');d.id='t-dialog';d.style.marginTop='0';d.innerHTML='<form><input id="t-a"><input id="t-b"><textarea id="t-area"></textarea><button type="button" id="t-else">Else</button></form>';document.body.append(d);
      window.told=[];window.sent=0;d.addEventListener('change',e=>window.told.push(e.target.id+'='+e.target.value));d.querySelector('form').onsubmit=e=>{e.preventDefault();window.sent++;};d.showModal();});
    const changes=()=>p.evaluate(()=>window.told.splice(0));
    await click('#t-a');await press('a');await click('#t-else');assert.deepEqual(await changes(),['t-a=a'],'tapping elsewhere saves');
    await click('#t-a');await p.keyboard.press('End');await press('b');await click('#t-b');assert.deepEqual(await changes(),['t-a=ab'],'another box saves');
    await press('c');await p.keyboard.type('d');await click('#t-else');assert.deepEqual(await changes(),['t-b=cd'],'typed both ways, told once');
    await click('#t-a');await p.keyboard.press('End');await press('e','Done');assert.deepEqual(await changes(),['t-a=abe']);
    await click('#t-area');await press('a','Enter');assert.deepEqual([await p.inputValue('#t-area'),await p.evaluate(()=>window.sent)],['a\n',0]);
    await p.keyboard.press('Escape');await p.locator('#touch-keyboard').waitFor({state:'hidden'});assert.ok(await p.evaluate(()=>document.querySelector('#t-dialog').open),'Esc left the dialog open');
    await p.evaluate(()=>document.querySelector('#t-dialog').remove());await menu('menu-keyboard');
    // Two tabs keep each other's colours; full storage is said; a theme this tab never loaded stays on.
    const two=await ctx.newPage();two.on('pageerror',e=>errors.push(e.message));await two.goto(url);
    for(const tab of [p,two])await tab.waitForFunction(()=>typeof themesReady!=='undefined'&&themesReady);
    const add=(tab,name)=>tab.evaluate(name=>{openEditor('app');document.querySelector('#colour-name').value=name;document.querySelector('#colour-editor').requestSubmit();},name);
    const kept=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('torque-colours')).map(c=>c.name));
    await add(p,'FromA');await add(two,'FromB');
    await p.waitForFunction(()=>colours.some(c=>c.name==='FromB'));
    assert.deepEqual(await kept(),['Class colours','FromA','FromB']);
    await two.evaluate(()=>openEditor('app',colours.find(c=>c.name==='FromA')));
    await p.evaluate(()=>{window.confirm=()=>true;removeColour(colours.find(c=>c.name==='FromA'));});
    await two.waitForFunction(()=>!colours.some(c=>c.name==='FromA'));
    await two.evaluate(()=>document.querySelector('#colour-editor').requestSubmit());
    assert.deepEqual(await kept(),['Class colours','FromB','FromA'],'a colour saved after another tab removed it is kept');
    await two.close();
    await p.evaluate(()=>{window.realSet=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='torque-colours')throw new DOMException('Full','QuotaExceededError');return window.realSet.call(this,k,v);};});
    await add(p,'Lost');
    assert.match(await p.locator('#colour-editor-error').textContent(),/no room/);
    assert.deepEqual(await p.evaluate(()=>[colours.some(c=>c.name==='Lost'),document.querySelector('#colour-editor').hidden]),[false,false]);
    await p.setInputFiles('#colour-file-input',{name:'c.json',mimeType:'application/json',buffer:Buffer.from(await p.evaluate(()=>window.DeckThemes.colourText(window.DeckThemes.colour({name:'Filed',accent:'#123456',tint:null,for:'app'}))))});
    await until('#colour-editor-error','no room');assert.equal(await p.evaluate(()=>colours.some(c=>c.name==='Filed')),false);
    await p.evaluate(()=>{Storage.prototype.setItem=window.realSet;closeEditor();});
    assert.deepEqual(await p.evaluate(()=>{const was=[prefs.get('torque-app-theme','torque'),prefs.get('torque-app-colour','torque')];
      prefs.set('torque-app-theme','custom-elsewhere');prefs.set('torque-app-colour','theme');applyLooks();const now=prefs.get('torque-app-colour');
      prefs.set('torque-app-theme',was[0]);prefs.set('torque-app-colour',was[1]);applyLooks();return now;}),'theme');
    // Saved robots say how long ago as time goes by; Connect USB waits with the others; Remove waits for a calibration.
    assert.match(await p.evaluate(()=>{const robots=state.robots,now=Date.now;state.robots=[{id:'x',name:'Age',url:'http://10.0.0.9/',ssid:'',lastOpened:now()}];renderLibrary();
      Date.now=()=>now()+5*36e5;renderLibrary();Date.now=now;const text=document.querySelector('#robot-list').textContent;state.robots=robots;renderLibrary();return text;}),/5 h ago/);
    assert.deepEqual(await p.evaluate(()=>{setBusy(true);const busy=document.querySelector('#robot-link-usb').disabled;setBusy(false);return [busy,document.querySelector('#robot-link-usb').disabled];}),[true,false]);
    assert.deepEqual(await p.evaluate(()=>{const run=window.deckRun,had=colours.length;let asked=0;window.deckRun=()=>true;window.confirm=()=>{asked++;return false;};
      removeColour(colours[0]);removeTheme({id:'custom-x',name:'X',for:'app'});removeFont({id:'custom-y',name:'Y'});window.deckRun=run;return [asked,colours.length-had];}),[0,0]);
    await p.reload();await visible('#open-wifi');await shot('continue');
    assert.equal(await p.locator('#web-continue-work').count(),0);
    await click('#drive-maintenance summary');
    for(const action of ['backup','packages']){
      await click('#drive-'+action);
      await click('#web-'+action+'-dialog form[method=dialog] button');
    }
    await menu('menu-settings');
    await visible('[data-settings-section=station][aria-pressed=true]');
    await visible('#themes-station [data-id=dev][aria-checked=true]');
    assert.deepEqual(errors,[]);
    console.log('Web shell passed');
  }catch(e){
    await p?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
