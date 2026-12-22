'use strict';
// Report a bug on the website: the press opens the right GitHub address, and a blocked tab or a cut description offers the download.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-bug-report');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,p;
  try{
    const executablePath=process.env.TORQUE_CHROMIUM;
    browser=await chromium.launch({...(executablePath?{executablePath}:{channel:'chrome'}),env:env(),args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:768,height:540}});await isolate(ctx,url);
    p=await ctx.newPage();p.setDefaultTimeout(30000);
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    const click=s=>p.locator(s).click(),until=t=>p.waitForFunction(t=>document.querySelector('#bug-status').textContent.includes(t),t);
    // The notice is the first thing under the title, in view, and nothing runs sideways.
    const look=async(name,kind)=>{
      assert.deepEqual(await p.evaluate(()=>{const s=document.querySelector('#bug-status'),r=s.getBoundingClientRect(),d=document.querySelector('#bug-dialog');
        return [s.className,s.previousElementSibling.id,r.top>=0&&r.bottom<=innerHeight,d.scrollWidth<=d.clientWidth];}),[kind,'bug-dialog-title',true,true],name);
      await p.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});};
    const saved=async()=>{const [d]=await Promise.all([p.waitForEvent('download'),click('#bug-browser')]);await until('downloaded');return JSON.parse(fs.readFileSync(await d.path(),'utf8'));};
    await p.goto(url);await click('#web-browser-store');await p.locator('#open-wifi').waitFor();
    await p.evaluate(()=>{window.opened=[];window.blocked=false;window.open=(...a)=>{window.opened.push([...a,navigator.userActivation.isActive]);return window.blocked?null:{};};});
    await click('#more');await click('#bug-quick');
    await p.screenshot({path:path.join(results,'empty.png'),animations:'disabled'});
    await p.fill('#bug-title','Stops & starts');await p.fill('#bug-body','100% of the time #1');
    await p.setInputFiles('#bug-file',path.resolve(__dirname,'../ui/icon.png'));await p.locator('#bug-images img').waitFor();
    await click('#bug-send');await until('Drag your picture into the issue');await look('opened','notice');
    const [[address,target,pressed]]=await p.evaluate(()=>window.opened),u=new URL(address);
    assert.equal(u.origin+u.pathname,'https://github.com/AloeVeraZ/Torque-RobotController/issues/new');assert.equal(target,'_blank');assert.equal(pressed,true);
    assert.equal(u.searchParams.get('title'),'Stops & starts');
    assert.match(u.searchParams.get('body'),/^100% of the time #1\n\n---\nTorque [\d.]+ \(testing\) on the website\nBrowser: .+\nRobot: none open in Drive or over USB$/);
    assert.equal(await p.locator('#bug-browser').isVisible(),false);

    const long='A long story. '.repeat(700).trim();
    await p.fill('#bug-body',long);await click('#bug-send');await until('too long to fit');await look('cut','notice');
    assert.equal((await saved()).body,long);

    await p.evaluate(()=>{window.blocked=true;});await click('#bug-send');await until('blocked the new tab');await look('blocked','notice bad');
    const report=await saved();assert.equal(report.title,'Stops & starts');assert.equal(report.images.length,1);assert.match(report.about,/^Torque /);
    // Closed and opened again, the dialog starts clean.
    await click('#bug-cancel');await click('#more');await click('#bug-quick');
    assert.equal(await p.locator('#bug-browser').isVisible(),false);assert.equal(await p.textContent('#bug-status'),'');
    assert.deepEqual(errors,[]);console.log('Web bug report passed');
  }catch(e){
    await p?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
