'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Calibrate → Field camera in the real app with no robot, on the Simulated camera: Off to one side and Above the middle on a
// good camera, then an ordinary one, then a poor one. Setup guides through the stages and lets the team revisit them.
// Automatic calibration opens from Check, but its Start is off, with a sentence,
// until Field setup and Robot setup are done. Tag setup asks whether the tags are printed and, for one colour, shows the pieces and the
// steps. Each time: all 5 tags are seen and their roles named, Find the field works out which tag is where and tells red
// from blue by the simulated field's colours with no press, succeeds with a quality line, and asks the team to check the
// corners (No, fix it asks for red's left, pressed on the field and then on the camera's picture; Yes, that's right finishes
// it). Robot setup takes X (left) and Y (forward), the tag's mark following. On Watch the tracked robot (its tag 3 in left
// and 2 in behind its centre) is within 1 in of where the simulated camera drew it. The poor camera says it reads no tags.
// On every entry, the field and camera previews are separate with no sideways scrolling. They stay in place where both fit,
// and are reachable by normal scrolling on a compact screen.
// Pictures of each entry in both themes go to DECK_SHOTS (or a field-camera folder in the temp folder).
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright [DECK_SHOTS=dir] node tests/field-camera-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-field-camera-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const shots=process.env.DECK_SHOTS||path.join(os.tmpdir(),'field-camera');fs.mkdirSync(shots,{recursive:true});
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    const shoot=async name=>{for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await wait(250);await page.screenshot({path:path.join(shots,`${name}-${theme}.png`)});}await page.evaluate(()=>{delete document.documentElement.dataset.theme;});};
    const go=async view=>{
      if(view==='auto'||view==='watch'){
        await page.click('[data-line-view=tags]');
        const settings=page.locator('[data-lane-options]');
        if(await settings.getAttribute('open')===null)await settings.locator('summary').click();
        await settings.locator(`[data-fc-view=${view}]`).click();return;
      }
      await page.click('[data-line-view=setup]');
      const edit=page.locator('details[data-fc-extra=setup-edit]');
      if(await edit.getAttribute('open')===null)await edit.locator('summary').click();
      await edit.locator(`[data-fc-edit=${view==='setup'?'field':view}]`).click();
      if(view==='setup')await page.locator('[data-fc-view=setup]:visible').click();
    };
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');
    // Automatic calibration, on the left of Calibrate's bar, is General chassis tuning then Field camera: Debug is Setup's.
    assert.deepEqual(await page.$$eval('#calibrate-view .flow-tools [data-flow]',l=>l.map(b=>b.textContent.replace(/^New/,''))),['Robot','Field']);
    await page.click('[data-cal-top=fieldcam]');await page.waitForSelector('#cal-panel-fieldcam:not([hidden]) #cal-line-nav');
    assert.equal(await page.getAttribute('[data-cal-top=fieldcam]','data-here'),'');
    assert.deepEqual(await page.locator('#cal-line-nav [data-line-view]').allTextContents(),['Camera and AprilTags','Setup']);
    assert.equal(await page.getAttribute('[data-fc-src=sim]','aria-pressed'),'false','the simulated camera requires a choice');
    assert.equal(await page.locator('[data-fc-place=middle]').isVisible(),false);
    await page.click('[data-fc-src=sim]');await page.locator('[data-fc=find]').waitFor();
    // Before setup, Automatic calibration opens and says what is left, with Start off. It is the camera's only: the IMU alone
    // is Calibrate → General chassis tuning, named in one line, with no switch here.
    await go('auto');
    await page.waitForSelector('[data-fc-auto]');assert.equal(await page.locator('[data-fc-auto] [data-fca-mode]').count(),0,'no IMU only switch');
    assert.equal(await page.textContent('[data-fc-auto] [data-fca-imucal]'),'To tune the chassis using just the IMU, open Calibrate → Robot → Chassis tuning.');
    assert.match(await page.textContent('[data-fc-auto]'),/Finish Field setup first\..*Finish Robot setup first\./s);assert.equal(await page.isDisabled('[data-fc-auto] [data-fca=start]'),true);
    await shoot('auto-before-setup');
    // Tag setup: the question first; No offers the two ways and the print files; One colour shows the five pieces with their
    // tags and the steps; Yes goes on to Field setup and is remembered. The tags' size and how they sit are here, locked.
    await go('setup');
    assert.match(await page.textContent('[data-fc-pane]'),/Do you have your tags printed\?/);
    assert.deepEqual(await page.$$eval('[data-fc-printed]',l=>l.map(b=>[b.textContent,b.getAttribute('aria-pressed')])),[['Yes','false'],['No','false']]);
    assert.equal(await page.locator('[data-fc=make]').count(),0,'nothing to print before the question is answered');
    assert.equal(await page.locator('.fc-fixed[open]').count(),0,'the constants are closed');assert.equal(await page.locator('[data-fc-size]').count(),0,'and locked');
    await page.click('.fc-fixed > summary');await page.click('[data-fc=unlock]');assert.equal(await page.locator('[data-fc-size]').count(),1,'Change opens them');
    await page.click('[data-fc=lock]');assert.equal(await page.locator('[data-fc-size]').count(),0);
    await page.click('[data-fc-printed=no]');
    assert.deepEqual(await page.$$eval('[data-fc-kind]',l=>l.map(b=>[b.textContent,b.getAttribute('aria-pressed')])),[['Two colours (recommended)','true'],['One colour','false']]);
    assert.equal(await page.textContent('[data-fc=make]'),'Save the print files…');assert.equal(await page.locator('.fc-arts').count(),0);
    await shoot('setup-two');
    await page.click('[data-fc-kind=one]');
    assert.equal(await page.$$eval('.fc-arts figure svg.fc-art',l=>l.length),5,'the five pieces with their tags');
    assert.ok(await page.$$eval('.fc-arts .fc-art-ink rect',l=>l.length)>100,'the tags are drawn cell by cell');
    assert.equal(await page.$$eval('.fc-guide li',l=>l.length),6);assert.match(await page.textContent('.fc-guide'),/100 %.*51\.2 mm across.*grey line.*triangle.*back edge/s);
    assert.match(await page.textContent('[data-fc-pane]'),/One colour is not recommended: paper curls and shines/);
    await shoot('setup-one');
    await page.click('[data-fc-printed=yes]');
    await page.locator('[data-fc=find]').waitFor();
    // Field setup before Find the field: the roles as the camera sees them, no question yet, the picture over the field.
    await page.waitForFunction(()=>/^Torque sees tag 0 on the robot and tags 1, 2, 3 and 4 round the field\.$/.test(document.querySelector('[data-fc-roles]')?.textContent||''),null,{timeout:30000});
    assert.equal(await page.locator('[data-fc=field-yes]').count(),0,'nothing to check before the field is found');
    await shoot('field-before');
    // The simulated field's corner tags from red's left are 3, 1, 4 and 2, each turned in its piece; Torque does not know that.
    // Red's left is told by colour. The first time the team says No, fix it and presses red's left on the field; the second,
    // Fix the corners and the camera's picture; the third time Torque keeps what it was told and it stays checked.
    const RED_LEFT=3;let n=0;
    for(const [placement,quality,press] of [['side','good','field'],['middle','good','picture'],['middle','ordinary',null]]){
      const label=`${placement}, ${quality}`,first=n++===0;
      await go('camera');await page.click('[data-fc-extra=sim] summary');await page.click(`[data-fc-place=${placement}]`);await page.click(`[data-fc-quality=${quality}]`);
      assert.equal(await page.getAttribute(`[data-fc-place=${placement}]`,'aria-pressed'),'true');assert.equal(await page.getAttribute(`[data-fc-quality=${quality}]`,'aria-pressed'),'true');
      // All 5 tags seen, outlined in the picture, with the picture's size beside the frame rate.
      await page.waitForFunction(()=>/^Torque sees all 5 tags\./.test(document.querySelector('[data-fc-camsay]')?.textContent||''),null,{timeout:30000});
      assert.equal(await page.$$eval('.fc-over .fc-out',l=>l.length),5);
      await page.waitForFunction(()=>/frames a second/.test(document.querySelector('[data-fc-fps]')?.textContent||''));
      await wait(2000);const fpsText=await page.textContent('[data-fc-fps]'),fps=Number(fpsText.match(/(\d+) frames a second/)[1]);console.log(`${label}: ${fpsText}`);
      assert.match(fpsText,quality==='good'?/^3840 × 2160, /:/^1920 × 1080, /);
      assert.ok(fps>=(quality==='good'?2:4),`reads enough frames a second (${fps})`);
      if(quality!=='ordinary')await shoot(`camera-${placement}-${quality}`);
      if(quality==='ordinary'){assert.match(await page.textContent('[data-fc-sizesay]'),/pixels across in the picture\. Torque needs about 14 to read/,'an ordinary camera is told its tags are small');await shoot('camera-ordinary');}
      // Find the field: which tag is where is worked out, and red from blue by the colours along the sides, with no press.
      await go('field');await page.click('[data-fc=find]');
      await page.waitForFunction(()=>!!document.querySelector('.fc-result .fc-quality')||!!document.querySelector('[data-fc-red]'),null,{timeout:30000});
      assert.equal(await page.locator('[data-fc-red]').count(),0,'red’s left is told by colour, not asked for');
      const quality_=await page.textContent('.fc-result .fc-quality');console.log(`${label}: ${quality_}`);
      assert.match(quality_,/^Torque places the robot to within about [\d.]+ in\.$/);
      assert.equal(await page.$$eval('.fc-result .notice.bad',l=>l.length),0,'no problem stopped it');
      const told=first?'Torque told red from blue by the colours along the field’s sides.':'You pressed the tag at red’s left.';
      assert.equal(await page.textContent('[data-fc-where]'),`Tag 3 is at red’s left, 1 at red’s right, 4 at blue’s left and 2 at blue’s right. Tag 0 is on the robot. ${told}`);
      assert.equal(await page.locator('.fc-top .fc-camera').count(),1);
      assert.deepEqual(await page.$$eval('.fc-top .fc-seat',l=>l.map(t=>t.textContent)),['Red’s left','Red’s right','Blue’s left','Blue’s right'],'each corner’s place is drawn on the field');
      // The camera's picture and the field both show, side by side as on every entry, while the corners are checked.
      {const [c,f]=await page.evaluate(()=>['[data-fc-cam]','[data-fc-field]'].map(s=>{const b=document.querySelector(s).getBoundingClientRect();return {l:b.left,r:b.right,t:b.top,b:b.bottom,w:b.width};}));
        assert.ok(c.w>100&&f.w>100&&(c.r<=f.l+.5||f.r<=c.l+.5||c.b<=f.t+.5||f.b<=c.t+.5),`the camera's picture and the field both show, apart: ${JSON.stringify([c,f])}`);}
      if(placement==='side'||quality==='ordinary')assert.ok(await page.locator('.fc-result .notice.warn').count()>=1,'the small tags are said to be small');
      if(first){assert.equal(await page.textContent('.fc-ask'),'Is each tag on the corner shown? Compare the field picture with your real field.');
        assert.deepEqual(await page.$$eval('[data-fc=field-yes],[data-fc=field-no]',l=>l.map(b=>b.textContent)),['Yes, that’s right','No, fix it']);
        await page.getByRole('heading',{name:'Check the corners'}).waitFor();}
      await shoot(`field-${placement}-${quality}`);
      if(press){await page.click('[data-fc=field-no]');await page.waitForSelector('[data-fc-red]');
        assert.deepEqual(await page.$$eval('[data-fc-red]',l=>l.map(b=>b.textContent)),['Tag 1','Tag 2','Tag 3','Tag 4']);
        if(placement==='side')await shoot('field-fix');
        if(press==='field')await page.click(`.fc-top .fc-piece.pick[data-fc-tag="${RED_LEFT}"]`);
        else{await page.waitForSelector(`.fc-over [data-fc-pick="${RED_LEFT}"]`);await page.click(`.fc-over [data-fc-pick="${RED_LEFT}"] polygon`,{force:true});}
        await page.waitForFunction(()=>/You pressed the tag at red’s left\./.test(document.querySelector('[data-fc-where]')?.textContent||''),null,{timeout:30000});
        assert.ok((await page.textContent('[data-fc-where]')).includes('Tag 3 is at red’s left, 1 at red’s right'));
        await page.click('[data-fc=field-yes]');await go('field');}
      await page.waitForSelector('[data-fc-checked]');
      if(first){await shoot('field-checked');
        // Automatic calibration opens, Start off, while Robot setup is not done.
        await go('auto');await page.waitForSelector('[data-fc-auto]');
        // Robot setup: X (left) and Y (forward) from the robot's centre, the tag's mark following, the example photo captioned,
        // the three steps; Done unlocks Automatic calibration.
        await go('robot');
        assert.deepEqual(await page.$$eval('[data-fc-r]',l=>l.map(i=>[i.dataset.fcR,i.value,i.labels[0].textContent])),[['dy','0','X (left of the centre, in)'],['dx','0','Y (forward of the centre, in)'],['yaw','0','Tag rotation from chassis forward (°)'],['height','7.25','Tag height above the floor (in)'],['sizeMm','64','Roof tag outside white border (mm)']]);
        assert.match(await page.textContent('.fc-measure'),/midway between the wheels.*left \(X\).*forward \(Y\).*negative values for right or back/s);
        assert.equal(await page.locator('[data-fc-r=height]').isVisible(),false);
        await page.click('[data-fc-extra=robot] summary');assert.equal(await page.locator('[data-fc-r=height]').isVisible(),true);
        await page.click('[data-fc-extra=robot] summary');
        await page.waitForSelector('.fc-rtag figcaption');assert.equal(await page.textContent('.fc-rtag figcaption'),'This is an example robot. Measure your own.');
        assert.equal(await page.locator('.fc-top [data-fc-robot]:not([hidden])').count(),1,'the robot shows on the field');
        const markAt=()=>page.$eval('[data-fc-rtmark]',r=>[Number(r.getAttribute('x')),Number(r.getAttribute('y'))]);const mark0=await markAt();
        await page.fill('[data-fc-r=dy]','3');await wait(100);const markTyping=await markAt();assert.ok(markTyping[0]<mark0[0]-5,'the mark moves as X is typed');
        await page.press('[data-fc-r=dy]','Tab');await page.fill('[data-fc-r=dx]','-2');await page.press('[data-fc-r=dx]','Tab');await wait(200);
        const mark1=await markAt();assert.ok(mark1[0]<mark0[0]-5&&mark1[1]>mark0[1]+3,`the tag's mark moves left and back: ${mark0} → ${mark1}`);
        await shoot('robot');
        await page.click('[data-fc=robot-done]');
        await page.click('[data-fc=demo-reference]');
        await page.getByRole('heading',{name:'Field tuning',exact:true}).waitFor();
        await go('auto');
        const has=await page.evaluate(()=>!!window.DeckFieldAuto?.create);
        if(has)assert.equal(await page.locator('[data-fc-pane] > [data-fc-auto]').count(),1,'DeckFieldAuto draws the pane');
        else assert.equal(await page.textContent('[data-fc-autosoon]'),'Automatic calibration is coming.');
        await shoot('auto-ready');}
      // Watch: the tracked pose against the simulated one, from the same frame.
      await go('watch');await page.waitForSelector('.fc-readings .reading');
      await page.waitForFunction(()=>!!document.querySelector('[data-fc-stage]')?.dataset.pose,null,{timeout:20000});
      for(let i=0;i<5;i++){const p=JSON.parse(await page.getAttribute('[data-fc-stage]','data-pose'));assert.ok(p.truth,'the simulated pose comes with it');
        const off=Math.hypot(p.x-p.truth.x,p.y-p.truth.y);assert.ok(off<1,`tracked ${p.x},${p.y} vs simulated ${p.truth.x},${p.truth.y}: ${off.toFixed(2)} in`);
        assert.ok(Math.abs(((p.heading-p.truth.heading)%360+540)%360-180)<3,`heading ${p.heading} vs ${p.truth.heading}`);await wait(400);}
      await page.waitForFunction(()=>/^\d+\.\d$/.test(document.querySelector('[data-fc-read=x]')?.textContent||'')&&
        !!document.querySelector('.fc-top [data-fc-robot]:not([hidden])'),null,{timeout:10000});
      await shoot(`watch-${placement}-${quality}`);
    }
    // A poor camera reads no tags, and says so in a plain sentence.
    await go('camera');await page.click('[data-fc-extra=sim] summary');await page.click('[data-fc-quality=poor]');
    await page.waitForFunction(()=>/^Torque cannot read any tags in this picture\..*at 1280 × 720.*at least \d+ mm/.test(document.querySelector('[data-fc-sizesay]')?.textContent||''),null,{timeout:20000});
    await shoot('camera-poor');
    await page.click('[data-fc-quality=ordinary]');
    // Both previews stay separated from the controls. Desktop pictures hold their positions as the active controls change.
    // Compact windows let students scroll to both pictures.
    assert.equal(await page.locator('[data-fc-swap]').count(),0,'nothing swaps the pictures');
    for(const [width,height] of [[1280,800],[1920,1080],[1024,600]]){await page.setViewportSize({width,height});let same=null;
      for(const v of ['camera','setup','field','robot','auto','watch']){await go(v);await wait(150);
        const g=await page.evaluate(()=>{const r=s=>{const b=document.querySelector(s).getBoundingClientRect();return {l:b.left,t:b.top,r:b.right,b:b.bottom,w:b.width,h:b.height};};
          return {field:r('[data-fc-field]'),cam:r('[data-fc-cam]'),pane:r('[data-fc-pane]'),fps:r('[data-fc-fps]'),stage:r('[data-fc-stage]'),vw:innerWidth,vh:innerHeight,sw:document.scrollingElement.scrollWidth,mode:document.querySelector('.fc').dataset.fcLayout};});
        const at=`${v} at ${width} × ${height}: ${JSON.stringify(g)}`,f=g.field,c=g.cam,p=g.pane,apart=(a,b)=>a.r<=b.l+.5||b.r<=a.l+.5||a.b<=b.t+.5||b.b<=a.t+.5;
        assert.ok(Math.abs(f.w-f.h)<1.5,`the field is square, ${at}`);
        for(const b of [f,c])assert.ok(b.l>=0&&b.w>100&&b.r<=g.vw+.5,`each picture has usable width and fits horizontally, ${at}`);
        assert.ok(apart(f,c),`the camera's picture does not cover the field, ${at}`);assert.ok(apart(p,c)&&apart(p,f),`nor the pane, ${at}`);
        if(g.mode==='single'){
          for(const selector of ['[data-fc-field]','[data-fc-cam]']){
            await page.locator(selector).scrollIntoViewIfNeeded();
            assert.ok(await page.$eval(selector,el=>{const r=el.getBoundingClientRect();return r.top+r.height/2>=0&&r.top+r.height/2<=innerHeight;}),`reachable by scrolling, ${at}`);
          }
        }else{
          for(const b of [f,c])assert.ok(b.t>=0&&b.b<=g.vh+.5,`fully on screen, ${at}`);
          const boxes=JSON.stringify([f,c].map(b=>[b.l-g.stage.l,b.t-g.stage.t,b.w,b.h].map(Math.round)).concat([g.mode]));
          if(same===null)same={v,boxes};else assert.equal(boxes,same.boxes,`${v} has the same picture boxes as ${same.v} at ${width} × ${height}`);
        }
        if(g.fps.w)assert.ok(g.fps.l>=c.l&&g.fps.r<=c.r&&g.fps.t>=c.t&&g.fps.b<=c.b,`the frame rate sits on the camera's picture, ${at}`);
        assert.ok(g.sw<=g.vw,`no sideways scrolling, ${at}`);
        if(v==='camera'||v==='field')console.log(`${v}: `+`${width} × ${height}: ${g.mode}, field ${Math.round(f.w)} px, picture ${Math.round(c.w)} × ${Math.round(c.h)} px, pane ${Math.round(p.w)} × ${Math.round(p.h)} px`);
        if(width===1920||width===1280&&(v==='field'||v==='robot'))await page.screenshot({path:path.join(shots,`${v}-${width}x${height}.png`)});}
      if(width===1024)await shoot('watch-1024x600');}
    await page.setViewportSize({width:1280,height:800});
    // Saved: the camera, its source and the layout.
    const saved=await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));const s=p.setups.find(x=>x.id===p.setupId);return (s?.data||p).calibration?.fieldCamera||p.calibration?.fieldCamera;});
    assert.equal(saved?.camera?.source,'sim:middle:ordinary');assert.equal(saved.source.placement,'middle');assert.deepEqual(saved.tags.corners.ids,[3,1,4,2]);
    assert.equal(saved.tags.corners.how,'press');assert.equal(saved.tags.robot.id,0);assert.deepEqual([saved.tags.robot.dy,saved.tags.robot.dx],[3,-2]);assert.deepEqual([saved.setup.printed,saved.setup.fieldOk,saved.setup.robotSet],[true,true,true]);
    // The app's page keeps Copy, may ask for a camera, and gets nothing else (src/main.cjs's permission handlers).
    const perms=await page.evaluate(async()=>{const q=async n=>{try{return (await navigator.permissions.query({name:n})).state;}catch(e){return 'error: '+e.message;}};
      return {clipboard:await q('clipboard-write'),camera:await q('camera'),microphone:await q('microphone'),geolocation:await q('geolocation'),notifications:await q('notifications')};});
    console.log('Permissions:',JSON.stringify(perms));
    assert.equal(perms.clipboard,'granted');assert.notEqual(perms.camera,'denied');for(const k of ['microphone','geolocation','notifications'])assert.equal(perms[k],'denied',k);
    // After a restart (a reload goes through the saved project's clean-up) the field is still found and Watch tracks at once.
    await page.reload();await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');
    await page.click('[data-cal-top=fieldcam]');await go('field');await page.waitForSelector('[data-fc-checked]');
    await go('camera');assert.equal(await page.getAttribute('[data-fc-place=middle]','aria-pressed'),'true');
    {const back=await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));const s=p.setups.find(x=>x.id===p.setupId);return (s?.data||p).calibration?.fieldCamera||p.calibration?.fieldCamera;});
      assert.deepEqual([back.setup.printed,back.setup.fieldOk,back.setup.robotSet,back.tags.corners.how,back.tags.robot.id,back.tags.robot.dy,back.tags.robot.dx,back.make.robot],[true,true,true,'press',0,3,-2,0],'kept through the restart');}
    await go('robot');
    assert.deepEqual(await page.$$eval('[data-fc-r=dy],[data-fc-r=dx]',l=>l.map(i=>i.value)),['3','-2']);
    await page.click('[data-fc-extra=robot] summary');
    assert.deepEqual(await page.$$eval('[data-fc-r=yaw],[data-fc-r=height],[data-fc-r=sizeMm]',l=>l.map(i=>i.value)),['0','7.25','64']);
    // No, fix it after a restart, with no frames kept: a new find that asks for red's left at once.
    await go('field');await page.click('[data-fc=field-no]');await page.waitForSelector('[data-fc-red]',{timeout:30000});
    await page.click('[data-fc-red="3"]');await page.waitForSelector('[data-fc=field-yes]',{timeout:30000});assert.match(await page.textContent('[data-fc-where]'),/^Tag 3 is at red’s left/);
    assert.equal(await page.locator('[data-fc-checked]').count(),0,'the new corners must be checked');await page.click('[data-fc=field-yes]');
    await go('watch');await page.waitForFunction(()=>!!document.querySelector('[data-fc-stage]')?.dataset.pose,null,{timeout:20000});
    {const p=JSON.parse(await page.getAttribute('[data-fc-stage]','data-pose'));assert.ok(Math.hypot(p.x-p.truth.x,p.y-p.truth.y)<1,'tracks after a restart');}
    // Leaving Calibrate stops it: no more frames are read.
    await page.click('#export-tab');await page.waitForFunction(()=>state.page==='export');
    const before=await page.getAttribute('[data-fc-stage]','data-pose');await wait(800);assert.equal(await page.getAttribute('[data-fc-stage]','data-pose'),before,'nothing runs once Calibrate is left');
    // Export → Autonomous: the tick box is saved with the route.
    await page.click('#export-tab-auto');await page.click('#export-auto-tab-files');await page.click('#sim-export-ready > summary');await page.check('[data-at-fieldcam]');
    await page.waitForFunction(()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));return p.layouts.find(l=>l.id===p.active)?.fieldCamera===true;});
    await shoot('autonomous-tick');
    assert.deepEqual(errors,[]);console.log('Calibrate → Field camera: all passed');
  }finally{await app.close();fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1);});
