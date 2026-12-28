'use strict';
// A real Chromium directory and IndexedDB grant inside a temporary profile.
// Replace the picker so the browser has no access to the student's files.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'torque-folders-'));
  const out=path.resolve(__dirname,'../test-results/web');fs.mkdirSync(out,{recursive:true});
  let ctx,p;
  const errors=[];
  async function visit(offline=false,dir=profile){
    ctx=await chromium.launchPersistentContext(dir,{channel:'chrome',headless:true,env:env(),offline,viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      window.picks=0;
      if(!sessionStorage.noPicker)window.showDirectoryPicker=async options=>{
        window.picks++;
        if(window.cancelPick)throw new DOMException('Cancelled','AbortError');
        const root=await navigator.storage.getDirectory();
        if(options.id==='torque-create'){
          if(sessionStorage.createInside)return root.getDirectoryHandle(sessionStorage.createInside,{create:true});
          await root.getDirectoryHandle('Team 200',{create:true});
          return root;
        }
        return root.getDirectoryHandle(sessionStorage.pickName||'Team 101',{create:true});
      };
      window.storedKeys=()=>new Promise((resolve,reject)=>{
        const r=indexedDB.open('torque-files',1);
        r.onupgradeneeded=()=>r.result.createObjectStore('files');
        r.onerror=()=>reject(r.error);
        r.onsuccess=()=>{const q=r.result.transaction('files').objectStore('files').getAllKeys();
          q.onsuccess=()=>{resolve(q.result);r.result.close();};q.onerror=()=>reject(q.error);};
      });
      window.folderText=async(name,file='Torque.json')=>{
        try{
          let dir=await navigator.storage.getDirectory();
          for(const part of name.split('/'))dir=await dir.getDirectoryHandle(part);
          return await (await (await dir.getFileHandle(file)).getFile()).text();
        }catch{return null;}
      };
      window.teamDir=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Team 101');
      window.teamText=async()=> (await (await (await teamDir()).getFileHandle('Torque.json')).getFile()).text();
      window.saveOutside=async text=>{
        const target=await (await teamDir()).getFileHandle('Torque.json');
        const stream=await target.createWritable();
        await stream.write(text);await stream.close();
      };
      if(sessionStorage.denied){
        FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'prompt';
        FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';
      }
    });
    p=await ctx.newPage();p.setDefaultTimeout(12000);
    p.on('pageerror',error=>errors.push(error.message));
    await p.goto(url);
  }
  const click=selector=>p.locator(selector).click();
  const shot=name=>p.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
  const drive=()=>p.locator('#web-storage-label').waitFor();
  const done=()=>p.waitForFunction(()=>window.TorqueWorkspace&&!window.TorqueWorkspace.dirty);
  const add=async(name,ssid)=>{
    await click('#add-saved-robot');await p.fill('#robot-name',name);
    if(ssid)await p.fill('#web-robot-ssid',ssid);
    await click('#save-robot');await p.locator('#robot-list').getByText(name,{exact:true}).first().waitFor();
  };
  try{
    await visit();
    await p.locator('#web-folder-pick').waitFor();
    assert.deepEqual(await p.locator('#web-folder-actions button:visible').allTextContents(),['Create robot folder','Choose robot folder','Opt out']);
    await p.waitForFunction(()=>document.querySelector('#web-cache-note').textContent==='Ready offline');
    await shot('first-boot');
    await p.setViewportSize({width:360,height:640});await shot('first-boot-narrow');
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.setViewportSize({width:1280,height:800});
    await p.evaluate(()=>{window.cancelPick=true;});
    await click('#web-folder-pick');await p.waitForFunction(()=>!document.querySelector('#web-folder-pick').disabled);
    assert.equal(await p.evaluate(()=>!!window.deck),false);
    await click('#web-browser-store');
    await p.fill('#web-create-name','Team 101');await click('#web-create-confirm');
    await p.locator('#web-create-confirm:enabled').waitFor();
    assert.ok(await p.locator('#web-create[open]').isVisible());
    await p.evaluate(()=>{window.cancelPick=false;});
    await p.fill('#web-create-name','team 200');await click('#web-create-confirm');
    await p.locator('#web-create-error').filter({hasText:'name is taken'}).waitFor();
    await shot('create-duplicate');
    await p.fill('#web-create-name','Team 101');await click('#web-create-confirm');await drive();
    assert.ok(await p.evaluate(async()=>window.TorqueWorkspace.dir.isSameEntry(await teamDir())));
    assert.ok(await p.evaluate(async()=>{
      const root=await navigator.storage.getDirectory();
      for await(const name of root.keys())if(name==='Torque.json'||name==='team 200')return false;
      for await(const name of (await root.getDirectoryHandle('Team 200')).keys())return false;
      return true;
    }));
    await click('#drive-tab');await click('#manage-robots');await add('Test robot','Network test');
    await done();
    const library=await p.evaluate(async()=>JSON.parse(await teamText()).robots.robots);
    assert.equal(library[0].ssid,'Network test');
    assert.equal(await p.evaluate(()=>localStorage.getItem('torque-web:robots')),null);
    await click('#more');await click('#menu-settings');await click('[data-settings-section=about]');await click('#web-device-settings');await p.locator('[data-capability="folder"]').waitFor();
    await shot('device-support');await click('#web-device-settings-dialog form button');
    await click('#network-chip');await click('#web-network-copy');
    assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),'Network test');
    await shot('saved-network');
    await click('#web-network-open');await p.waitForFunction(()=>/could not reach the robot/.test(document.querySelector('#wifi-scan-message').textContent));
    assert.equal(await p.evaluate(()=>document.querySelector('#wifi-scan-message').textContent),"Torque could not reach the robot at 192.168.43.1. Check that the robot is switched on, join the robot's Wi-Fi, and allow Torque to find devices on this network if your browser asks, then try again.");
    assert.equal(await p.evaluate(()=>window.lastRobotTab),undefined);
    await click('#network-chip');await click('#robot-setup-tab');
    await p.locator('#setup-view').waitFor();await p.waitForFunction(async()=>!!JSON.parse(await teamText()).project);
    await done();
    const data=await p.evaluate(async()=>JSON.parse(await teamText()));
    assert.ok(data.project.setups.length);
    assert.equal(await p.evaluate(()=>localStorage.getItem('deck-simulation-project-v2')),null);
    await click('#drive-tab');assert.equal(await p.locator('#page-status-title').textContent(),'Robot page unavailable');await click('#close-page');await click('#web-storage-label');await shot('folder-info');
    await click('#web-folder-done');await done();await ctx.close();
    await visit(true);await drive();await done();
    assert.equal(await p.evaluate(()=>window.picks),0);
    await click('#drive-tab');await click('#manage-robots');await p.locator('#robot-list').getByText('Test robot',{exact:true}).first().waitFor();
    assert.equal(await p.evaluate(async()=>JSON.parse(await teamText()).project.setupId),data.project.setupId);
    await p.evaluate(()=>{sessionStorage.denied='yes';});await p.reload();
    await p.locator('#web-folder-resume').waitFor();
    assert.equal(await p.evaluate(()=>!!window.deck),false);
    await p.evaluate(()=>{delete sessionStorage.denied;});await click('#web-folder-resume');await drive();
    await click('#drive-tab');await click('#manage-robots');await done();
    // Torque.json goes missing while Torque is open: a save that fails by itself opens no dialog over the page (its Stop), and Try again saves once it is back.
    const gone=await p.evaluate(async()=>{const raw=await teamText();await (await teamDir()).removeEntry('Torque.json');window.deck.robotStorage.setItem('torque-debug-checks','{"made-up":1}');return raw;});
    await p.locator('#web-save-error p').filter({hasText:'Torque.json or the robot folder is missing. Reconnect the drive or put Torque.json back, then press Try again.'}).waitFor();
    assert.equal(await p.locator('dialog[open]').count(),0);
    await shot('folder-missing');
    await p.evaluate(async raw=>{await (await teamDir()).getFileHandle('Torque.json',{create:true});await saveOutside(raw);},gone);
    await click('#web-save-retry');await done();
    assert.ok(await p.locator('#web-save-error').isHidden());
    assert.deepEqual(JSON.parse(await p.evaluate(()=>teamText())).settings['torque-debug-checks'],{'made-up':1});
    // A project Torque cannot read stays in the folder as it is, whatever the student does next, and Torque says so.
    const fine=await p.evaluate(()=>teamText()),broken=JSON.parse(fine);broken.project.timing=null;for(const s of broken.project.setups)s.data.timing=null;
    await p.goto(url+'icon.svg');await p.evaluate(raw=>saveOutside(raw),JSON.stringify(broken));await p.goto(url);await drive();
    const held=async()=>assert.deepEqual(JSON.parse(await p.evaluate(()=>teamText())).project,broken.project);
    await p.locator('#web-save-error p').filter({hasText:/^Torque couldn’t read your saved project\. The original is unchanged\. Autosave is off\./}).waitFor();
    assert.deepEqual(await p.locator('#web-save-error button:visible').allTextContents(),['Save file…','Download original','Close']);
    assert.match(await p.locator('#web-storage-label').innerText(),/^Changes not saved/);await shot('folder-unreadable');await held();
    const kept=p.waitForEvent('download');await click('#web-save-original');assert.deepEqual(JSON.parse(fs.readFileSync(await (await kept).path(),'utf8')).project,broken.project);
    await click('#robot-setup-tab');await click('#sim-setup-step-robot');await p.fill('#sim-length','15.5');await p.keyboard.press('Tab');await p.waitForTimeout(500);await done();await held();
    assert.equal(await p.textContent('#sim-saved'),'Autosave paused. The original project could not be read.');
    await p.goto(url+'icon.svg');await p.evaluate(raw=>saveOutside(raw),fine);await p.goto(url);await drive();await done();assert.ok(await p.locator('#web-save-error').isHidden());await click('#drive-tab');await click('#manage-robots');
    const external=await p.evaluate(async()=>{const doc=JSON.parse(await teamText());doc.robots.robots[0].name='Outside change';const raw=JSON.stringify(doc);await saveOutside(raw);return raw;});
    await add('Another robot');
    await p.locator('#web-save-error').waitFor();
    assert.equal(await p.evaluate(()=>teamText()),external);
    await p.waitForFunction(()=>!document.querySelector('#robot-options').open);
    assert.equal(await p.locator('#toast').isVisible(),false);
    await shot('folder-conflict');
    // Trying again can never work, so the tab offers all changes as a recovery download, plus Reload.
    assert.match(await p.locator('#web-save-error p').innerText(),/^Another Torque tab or program changed this robot folder.*Download changes keeps every robot in this tab in one file\.$/);
    assert.deepEqual(await p.locator('#web-save-error button:visible').allTextContents(),['Download changes','Reload','Close']);
    const recovery=p.waitForEvent('download');await click('#web-save-copy');
    assert.equal(JSON.parse(fs.readFileSync(await (await recovery).path(),'utf8')).robots.robots.length,2);
    await p.evaluate(()=>saveOutside('bad data'));
    p.on('dialog',dialog=>dialog.accept());
    await p.reload();await p.locator('#web-folder-pick').waitFor();
    assert.equal(await p.evaluate(()=>!!window.deck),false);
    assert.equal(await p.evaluate(()=>teamText()),'bad data');
    await shot('folder-repair');

    // Leave a damaged folder untouched. Migrate a separate browser library
    // into a new location, with real FileSystemFileHandle reads and writes.
    await p.evaluate(()=>{sessionStorage.noPicker='yes';});await p.reload();
    await p.locator('#web-project-pick').waitFor();
    await click('#web-browser-store');await drive();
    await p.evaluate(()=>{delete sessionStorage.noPicker;});await p.reload();await drive();
    await click('#drive-tab');await click('#manage-robots');
    await add('From this browser','Imported network');
    // Change robot folder asks the same question as the menu, and copies this browser's robots into the new folder.
    await click('#web-storage-label');await click('#web-folder-change');
    await p.locator('#web-save-folder[open]').waitFor();
    await p.evaluate(()=>{
      window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Other team',{create:true});
    });
    // Torque reopens in the new folder and writes it once more; a reload before that write ends offers to recover it.
    await click('#web-save-folder-pick');
    await p.waitForFunction(()=>window.TorqueWorkspace?.dir.name==='Other team'&&document.querySelector('#web-storage-label')&&!window.TorqueWorkspace.dirty);
    const copied=await p.evaluate(async()=>{
      const root=await navigator.storage.getDirectory();
      const other=await root.getDirectoryHandle('Other team');
      return JSON.parse(await (await (await other.getFileHandle('Torque.json')).getFile()).text());
    });
    assert.deepEqual(copied.robots.robots.map(r=>r.name),['From this browser']);
    assert.equal(await p.evaluate(()=>teamText()),'bad data');
    const model=await p.evaluate(async()=>window.deck.simFile('model-save',{name:'Local CAD.glb',bytes:new Uint8Array([1,2,3,4])}));
    await p.reload();await drive();
    const loaded=await p.evaluate(async id=>Array.from((await window.deck.simFile('model-read',id)).bytes),model.id);
    assert.deepEqual(loaded,[1,2,3,4]);
    assert.equal(await p.evaluate(()=>window.picks),0);

    // The folder prompt inside the app, in a fresh profile: what a temporary session or this browser holds moves into
    // the folder chosen, and Torque reopens there on the same page.
    await ctx.close();
    const second=fs.mkdtempSync(path.join(os.tmpdir(),'torque-prompt-'));
    try{
      await visit(false,second);
      const prompt=p.locator('#web-save-folder');
      const buttons=()=>prompt.locator('.button-row button:visible').allTextContents();
      const tab=p.locator('#web-save-folder-tab');
      const attention=()=>tab.evaluate(b=>b.hasAttribute('data-needs-save'));
      const length=()=>p.evaluate(()=>document.querySelector('#sim-length').valueAsNumber);
      const setupName=()=>p.locator('#sim-setup strong').innerText();
      // Someone else's robots in Team 101: the prompt never writes over them.
      await p.evaluate(async()=>{
        const file=await (await (await navigator.storage.getDirectory()).getDirectoryHandle('Team 101',{create:true})).getFileHandle('Torque.json',{create:true});
        const stream=await file.createWritable();await stream.write('another team');await stream.close();
      });
      await click('#web-opt-out');await click('#web-opt-confirm');
      await p.locator('#web-storage-label').filter({hasText:'Temporary session'}).waitFor({state:'attached'});
      assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'dark');
      const initial=await p.evaluate(()=>[JSON.stringify(localStorage),document.cookie]);
      await click('#more');await click('#menu-settings');await click('[data-settings-section=appearance]');
      await click('#colours-app [data-id=orange]');await click('#mode-pick [data-mode=light]');
      assert.deepEqual(await p.evaluate(()=>[JSON.stringify(localStorage),document.cookie]),initial);
      await p.evaluate(()=>window.deck.robotStorage.setItem('torque-web:configuration-notes','{"team":"session"}'));
      await click('#drive-tab');
      assert.equal(await tab.innerText(),'Save to a folder');
      assert.ok(await attention());
      await p.waitForFunction(()=>getComputedStyle(document.querySelector('#web-save-folder-tab'),'::before').color==='rgb(133, 101, 0)');

      assert.equal(await p.evaluate(()=>document.querySelector('#export-tab').nextElementSibling.id),'web-save-folder-tab');
      assert.equal(await p.locator('#menu-folder').count(),0);
      await shot('save-folder-tab');
      // A new robot in a temporary session asks once; Not now leaves it as it was.
      await click('#robot-setup-tab');await click('#sim-setup-new');
      await p.getByLabel('Setup name',{exact:true}).fill('Session chassis');await p.keyboard.press('Enter');
      await prompt.locator('h2').filter({hasText:'Where should Torque save your robots?'}).waitFor();
      assert.deepEqual(await buttons(),['Create robot folder','Choose robot folder','Not now']);
      assert.match(await prompt.innerText(),/copies the robots you have now into the folder and reopens on this page/);
      await shot('save-folder-prompt');
      await click('#web-save-folder-later');await prompt.waitFor({state:'hidden'});
      assert.equal(await setupName(),'Session chassis');
      await p.click('#sim-setup-step-robot');await p.fill('#sim-length','15.75');await p.keyboard.press('Tab');
      await click('#sim-setup-new');await p.getByLabel('Setup name',{exact:true}).fill('Second chassis');await p.keyboard.press('Enter');
      await p.locator('#sim-setup strong').filter({hasText:'Second chassis'}).waitFor();
      assert.equal(await prompt.isVisible(),false,'It asks once a session.');
      // CAD imported in the session goes with it: a 10 mm cube, written here as an ASCII STL.
      const v=[[0,0,0],[10,0,0],[10,10,0],[0,10,0],[0,0,10],[10,0,10],[10,10,10],[0,10,10]];
      const faces=[[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
      const stl='solid cube\n'+faces.map(f=>'facet normal 0 0 0\nouter loop\n'+f.map(i=>'vertex '+v[i].join(' ')).join('\n')+'\nendloop\nendfacet').join('\n')+'\nendsolid cube\n';
      await p.click('#sim-setup-step-robot');
      const [chooser]=await Promise.all([p.waitForEvent('filechooser'),click('#sim-model-open')]);
      await chooser.setFiles({name:'Cube.stl',mimeType:'model/stl',buffer:Buffer.from(stl)});
      await p.waitForSelector('#sim-major-confirm[open],#sim-start-confirm[open]');
      if(await p.locator('#sim-major-confirm').isVisible())await click('#sim-major-this');
      await click('#sim-start-yes');
      const cad=await p.waitForFunction(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).model?.id,null,{timeout:60000}).then(h=>h.jsonValue());
      await click('#sim-setup');await p.locator('#sim-setup-list').getByText('Session chassis',{exact:true}).click();
      await p.locator('#sim-setup strong').filter({hasText:'Session chassis'}).waitFor();
      assert.equal(await length(),15.75);
      // Choosing an occupied folder offers to open it. Temporary sessions cannot export a copy.
      await tab.click();await click('#web-save-folder-pick');
      await prompt.locator('h2').filter({hasText:'This folder already has Torque robots'}).waitFor();
      assert.deepEqual(await buttons(),['Choose another folder','Open Team 101','Not now']);
      await shot('save-folder-taken');
      await click('#web-save-folder-later');
      assert.equal(await p.evaluate(()=>folderText('Team 101')),'another team');
      assert.ok(await p.evaluate(()=>!!window.TorqueTemporary&&!window.TorqueWorkspace));
      assert.equal(await setupName(),'Session chassis');
      // An empty parent still gets a child with the name the user chose.
      await p.evaluate(()=>{sessionStorage.createInside='Empty parent';});
      // Create robot folder: the session moves in and Torque reopens on Setup with the edit.
      await tab.click();await click('#web-save-folder-create');
      await p.fill('#web-create-name','Session robots');await click('#web-create-confirm');
      await done();
      assert.equal(await p.evaluate(()=>window.TorqueWorkspace.dir.name),'Session robots');
      await p.locator('#setup-view:visible').waitFor();
      await p.locator('#sim-setup strong').filter({hasText:'Session chassis'}).waitFor();
      assert.equal(await length(),15.75);
      assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'light');
      assert.equal(await p.evaluate(()=>window.TorquePreferenceStorage.getItem('torque-app-colour')),'orange');
      assert.equal(await p.evaluate(()=>window.deck.robotStorage.getItem('torque-web:configuration-notes')),'{"team":"session"}');
      assert.equal(await p.evaluate(()=>localStorage.getItem('torque-web:configuration-notes')),null);
      assert.equal(await p.evaluate(()=>folderText('Empty parent')),null);
      const kept=await p.evaluate(async()=>JSON.parse(await folderText('Empty parent/Session robots')).project);
      assert.deepEqual(kept.setups.map(s=>s.name).filter(n=>/chassis/.test(n)).sort(),['Second chassis','Session chassis']);
      assert.equal(kept.setups.find(s=>s.name==='Session chassis').data.robot.length,15.75);
      assert.equal(kept.setups.find(s=>s.name==='Second chassis').data.model.id,cad);
      assert.ok(await p.evaluate(name=>folderText('Empty parent/Session robots/Torque models',name).then(t=>t!==null),cad),'The session’s CAD is in the folder.');
      assert.ok(await p.evaluate(async id=>(await window.deck.simFile('model-read',id)).bytes.length>0,cad),'model:'+cad+' reads from the folder.');
      assert.deepEqual(await p.evaluate(()=>storedKeys()),[],'A temporary session keeps no exports or CAD in IndexedDB.');
      // A linked folder keeps the normal folder shortcut and the menu action.
      assert.equal(await attention(),false);
      assert.notEqual(await tab.evaluate(b=>getComputedStyle(b,'::before').color),'rgb(133, 101, 0)');
      await shot('saved-folder-tab');
      assert.equal(await tab.textContent(),'Change robot folder');
      await tab.click();await click('#web-save-folder-later');
      await click('#more');
      assert.deepEqual(await p.locator('#menu [role=menuitem]:visible').evaluateAll(bs=>bs.slice(-2).map(b=>b.innerText.trim())),['Change robot folder','Restart']);
      await click('#menu-folder');
      await prompt.locator('h2').filter({hasText:'Where should Torque save your robots?'}).waitFor();
      assert.match(await prompt.innerText(),/Changes stay in the current folder/);
      await click('#web-save-folder-later');await prompt.waitFor({state:'hidden'});

      // This browser's library: a saved robot address moves into a chosen folder.
      // Without the picker, Change robot folder goes back to the start screen.
      await p.evaluate(()=>{sessionStorage.noPicker='yes';});await p.reload();await done();
      await click('#drive-tab');await click('#web-storage-label');await click('#web-folder-change');
      await click('#web-browser-store');await drive();
      assert.equal(await tab.count(),0,'Without the picker a browser library has nowhere better to go.');
      await p.evaluate(()=>{delete sessionStorage.noPicker;});await p.reload();await drive();
      await click('#drive-tab');await click('#manage-robots');await add('Kept address','Kept network');
      await tab.click();await click('#web-save-folder-pick');
      await prompt.locator('h2').filter({hasText:'This folder already has Torque robots'}).waitFor();
      assert.deepEqual(await buttons(),['Choose another folder','Open Team 101','Not now']);
      assert.match(await prompt.innerText(),/the robots in this browser stay here/);
      await p.evaluate(()=>{sessionStorage.pickName='Team 300';});
      await click('#web-save-folder-pick');
      await p.waitForFunction(()=>window.TorqueWorkspace?.dir.name==='Team 300'&&document.querySelector('#web-storage-label')&&!window.TorqueWorkspace.dirty);
      await p.locator('#connect-view:visible').waitFor();await click('#manage-robots');
      await p.locator('#robot-list').getByText('Kept address',{exact:true}).first().waitFor();
      const moved=await p.evaluate(async()=>JSON.parse(await folderText('Team 300')).robots.robots);
      assert.deepEqual(moved.map(r=>[r.name,r.ssid]),[['Kept address','Kept network']]);
      assert.equal(await p.evaluate(()=>folderText('Team 101')),'another team');

      // A browser without the folder picker keeps a temporary session in its own library, never over one it has.
      // Without the picker, Change robot folder goes back to the start screen.
      await p.evaluate(()=>{sessionStorage.noPicker='yes';});await p.reload();await done();
      await click('#drive-tab');await click('#web-storage-label');await click('#web-folder-change');
      await click('#web-opt-out');await click('#web-opt-confirm');
      await p.locator('#web-storage-label').filter({hasText:'Temporary session'}).waitFor({state:'attached'});
      const phoneCad=await p.evaluate(async()=>(await window.deck.simFile('model-save',{name:'Phone CAD.glb',bytes:new Uint8Array([5,6,7,8])})).id);
      await click('#drive-tab');await click('#manage-robots');
      await click('#add-saved-robot');await p.fill('#robot-name','Phone address');await click('#save-robot');
      await prompt.locator('h2').filter({hasText:'Where should Torque save your robots?'}).waitFor();
      assert.deepEqual(await buttons(),['Create library','Not now']);
      await click('#web-save-folder-create');
      await prompt.locator('h2').filter({hasText:'This browser already has Torque robots'}).waitFor();
      assert.deepEqual(await buttons(),['Open this browser’s robots','Not now']);
      await click('#web-save-folder-later');
      await p.locator('#toast').filter({hasText:'for this session only'}).waitFor();
      await p.evaluate(()=>{for(const key of ['deck-simulation-project-v2','torque-web:robots'])localStorage.removeItem(key);});
      await tab.click();await click('#web-save-folder-create');
      await p.waitForFunction(()=>window.deck&&!window.TorqueTemporary&&!window.TorqueWorkspace);
      await p.locator('#connect-view:visible').waitFor();await click('#manage-robots');
      await p.locator('#robot-list').getByText('Phone address',{exact:true}).first().waitFor();
      assert.ok((await p.evaluate(()=>storedKeys())).includes('model:'+phoneCad),'The session’s model is in this browser.');
      assert.deepEqual(await p.evaluate(async id=>Array.from((await window.deck.simFile('model-read',id)).bytes),phoneCad),[5,6,7,8]);
      assert.equal(await tab.count(),0);
      await ctx.close();
    }finally{fs.rmSync(second,{force:true,recursive:true,maxRetries:5});}

    assert.deepEqual(errors,[]);
    console.log('PASS: created a named subfolder, blocked duplicate names, cancelled selection, saved robot and project, network handoff, permission renewal, external edits, bad data, switching folders, migrating a browser library, loading CAD bytes and moving a temporary session or browser library into a folder from inside the app.');
  }catch(e){
    if(p&&!p.isClosed()){
      await shot('folder-failure').catch(()=>{});
      console.error(errors,(await p.locator('body').innerText()).slice(0,520));
    }
    throw e;
  }finally{
    await ctx?.close();server.close();fs.rmSync(profile,{force:true,recursive:true,maxRetries:5});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
