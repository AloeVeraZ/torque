'use strict';
// Deploy two builds on the same isolated loopback origin. No live site or device.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const hash=data=>require('node:crypto').createHash('sha256').update(data).digest('base64');
const out=path.resolve(__dirname,'../test-results/web-upgrade');
fs.mkdirSync(out,{recursive:true});
function copy(source,dir,revision){
  fs.cpSync(source,dir,{recursive:true});
  const index=path.join(dir,'index.html'),worker=path.join(dir,'sw.js');
  const html=fs.readFileSync(index,'utf8').replace('</head>','<meta name="test-build" content="'+revision+'"></head>');
  fs.writeFileSync(index,html);
  const script=fs.readFileSync(worker,'utf8');
  const assets=JSON.parse(script.slice('const assets='.length,script.indexOf(',version=')));
  assets['index.html']='sha256-'+hash(html);
  fs.writeFileSync(worker,'const assets='+JSON.stringify(assets)+',version='+JSON.stringify(hash(JSON.stringify(assets)))+';'+script.slice(script.indexOf('\n')));
  return dir;
}

(async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'torque-upgrade-'));
  const build=path.resolve(process.argv[2]||path.join(__dirname,'../dist/web/torque'));
  let source,browser,page;
  const server=serve(()=>source,0);
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    const first=copy(build,path.join(temp,'first'),'first');
    const next=copy(build,path.join(temp,'second'),'second');
    const version=dir=>/,version="([^"]+)";/.exec(fs.readFileSync(path.join(dir,'sw.js'),'utf8'))[1];
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const errors=[];
    async function open(ctx){
      const p=await ctx.newPage();p.setDefaultTimeout(20000);
      p.on('pageerror',e=>errors.push(e.message));
      await p.goto(url);return p;
    }
    const revision=p=>p.getAttribute('meta[name=test-build]','content');
    // Red with a dot means a newer build is waiting; green ('Up to date') does not match.
    const button=p=>p.locator('#web-update.ready');
    async function publish(...pages){
      source=next;
      for(const p of pages)await p.evaluate(()=>window.dispatchEvent(new Event('online')));
      for(const p of pages)await button(p).waitFor();
    }
    async function ready(p){
      await p.locator('#web-offline').filter({hasText:'Ready offline'}).waitFor({state:'attached'});
      await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
    }

    // Two tabs on build 1: Simulate in one, idle Drive in the other.
    source=first;
    let ctx=await browser.newContext({viewport:{width:1366,height:660}});
    await isolate(ctx,url);
    page=await open(ctx);await page.click('#web-browser-store');await ready(page);
    await page.click('#robot-setup-tab');await page.click('#sim-setup-new');
    const name=page.getByLabel('Setup name',{exact:true});
    await name.fill('Practice before update');await name.press('Enter');
    await page.locator('#sim-setup strong').filter({hasText:'Practice before update'}).waitFor();
    await page.click('#simulate-tab');
    const drive=await open(ctx);await ready(drive);
    await publish(page,drive);
    // Nothing takes over by itself, not even an idle Drive tab on its own.
    await drive.bringToFront();await page.close();
    await drive.waitForTimeout(8300);
    assert.equal(await revision(drive),'first','Idle Drive updated by itself');
    assert.equal(await drive.locator('#web-offline').innerText(),'Ready offline');
    page=await open(ctx);await ready(page);
    assert.equal(await revision(page),'first');await button(page).waitFor();
    await page.click('#simulate-tab');
    await page.screenshot({path:path.join(out,'waiting.png'),animations:'disabled'});
    // An edit made just before pressing Update is saved before the reload.
    await page.click('#robot-setup-tab');await page.click('#sim-setup-step-robot');await page.fill('#sim-length','15.25');
    await button(page).click();
    for(const p of [page,drive]){
      await p.locator('meta[name=test-build][content=second]').waitFor({state:'attached'});
      await ready(p);
      assert.ok(await button(p).isHidden());
    }
    assert.deepEqual(await page.evaluate(()=>caches.keys()),['torque:'+url+':'+version(next)]);
    await page.click('#robot-setup-tab');
    await page.locator('#sim-setup strong').filter({hasText:'Practice before update'}).waitFor();
    assert.equal(await page.inputValue('#sim-length'),'15.25');
    await page.screenshot({path:path.join(out,'updated.png'),animations:'disabled'});
    await ctx.close();

    // Opt out: Update asks first, and Cancel leaves the session as it was.
    source=first;
    ctx=await browser.newContext({viewport:{width:375,height:812}});
    await isolate(ctx,url);
    page=await open(ctx);await page.click('#web-opt-out');await page.click('#web-opt-confirm');await ready(page);
    await page.click('#robot-setup-tab');await page.click('#sim-setup-new');
    await page.getByLabel('Setup name',{exact:true}).fill('Temporary robot');await page.keyboard.press('Enter');
    await page.locator('#sim-setup strong').filter({hasText:'Temporary robot'}).waitFor();
    // A new robot in a temporary session offers a robot folder once, and so does Update; Not now goes on as before.
    const prompt=page.getByRole('dialog',{name:'Where should Torque save your robots?'});
    await prompt.getByRole('button',{name:'Not now'}).click();await prompt.waitFor({state:'hidden'});
    await publish(page);
    await page.screenshot({path:path.join(out,'phone.png'),animations:'disabled'});
    const warning=page.waitForEvent('dialog');
    await button(page).click();
    await prompt.getByRole('button',{name:'Not now'}).click();
    const asked=await warning;
    assert.match(asked.message(),/temporary session.*Save file/);
    await asked.dismiss();
    await page.waitForTimeout(1000);
    assert.equal(await revision(page),'first');
    await page.locator('#sim-setup strong').filter({hasText:'Temporary robot'}).waitFor();
    // Closing the last tab and opening Torque again starts on the downloaded build.
    await page.close();
    page=await open(ctx);
    assert.equal(await revision(page),'second');
    await ctx.close();
    assert.deepEqual(errors,[]);
    console.log('PASS: build 2 waited behind the Update button in two tabs and on idle Drive, Update reloaded both tabs with the last edit saved and old caches gone, Opt out asked first, and a fresh load started on build 2.');
  }catch(e){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    throw e;
  }finally{
    await browser?.close();server.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
