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
function copy(source,dir,revision,broken){
  fs.cpSync(source,dir,{recursive:true});
  if(broken)fs.writeFileSync(path.join(dir,'startup.js'),broken);
  const index=path.join(dir,'index.html'),worker=path.join(dir,'sw.js');
  const html=fs.readFileSync(index,'utf8').replace('</head>','<meta name="test-build" content="'+revision+'"></head>')
    .replace(/data-torque-build="[^"]*"/,'data-torque-build="'+revision+'"');
  fs.writeFileSync(index,html);
  const script=fs.readFileSync(worker,'utf8');
  const assets=JSON.parse(script.slice('const assets='.length,script.indexOf(',version=')));
  assets['index.html']='sha256-'+hash(html);
  if(broken)assets['startup.js']='sha256-'+hash(broken);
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
    await drive.locator('#toast').filter({hasText:'A new version of Torque is ready. Select Update in the bar to use it.'}).waitFor();
    // A reload keeps the old build while another Torque tab is open.
    await drive.reload();await ready(drive);
    assert.equal(await revision(drive),'first');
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

    // One tab: a plain reload opens the downloaded build, also after the site went offline.
    source=first;
    ctx=await browser.newContext({viewport:{width:1366,height:660}});
    await isolate(ctx,url);
    page=await open(ctx);await page.click('#web-browser-store');await ready(page);
    await publish(page);
    source=path.join(temp,'nothing');
    await page.reload();
    await page.locator('meta[name=test-build][content=second]').waitFor({state:'attached'});await ready(page);
    // A build that can't start is taken once, never reloads by itself, and gives way to the repaired one.
    const waiting=async()=>{
      for(let n=0;n<200;n++){
        if(await page.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting))return;
        await page.waitForTimeout(100);
      }
      assert.fail('The new build never finished downloading');
    };
    let loads=0;page.on('load',()=>loads++);
    source=copy(build,path.join(temp,'broken'),'broken','throw Error("broken build")');
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));await waiting();
    await page.reload();
    await page.locator('#web-title').filter({hasText:'Torque couldn’t start'}).waitFor();
    const after=loads;await page.waitForTimeout(4000);
    assert.equal(loads,after,'A build that can’t start reloaded by itself');
    assert.equal(await revision(page),'broken');
    source=copy(build,path.join(temp,'repaired'),'repaired');
    await page.reload();await waiting();
    await page.reload();
    await page.locator('meta[name=test-build][content=repaired]').waitFor({state:'attached'});await ready(page);
    // Two tabs reloaded a moment apart, so one can take the waiting build while the other still loads: neither may mix two builds.
    const other=await open(ctx);await ready(other);
    for(const n of [1,2,3]){
      source=copy(build,path.join(temp,'both'+n),'both'+n);
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));await button(page).waitFor();
      await Promise.all([page,other].map(async(p,i)=>{await p.waitForTimeout(i*40*n);await p.reload().catch(()=>{});}));
      await page.waitForTimeout(4000);await ready(page);await ready(other);
      const running=await page.evaluate(async()=>(await caches.keys()).length);
      const seen=[await revision(page),await revision(other)];
      assert.equal(seen[0],seen[1]);assert.ok(seen[0]==='both'+n||running===2,'Old pages under the new worker');
    }
    await other.close();
    // Offline, with a file missing from the waiting build (one the old build can't lend it): the build this tab has still opens.
    source=copy(build,path.join(temp,'last'),'last');
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));await button(page).waitFor();
    await page.evaluate(async name=>(await caches.open(name)).delete(new URL('index.html',location.href)),'torque:'+url+':'+version(source));
    source=path.join(temp,'nothing');
    const had=await revision(page);
    await page.reload();await ready(page);
    assert.equal(await revision(page),had);
    await ctx.close();
    assert.deepEqual(errors,[]);
    console.log('PASS: one tab opened a waiting build on reload, online or not; a build that cannot start did not loop and was replaced; an incomplete one was left alone.');
    console.log('PASS: build 2 waited behind the Update button in two tabs and on idle Drive, Update reloaded both tabs with the last edit saved and old caches gone, Opt out asked first, and a fresh load started on build 2.');
  }catch(e){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    throw e;
  }finally{
    await browser?.close();server.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
