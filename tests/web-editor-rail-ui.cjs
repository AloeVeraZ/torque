'use strict';
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict');
(async()=>{
  const server=serve(undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  const browser=await chromium.launch({channel:'chrome',env:env()});
  try{
    const ctx=await browser.newContext({viewport:{width:1380,height:836}});
    await isolate(ctx,url);
    const page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.goto(url);await page.click('#web-opt-out');await page.click('#web-opt-confirm');
    await page.waitForSelector('#open-usb');
    assert.deepEqual(await page.locator('#drive-hardware button').allTextContents(),['Control Hub','Other connection']);
    assert.equal(await page.locator('#connect-view .hub-network').count(),0);
    async function checkHub(root){
      const ip=page.locator(root+' .hub-extras > button'),wifi=page.locator(root+' button.wifi-setup'),disconnect=page.locator(root+' button.wifi-disconnect');
      assert.equal(await wifi.innerText(),'Set up Hub Wi-Fi');
      assert.equal(await disconnect.innerText(),'Disconnect Hub from Wi-Fi');
      const tools=await page.locator('#drive-maintenance').boundingBox(),manage=await page.locator('#manage-robots').boundingBox();
      assert.equal(tools.y,manage.y);
      const row=await ip.boundingBox(),setup=await wifi.boundingBox();
      const forget=await disconnect.boundingBox();
      assert.equal(setup.height,forget.height);
      assert.equal(setup.y,forget.y);
      assert.ok(Math.abs(setup.width-forget.width)<1);
      assert.equal(row.x,setup.x);
      assert.equal(row.x+row.width,forget.x+forget.width);
      assert.ok(setup.height>=44);
      await ip.click();
      const input=page.locator(root+' .hub-extras .robot-address input');
      assert.ok(await ip.isHidden()&&await input.evaluate(el=>el===document.activeElement));
      assert.equal((await input.boundingBox()).y,row.y);
      assert.equal((await wifi.boundingBox()).y,setup.y);
      await input.fill('300.1.2.3');await input.press('Enter');
      assert.ok(await page.isVisible(root+' .hub-extras .robot-address [role=alert]'));
      await input.press('Escape');assert.ok(await ip.isVisible());
    }
    await page.setViewportSize({width:1380,height:455});
    await page.locator('#connect-view .connect-grid').evaluate(el=>el.style.minHeight='1100px');
    await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
    await page.waitForFunction(()=>window.scrollY>0);
    assert.ok(await page.evaluate(()=>{
      const header=document.querySelector('body > header').getBoundingClientRect();
      const rail=document.querySelector('#drive-hardware').getBoundingClientRect();
      return header.top===0&&header.bottom===rail.top&&rail.left===0;
    }));
    await page.locator('#connect-view .connect-grid').evaluate(el=>el.style.removeProperty('min-height'));
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.setViewportSize({width:1380,height:836});
    await checkHub('#connect-view');
    await page.click('#drive-other');
    assert.ok(await page.isVisible('#other-connection'));
    assert.equal(await page.isVisible('#open-usb'),false);
    await page.fill('#drive-ip','256.0.0.1');
    await page.press('#drive-ip','Enter');
    assert.ok(await page.isVisible('#drive-ip-error'));
    await page.click('#drive-tab');
    await page.waitForSelector('#open-usb');
    await page.click('#robot-setup-tab');
    await page.click('#sim-setup-step-connect');
    assert.equal(await page.innerText('.setup-connect [data-device=mm]'),'Other');
    await page.click('.setup-connect [data-device=mm]');
    await page.fill('#setup-other-ip','300.1.2.3');
    await page.press('#setup-other-ip','Enter');
    assert.ok(await page.isVisible('#setup-other-error'));
    assert.ok(await page.isVisible('#manage-robots'));
    await page.click('.setup-connect [data-device=hub]');
    await checkHub('.setup-connect');
    await page.evaluate(()=>{window.originalOpen=window.deck.open;window.connections=[];window.deck.open=async r=>window.connections.push(r.url);});
    await page.click('#rs-conn-wifi');await page.click('#rs-conn-usb');
    assert.deepEqual(await page.evaluate(()=>window.connections),['192.168.43.1','usb.control-hub']);
    await page.evaluate(()=>{window.deck.open=window.originalOpen;});
    await page.click('#drive-maintenance');
    assert.ok(await page.isVisible('.setup-connect #drive-backup')&&await page.isVisible('.setup-connect #drive-packages'));
    await page.click('#drive-maintenance');
    await page.evaluate(()=>{window.TorqueUsb.choose=async()=>{window.picked=true;return null;};});
    await page.click('.setup-connect button.wifi-setup');
    assert.ok(await page.evaluate(()=>window.picked));
    assert.equal(await page.locator('#hub-wifi-choose').count(),0);
    assert.ok(await page.isHidden('#hub-wifi'));
    await page.click('.setup-connect [data-device=mm]');
    await page.click('#drive-tab');
    await page.evaluate(()=>{window.picked=false;});
    await page.click('#more');
    assert.equal(await page.innerText('#web-wifi-setup'),'Set up Hub Wi-Fi');
    await page.click('#web-wifi-setup');
    assert.ok(await page.isHidden('#menu'));
    assert.ok(await page.isVisible('.setup-connect button.wifi-setup'));
    assert.ok(await page.evaluate(()=>window.picked),'menu opens the device picker in Setup');
    assert.ok(await page.isHidden('#hub-wifi'),'canceling the USB picker does not open the Wi-Fi dialog');
    await page.click('#drive-tab');
    await page.waitForSelector('#open-usb');
    for(const [section,labels] of Object.entries({
      'robot-setup':['Connect','Robot','Mechanisms','Hubs','Configure'],
      calibrate:['Robot','Field'],simulate:['Field','Path planning','Run & review','Video editor'],export:['Autonomous','TeleOp']
    })){
      await page.click('#'+section+'-tab');
      if(section==='calibrate'){
        assert.ok(await page.isVisible('#cal-robot-chassis[aria-pressed=true]'));
        assert.ok(await page.isVisible('#cal-imucal')&&await page.isVisible('#cal-reconnect'));
      }
      const buttons=page.locator('.editor-rail:visible > button:visible');
      assert.equal(await buttons.count(),labels.length);
      let bottom=0;
      for(const [i,label] of labels.entries()){
        const b=buttons.nth(i),rect=await b.boundingBox();
        assert.ok(rect.x<10&&rect.y>=bottom,label);
        bottom=rect.y+rect.height;
        await b.hover();
        assert.equal(await page.innerText('.rail-tip'),label);
        assert.ok(await b.locator('.flow-num').evaluate(n=>getComputedStyle(n).maskImage.includes('/assets/navigation/')));
      }
      await buttons.first().click();
      await page.keyboard.press('ArrowDown');
      assert.ok(await buttons.nth(1).evaluate(b=>b.matches(':focus:is([aria-selected=true],[data-here])')),section);
      await page.keyboard.press('Escape');
      assert.equal(await page.isVisible('.rail-tip'),false);
    }
    const folder=page.locator('#web-save-folder-tab');
    assert.equal(await page.locator('.rail-credit').count(),0);
    assert.ok(await folder.evaluate(b=>innerHeight-b.getBoundingClientRect().bottom<12));
    await folder.hover();
    assert.equal(await page.innerText('.rail-tip'),'Save to a folder');
    await folder.click();await page.click('#web-save-folder-later');
    await page.setViewportSize({width:800,height:720});
    assert.ok(await page.locator('#export-tab-auto').evaluate(b=>parseFloat(getComputedStyle(b).fontSize)>0));
    // A tablet can be as wide as a laptop but have no hover. Exercise the actual
    // touch controls with both gamepad labels and a theme logo taking up space.
    const tablet=await browser.newContext({hasTouch:true});
    await isolate(tablet,url);
    const touch=await tablet.newPage();
    touch.on('pageerror',e=>errors.push(e.message));
    await touch.goto(url);await touch.tap('#web-opt-out');await touch.tap('#web-opt-confirm');
    await touch.waitForSelector('#manage-robots');
    for(const [width,height] of [[280,520],[320,568],[811,600],[861,441],[1024,768],[1181,768],[1400,900]]){
      await touch.setViewportSize({width,height});
      const hidden=await touch.evaluate(()=>{
        document.documentElement.setAttribute('data-theme-logo','');
        for(const name of document.querySelectorAll('header .controller small'))name.textContent='Long gamepad name '.repeat(5);
        const controls=document.querySelectorAll('header button,#drive-hardware button,#manage-robots,#drive-maintenance');
        return [...controls].filter(b=>{
          const r=b.getBoundingClientRect();
          return r.width>0&&(r.right>innerWidth+.5||r.left<-.5||!b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)));
        }).map(b=>b.id);
      });
      assert.deepEqual(hidden,[],'Unreachable navigation at '+width+' × '+height);
      await touch.tap('#manage-robots');await touch.waitForSelector('#add-saved-robot');
      await touch.tap('#manage-robots');await touch.waitForSelector('#open-wifi');
    }
    await tablet.close();
    assert.deepEqual(errors,[]);
    console.log('PASS: editor sidebar icons, labels, keyboard navigation, folder dialog and narrow layout.');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
