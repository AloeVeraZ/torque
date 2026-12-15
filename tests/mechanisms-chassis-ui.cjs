'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Mechanisms → Chassis, rebuilt as the user asked (2026-11-27), on the Starter Mecanum demo in the real app:
//  A. Chassis itself: under Wheel RPM, a real button, Find all the wheels in the CAD, and one sentence on how Torque names
//     the wheels from behind the robot. It finds every wheel.
//  B. Nothing on the chassis stays lit while its item is open: a wheel's item, with Click it on the model pressed, lights
//     nothing until the pointer is over the wheel, which lights up in the ink (white), not the accent.
//  C. The Control Hub's item: Click it on the model first, then Find the Control Hub in the CAD, then one sentence, then
//     Forward, Left and Height above the floor, then its facings. Find, and a click on the hub, both put it where the kit has it.
//  D. The Pinpoint is an item with its parallel wheel (X pod) and perpendicular wheel (Y pod) under it, fixed. Opening one
//     turns the model to look from below, front at the top, labels the centre of rotation, X and Y and each wheel with its
//     numbers, and lights the open wheel in the CAD; a pod clicked that rolls the other way is not placed, and Place it as
//     the … places it on its own item. Pods show forward and left only, and the item fits without scrolling.
//  Screenshots of the whole window, in both themes and OpenDyslexic, go to test-results/mechanisms-rebuild/.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/mechanisms-chassis-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/mechanisms-rebuild');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-mech-chassis-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    const preview=fn=>page.evaluate(fn);
    const lit=()=>preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,parts=p.kitParts(),g=p.glowing(),name=u=>{const x=parts.find(q=>q.uuid===u);return x&&(x.key||x.kind);};return {seen:g.flash.kitIds.map(name),hover:g.hover.map(name),leaves:g.flash.groups.length,colors:{...g.colors,seen:g.flash.color},xray:g.flash.xray,steady:g.seen.length+g.leaves.length};});
    // Every mesh's own material (colour, glow, opacity, depth test): a highlight adds marks of its own and never changes these,
    // which the model's other views (Simulate, the CAD tab, Run & review) share.
    const materials=()=>preview(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().materials());
    // An open How to tell which wheel is which is brought to the top of its pane first, so the picture shows the whole diagram.
    const toWalkthrough=()=>page.evaluate(()=>{const d=[...document.querySelectorAll('#setup-view details[data-pod-help][open]')].find(x=>x.getClientRects().length);if(!d)return;
      for(let e=d.parentElement;e;e=e.parentElement){const o=getComputedStyle(e).overflowY;if(/(auto|scroll)/.test(o)&&e.scrollHeight>e.clientHeight){e.scrollTop+=d.querySelector('summary').getBoundingClientRect().top-e.getBoundingClientRect().top-8;return;}}});
    const view=()=>preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview;return {cam:p.camera(),turning:p.turned()};});
    const settled=()=>page.waitForFunction(()=>!document.querySelector('#mech-model-preview').deckPreview.turned());
    // The view from below, measured: where the front, back, left and right fall, every label (none on another, all inside the
    // view), the red outline's rectangle on the screen, the axes and their marks (all outside it) and the ring.
    const geometry=()=>preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,v=document.querySelector('#mech-model-preview .sim-pod-view').getBoundingClientRect(),c=s=>p.screenAt(s),L=[...document.querySelectorAll('.sim-pod-label')].map(l=>({name:l.dataset.podLabel,text:l.textContent,cls:l.className,r:l.getBoundingClientRect().toJSON()}));
      const over=[];L.forEach((a,i)=>L.forEach((b,j)=>{if(j>i&&a.r.left<b.r.right&&b.r.left<a.r.right&&a.r.top<b.r.bottom&&b.r.top<a.r.bottom)over.push(`${a.text} / ${b.text}`);}));
      const robot=JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot,hl=robot.length/2,hw=robot.width/2,corners=[[hl,hw],[hl,-hw],[-hl,hw],[-hl,-hw]].map(([x,y])=>c([x,y,0])),o={left:Math.min(...corners.map(q=>q.x)),right:Math.max(...corners.map(q=>q.x)),top:Math.min(...corners.map(q=>q.y)),bottom:Math.max(...corners.map(q=>q.y))};
      const inside=r=>r.left<o.right-1&&o.left+1<r.right&&r.top<o.bottom-1&&o.top+1<r.bottom,axes=[...document.querySelectorAll('.sim-pod-arrows [data-axis]')].map(a=>a.getBoundingClientRect());
      return {front:c([5,0,0]),back:c([-5,0,0]),left:c([0,5,0]),right:c([0,-5,0]),labels:L,over,outside:L.filter(l=>l.r.left<v.left||l.r.right>v.right||l.r.top<v.top||l.r.bottom>v.bottom).map(l=>l.text),
        axesOnRobot:axes.filter(inside).length,axes:axes.length,signsOnRobot:L.filter(l=>/^[+−][XY]$/.test(l.text)&&inside(l.r)).map(l=>l.text),ring:document.querySelector('.sim-pod-arrows [data-ring]')?.getBoundingClientRect().toJSON()||null};});
    // The axes and their marks are off the robot, and the centre of rotation is a ring.
    const offRobot=async(what)=>{const g=await geometry();assert.equal(g.axes,2,`${what}: two axes`);assert.equal(g.axesOnRobot,0,`${what}: no axis line crosses the robot`);assert.deepEqual(g.signsOnRobot,[],`${what}: +X, −X, +Y and −Y outside the outline`);
      for(const t of ['+X','−X','+Y','−Y'])assert.ok(g.labels.some(l=>l.text===t),`${what}: ${t}`);assert.ok(g.ring,`${what}: the centre of rotation is a ring`);assert.deepEqual(g.over,[],`${what}: no label on another`);assert.deepEqual(g.outside,[],`${what}: every label inside the view`);return g;};
    // A part placed by a click flashes (the model's flash layer): right after the click it is lit in the accent, drawn through
    // the model; it fades out with opacities between, and is gone within 2.5 s of the click, the materials as they were. The
    // first run is in the light theme; again() starts placing the same part once more, for the dark theme and then for reduced
    // motion, where it goes in one step. Screenshots: <name>-flash-<theme> (right after the click) and <name>-faded-<theme>.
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
    const shoot=async name=>{await page.waitForTimeout(400);for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await page.waitForTimeout(350);await toWalkthrough();await page.waitForTimeout(150);await page.screenshot({path:path.join(out,`${name}-${theme}.png`)});}await page.evaluate(()=>{delete document.documentElement.dataset.theme;});await page.waitForTimeout(200);};
    // B on a team's own CAD (the Test setup is one): what the pointer is over while placing a wheel is washed in the lighter of
    // the ink and the colour on it, with a rim of the darker, in both themes, as on the kit, and never in the accent.
    await page.evaluate(()=>window.deck.page('simulation'));await page.waitForFunction(()=>state.page==='simulation');
    await page.waitForFunction(()=>/Deck test robot: [0-9.]+ × /.test(document.querySelector('#sim-mesh-size').textContent),null,{timeout:90000});
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup-step-robot');await page.click('#rs-control-card [data-controller="ftc"]');await page.waitForTimeout(250);await page.click('#sim-setup-step-mechanisms');
    await page.click('[data-garage="chassis:frontLeft"]');await page.click('#mech-drive-ports [data-wheel-place="frontLeft"]');await page.waitForTimeout(800);
    {const c=await page.locator('#mech-model-preview canvas').boundingBox();let over=false;
      // The pointer on a wheel lights that wheel and only the wheel: the Test robot's wheels are assemblies ("Mecanum wheel FL"
      // and so on) of a hub, rollers, a hex bore and a spacer on the axle; the bore and the spacer are hardware, not the wheel.
      const lit=()=>page.evaluate(()=>document.querySelector('#mech-model-preview').deckPreview.hoverMark.lit||[]);
      for(let i=0;i<120&&!over;i++){await page.mouse.move(c.x+c.width*(.15+(i%12)*.06),c.y+c.height*(.3+Math.floor(i/12)*.06));await page.waitForTimeout(100);over=/click to take “Mecanum wheel (FL|FR|BL|BR)”/.test(await page.textContent('#mech-model-help'));}
      assert.ok(over,'the pointer finds a wheel of the Test robot');{const names=await page.evaluate(l=>{const p=document.querySelector('#mech-model-preview').deckPreview;let tree=null;p.body().traverse(o=>{if(!tree&&o.geometry?.userData?.parts)tree=o.geometry.userData.parts;});const idx=window.DeckKinematics.partIndex(tree);return l.map(k=>String(idx.nodes[tree.leaf[k]].name)).sort();},await lit());
        assert.deepEqual(names,['Roller','Wheel hub'],'only the wheel lights: its rollers and hub, not the hex bore or the spacer on its axle');}
      for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await page.waitForTimeout(400);
        const h=await page.evaluate(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,g=p.glowing().colors,tone=v=>{const [r,gg,b]=[16,8,0].map(k=>((v>>k)&255)/255);return .2126*r+.7152*gg+.0722*b;};return {fill:p.hoverMark.colors?.fill,rim:p.hoverMark.colors?.rim,light:[g.ink,g.onInk].sort((a,b)=>tone(b)-tone(a))[0],dark:[g.ink,g.onInk].sort((a,b)=>tone(a)-tone(b))[0],accent:g.accent};});
        assert.equal(h.fill,h.light,`${theme}: washed in the light one`);assert.equal(h.rim,h.dark,`${theme}: with a rim of the dark one`);assert.notEqual(h.fill,h.accent);
        await page.screenshot({path:path.join(out,`team-cad-hover-${theme}.png`)});}
      await page.evaluate(()=>{delete document.documentElement.dataset.theme;});
      // A click takes the whole wheel's centre, not the roller's.
      await page.mouse.down();await page.mouse.up();await page.waitForFunction(()=>!!JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wheelPos?.frontLeft);
      {const w=(await project()).robot.wheelPos.frontLeft;assert.ok(Math.abs(Math.abs(w.x)-5.6)<.4&&Math.abs(Math.abs(w.y)-7.74)<.6,`the wheel's centre: ${JSON.stringify(w)}`);}
      await page.keyboard.press('Escape');}
    // D on a team's own CAD (the Test setup): its Pinpoint's wheels, seen from below with the axes off the robot. Find on the
    // parallel wheel finds both, each by which way its wheel rolls, and a click on one stores its wheel's centre.
    await page.evaluate(()=>{const s=document.querySelector('#sim-localization');s.value='fused';s.dispatchEvent(new Event('change'));});await page.waitForTimeout(500);
    await page.click('[data-garage="chassis:pinpoint:x"]');await settled();await page.waitForTimeout(400);assert.ok((await view()).cam[2]<0,'the Test setup is seen from below too');
    await page.click('#mech-drive-ports [data-sensors-find="pinpoint:x"]');await page.waitForFunction(()=>/^Found the parallel wheel and the perpendicular wheel in your CAD, each by which way its wheel rolls\./.test(document.querySelector('[data-item-said="pinpoint:x"]')?.textContent||''));
    await page.waitForTimeout(400);await offRobot('Test setup');
    // Pressing Find in the pane put the selection out; selecting the card again lights its wheel.
    assert.deepEqual(await preview(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().flash.groups.map(x=>x.length)),[],'a press in the pane leaves the model plain');
    await page.click('[data-garage="chassis:pinpoint:x"]');await page.waitForTimeout(300);
    {const lit=await preview(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().flash.groups.map(x=>x.length));assert.ok(lit.length===1&&lit[0]>0,'the parallel wheel lights up in the team’s CAD');}
    await shoot('parallel-wheel-test-setup');
    // Click it on the model, on the parallel wheel from below: it stores the wheel's centre, as DeckCadLocate.pod reads it.
    {const o=await page.evaluate(()=>window.DeckSimConfig.odometryOf(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot).pinpoint),pt=await page.evaluate(([x,y])=>document.querySelector('#mech-model-preview').deckPreview.screenAt([x,y,.2]),[o.xForward,o.xOffset]);
      // The Test robot's grid plate hangs below its pods: hide it as a team would (click it, press V), then click the pod.
      await page.click('#mech-drive-ports [data-wheel-place="pinpoint:x"]');await page.waitForTimeout(500);let leaves=[];
      for(let n=0;n<6;n++){await page.mouse.move(pt.x+(n%2),pt.y);await page.waitForTimeout(250);leaves=await preview(()=>document.querySelector('#mech-model-preview').deckPreview.hoverMark.lit||[]);const t=await page.textContent('#mech-model-help');
        if(/click to take “Omni wheel/.test(t))break;await page.evaluate(l=>document.querySelector('#mech-model-preview').deckPreview.hide(l),leaves);await page.waitForTimeout(250);}
      assert.ok(leaves.length,'the pointer finds the pod from below');const want=await page.evaluate(l=>{const p=document.querySelector('#mech-model-preview').deckPreview;return window.DeckCadLocate.pod(p.partPoints(l));},leaves);
      await page.mouse.down();await page.mouse.up();await page.waitForTimeout(500);const r=await page.evaluate(()=>window.DeckSimConfig.odometryOf(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot).pinpoint);
      assert.ok(Math.hypot(r.xForward-want.x,r.xOffset-want.y)<.05,`the wheel’s centre is stored: ${[r.xForward,r.xOffset]} / ${[want.x,want.y]}`);}
    await page.click('#sim-setup');await page.locator('.sim-setup-option[data-setup-id="preset:startermecanum"]').click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId==='preset:startermecanum');await page.waitForTimeout(1500);
    await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis"]');
    await page.waitForFunction(()=>document.querySelector('#mech-model-preview')?.deckPreview?.kitParts().length>0,null,{timeout:60000});await page.waitForTimeout(1000);
    // A. Chassis: the button under Wheel RPM, a real one, and the naming sentence under it.
    const find='#mech-wheels-find [data-wheels-find]';await page.waitForSelector(find);
    assert.equal((await page.textContent(find)).trim(),'Find all the wheels in the CAD');
    assert.ok(await page.$eval(find,b=>b.matches('.secondary,.primary')&&!b.matches('.text-button')),'a proper button, not an underlined one');
    assert.ok(await page.evaluate(()=>!!(document.querySelector('#sim-rpm').compareDocumentPosition(document.querySelector('#mech-wheels-find'))&Node.DOCUMENT_POSITION_FOLLOWING)),'it comes after Wheel RPM');
    assert.equal(await page.textContent('#mech-wheels-find [data-wheels-naming]'),'Torque names the wheels as you see them standing behind the robot. The back left wheel is the nearest one on your left, and the front left wheel is the farthest one on your left.');
    assert.ok(await page.isVisible(find),'it shows on Chassis');
    assert.equal(await page.locator('#setup-view :is(.text-button)').filter({hasText:/Find every wheel/}).count(),0,'the old underlined Find every wheel is gone');
    await page.click(find);await page.waitForFunction(()=>/^Found \d+ wheels? for/.test(document.querySelector('#mech-wheels-find [data-wheels-said]')?.textContent||''));
    assert.match(await page.textContent('#mech-wheels-find [data-wheels-said]'),/^Found 4 wheels for 4 of the 4 places\.$/);
    const clashes=()=>page.evaluate(()=>window.DeckWiring.clashes(JSON.parse(localStorage.getItem('deck-simulation-project-v2'))).map(c=>`${c.a.title} / ${c.b.title}`));
    assert.deepEqual(await clashes(),[],'Find all the wheels gives each wheel its own');
    // Where the wheels' centre is, is information: a centre off the CAD's middle is no warning. Only wheels out of the
    // drivetrain's shape are (here, the front left wheel moved 2 in back of the front right one), and Chassis turns amber.
    {const chassisState=()=>page.evaluate(()=>document.querySelector('#mech-rail [data-garage="chassis"]').dataset.state||'');
      assert.equal(await page.locator('#mech-wheels-find [data-wheel-centre].bad').count(),0,'the centre note is plain');assert.equal(await page.locator('#mech-wheels-find [data-wheel-shape]').count(),0);assert.notEqual(await chassisState(),'warn','Chassis is not amber');
      const fl0=(await project()).robot.wheelPos.frontLeft;await page.click('[data-garage="chassis:frontLeft"]');const sel='#mech-drive-ports [data-wheel-pos="frontLeft"][data-wheel-axis="x"]';await page.fill(sel,String(+(fl0.x-2).toFixed(2)));await page.press(sel,'Tab');await page.waitForTimeout(300);
      await page.click('[data-garage="chassis"]');await page.waitForTimeout(300);assert.match(await page.textContent('#mech-wheels-find [data-wheel-shape]'),/^The front left wheel and the front right wheel are [12]\.\d\d in out of line, so one of them may be on the wrong part\./);
      assert.equal(await chassisState(),'warn','out of shape, Chassis is amber');
      await page.click(find);await page.waitForFunction(()=>!document.querySelector('#mech-wheels-find [data-wheel-shape]'));assert.notEqual(await chassisState(),'warn');}
    {const w=(await project()).robot.wheelPos;assert.ok(w.frontLeft.x>0&&w.frontLeft.y>0&&w.backLeft.x<0&&w.backLeft.y>0,`front left is ahead and left, back left behind and left: ${JSON.stringify(w)}`);}
    const materialsBefore=await materials();
    // A card is selected by clicking it: outlined in the text colour, its parts lit. Find was a press in the pane, so Chassis
    // is open but not selected, and the model is plain.
    const card=k=>page.evaluate(k=>{const b=document.querySelector(`#mech-rail [data-garage="${k}"]`),c=getComputedStyle(b);return {open:b.getAttribute('aria-pressed'),selected:b.hasAttribute('data-selected'),outline:c.outlineStyle==='solid'?c.outlineColor:null,text:getComputedStyle(document.body).color};},k);
    {const c=await card('chassis');assert.deepEqual([c.open,c.selected,c.outline],['true',false,null],'open, not selected, after a press in the pane');assert.deepEqual((await lit()).seen,[],'and the model plain');}
    await shoot('chassis-deselected');
    await page.click('[data-garage="chassis"]');await page.waitForTimeout(300);
    {const c=await card('chassis');assert.equal(c.selected,true,'clicked, it is selected');assert.equal(c.outline,c.text,'outlined in the text colour');}
    // Chassis lights every placed part, in the accent, seen through the rest of the model: the four wheels, the hub, the Pinpoint and its pods.
    {const l=await lit();assert.deepEqual([...l.seen].sort(),['hub','pinpoint','podX','podY','wheel','wheel','wheel','wheel'],`Chassis lights all its placed parts: ${l.seen}`);assert.equal(l.colors.seen,l.colors.accent,'in the accent');assert.equal(l.xray,true,'drawn without depth testing, so it shows through');}
    await shoot('chassis-selected');
    // A card's click flashes its parts and they fade back by themselves; nothing stays lit while it is selected, and clicking it
    // again shows them again. The card keeps its outline.
    {await page.click('[data-garage="chassis:frontLeft"]');const t0=Date.now(),a=await lit();assert.equal(a.seen.length,1,`Front left wheel flashes its wheel: ${a.seen}`);assert.equal(a.colors.seen,a.colors.accent);
      await page.screenshot({path:path.join(out,'front-left-card-flash-light.png')});
      await page.waitForFunction(()=>{const f=document.querySelector('#mech-model-preview').deckPreview.glowing().flash;return !f.on&&!f.running;},null,{timeout:2600});
      const end=await flashNow();assert.ok(Date.now()-t0<=2600);assert.ok(end.log.filter(v=>v>0&&v<1).length>=3,'it fades');const l=await lit();assert.deepEqual([l.seen,l.steady],[[],0],'and then nothing is lit');
      assert.equal((await card('chassis:frontLeft')).selected,true,'the card stays outlined');await page.screenshot({path:path.join(out,'front-left-card-faded-light.png')});
      await page.click('[data-garage="chassis:frontLeft"]');const b=await lit();assert.equal(b.seen.length,1,'clicked again, it flashes again');assert.equal((await flashNow()).on,true);
      await page.emulateMedia({reducedMotion:'reduce'});await page.click('[data-garage="chassis:frontLeft"]');assert.equal((await flashNow()).on,true);
      await page.waitForFunction(()=>!document.querySelector('#mech-model-preview').deckPreview.glowing().flash.on,null,{timeout:2600});assert.deepEqual((await flashNow()).log,[1,0],'under reduced motion it goes in one step');await page.emulateMedia({reducedMotion:null});
      await page.click('[data-garage="chassis"]');}
    // A press anywhere else puts the selection and the accent out; Chassis stays open. Escape does the same.
    await page.mouse.click(300,775);await page.waitForTimeout(300);
    {const c=await card('chassis');assert.deepEqual([c.open,c.selected,c.outline],['true',false,null]);assert.deepEqual((await lit()).seen,[],'the model is plain again');assert.equal(await page.locator('#mech-wheels-find').isVisible(),true,'and Chassis’s pane stays');}
    {const v=await preview(()=>document.querySelector('#mech-model-preview .model-canvas').getBoundingClientRect().toJSON());await page.click('[data-garage="chassis"]');await page.waitForTimeout(200);await page.mouse.click(v.left+12,v.bottom-12);await page.waitForTimeout(300);assert.deepEqual((await lit()).seen,[],'a press on the model’s empty space too');assert.equal((await card('chassis')).selected,false);}
    await page.click('[data-garage="chassis"]');await page.waitForTimeout(200);assert.equal((await lit()).seen.length,8);await page.keyboard.press('Escape');await page.waitForTimeout(300);assert.deepEqual((await lit()).seen,[],'Escape');assert.equal((await card('chassis')).selected,false);
    // A sub-item the same: selected lights its part, a press elsewhere puts it out.
    await page.click('[data-garage="chassis:controller"]');await page.waitForTimeout(300);assert.deepEqual((await lit()).seen,['hub']);assert.equal((await card('chassis:controller')).selected,true);
    await page.mouse.click(300,775);await page.waitForTimeout(300);assert.deepEqual((await lit()).seen,[]);assert.equal((await card('chassis:controller')).open,'true');
    // The cards line up with + Add mechanism and Configure from CAD: the same left and right edges.
    const edges=()=>page.evaluate(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),c=r('#mech-rail [data-garage="chassis"]').toJSON(),f=document.querySelector('#mech-rail [data-garage="chassis"]').closest('.sim-tile-fam')?.getBoundingClientRect().toJSON()||c,b=[...document.querySelectorAll('[data-setup-page=mechanisms] .sim-mech-toolbar button')].map(x=>x.getBoundingClientRect().toJSON());return {card:[c.left,f.right],buttons:b.map(x=>[x.left,x.right])};});
    {const e=await edges();for(const b of e.buttons){assert.ok(Math.abs(b[0]-e.card[0])<=1&&Math.abs(b[1]-e.card[1])<=1,`card ${e.card} and button ${b} share their edges`);}}
    await page.click('[data-garage="chassis"]');await page.waitForTimeout(300);
    // B. A wheel's item lights that wheel; Click it on the model puts it out, so only the white hover shows; placing it lights it again.
    await page.click('[data-garage="chassis:backRight"]');await page.waitForTimeout(800);
    const backRight=()=>preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,w=p.kitParts().filter(x=>x.kind==='wheel').sort((a,b)=>(a.lo[0]+a.hi[0])+(a.lo[1]+a.hi[1])-(b.lo[0]+b.hi[0])-(b.lo[1]+b.hi[1]))[0];return w.uuid;});
    {const l=await lit(),g=await preview(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().flash.kitIds);assert.deepEqual(l.seen,['wheel'],'the back right wheel lights up');assert.deepEqual(g,[await backRight()],'that wheel, the back right one');assert.equal(l.xray,true);}
    await shoot('back-right-wheel');
    assert.equal(await page.locator('#mech-drive-ports [data-module="backRight"] .sim-item-actions button').first().getAttribute('data-wheel-place'),'backRight','Click it on the model is at the top of the wheel');
    await page.click('#mech-drive-ports [data-wheel-place="backRight"]');await page.waitForTimeout(300);
    {const l=await lit();assert.deepEqual(l.seen,[],'pressing Click it on the model puts the accent out');}
    await page.evaluate(()=>new Promise(done=>{const p=document.querySelector('#mech-model-preview').deckPreview,u=p.update;let last=performance.now();p.update=function(...a){last=performance.now();return u.apply(this,a);};
      const end=performance.now()+20000,look=()=>{if(performance.now()-last>1000||performance.now()>end){p.update=u;done();}else setTimeout(look,100);};look();}));
    const at=await preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,w=p.kitParts().filter(x=>x.kind==='wheel').sort((a,b)=>(a.lo[0]+a.hi[0])+(a.lo[1]+a.hi[1])-(b.lo[0]+b.hi[0])-(b.lo[1]+b.hi[1]))[0],c=[0,1,2].map(i=>(w.lo[i]+w.hi[i])/2);return p.screenAt([c[0],w.lo[1],c[2]]);});
    await page.mouse.move(at.x,at.y);await page.waitForTimeout(400);
    {const l=await lit();assert.deepEqual(l.hover,['wheel'],'the wheel under the pointer lights up');assert.deepEqual(l.seen,[],'and only the hover');const got=[l.colors.hover.dark,l.colors.hover.light].sort((a,b)=>a-b);assert.deepEqual(got,[l.colors.ink,l.colors.onInk].sort((a,b)=>a-b),'in the ink');assert.ok(!got.includes(l.colors.accent),'never the accent');}
    await shoot('back-right-wheel-clicking');
    // B1. The click places the wheel and it flashes in the see-through accent at once, then fades back to its own colours within
    // about two seconds, the model's materials untouched; in the dark theme too, and under reduced motion with no fade at all.
    await flashed({name:'back-right-wheel',kit:true,again:async()=>{await page.click('#mech-drive-ports [data-wheel-place="backRight"]');await page.waitForTimeout(600);await page.mouse.move(at.x,at.y);await page.waitForTimeout(400);}});
    // Pressing Click it on the model put the selection out; selecting the card again lights the wheel at its new place.
    await page.waitForFunction(()=>!document.querySelector('#mech-model-preview').deckPreview.glowing().flash.on,null,{timeout:2600});assert.deepEqual((await lit()).seen,[],'placed, it flashed and the model is plain again');await page.mouse.move(5,5);await page.click('[data-garage="chassis:backRight"]');await page.waitForTimeout(300);
    {const l=await lit();assert.deepEqual(l.seen,['wheel'],'selected again, the wheel lights up');assert.deepEqual(await preview(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().flash.kitIds),[await backRight()],'at its new place');}
    await page.mouse.move(5,5);await page.keyboard.press('Escape');await page.waitForTimeout(300);
    // B2. One part, one item. On Front left wheel, the front right wheel is refused, before and on the click, and clicking stays on.
    await page.click('[data-garage="chassis:frontLeft"]');await page.waitForTimeout(400);const fl='#mech-drive-ports [data-module="frontLeft"]';
    const wasFL=(await project()).robot.wheelPos.frontLeft;await page.click(`${fl} [data-wheel-place="frontLeft"]`);await page.waitForTimeout(400);
    {const pt=await preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,w=p.kitParts().filter(x=>x.kind==='wheel').sort((a,b)=>((b.lo[0]+b.hi[0])-(b.lo[1]+b.hi[1]))-((a.lo[0]+a.hi[0])-(a.lo[1]+a.hi[1])))[0],c=[0,1,2].map(i=>(w.lo[i]+w.hi[i])/2);return p.screenAt([c[0],w.lo[1],c[2]]);});
      await page.mouse.move(pt.x,pt.y);await page.waitForTimeout(400);assert.equal(await page.textContent('#mech-model-help'),'That is the Front right wheel’s part.','said before the click');
      await shoot('refused-click-hover');await page.mouse.down();await page.mouse.up();await page.waitForTimeout(400);}
    assert.equal(await page.textContent('[data-item-said="frontLeft"]'),'That is the Front right wheel. Click the front left wheel, or open Front right wheel to move it.');
    assert.equal((await page.textContent(`${fl} [data-wheel-place="frontLeft"]`)).trim(),'Stop clicking','clicking stays on');assert.deepEqual((await project()).robot.wheelPos.frontLeft,wasFL,'the front left wheel did not move');
    await page.mouse.move(5,5);await shoot('refused-click');await page.keyboard.press('Escape');await page.waitForTimeout(300);
    // Typed onto the front right wheel: both items red, each with one plain sentence; Chassis says it once at the top, and no centre note.
    const fr=(await project()).robot.wheelPos.frontRight;
    for(const [a,v] of [['x',fr.x],['y',fr.y]]){const sel=`${fl} [data-wheel-pos="frontLeft"][data-wheel-axis="${a}"]`;await page.fill(sel,String(v));await page.press(sel,'Tab');await page.waitForTimeout(250);}
    await page.waitForFunction(()=>document.querySelector('[data-garage="chassis:frontLeft"]')?.dataset.state==='bad');
    assert.deepEqual(await page.$$eval('[data-garage="chassis:frontLeft"],[data-garage="chassis:frontRight"],[data-garage="chassis"]',l=>l.map(b=>b.dataset.state)),['bad','bad','bad'],'both wheels red, and so Chassis');
    const dupSaid='Front left wheel and Front right wheel are both on the same wheel. Each needs its own, so click this wheel on the model, or type where it is.';
    assert.equal(await page.textContent(`${fl} [data-clash]`),dupSaid);await shoot('duplicate-wheel');
    await page.click('[data-garage="chassis:frontRight"]');assert.equal(await page.textContent('#mech-drive-ports [data-module="frontRight"] [data-clash]'),dupSaid);
    await page.click('[data-garage="chassis"]');await page.waitForTimeout(300);
    assert.deepEqual(await page.$$eval('#mech-chassis-clash [data-chassis-clash]',l=>l.map(x=>x.textContent)),['Front left wheel and Front right wheel are both on the same wheel. Each needs its own, so open either one under Chassis to fix it.'],'Chassis says it once, at the top');
    assert.equal(await page.locator('#mech-wheels-find [data-wheel-centre]').count(),0,'and not the centre note the clash caused');await shoot('duplicate-chassis');
    await page.click('#mech-wheels-find [data-wheels-find]');await page.waitForFunction(()=>!document.querySelector('[data-garage="chassis:frontLeft"]')?.dataset.state||document.querySelector('[data-garage="chassis:frontLeft"]').dataset.state!=='bad');assert.deepEqual(await clashes(),[]);
    // C. The Control Hub's item.
    await page.click('[data-garage="chassis:controller"]');const hub='#mech-controller-imu [data-sense-board="imu"]';await page.waitForSelector(hub);
    {const buttons=await page.$$eval(`${hub} .sim-item-actions button`,l=>l.map(b=>({text:b.textContent.trim(),cls:b.className,place:b.dataset.sensePlace||null,find:b.dataset.sensorsFind||null})));
      assert.equal(buttons[0].text,'Click it on the model');assert.equal(buttons[0].place,'imu');assert.match(buttons[0].cls,/\bprimary\b/);
      assert.equal(buttons[1].text,'Find the Control Hub in the CAD');assert.equal(buttons[1].find,'imu');assert.match(buttons[1].cls,/\bsecondary\b/);}
    // Top to bottom: the buttons, what they found, Forward, Left, Height above the floor, then the facings.
    {const order=await page.$$eval(`${hub} :is(.sim-item-actions,[data-item-said],[data-sense-pos],select)`,l=>l.map(e=>e.matches('.sim-item-actions')?'buttons':e.dataset.itemSaid?'said':e.dataset.sensePos||e.id));
      assert.deepEqual(order,['buttons','said','imu:x','imu:y','imu:z','sense-face-imu-a','sense-face-imu-b']);}
    assert.deepEqual(await page.$$eval(`${hub} .sim-chassis-pos label`,l=>l.map(x=>x.firstChild.textContent.trim())),['Forward · in','Left · in','Height above the floor · in']);
    assert.equal(await page.locator('#setup-view [data-frame]:visible').count(),1,'where the numbers are measured from is said once');
    assert.equal(await page.textContent('#mech-stats [data-frame]'),'Everything here is as you see the robot standing behind it. Forward and left are measured from the centre of the robot, where its wheels’ diagonals cross, and height from the floor.');
    await page.fill(`${hub} [data-sense-pos="imu:x"]`,'1');await page.press(`${hub} [data-sense-pos="imu:x"]`,'Tab');await page.waitForTimeout(300);
    await page.click(`${hub} [data-sensors-find="imu"]`);await page.waitForFunction(()=>/kit’s CAD/.test(document.querySelector('#mech-controller-imu [data-item-said="imu"]')?.textContent||''));
    const kitSaid='Placed where the kit’s CAD has it, with its logo facing Top and its USB ports facing Back.';
    const placed=async how=>{const r=(await project()).robot;assert.equal(await page.textContent('#mech-controller-imu [data-item-said="imu"]'),kitSaid,how);assert.deepEqual([r.hubLogo,r.hubUsb],['up','backward'],how);
      assert.equal(await page.inputValue(`${hub} [data-sense-pos="imu:x"]`),'4.25',how);assert.equal(await page.inputValue(`${hub} [data-sense-pos="imu:y"]`),'4.75',how);};
    await placed('Find puts it where the kit has it');
    // Reset takes back the place and what was said of it: no sentence about where Find found it stays behind.
    await page.click(`${hub} [data-sense-reset="imu"]`);await page.waitForTimeout(600);
    assert.equal(await page.textContent('#mech-controller-imu [data-item-said="imu"]'),'','Reset clears the found sentence');
    await page.click(`${hub} [data-sensors-find="imu"]`);await page.waitForFunction(()=>/kit’s CAD/.test(document.querySelector('#mech-controller-imu [data-item-said="imu"]')?.textContent||''));
    await page.click('[data-garage="chassis:controller"]');await page.waitForTimeout(300);
    {const l=await lit();assert.deepEqual(l.seen,['hub'],'the Control Hub item lights the hub');assert.equal(l.xray,true);}
    await shoot('control-hub');
    // A click on the hub on the model does the same.
    await page.fill(`${hub} [data-sense-pos="imu:y"]`,'0');await page.press(`${hub} [data-sense-pos="imu:y"]`,'Tab');await page.waitForTimeout(300);await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));return p;});
    await page.click(`${hub} [data-sense-place="imu"]`);await page.waitForSelector(`${hub} [data-sense-place][aria-pressed=true]`);
    await page.evaluate(()=>new Promise(done=>{const p=document.querySelector('#mech-model-preview').deckPreview,u=p.update;let last=performance.now();p.update=function(...a){last=performance.now();return u.apply(this,a);};
      const end=performance.now()+20000,look=()=>{if(performance.now()-last>1000||performance.now()>end){p.update=u;done();}else setTimeout(look,100);};look();}));
    {const pts=await preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,h=p.kitParts().find(x=>x.key==='hub'),c=[0,1,2].map(i=>(h.lo[i]+h.hi[i])/2);return [[c[0],c[1],h.hi[2]],c,[h.lo[0]+.4,c[1],h.hi[2]],[h.hi[0]-.4,c[1],h.hi[2]]].map(q=>p.screenAt(q));});let on=null;
      for(const q of pts){await page.mouse.move(q.x,q.y);await page.waitForTimeout(250);if((await lit()).hover.includes('hub')){on=q;break;}}
      assert.ok(on,'the pointer finds the hub on the model, and it lights up');await page.mouse.down();await page.mouse.up();
      {const f=await flashNow(),parts=await preview(()=>document.querySelector('#mech-model-preview').deckPreview.kitParts().filter(x=>x.key==='hub').length);assert.ok(f.on&&f.kit>0&&f.color===f.accent,'the hub, placed, flashes in the accent');assert.ok(parts>0);}}
    await page.waitForFunction(()=>/kit’s CAD/.test(document.querySelector('#mech-controller-imu [data-item-said="imu"]')?.textContent||'')&&document.querySelector('#mech-controller-imu [data-sense-pos="imu:y"]').value==='4.75');
    await placed('a click on the hub puts it where the kit has it');
    // A facing picked by hand afterwards: the sentence about which way Find saw it facing goes, rather than saying Top still.
    await page.selectOption('#sense-face-imu-a','left');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.hubLogo==='left');
    await page.waitForFunction(()=>document.querySelector('#mech-controller-imu [data-item-said="imu"]').textContent==='');
    await page.selectOption('#sense-face-imu-a','up');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.hubLogo==='up');
    // D. The Pinpoint and its two pods, each a fixed wheel: the parallel wheel (X pod) and the perpendicular wheel (Y pod).
    await page.evaluate(()=>{const s=document.querySelector('#sim-localization');s.value='fused';s.dispatchEvent(new Event('change'));});await page.waitForTimeout(500);
    {const tiles=await page.$$eval('#mech-rail [data-garage^="chassis:pinpoint"]',l=>l.map(b=>({key:b.dataset.garage,title:b.querySelector('b')?.textContent,deep:b.classList.contains('sim-tile-sub2'),line:b.querySelector('small')?.textContent})));
      assert.deepEqual(tiles.map(t=>t.key),['chassis:pinpoint','chassis:pinpoint:x','chassis:pinpoint:y'],'the Pinpoint, then its two wheels under it');
      assert.deepEqual(tiles.slice(1).map(t=>t.title),['Parallel wheel','Perpendicular wheel']);
      assert.deepEqual(tiles.map(t=>t.deep),[false,true,true],'the wheels sit one step further in');
      assert.deepEqual(tiles.slice(1).map(t=>t.line),['X pod · rolls when driving forward','Y pod · rolls when driving sideways']);}
    assert.equal(await page.locator('#setup-view [data-pod-measures]').count(),0,'no choice of which way a pod measures: each is what it is');
    const above=(await view()).cam;assert.ok(above[2]>0,'the model is seen from above before a pod is open');
    await page.click('[data-garage="chassis:pinpoint"]');const pin='#mech-drive-ports [data-sense-board="pinpoint"]';await page.waitForSelector(pin);await settled();
    assert.ok((await view()).cam[2]<0,'the Pinpoint’s item turns the model to look from below');
    assert.deepEqual(await page.$$eval(`${pin} .sim-item-actions button`,l=>l.map(b=>[b.textContent.trim(),b.className])),[['Click it on the model','primary'],['Find the Pinpoint in the CAD','secondary'],['Reset','secondary']],'Reset is a button on the same row');
    assert.equal(await page.locator(`${pin} [data-sense-chip]`).count(),0,'no chip line for a board whose chip is at its centre');
    assert.equal(await page.locator(`${pin} [data-sense-pos="pinpoint:z"]`).count(),1,'the Pinpoint itself keeps its height');
    assert.equal(await page.locator('#mech-drive-ports [data-module="pinpoint"] [data-pinpoint-pos]').count(),0,'the wheels’ numbers are on their own items');
    await page.click(`${pin} [data-sensors-find="pinpoint"]`);await page.waitForFunction(()=>/^Placed where the kit’s CAD has it, with its sticker facing Top\.$/.test(document.querySelector('[data-item-said="pinpoint"]')?.textContent||''));
    assert.equal(await page.locator('#setup-view details[data-pod-help], #setup-view .sim-pod-diagram').count(),0,'no drawn diagram and no drop-down: the model is the picture');
    await shoot('pinpoint');
    // The view from below: front at the top, the robot's left on the screen's right, and every label inside the view, none on another.
    const label=async(item,title,role)=>{const v=await page.$$eval(`#mech-drive-ports [data-module="${item}"] [data-pinpoint-pos]`,l=>l.map(i=>+i.value)),f=n=>(n<0?'−':'')+Math.abs(n).toFixed(2);return `${title} · ${role} (${f(v[0])}, ${f(v[1])})`;};
    const xw='#mech-drive-ports [data-module="pinpoint:x"]';await page.click('[data-garage="chassis:pinpoint:x"]');await page.waitForSelector(`${xw} [data-pinpoint-pos]`);await settled();await page.waitForTimeout(300);
    {const g=await offRobot('Starter Mecanum');assert.ok((await view()).cam[2]<0,'the camera is under the robot');assert.ok(g.front.y<g.back.y,'the robot’s front is at the top');assert.ok(g.left.x>g.right.x,'its left is on the screen’s right, seen from below');
      const yPlus=g.labels.find(l=>l.name==='y+'),yMinus=g.labels.find(l=>l.name==='y-'),xPlus=g.labels.find(l=>l.name==='x+'),xMinus=g.labels.find(l=>l.name==='x-');
      assert.ok(yPlus.r.left>yMinus.r.left,'Y’s + is toward the robot’s left: the screen’s right');assert.ok(xPlus.r.top<xMinus.r.top,'X’s + is toward the front: the top');
      assert.ok(g.labels.some(l=>l.text==='Centre of rotation (0, 0)'));
      const own=g.labels.find(l=>l.name==='pinpoint:x');assert.equal(own.text,await label('pinpoint:x','Parallel wheel','X'),'the parallel wheel labelled with its own numbers');assert.match(own.cls,/\bon\b/,'in the accent');}
    assert.match(await page.textContent('#mech-model-preview .sim-pod-caption'),/^Seen from below: the robot’s front is at the top and its left is on your right\.$/);
    {const l=await lit();assert.deepEqual(l.seen,['podX'],'the parallel wheel lights up in the CAD itself');assert.equal(l.colors.seen,l.colors.accent,'in the accent');}
    assert.deepEqual(await page.$$eval(`${xw} .sim-item-actions button`,l=>l.map(b=>b.textContent.trim())),['Click it on the model','Find it in the CAD','Reset']);
    assert.equal(await page.textContent(`${xw} .sim-pod-said`),'The parallel wheel runs the same way as the robot’s sides, so it measures X and plugs into the Pinpoint’s X port.');
    assert.deepEqual(await page.$$eval(`${xw} .sim-chassis-pos label`,l=>l.map(x=>x.firstChild.textContent.trim())),['Forward · in','Left · in'],'a pod has no height: only forward and left');
    assert.equal(await page.locator(`${xw} [data-pod-z]`).count(),0);
    assert.ok(await page.evaluate(()=>{const m=document.querySelector('.sim-mech-main');return m.scrollHeight<=m.clientHeight+1;}),'the item fits without scrolling at 1280 × 800');
    assert.deepEqual(await page.$$eval(`${xw} [data-pinpoint-pos]`,l=>l.map(i=>i.dataset.pinpointPos)),['xForward','xOffset'],'the parallel wheel is always the X pod’s numbers');
    // Find on one wheel places both, where the kit's CAD has them, in one sentence.
    await page.click(`${xw} [data-sensors-find="pinpoint:x"]`);await page.waitForFunction(()=>/^Placed both pods where the kit’s CAD has them\.$/.test(document.querySelector('[data-item-said="pinpoint:x"]')?.textContent||''));
    const kit=await page.evaluate(()=>window.DeckMechanisms.PRESETS.startermecanum.robot.odometry.pinpoint);
    {const o=(await project()).robot.odometry.pinpoint;assert.equal(o.xOffset,kit.xOffset);}
    await shoot('parallel-wheel');
    await page.evaluate(()=>{document.documentElement.dataset.font='dyslexic';});await page.waitForTimeout(500);
    await offRobot('OpenDyslexic');
    await shoot('parallel-wheel-dyslexic');await page.evaluate(()=>{delete document.documentElement.dataset.font;});await page.waitForTimeout(300);
    // A typed number moves the label: a wheel on the robot's right has a negative y. Two wheels close together keep their labels apart.
    await page.fill(`${xw} [data-pinpoint-pos="xOffset"]`,'-6');await page.press(`${xw} [data-pinpoint-pos="xOffset"]`,'Tab');await page.waitForTimeout(500);
    {const g=await geometry();assert.match(g.labels.find(l=>l.name==='pinpoint:x').text,/^Parallel wheel · X \(−?\d+\.\d\d, −6\.00\)$/);assert.deepEqual(g.over,[]);assert.deepEqual(g.outside,[]);}
    // A pod on the centre of rotation stays in sight: no line crosses the robot, the ring goes round it, and the view does
    // not take the pointer, so it can still be clicked.
    for(const a of ['xForward','xOffset']){await page.fill(`${xw} [data-pinpoint-pos="${a}"]`,'0');await page.press(`${xw} [data-pinpoint-pos="${a}"]`,'Tab');await page.waitForTimeout(250);}await page.waitForTimeout(300);
    {const g=await offRobot('a pod on the centre');assert.equal(g.labels.find(l=>l.name==='pinpoint:x').text,'Parallel wheel · X (0.00, 0.00)');
      const top=await page.evaluate(r=>document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.tagName,g.ring);assert.equal(top,'CANVAS','the model takes the pointer there, not the labels');}
    await shoot('pod-at-centre');
    await page.click(`${xw} [data-sense-reset="pod:pinpoint:x"]`);await page.waitForTimeout(300);
    // Click it on the model, from below, on the kit's perpendicular wheel: not placed, said plainly, with a button.
    const before=(await project()).robot.odometry.pinpoint;
    await page.click(`${xw} [data-wheel-place="pinpoint:x"]`);await page.waitForTimeout(300);
    await page.evaluate(()=>new Promise(done=>{const p=document.querySelector('#mech-model-preview').deckPreview,u=p.update;let last=performance.now();p.update=function(...a){last=performance.now();return u.apply(this,a);};
      const end=performance.now()+20000,look=()=>{if(performance.now()-last>1000||performance.now()>end){p.update=u;done();}else setTimeout(look,100);};look();}));
    assert.ok((await view()).cam[2]<0,'still from below while clicking');
    {const pts=await preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,h=p.kitParts().find(x=>x.key==='podY');if(!h)return [];const c=[0,1,2].map(i=>(h.lo[i]+h.hi[i])/2);return [[c[0],c[1],h.lo[2]],c,[h.lo[0]+.2,c[1],h.lo[2]],[h.hi[0]-.2,c[1],h.lo[2]],[c[0],h.lo[1]+.2,h.lo[2]],[c[0],h.hi[1]-.2,h.lo[2]]].map(q=>p.screenAt(q));});let on=null;
      for(const q of pts){await page.mouse.move(q.x,q.y);await page.waitForTimeout(250);if((await lit()).hover.includes('podY')){on=q;break;}}
      assert.ok(on,'the pointer finds the kit’s perpendicular wheel from below, lit in the ink');
      // The line says what the click does: this pod is the other one, so it is not placed here.
      assert.equal(await page.textContent('#mech-model-help'),'That is the kit’s perpendicular wheel: it rolls when the robot drives sideways.');
      // The locator reads the kit's own pods without an error: a result, or sure:false with a why.
      {let n=0;for(const key of ['podX','podY']){const got=await page.evaluate(k=>{const p=document.querySelector('#mech-model-preview').deckPreview,q=p.kitParts().find(x=>x.key===k);if(!q)return {sure:true,none:true};const u=q.uuid;try{return window.DeckCadLocate.pod(p.partPoints(u));}catch(e){return {threw:e.message};}},key);
        assert.ok(got&&!got.threw&&(got.sure===true||typeof got.why==='string'&&got.why),`${key}: ${JSON.stringify(got)}`);if(!got.none)n++;}assert.ok(n>=1,'a kit pod was read');}
      await page.mouse.down();await page.mouse.up();}
    await page.waitForFunction(()=>/^That pod’s wheel rolls when the robot drives sideways, so it is the perpendicular wheel\.$/.test(document.querySelector('[data-item-said="pinpoint:x"]')?.textContent||''));
    {const o=(await project()).robot.odometry.pinpoint;assert.deepEqual([o.xOffset,o.xForward],[before.xOffset,before.xForward],'the parallel wheel did not move');}
    assert.equal((await page.textContent(`${xw} [data-pod-as]`)).trim(),'Place it as the perpendicular wheel');
    await page.click(`${xw} [data-pod-as]`);await page.waitForSelector('[data-garage="chassis:pinpoint:y"][aria-pressed="true"]');
    const yw='#mech-drive-ports [data-module="pinpoint:y"]';await page.waitForFunction(()=>/^Placed where the kit’s CAD has it\.$/.test(document.querySelector('[data-item-said="pinpoint:y"]')?.textContent||''));
    assert.equal(await page.textContent(`${yw} .sim-pod-said`),'The perpendicular wheel runs across the robot, so it measures Y and plugs into the Pinpoint’s Y port.');
    assert.deepEqual(await page.$$eval(`${yw} [data-pinpoint-pos]`,l=>l.map(i=>i.dataset.pinpointPos)),['yOffset','yLeft']);
    await page.click('[data-garage="chassis:pinpoint:y"]');await page.waitForTimeout(400);{const l=await lit();assert.deepEqual(l.seen,['podY'],'now the perpendicular wheel is lit');const g=await geometry();assert.equal(g.labels.find(l=>l.name==='pinpoint:y').text,await label('pinpoint:y','Perpendicular wheel','Y'));}
    await shoot('perpendicular-wheel');
    await page.evaluate(()=>{document.documentElement.dataset.font='dyslexic';});await page.waitForTimeout(500);await shoot('perpendicular-wheel-dyslexic');await page.evaluate(()=>{delete document.documentElement.dataset.font;});
    // Two pods on one place: both wheels red; and clicking a pod while placing the Pinpoint is refused.
    {const pin=await page.evaluate(()=>window.DeckSimConfig.centredOdometry(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot).pinpoint);
      for(const [a,v] of [['yOffset',-1.95],['yLeft',pin.xOffset]]){await page.fill(`${yw} [data-pinpoint-pos="${a}"]`,String(v));await page.press(`${yw} [data-pinpoint-pos="${a}"]`,'Tab');await page.waitForTimeout(250);}
      await page.waitForFunction(()=>document.querySelector('[data-garage="chassis:pinpoint:y"]')?.dataset.state==='bad');assert.equal(await page.getAttribute('[data-garage="chassis:pinpoint:x"]','data-state'),'bad');
      assert.equal(await page.textContent(`${yw} [data-clash]`),'Parallel wheel and Perpendicular wheel are both on the same pod. Each needs its own, so click this pod on the model, or type where it is.');
      await page.click(`${yw} [data-sense-reset="pod:pinpoint:y"]`);await page.waitForFunction(()=>document.querySelector('[data-garage="chassis:pinpoint:y"]')?.dataset.state!=='bad');}
    // A pod clicked while placing the Pinpoint is refused: it is the parallel or perpendicular wheel's.
    {await page.click('[data-garage="chassis:pinpoint"]');await settled();const board=(await project()).robot.sensorPlace?.pinpoint;await page.click('#mech-drive-ports [data-sense-place="pinpoint"]');await page.waitForTimeout(400);
      const pts=await preview(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,h=p.kitParts().find(x=>x.key==='podX'),c=[0,1,2].map(i=>(h.lo[i]+h.hi[i])/2);return [[c[0],c[1],h.lo[2]],c,[h.lo[0]+.2,c[1],h.lo[2]],[c[0],h.lo[1]+.2,h.lo[2]],[c[0],h.hi[1]-.2,h.lo[2]]].map(q=>p.screenAt(q));});let on=false;
      for(const q of pts){await page.mouse.move(q.x,q.y);await page.waitForTimeout(250);if((await lit()).hover.includes('podX')){on=true;break;}}assert.ok(on,'the pointer finds the parallel wheel');
      await page.mouse.down();await page.mouse.up();await page.waitForTimeout(400);
      assert.equal(await page.textContent('[data-item-said="pinpoint"]'),'That is the Parallel wheel. Click the Pinpoint, or open Parallel wheel to move it.');assert.deepEqual((await project()).robot.sensorPlace?.pinpoint,board,'the Pinpoint did not move');
      await page.keyboard.press('Escape');await page.click('[data-garage="chassis:pinpoint:y"]');await settled();}
    // Reset on a wheel resets that wheel alone.
    await page.fill(`${yw} [data-pinpoint-pos="yLeft"]`,'-2');await page.press(`${yw} [data-pinpoint-pos="yLeft"]`,'Tab');await page.waitForTimeout(250);
    const xBefore=(await project()).robot.odometry.pinpoint.xOffset;
    await page.click(`${yw} [data-sense-reset="pod:pinpoint:y"]`);await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.odometry.pinpoint.yLeft!==-2);
    {const r=(await project()).robot;assert.equal(r.odometry.pinpoint.xOffset,xBefore,'the parallel wheel keeps its place');}
    // Leaving the pods puts the view back as it was.
    await page.click('[data-garage="chassis:controller"]');await settled();
    {const v=(await view()).cam;assert.ok(v[2]>0&&above.every((a,i)=>Math.abs(a-v[i])<.5),`the view is back where it was: ${v} / ${above}`);assert.equal(await page.locator('#mech-model-preview .sim-pod-view').count(),0);}
    // In DEV too: the cards line up with the buttons, and a selected card is outlined in the text colour.
    await page.evaluate(()=>window.deck.page('settings'));await page.waitForTimeout(400);await page.locator('#themes-app button',{hasText:'DEV'}).first().click();await page.waitForFunction(()=>document.documentElement.dataset.look==='dev');
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.click('[data-garage="chassis"]');await settled();await page.waitForTimeout(500);
    {const e=await edges();for(const b of e.buttons)assert.ok(Math.abs(b[0]-e.card[0])<=1&&Math.abs(b[1]-e.card[1])<=1,`DEV: card ${e.card} and button ${b} share their edges`);const c=await card('chassis');assert.equal(c.selected,true);assert.equal(c.outline,c.text);}
    await shoot('chassis-selected-dev');await page.mouse.click(300,775);await page.waitForTimeout(300);assert.deepEqual((await lit()).seen,[]);await shoot('chassis-deselected-dev');
    await page.evaluate(()=>window.deck.page('settings'));await page.waitForTimeout(400);await page.locator('#themes-app button',{hasText:'Torque'}).first().click();await page.waitForFunction(()=>document.documentElement.dataset.look==='torque');
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    // E. Highlights are Mechanisms' own: after lighting parts, clicking, hovering and the view from below, every mesh's material is
    // as it was (the model's other views share them), and Simulate's 3D view shows the robot as it is, with no glow and no labels.
    assert.deepEqual(await materials(),materialsBefore,'no highlight changed a material of the model');
    await page.evaluate(()=>window.deck.page('simulation'));await page.waitForFunction(()=>state.page==='simulation');
    await page.locator('[data-view="3d"]').click();await page.waitForFunction(()=>!!document.querySelector('#sim-3d')?.dataset.fieldReady,null,{timeout:90000});await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.sim-pod-view,.sim-pod-label')].filter(e=>!e.closest('#mech-model-preview')).length),0,'no label or axis outside Setup → Mechanisms');
    for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await page.waitForTimeout(500);await page.screenshot({path:path.join(out,`simulate-3d-after-mechanisms-${theme}.png`)});}
    await page.evaluate(()=>{delete document.documentElement.dataset.theme;});
    assert.deepEqual(errors,[]);console.log('mechanisms chassis UI: ok');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
