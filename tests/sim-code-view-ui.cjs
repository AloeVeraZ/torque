'use strict';
// Simulate → Run & review → Code in the web build, used as a student would: Code is the first tab and the one shown
// while Run autonomous plays the Starter Mecanum demo route; the running line moves down the exported Java and ends on
// finish() and stays in view when the list is shown again; the timeline and Next step move it; Results and Log switch; nothing spills sideways, wide or narrow, light
// or dark. Build first, under the shared lock:
//   lockf -t 1200 /tmp/torque-web-build.lock sh -c 'npm run build:web && node tests/sim-code-view-ui.cjs'
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const shots=path.resolve(__dirname,'../.cache/sim-code-view');
fs.mkdirSync(shots,{recursive:true});
(async()=>{
  const server=serve(undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    const page=await ctx.newPage();page.setDefaultTimeout(20000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).click();
    // The highlighted line: its number and text.
    const running=()=>page.evaluate(()=>{const li=document.querySelector('#sim-code-lines [aria-current]');return li?{n:[...li.parentElement.children].indexOf(li)+1,text:li.textContent.trim()}:null;});
    const fits=async name=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+': nothing spills sideways');
      assert.equal(await page.evaluate(()=>new Set([...document.querySelectorAll('.sim-run-buttons button')].map(b=>Math.round(b.getBoundingClientRect().top))).size),1,name+': Pause, Stop and Reset stay on one row');
      await page.screenshot({path:path.join(shots,name+'.png'),animations:'disabled'});};
    const seek=fraction=>page.evaluate(f=>{const r=document.querySelector('#sim-run-timeline input[type=range]');r.value=String(Number(r.max)*f);r.dispatchEvent(new Event('input',{bubbles:true}));},fraction);
    await page.goto(url);await click('#web-browser-store');await page.waitForFunction(()=>document.querySelector('#simulate-tab')?.offsetParent);await page.waitForTimeout(500);await click('#simulate-tab');
    await click('#sim-tab-plan');await page.waitForFunction(()=>document.querySelector('#sim-plan-status').textContent.includes('Route ready'),null,{timeout:60000});
    await click('#sim-tab-run');
    // Code is first and shown; Results and Log follow.
    const tabs=page.locator('#sim-panel-run>.sim-settings-tabs>[role=tab]');
    assert.deepEqual(await tabs.allTextContents(),['Code','Results','Log']);
    assert.equal(await tabs.nth(0).getAttribute('aria-selected'),'true');
    await page.waitForFunction(()=>document.querySelectorAll('#sim-code-lines li').length>200);
    assert.match(await page.textContent('#sim-program-note'),/The browser drives the route with Torque’s built-in follower and steps through the same lines\./);
    const lines=await page.$$eval('#sim-code-lines li',l=>l.map(x=>x.textContent));
    const finish=lines.findIndex(t=>t.trim().startsWith('finish();'))+1,begin=lines.findIndex(t=>t.trim().startsWith('begin();'))+1;
    assert.ok(begin>0&&finish>begin,'the route script is in the file');
    // Pauses, actions and pins are marked as the team's places, with a comment that says so.
    const yours=await page.$$eval('#sim-code-lines li.yours',l=>l.map(x=>x.textContent.trim()));
    assert.ok(yours.some(t=>/^atPin\(\d+\);\s+\/\/ your own code at pin/.test(t)),'pin steps are marked');
    assert.ok(yours.every(t=>/your own (mechanism )?code/.test(t)),'every marked line says what goes there');
    assert.ok(await page.evaluate(()=>{const l=document.querySelector('#sim-code-lines');return l.scrollWidth<=l.clientWidth;}),'long lines wrap, so every comment can be read');
    await fits('code-before-run');
    // Run autonomous: the highlight walks down the route script and ends on finish().
    await click('#sim-run');const seen=new Set();let last=0,ended=false;
    for(const end=Date.now()+90000;Date.now()<end;){const r=await running();if(r){assert.ok(r.n>=last,`the highlight only moves forward (${last} then ${r.n})`);last=r.n;seen.add(r.n);if(r.n===finish){ended=true;break;}}await page.waitForTimeout(100);}
    assert.ok(ended,'the run ends on finish()');assert.ok(seen.size>=4,`the highlight moved through ${seen.size} lines`);
    assert.equal(await tabs.nth(0).getAttribute('aria-selected'),'true','Code stays shown while it runs');
    await fits('code-run-ended');
    // Scrubbing the timeline moves the highlight; Next step goes to the start of the next line and pauses there.
    await page.waitForFunction(()=>!document.querySelector('#sim-next-step').disabled);
    await seek(0);const atStart=await running();assert.ok(atStart.n<finish,'back at the start of the run');
    await seek(.5);const mid=await running();assert.ok(mid.n>atStart.n&&mid.n<finish,'halfway is a line in the middle');
    await seek(0);const from=(await running()).n;
    await click('#sim-next-step');await page.waitForTimeout(300);const next=(await running()).n;
    assert.ok(next>from,`Next step moved from line ${from} to ${next}`);
    assert.match(await page.getAttribute('#sim-pause','aria-label'),/Play from here/,'and it is paused there');
    await click('#sim-next-step');await page.waitForTimeout(300);assert.ok((await running()).n>next,'again');
    // Results and Log.
    await tabs.nth(1).click();assert.ok(await page.isVisible('#sim-run-analysis'),'Results has the run report');
    await tabs.nth(2).click();assert.ok(await page.isVisible('#sim-log'),'Log has the run output');
    assert.match(await page.textContent('#sim-log'),/Finished in/);
    assert.ok(await page.getByRole('button',{name:'Save run log (.wpilog)…'}).isVisible());
    assert.equal(await page.locator('[data-diagview=output]').count(),0,'Run output is not repeated beside the field');
    await fits('log');
    // Next step while the run plays: it stops at the start of the next line.
    await tabs.nth(0).click();await click('#sim-run');await page.waitForFunction(b=>{const li=document.querySelector('#sim-code-lines [aria-current]');return li&&[...li.parentElement.children].indexOf(li)+1>b;},begin);
    const playing=(await running()).n;await click('#sim-next-step');await page.waitForTimeout(500);const stopped=(await running()).n;
    assert.ok(stopped>playing,`mid-run Next step moved from ${playing} to ${stopped}`);
    await page.waitForTimeout(800);assert.equal((await running()).n,stopped,'and stays there');
    assert.match(await page.getAttribute('#sim-pause','aria-label'),/Play from here/);
    for(const scheme of ['light','dark']){await page.emulateMedia({colorScheme:scheme});await page.waitForTimeout(200);
      const look=await page.evaluate(()=>{const li=document.querySelector('#sim-code-lines [aria-current]'),c=getComputedStyle(li);return {bg:c.backgroundColor,fg:c.color};});
      assert.notEqual(look.bg,'rgba(0, 0, 0, 0)',scheme+': the running line has a background');await fits('code-'+scheme);}
    await page.setViewportSize({width:760,height:800});await page.waitForTimeout(300);await fits('code-narrow');
    // Code is the export and its note only: no choice of program and no Java editor.
    assert.equal(await page.locator('[data-program],#sim-source,#sim-run-program').count(),0,'no What Run plays');
    await page.setViewportSize({width:1280,height:800});
    // The current step stays in view whenever the list is laid out again: 3D, another tab and back, a reload.
    const inView=()=>{const l=document.querySelector('#sim-code-lines'),li=l.querySelector('[aria-current]');
      return !!li&&l.clientHeight>0&&li.offsetTop>=l.scrollTop&&li.offsetTop+li.offsetHeight<=l.scrollTop+l.clientHeight;};
    await seek(0);await page.waitForFunction(inView);
    await click('[data-view="3d"]');await click('#sim-tab-plan');await click('#sim-tab-run');
    await page.waitForFunction(inView,null,{timeout:5000});
    await tabs.nth(2).click();await tabs.nth(0).click();await page.waitForFunction(inView,null,{timeout:5000});
    // A saved project that ran another kind of program loads as the planned route.
    await page.evaluate(()=>{const k='deck-simulation-project-v2',p=JSON.parse(window.deck.robotStorage.getItem(k));p.program={kind:'source',name:'MyAuto.java',source:'class MyAuto {}'};window.deck.robotStorage.setItem(k,JSON.stringify(p));});
    await page.reload();await page.locator('#web-browser-store').click({timeout:3000}).catch(()=>{});
    await page.waitForFunction(()=>document.querySelector('#simulate-tab')?.offsetParent);await click('#simulate-tab');await click('#sim-tab-run');
    await page.waitForFunction(()=>document.querySelectorAll('#sim-code-lines li').length>200,null,{timeout:60000});
    assert.match(await page.textContent('#sim-program-note'),/The browser drives the route/);
    await page.waitForFunction(inView,null,{timeout:10000});
    assert.equal(await page.evaluate(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).program.kind),'route');
    await click('#sim-run');await page.waitForFunction(f=>{const li=document.querySelector('#sim-code-lines [aria-current]');return li&&[...li.parentElement.children].indexOf(li)+1===f;},finish,{timeout:90000});
    await fits('code-after-reload');
    assert.deepEqual(errors,[]);
    console.log(`Run & review → Code: ${seen.size} lines highlighted in turn, Next step and the timeline move it. Screenshots in ${shots}.`);
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
