'use strict';
const {env}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');

function fixture(){
  const S=DeckFieldSolve,F=DeckFieldCamera,width=640,height=480;
  const optical=S.lookAt({position:[72,72,144],target:[72,72,0],f:400,width,height});
  const box=document.createElement('main');box.id='capture-fixture';
  box.style.cssText='position:fixed;inset:0;overflow:auto;z-index:100001;background:var(--bg)';
  document.body.append(box);
  const proof={x:72,y:72,heading:0};
  const rc=window.cameraCaptureFixture={saved:[],tracks:[],poses:0};
  rc.st=F.settings({source:{kind:'pi',pi:'127.0.0.1'},setup:{fieldOk:true,robotSet:true},
    camera:{source:'pi:127.0.0.1',at:'2026-12-03T00:00:00.000Z',cam:optical},tags:{corners:{ids:[1,2,3,4],turns:[0,0,0,0]},robot:{id:5}}});
  const layout=F.layoutOf(rc.st,12),tag=S.tagFromRobot(proof,layout.robot);
  const dets=[...layout.corners,{...tag,id:layout.robot.id}].map(t=>{
    const corners=S.tagCorners(t).map(p=>S.project(optical,p));
    return {id:t.id,corners,center:[0,1].map(i=>corners.reduce((sum,p)=>sum+p[i],0)/4)};
  });
  const WorkerImpl=window.Worker;
  window.Worker=class extends WorkerImpl{
    constructor(src,...args){
      if(src!=='field-camera-worker.js'){super(src,...args);return;}
      return {postMessage(req){
        req.bitmap.close();
        queueMicrotask(()=>this.onmessage({data:{seq:req.seq,width,height,at:req.at,dets:structuredClone(dets)}}));
      }};
    }
  };
  const capture=HTMLCanvasElement.prototype.captureStream;
  HTMLCanvasElement.prototype.captureStream=function(...args){
    const stream=capture.call(this,...args);rc.tracks.push(...stream.getVideoTracks());return stream;
  };
  const pic=document.createElement('canvas');pic.width=width;pic.height=height;
  const ctx=pic.getContext('2d');let feed,tick=0,timer=null;
  const native={
    async piStatus(address){return {ok:true,address,width,height,camera:'Synthetic field camera'};},
    onPiFrame(fn){feed=fn;return ()=>{feed=null;};},
    async piStart(){timer=setInterval(()=>{
      ctx.fillStyle='#696969';ctx.fillRect(0,0,width,height);
      ctx.fillStyle='#d9d9d9';ctx.fillRect((tick++*5)%width,80,80,80);
      pic.toBlob(async jpeg=>feed({bytes:new Uint8Array(await jpeg.arrayBuffer()),receivedAt:Date.now()}),'image/jpeg');
    },50);},
    async piStop(){clearInterval(timer);timer=null;},
    async piAck(){},
  };
  rc.camera=F.create({box,native,store:{get:()=>rc.st,set:s=>{rc.st=s;},key:()=>'fixture'},
    robot:()=>({length:18,width:18,heightIn:12}),referenceKey:()=>'fixture-ref',
    async saveCameraVideo({blob,ext,runId,startedAt}){
      const media=document.createElement('video'),url=URL.createObjectURL(blob);
      try{
        await new Promise((resolve,reject)=>{
          media.onloadeddata=resolve;media.onerror=()=>reject(Error('The saved clip could not be decoded.'));media.src=url;
        });
        rc.saved.push({bytes:blob.size,width:media.videoWidth,height:media.videoHeight,ext,runId,startedAt});
        return {name:`field.${ext}`,message:'Fixture video saved.'};
      }finally{URL.revokeObjectURL(url);}
    }});
  rc.camera.field.onPose(()=>rc.poses++);
  rc.camera.shown(true);rc.camera.guideSetup(()=>{rc.complete=true;rc.camera.endGuide();rc.camera.setupView('watch');});
}

