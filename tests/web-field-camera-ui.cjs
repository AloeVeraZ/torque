'use strict';
// Calibrate → Field on the website with a made webcam: set it up, then what a robot driven by it relies on. A camera that hangs while
// still listed as connected gives no new robot position and says so; so does one that was moved since Find the field, while corner tags
// that are only covered change nothing. A pulled cable is said on Setup and on Field tuning, with a way back, and Find the field never
// waits for a camera that is not there. The checked field mark is still good after leaving. Usage: node tests/web-field-camera-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-field-camera');
fs.mkdirSync(results,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
// The webcam: the simulated field drawn into a canvas's stream. draw() shows it as __cam says now; stall stops new pictures only.
const webcam=()=>{
  const C=window.__cam={gone:false,stall:false,at:[72,60,170],to:[72,68,0],hide:[],pose:{x:72,y:72,heading:90}},W=3840,H=2160,md=new EventTarget();
  let ctx=null;
  C.draw=()=>{const F=DeckFieldCamera,S=DeckFieldSolve,L=F.simLayout(F.settings({}),14),cam=S.lookAt({position:C.at,target:C.to,f:1950,width:W,height:H,k1:0});
    const tags=[...L.corners.filter(c=>!C.hide.includes(c.id)).map(c=>({id:c.id,corners:S.tagCorners(c)})),{id:L.robot.id,corners:S.tagCorners(S.tagFromRobot(C.pose,L.robot))}];
    const g=DeckFieldTags.synth({width:W,height:H,project:(x,y,z)=>S.project(cam,[x,y,z]),shapes:F.simShapes(L),background:'field',tags,noise:1,blur:.4}),im=ctx.createImageData(W,H);
    for(let i=0;i<g.length;i++){im.data[4*i]=im.data[4*i+1]=im.data[4*i+2]=g[i];im.data[4*i+3]=255;}ctx.putImageData(im,0,0);};
  md.getUserMedia=async()=>{
    if(C.gone)throw Object.assign(Error('gone'),{name:'OverconstrainedError'});
    const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;ctx=canvas.getContext('2d');C.draw();
    const s=canvas.captureStream(15),t=C.track=s.getVideoTracks()[0],x=ctx;let n=0;t.getSettings=()=>({deviceId:'cam1',width:W,height:H});
    const iv=setInterval(()=>{if(t.readyState==='ended')return clearInterval(iv);if(C.stall)return;x.fillStyle=n++%2?'#777':'#666';x.fillRect(0,0,4,4);},66);return s;};
  md.enumerateDevices=async()=>C.gone?[]:[{kind:'videoinput',deviceId:'cam1',label:'USB camera'}];
  C.pull=()=>{C.gone=true;C.track.stop();C.track.dispatchEvent(new Event('ended'));};
  Object.defineProperty(navigator,'mediaDevices',{value:md,configurable:true});};
const GONE=/That camera is not plugged in\./,FROZEN=/The camera stopped sending pictures\./,MOVED='The corner tags are not where Torque found them. The camera may have moved. Press Find the field again.';
(async()=>{
  const server=serve(path.resolve(process.argv[2]||path.join(__dirname,'../dist/web/torque')),0);await new Promise(r=>server.once('listening',r));
  const url=`http://127.0.0.1:${server.address().port}/torque/`;let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const context=await browser.newContext({viewport:{width:1366,height:768}});await isolate(context,url);await context.addInitScript(webcam);
    page=await context.newPage();page.setDefaultTimeout(20000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).click(),cam=o=>page.evaluate(o=>{Object.assign(__cam,o);__cam.draw();},o),lane=page.locator('[data-lane-ready]'),problem=page.locator('[data-fc-pane] [data-fc-problem]');
    const says=(at,text)=>at.filter({hasText:text}).waitFor();
    // Whether the robot is still being placed: a position written in the last 0.7 s.
    const placed=async()=>{await page.evaluate(()=>{delete document.querySelector('[data-fc-stage]').dataset.pose;});await wait(700);return page.evaluate(()=>!!document.querySelector('[data-fc-stage]').dataset.pose);};
    const tool=async name=>{await click('[data-line-view=tags]');if(await page.locator('[data-lane-options]').getAttribute('open')===null)await click('[data-lane-options] > summary');await click(`[data-lane-options] [data-fc-view=${name}]`);};
    const edit=async name=>{await click('[data-line-view=setup]');const d=page.locator('details[data-fc-extra=setup-edit]');if(await d.getAttribute('open')===null)await d.locator('summary').click();await click(`[data-fc-edit=${name}]`);};
    await page.goto(url);await click('#web-browser-store');await click('#calibrate-tab');await click('#cal-tab-fieldcam');
    await click('[data-line-view=setup]');await click('[data-fc-src=local]');await click('[data-fc-go=field]');await says(page.locator('[data-fc-camsay]'),'Torque sees all 5 tags.');
    await click('[data-fc=find]');await click('[data-fc-red="3"]');await click('[data-fc=field-yes]');await click('[data-fc=robot-done]');
    for(const [k,v] of [['x',72],['y',72],['heading',90]])await page.fill(`[data-fc-reference=${k}]`,String(v));
    // Synthetic 4K frames can stall while another suite loads the field.
    // Retry only the stillness prompt, leaving the real frame checks intact.
    for(let i=0;i<10;i++){
      await wait(1200);await click('[data-fc=reference-check]');
      if(!await page.locator('[data-fc-reference-result]').filter({hasText:'Keep the robot still'}).isVisible())break;
    }
    // Everything the camera has to give is there (and read while its own page is hidden): only the Control Hub is missing.
    await says(lane,'Connect the Control Hub');
    // Left and come back to: the checked mark still stands.
    await click('#simulate-tab');await click('#calibrate-tab');await click('#cal-tab-fieldcam');await says(lane,'Connect the Control Hub');

    // Corner tags covered by a person or the robot: no warning, and the robot is still placed.
    await tool('auto');assert.ok(await placed(),'the robot is placed');
    await cam({hide:[1,2,4]});await wait(2500);assert.equal(await problem.count(),0,'covered corners are not a moved camera');assert.ok(await placed(),'and the robot is still placed');
    await cam({hide:[1,2,3,4]});await wait(2000);assert.equal(await problem.count(),0);assert.ok(await placed());
    // The camera moved: said here, on Watch and on Field tuning, with no position given, until it is back where it was.
    await cam({hide:[],at:[60,48,170],to:[84,80,0]});await says(problem,MOVED);assert.equal(await placed(),false,'a moved camera places no robot');
    await page.screenshot({path:path.join(results,'moved-auto.png')});
    await cam({hide:[1,2,3,4]});await wait(1500);await says(problem,MOVED);assert.equal(await placed(),false,'covering the corners does not make it right');
    await cam({hide:[]});await tool('watch');await says(problem,MOVED);assert.equal(await page.textContent('[data-fc-read=x]'),'–');
    await click('[data-line-view=tags]');await says(lane,MOVED);await click('[data-lane-act=setup]');await page.locator('[data-fc=find]').waitFor();
    // One corner in its place does not show the camera is back; more do.
    await cam({at:[72,60,170],to:[72,68,0],hide:[1,2,4]});await wait(1500);await says(problem,MOVED);assert.equal(await placed(),false,'one corner is not enough');
    await cam({hide:[]});await problem.waitFor({state:'detached'});assert.ok(await placed());
    // Moved and found again: the warning goes, and the robot is where it is.
    await cam({at:[78,50,172],to:[78,66,0],pose:{x:100,y:30,heading:90}});await says(problem,MOVED);
    // With the corners covered again, neither Fix the corners (its old pictures are from before the move), a replugged cable nor another
    // camera choice and back makes it forget.
    await edit('field');await cam({hide:[1,2,3,4]});await wait(500);await click('[data-fc=field-no]');await wait(4000);
    assert.equal(await page.locator('[data-fc-red]').count(),0,'old pictures are not asked about');await says(problem,MOVED);assert.equal(await placed(),false,'Fix the corners does not make it right');
    await page.evaluate(()=>__cam.pull());await says(problem,GONE);await page.evaluate(()=>{__cam.gone=false;});await click('[data-fc=retry]');await says(problem,MOVED);assert.equal(await placed(),false,'nor does a replugged cable');
    await edit('camera');await click('[data-fc-src=sim]');await edit('camera');await click('[data-fc-src=local]');await edit('field');await says(problem,MOVED);assert.equal(await placed(),false,'nor does another camera and back');
    await cam({hide:[]});await click('[data-fc=find]');await problem.waitFor({state:'detached'});await click('[data-fc=field-yes]');
    assert.ok(await placed());const at=await page.evaluate(()=>JSON.parse(document.querySelector('[data-fc-stage]').dataset.pose));assert.ok(Math.hypot(at.x-100,at.y-30)<1.5,JSON.stringify(at));

    // The camera hangs: its clock runs on, and nothing it showed last is taken for new.
    await tool('auto');assert.ok(await placed());const clock=()=>page.evaluate(()=>document.querySelector('video.fc-pic').currentTime);
    await page.evaluate(()=>{__cam.stall=true;});await wait(500);const was=await clock();assert.equal(await placed(),false,'a hung camera places no robot');assert.ok(await clock()>was,'though its clock runs on');
    await says(problem,FROZEN);await page.screenshot({path:path.join(results,'frozen-auto.png')});
    await page.evaluate(()=>{__cam.stall=false;});await problem.waitFor({state:'detached'});assert.ok(await placed(),'pictures again, position again');

    // Try again on Automatic calibration's own notice, and Open Field and tag for a moved camera.
    await page.evaluate(()=>__cam.pull());await says(problem,GONE);await page.evaluate(()=>{__cam.gone=false;});await click('[data-fc-problem] + .button-row [data-fc=retry]');await problem.waitFor({state:'detached'});assert.ok(await placed());
    const there=await page.evaluate(()=>({at:__cam.at,to:__cam.to}));await cam({at:[60,48,170],to:[84,80,0]});await says(problem,MOVED);
    await click('[data-fc-problem] + .button-row [data-fc-go=field]');await page.locator('[data-fc=find]').waitFor();await cam(there);await problem.waitFor({state:'detached'});

    // The cable comes out: said at once, and Find the field goes to where it can be put right.
    await edit('field');await page.evaluate(()=>__cam.pull());await says(problem,GONE);
    await click('[data-fc=find]');const bad=page.locator('[data-fc-pane] .notice.bad');await says(bad,GONE);await click('[data-fc=retry]');await says(bad,GONE);
    await page.evaluate(()=>{__cam.gone=false;});await click('[data-fc-src=local]');await bad.waitFor({state:'detached'});await says(page.locator('[data-fc-camsay]'),'Torque sees all 5 tags.');
    // On Field tuning: the camera's own error, and Open setup leads to Try again.
    await click('[data-line-view=tags]');await page.evaluate(()=>__cam.pull());await says(lane,GONE);
    await click('[data-lane-act=setup]');await page.locator('[data-fc=retry]').waitFor();await page.screenshot({path:path.join(results,'gone-setup.png')});
    await page.evaluate(()=>{__cam.gone=false;});await click('[data-fc=retry]');await bad.waitFor({state:'detached'});
    // A search the camera hangs in ends by itself.
    await edit('field');await says(page.locator('[data-fc-camsay]'),'Torque sees');await page.evaluate(()=>{__cam.stall=true;});await click('[data-fc=find]');
    await says(page.locator('[data-fc-result]').first(),'No picture came from the camera');assert.ok(await page.locator('[data-fc=find]').isEnabled());
    assert.deepEqual(errors,[]);
    console.log('PASS: a hung or moved field camera gives no robot position and says why, covered corners change nothing, an unplugged one is named with a way back, and Find the field always ends');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
