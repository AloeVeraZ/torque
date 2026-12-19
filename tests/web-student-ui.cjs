'use strict';
// Exercise the student's files across browser sessions without granting access to devices or personal files.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os');
const results=path.resolve(__dirname,'../test-results/web-student');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'torque-student-'));
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const errors=[];
    const click=s=>page.locator(s).click();
    const shot=name=>page.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    const until=(s,text)=>page.locator(s).filter({hasText:text}).waitFor();
    const choose=async(s,file)=>{
      const [picker]=await Promise.all([page.waitForEvent('filechooser'),click(s)]);
      await picker.setFiles(file);
    };
    const download=async s=>{
      const [file]=await Promise.all([page.waitForEvent('download'),click(s)]);
      return {name:file.suggestedFilename(),buffer:fs.readFileSync(await file.path()),mimeType:'application/octet-stream'};
    };
    async function student(){
      const ctx=await browser.newContext({viewport:{width:1366,height:660}});
      await isolate(ctx,url);
      page=await ctx.newPage();page.setDefaultTimeout(12000);
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url);await click('#web-browser-store');
      await until('#web-offline','Ready offline');
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
      await ctx.setOffline(true);
      await click('#robot-setup-tab');
    }
    const project=(name,buffer)=>({name,buffer:Buffer.from(buffer),mimeType:'application/json'});
    async function checkRobot(name,length){
      await until('#sim-setup strong',name);
      await page.waitForFunction(length=>document.querySelector('#sim-length')?.valueAsNumber===length,length);
    }
    async function edit(length){
      await page.click('#sim-setup-step-robot');await page.fill('#sim-length',String(length));await page.keyboard.press('Tab');
    }
    async function switchTo(name,length){
      await click('#sim-setup');
      await page.locator('#sim-setup-list').getByText(name,{exact:true}).click();
      await checkRobot(name,length);
    }
    await student();
    await click('#sim-setup-new');await page.getByLabel('Setup name',{exact:true}).fill('Blue practice');
    await page.keyboard.press('Enter');await edit(15.25);await click('#sim-use-measurements');
    const saved=await download('#sim-save'),data=JSON.parse(saved.buffer);
    assert.equal(data.deckSimulation,2);assert.equal(data.robot.length,15.25);assert.equal(data.setupName,'Blue practice');
    await shot('saved');
    await choose('#sim-open',project('Red practice.json',saved.buffer));await checkRobot('Red practice',15.25);
    await edit(16.5);await switchTo('Blue practice',15.25);await switchTo('Red practice',16.5);
    await page.reload();await click('#robot-setup-tab');await checkRobot('Red practice',16.5);
    await switchTo('Blue practice',15.25);await switchTo('Red practice',16.5);
    const red=await download('#sim-save');assert.equal(JSON.parse(red.buffer).robot.length,16.5);
    await shot('reloaded');
    await click('#sim-setup');const setupCount=await page.locator('#sim-setup-list [data-setup-id]').count();
    await page.keyboard.press('Escape');
    for(const [body,message] of [['{"deckSimulation":2,','couldn’t read this file'],['{"deckSimulation":2}','missing the robot setup'],
      ['{}','not a robot saved by Torque'],['{"deckRobot":1}','missing the robot setup']]){
      await choose('#sim-open',project('Broken.json',body));
      await until('#toast',message);await checkRobot('Red practice',16.5);
      await click('#sim-setup');assert.equal(await page.locator('#sim-setup-list [data-setup-id]').count(),setupCount);
      await page.keyboard.press('Escape');
    }
    await shot('broken');
    await choose('#sim-open',project('Older.json',JSON.stringify({...data,deckSimulation:1})));
    await checkRobot('Older',15.25);
    // Restore the ZIP in a completely fresh profile so old browser storage cannot mask missing files.
    const folder=path.join(workspace,'Practice');fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder,'Red.json'),red.buffer);fs.writeFileSync(path.join(folder,'Blue.json'),saved.buffer);
    await click('#drive-tab');await click('#web-maintenance summary');await click('#web-backup');
    await choose('#archive-folder',folder);const zip=await download('#archive-save');
    await page.context().close();await student();await click('#drive-tab');
    await click('#web-maintenance summary');await click('#web-backup');await choose('#archive-open',zip);
    await until('#archive-status','ZIP checksums passed');await page.selectOption('#archive-list','Practice/Red.json');
    const recovered=await download('#archive-download');assert.deepEqual(recovered.buffer,red.buffer);await shot('restored');
    await click('#web-backup-dialog form button');await click('#robot-setup-tab');
    await choose('#sim-open',recovered);await checkRobot('Red',16.5);await shot('opened');
    assert.deepEqual(errors,[]);
    console.log('PASS: Offline student project edits, setup switching, reload, damaged and legacy files, backup and recovery in a fresh Chrome profile.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw error;
  }finally{
    await browser?.close();server.close();fs.rmSync(workspace,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