(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-field-video-')),root=path.join(__dirname,'..');
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env:env({DECK_HEADLESS:'1',DECK_DATA_DIR:dir})});
  try{
    const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
    await page.waitForFunction(()=>window.DeckFieldCamera&&window.DeckFieldSolve&&window.DeckFieldCalibrationReference&&window.DeckFieldCameraVideo);
    await page.evaluate(fixture);
    const pane=page.locator('#capture-fixture'),opt=pane.locator('[data-fc-video-optin]'),record=pane.locator('[data-fc="record"]');
    await pane.getByText('Step 4 of 4 · Check a measured field mark',{exact:true}).waitFor();
    await page.waitForFunction(()=>cameraCaptureFixture.poses>=12);
    for(const [axis,value] of [['x','82'],['y','72'],['heading','0']])await pane.locator(`[data-fc-reference=${axis}]`).fill(value);
    await pane.locator('[data-fc=reference-check]').click();
    assert.match(await pane.locator('[data-fc-reference-result]').innerText(),/field marks disagree/);
    assert.equal(await page.evaluate(()=>!!cameraCaptureFixture.complete),false);
    await pane.locator('[data-fc-reference=x]').fill('72');
    await pane.locator('[data-fc=reference-check]').click();
    assert.equal(await page.evaluate(()=>cameraCaptureFixture.complete),true);
    assert.equal(await opt.isChecked(),false);
    await record.click();
    const first=await page.evaluate(()=>cameraCaptureFixture.poses);
    await page.waitForFunction(count=>cameraCaptureFixture.poses>=count+9,first);
    await record.click();
    assert.equal(await page.evaluate(()=>cameraCaptureFixture.tracks.length),0);
    assert.ok(await page.evaluate(()=>cameraCaptureFixture.st.recording.samples.length));

    await opt.check();await record.click();
    const second=await page.evaluate(()=>cameraCaptureFixture.poses);
    await page.waitForFunction(count=>cameraCaptureFixture.poses>=count+15,second);
    await record.click();
    await pane.getByRole('button',{name:'Save camera video'}).click();
    await pane.getByText('Fixture video saved.',{exact:true}).waitFor();
    const held=await page.evaluate(()=>({saved:cameraCaptureFixture.saved[0],rec:cameraCaptureFixture.st.recording,
      states:cameraCaptureFixture.tracks.map(t=>t.readyState)}));
    assert.ok(held.saved.bytes>100);
    assert.deepEqual([held.saved.width,held.saved.height],[640,480]);
    assert.equal(held.rec.id,held.saved.runId);assert.equal(held.rec.video.runId,held.rec.id);
    assert.equal(held.rec.video.bytes,held.saved.bytes);
    assert.deepEqual(held.states,['ended']);

    await opt.check();await record.click();
    const third=await page.evaluate(()=>cameraCaptureFixture.poses);
    await page.waitForFunction(count=>cameraCaptureFixture.poses>=count+8,third);
    await page.evaluate(()=>cameraCaptureFixture.camera.shown(false));
    await page.waitForFunction(()=>cameraCaptureFixture.tracks.at(-1).readyState==='ended');
    assert.deepEqual(await page.evaluate(()=>[cameraCaptureFixture.saved.length,!!cameraCaptureFixture.st.recording.samples.length]),[1,true]);

    await page.evaluate(()=>{
      cameraCaptureFixture.camera.shown(true);
      cameraCaptureFixture.camera.setLineMode(true);
    });
    await page.waitForFunction(()=>cameraCaptureFixture.camera.lineVideo.available());
    await page.evaluate(()=>{cameraCaptureFixture.line=cameraCaptureFixture.camera.lineVideo.begin();});
    await page.evaluate(()=>cameraCaptureFixture.camera.setupView('camera'));
    await pane.locator('[data-fc-src="sim"]').click();
    assert.equal(await page.evaluate(()=>cameraCaptureFixture.line.done),null);
    await page.waitForFunction(()=>cameraCaptureFixture.tracks.at(-1).readyState==='ended');
    assert.equal(await page.evaluate(()=>cameraCaptureFixture.camera.lineVideo.available()),false);
    assert.deepEqual(errors,[]);
    console.log('Watch produced a playable optional clip and kept pose evidence. Hide and camera changes discarded active media.');
  }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
