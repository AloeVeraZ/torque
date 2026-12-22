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
    await click('#other-connection');await click('#robot-url');
    await click('#touch-keyboard [aria-label=a]');await click('#touch-keyboard [aria-label=Done]');
    assert.equal(await p.inputValue('#robot-url'),'a');
    await click('#robot-kind-other');await p.fill('#robot-url','');await click('#open-robot');await visible('#robot-form-error');
    await click('#cancel-robot-edit');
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
    await settings('driving');await click('#keep-awake');await click('#keep-awake');
    await until('#toast','screen awake');
    await settings('about');
    for(const id of ['shortcuts','credits']){
      await click('#about-'+id);await click('#'+id+'-dialog [data-close]');
      await menu('menu-'+id);await visible('#'+id+'-dialog');await p.keyboard.press('Escape');
    }
    await settings('robots');await click('#web-folder-settings');await click('#web-folder-done');
    await click('#web-device-settings');await click('#web-device-settings-dialog form button');
    await click('#add-saved-robot');await p.fill('#robot-name','Practice');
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
    // A robot that never connected stays in Settings → Saved robots, as on the desktop, but never in Drive's Recent robots.
    assert.equal(await p.locator('#recent-robots').isHidden(),true);await click('#close-page');await visible('#recent-empty');
    assert.equal(await p.locator('#recent-robots button').count(),0);await shot('drive');
    await menu('menu-library');await click('#robot-list .delete');await visible('#library-empty');
    // Opening addresses adds all six to Settings, with only the latest five on Drive.
    await click('#drive-tab');
    for(let i=1;i<=6;i++){
      // A station left open on the last robot hides Drive's connect panel: close it first.
      if(await p.locator('#close-page').isVisible())await click('#close-page');
      await click('#other-connection');await click('#robot-kind-other');await p.fill('#robot-url','practice'+i+'.invalid');await click('#open-robot');
      await p.locator('#robot-options').waitFor({state:'hidden'});
    }
    assert.deepEqual(await p.locator('#recent-robots strong').allTextContents(),[6,5,4,3,2].map(i=>'practice'+i+'.invalid'));
    assert.equal(await p.locator('#recent-robots small').count(),0);
    await click('#manage-robots');await p.fill('#library-search','practice1');await until('#robot-list','practice1.invalid');
    assert.equal(await p.locator('#robot-list article').count(),1);
    await p.fill('#library-search','');await click('#drive-tab');
    await menu('bug-quick');await p.fill('#bug-title','Test report');await p.fill('#bug-body','Details');
    await p.setInputFiles('#bug-file',path.resolve(__dirname,'../ui/icon.png'));await visible('#bug-images img');
    await click('#bug-send');await until('#bug-status','open in a new tab');await click('#bug-cancel');
    await click('#more');
    await visible('#menu');
    assert.ok(await p.getByRole('menuitem',{name:/updates/i}).isHidden());
    await visible('#menu-restart');
    await p.keyboard.press('Escape');
    for(const n of [1,2]){
      await click('#controller-'+n);await visible('#controller-visual svg');
      await shot('controller-'+n);
      assert.ok(await p.evaluate(()=>document.querySelector('.controller-test-grid').getBoundingClientRect().bottom<=
        document.querySelector('.controller-foot').getBoundingClientRect().top),'Controller diagram overlaps help');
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
    await p.reload();await visible('#open-wifi');await shot('continue');
    await until('#web-continue-work','Continue in Settings');await click('#web-continue-work');
    await visible('[data-settings-section=station][aria-pressed=true]');
    await visible('#themes-station [data-id=dev][aria-checked=true]');
    assert.deepEqual(errors,[]);
    console.log('Web shell passed');
  }catch(e){
    await p?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
