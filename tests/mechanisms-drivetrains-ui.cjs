'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// The imported CAD has three drive wheels and two odometry pods. Check how the
// four-wheel mecanum layout locates, selects and places those parts.
// Screenshots go to test-results/mechanisms-rebuild/.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/mechanisms-drivetrains-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/mechanisms-rebuild');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-drivetrains-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    const preview=(fn,arg)=>page.evaluate(fn,arg);
    // A part placed by a click flashes (the model's flash layer): right after the click it is lit in the accent, drawn through
    // the model; it fades out with opacities between, and is gone within 2.5 s of the click, the materials as they were. The
    // first run is in the light theme; again() starts placing the same part once more, for the dark theme and then for reduced
    // motion, where it goes in one step. Screenshots: <name>-flash-<theme> (right after the click) and <name>-faded-<theme>.
    const materials=()=>preview(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().materials());
    const flashNow=()=>preview(()=>{const g=document.querySelector('#mech-model-preview').deckPreview.glowing();return {...g.flash,accent:g.colors.accent};});
    const flashed=async({name,kit,again,leaves})=>{const before=await materials();
      for(const run of ['light','dark','still']){if(run!=='light'){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},run==='still'?'light':run);if(run==='still')await page.emulateMedia({reducedMotion:'reduce'});await again();}
        else await page.evaluate(()=>{document.documentElement.dataset.theme='light';});
        const t0=Date.now();await page.mouse.down();await page.mouse.up();const f=await flashNow();
        assert.ok(f.on&&f.marks>0,`${name} (${run}): the placed part flashes at once`);assert.equal(f.color,f.accent,`${name} (${run}): in the accent`);assert.equal(f.xray,true,`${name} (${run}): drawn through the model`);
        if(kit)assert.ok(f.kit>0,`${name} (${run}): the kit's part itself`);if(leaves)await leaves(f);
        if(run!=='still')await page.screenshot({path:path.join(out,`${name}-flash-${run}.png`)});
        await page.waitForFunction(()=>{const f=document.querySelector('#mech-model-preview').deckPreview.glowing().flash;return !f.on&&!f.running;},null,{timeout:2600});
        const took=Date.now()-t0,end=await flashNow();assert.ok(took<=2600,`${name} (${run}): gone within about 2.5 s (${took} ms)`);assert.equal(end.marks,0,`${name} (${run}): no glow is left`);
        if(run==='still')assert.deepEqual(end.log,[1,0],`${name}: under reduced motion it goes in one step`);
        else{const mid=end.log.filter(v=>v>0&&v<1);assert.ok(mid.length>=3,`${name} (${run}): it fades through opacities between (${end.log.join(' ')})`);assert.ok(end.log.every((v,i,a)=>!i||v<=a[i-1]),`${name} (${run}): only ever fainter`);
          await page.waitForTimeout(150);await page.screenshot({path:path.join(out,`${name}-faded-${run}.png`)});}
        assert.deepEqual(await materials(),before,`${name} (${run}): the model's own materials are untouched`);}
      await page.emulateMedia({reducedMotion:null});await page.evaluate(()=>{delete document.documentElement.dataset.theme;});await page.waitForTimeout(200);};
    const shoot=async name=>{for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await page.waitForTimeout(350);await page.screenshot({path:path.join(out,`${name}-${theme}.png`)});}await page.evaluate(()=>{delete document.documentElement.dataset.theme;});await page.waitForTimeout(200);};
    // The probe CAD, imported through Setup → Robot's Import CAD (its file picked for it).
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup-step-robot');await page.click('#rs-control-card [data-controller="ftc"]').catch(()=>{});await page.waitForTimeout(300);
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},path.join(__dirname,'fixtures/probe_swerve.urdf'));
    await page.click('#sim-model-open');
    await page.waitForSelector('#sim-major-confirm[open],#sim-start-confirm[open]');
    if(await page.locator('#sim-major-confirm').isVisible())await page.click('#sim-major-this');
    await page.click('#sim-start-yes');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).model?.name==='probe_swerve.urdf',null,{timeout:60000});await page.waitForTimeout(2000);
    if((await project()).controller!=='ftc'){await page.click('#sim-setup-step-robot');await page.click('#rs-control-card [data-controller="ftc"]');await page.waitForTimeout(300);}
    await page.click('#sim-setup-step-mechanisms');await page.waitForTimeout(800);await page.click('[data-garage="chassis"]');
    const items=()=>page.evaluate(()=>[...document.querySelectorAll('#mech-rail [data-garage^="chassis:"]')].map(b=>b.dataset.garage).filter(k=>!/^chassis:(controller|pinpoint|pod:|otos|expansion|servoHub|spm)/.test(k)).map(k=>[k.slice(8),document.querySelector(`#mech-rail [data-garage="${k}"] b`).textContent]));
    const findAll=async()=>{await page.click('[data-garage="chassis"]');await page.click('#mech-wheels-find [data-wheels-find]');await page.waitForFunction(()=>/^(Found \d+ wheels?|No drive wheels)/.test(document.querySelector('#mech-wheels-find [data-wheels-said]')?.textContent||''));return page.textContent('#mech-wheels-find [data-wheels-said]');};
    assert.deepEqual(await page.locator('#sim-drive-family option').allTextContents(),['Mecanum']);
    assert.ok(await page.locator('#sim-drive-family').isDisabled());
    assert.ok(await page.locator('#sim-drive-count-box').isHidden());
    assert.ok(await page.locator('#sim-drive-steer-box').isHidden());
    assert.deepEqual((await items()).map(x=>x[1]),['Front left wheel','Front right wheel','Back left wheel','Back right wheel']);assert.match(await findAll(),/^Found \d+ wheels? for \d of the 4 places/);
    await page.click('[data-garage="chassis:backLeft"]');await page.waitForTimeout(400);
    {const lit=await preview(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().flash.groups.map(x=>x.length));assert.deepEqual(lit,[1],'the selected back left wheel lights its wheel alone, not the housing or servo');}
    await shoot('mecanum-back-left-wheel');
    // Click it on the model, from below (the plate covers the wheels from above): the wheel alone lights, and its tread's centre is stored.
    await page.click('#mech-drive-ports [data-wheel-place="backLeft"]');await page.waitForTimeout(400);await preview(()=>document.querySelector('#mech-model-preview').deckPreview.look('bottom'));await page.waitForTimeout(600);
    {const at=(await project()).robot.wheelPos.backLeft,pt=await preview(([x,y])=>document.querySelector('#mech-model-preview').deckPreview.screenAt([x,y,0]),[at.x,at.y]);let lit=[];
      for(const [dx,dy] of [[0,0],[0,3],[0,-3],[3,0],[-3,0]]){await page.mouse.move(pt.x+dx,pt.y+dy);await page.waitForTimeout(300);lit=await preview(()=>document.querySelector('#mech-model-preview').deckPreview.hoverMark.lit||[]);if(lit.length&&/click to take/.test(await page.textContent('#mech-model-help')))break;}
      assert.equal(lit.length,1,`the pointer on the module lights its wheel alone: ${lit}`);
      const want=await preview(l=>{const p=document.querySelector('#mech-model-preview').deckPreview;return window.DeckCadLocate.wheel(p.partPoints(l));},lit);
      await shoot('mecanum-module-wheel-lit');
      // The click flashes the module's wheel alone in the accent, and it fades back (in both themes, and at once under reduced motion).
      await flashed({name:'mecanum-module-wheel',again:async()=>{await page.click('#mech-drive-ports [data-wheel-place="backLeft"]');await page.waitForTimeout(600);await page.mouse.move(pt.x+1,pt.y+1);await page.waitForTimeout(150);await page.mouse.move(pt.x,pt.y);await page.waitForTimeout(400);},
        leaves:async f=>{assert.deepEqual(f.groups.map(g=>[...g].sort((x,y)=>x-y)),[[...lit].sort((x,y)=>x-y)],'the flash is on the wheel alone, the part the pointer lit');}});
      await page.waitForTimeout(300);const got=(await project()).robot.wheelPos.backLeft;
      assert.ok(Math.hypot(got.x-want.x,got.y-want.y)<.05,`the wheel’s tread centre is stored: ${[got.x,got.y]} / ${[want.x,want.y]}`);}
    await page.keyboard.press('Escape');await preview(()=>document.querySelector('#mech-model-preview').deckPreview.look());
    await page.evaluate(()=>{const s=document.querySelector('#sim-localization');s.value='fused';s.dispatchEvent(new Event('change'));});await page.waitForTimeout(500);
    await page.click('[data-garage="chassis:pinpoint:x"]');await page.waitForFunction(()=>!document.querySelector('#mech-model-preview').deckPreview.turned());await page.waitForTimeout(400);
    {const cam=await preview(()=>document.querySelector('#mech-model-preview').deckPreview.camera());assert.ok(cam[2]<0,'seen from below');
      const g=await preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,robot=JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot,hl=robot.length/2,hw=robot.width/2,c=[[hl,hw],[hl,-hw],[-hl,hw],[-hl,-hw]].map(([x,y])=>p.screenAt([x,y,0])),o={l:Math.min(...c.map(q=>q.x)),r:Math.max(...c.map(q=>q.x)),t:Math.min(...c.map(q=>q.y)),b:Math.max(...c.map(q=>q.y))},inside=r=>r.left<o.r-1&&o.l+1<r.right&&r.top<o.b-1&&o.t+1<r.bottom;
        return {ring:!!document.querySelector('.sim-pod-arrows [data-ring]'),axes:[...document.querySelectorAll('.sim-pod-arrows [data-axis]')].map(a=>inside(a.getBoundingClientRect())),signs:[...document.querySelectorAll('.sim-pod-label')].filter(l=>/^[+−][XY]$/.test(l.textContent)).map(l=>inside(l.getBoundingClientRect()))};});
      assert.equal(g.ring,true);assert.deepEqual(g.axes,[false,false],'no axis on the robot');assert.deepEqual(g.signs,[false,false,false,false],'the marks off the robot');}
    await shoot('mecanum-pods-below');
    // A pod clicked flashes too, in the view from below, and fades back to its own colours; the axes stay as they were.
    {await page.click('#mech-drive-ports [data-wheel-place="pinpoint:x"]');await page.waitForTimeout(500);const c=await page.locator('#mech-model-preview canvas').boundingBox();let spot=null;
      const near=await preview(()=>{const r=JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot,p=document.querySelector('#mech-model-preview').deckPreview,o=r.odometry?.pinpoint||{};return p.screenAt([0,3.15,.7]);});
      const tries=[[near.x,near.y]];for(let i=0;i<14;i++)for(let k=0;k<10;k++)tries.push([c.x+c.width*(.2+i*.045),c.y+c.height*(.15+k*.075)]);
      for(const [x,y] of tries){await page.mouse.move(x,y);await page.waitForTimeout(120);if(/click to take “odometry_pod_parallel”/.test(await page.textContent('#mech-model-help'))){spot=[x,y];break;}}
      assert.ok(spot,'the pointer finds the parallel pod from below');
      await flashed({name:'pod',again:async()=>{await page.click('[data-garage="chassis:pinpoint:x"]');await page.waitForTimeout(600);await page.click('#mech-drive-ports [data-wheel-place="pinpoint:x"]');await page.waitForTimeout(600);await page.mouse.move(spot[0]+1,spot[1]);await page.waitForTimeout(150);await page.mouse.move(spot[0],spot[1]);await page.waitForTimeout(400);},
        leaves:async f=>{assert.equal(f.groups.length,1,'one pod flashes');}});
      await page.keyboard.press('Escape');await page.waitForTimeout(300);}
    // On a team's CAD a part another item has is refused whatever its kind: a drive module's wheel offered as a pod is the
    // Back left wheel's, said on hover and on the click. Where the CAD has no pod part, a click places the pod at that point.
    {await page.click('[data-garage="chassis:pinpoint:x"]');await page.waitForFunction(()=>!document.querySelector('#mech-model-preview').deckPreview.turned());await page.click('#mech-drive-ports [data-wheel-place="pinpoint:x"]');await page.waitForTimeout(600);
      const before=(await project()).robot.odometry.pinpoint,wheel=(await project()).robot.wheelPos.backLeft,fp=await preview(([x,y])=>document.querySelector('#mech-model-preview').deckPreview.screenAt([x,y,0]),[wheel.x,wheel.y]);let said='';
      for(const [dx,dy] of [[0,0],[0,3],[0,-3],[3,0],[-3,0],[0,6],[0,-6]]){await page.mouse.move(fp.x+dx,fp.y+dy);await page.waitForTimeout(250);said=await page.textContent('#mech-model-help');if(/^That is the/.test(said))break;}
      assert.equal(said,'That is the Back left wheel’s part.','a drive module’s wheel is said to be its, while placing a pod');
      await page.mouse.down();await page.mouse.up();await page.waitForTimeout(400);
      assert.equal(await page.textContent('[data-item-said="pinpoint:x"]'),'That is the Back left wheel. Click the parallel wheel, or open Back left wheel to move it.','and refused on the click');
      assert.deepEqual((await project()).robot.odometry.pinpoint,before,'the pod did not move');
      const pt=await preview(()=>document.querySelector('#mech-model-preview').deckPreview.screenAt([2,-3,3.5]));await page.mouse.move(pt.x,pt.y);await page.waitForTimeout(300);
      assert.match(await page.textContent('#mech-model-help'),/^Parallel wheel: your CAD has no odometry pod here\. Click to place it at this point, /);
      await page.mouse.down();await page.mouse.up();await page.waitForTimeout(500);
      assert.equal(await page.textContent('[data-item-said="pinpoint:x"]'),'Your CAD has no odometry pod here, so Torque placed it where you clicked. Now click the perpendicular wheel.');
      const o=(await project()).robot.odometry.pinpoint;assert.ok(Math.hypot(o.xForward-2,o.xOffset+3)<.6,`stored where clicked: ${o.xForward}, ${o.xOffset}`);
      await page.keyboard.press('Escape');await page.waitForTimeout(300);}
    // A press elsewhere puts a flash out at once.
    {await page.click('[data-garage="chassis:backLeft"]');await page.waitForTimeout(400);await page.click('#mech-drive-ports [data-wheel-place="backLeft"]');await page.waitForTimeout(600);await page.waitForFunction(()=>!document.querySelector('#mech-model-preview').deckPreview.turned());await preview(()=>document.querySelector('#mech-model-preview').deckPreview.look('bottom'));await page.waitForTimeout(500);
      const at=(await project()).robot.wheelPos.backLeft,pt=await preview(([x,y])=>document.querySelector('#mech-model-preview').deckPreview.screenAt([x,y,0]),[at.x,at.y]);await page.mouse.move(pt.x,pt.y);await page.waitForTimeout(400);
      await page.mouse.down();await page.mouse.up();assert.equal((await flashNow()).on,true,'the module flashes');await page.mouse.click(300,775);
      const f=await flashNow();assert.ok(!f.on&&!f.running&&f.marks===0,'a press elsewhere puts the flash out at once, with nothing left');}
    assert.deepEqual(errors,[]);console.log('mechanisms drivetrains UI: ok');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
