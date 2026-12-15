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
    source=copy(build,path.join(temp,'first'),'first');
    const next=copy(build,path.join(temp,'second'),'second');
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1366,height:660}});
    await isolate(ctx,url);
    const errors=[];
    ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
    page=await ctx.newPage();page.setDefaultTimeout(20000);
    const click=s=>page.locator(s).click();
    const shot=name=>page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
    async function keepOld(message){
      // Exceed both the five-second idle threshold and one activation attempt.
      await page.waitForTimeout(8300);
      assert.equal(await page.getAttribute('meta[name=test-build]','content'),'first',message);
      assert.ok(await page.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting),message);
    }
    await page.goto(url);await click('#web-browser-store');
    await page.locator('#web-offline').filter({hasText:'Ready offline'}).waitFor();
    await click('#robot-setup-tab');await click('#sim-setup-new');
    const name=page.getByLabel('Setup name',{exact:true});
    await name.fill('Practice before update');
    source=next;
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.waitForFunction(()=>document.querySelector('#web-offline').textContent.includes('Update ready'));
    await keepOld('Interrupting setup');assert.equal(await name.inputValue(),'Practice before update');
    await name.press('Enter');await click('#drive-tab');await click('#web-storage-label');
    await keepOld('Interrupting a dialog');await click('#web-folder-done');
    const second=await ctx.newPage();await second.goto(url);await second.locator('#web-storage-label').waitFor();
    await page.bringToFront();await keepOld('Two tabs');await shot('waiting');
    await second.close();await page.bringToFront();
    await page.locator('meta[name=test-build][content=second]').waitFor({state:'attached'});
    await page.locator('#web-offline').filter({hasText:'Ready offline'}).waitFor();
    await click('#robot-setup-tab');await page.locator('#sim-setup strong').filter({hasText:'Practice before update'}).waitFor();
    await shot('updated');assert.deepEqual(errors,[]);
    console.log('PASS: an online check staged the new site, waited for Setup, a dialog and a second tab, then updated idle Drive and preserved the project.');
  }catch(e){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    throw e;
  }finally{
    await browser?.close();server.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
