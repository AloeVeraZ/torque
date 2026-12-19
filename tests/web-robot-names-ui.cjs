'use strict';
// No real files or USB devices. Both robot files and picker results live in a
// disposable browser's origin-private file system.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const out=path.resolve(__dirname,'../test-results/web-robot-names');
fs.mkdirSync(out,{recursive:true});

(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  try{
    browser=await chromium.launch({env:env(),headless:true,channel:'chrome',args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1278,height:767},reducedMotion:'reduce'});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      window.showDirectoryPicker=async()=>{
        const team=await (await navigator.storage.getDirectory()).getDirectoryHandle('Team',{create:true});
        await team.getDirectoryHandle('Robot 1',{create:true});
        await team.getFileHandle('Notes',{create:true});
        return team;
      };
      window.showOpenFilePicker=async()=>[await (await window.TorqueWorkspace.dir.getDirectoryHandle('Pacific')).getFileHandle('Robot.json')];
    });
    page=await ctx.newPage();page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    const click=s=>page.click(s);
    const field=page.getByRole('textbox',{name:'Setup name'});
    const selected=name=>page.waitForFunction(label=>document.querySelector('#sim-setup strong')?.textContent===label,name);
    const reject=async(name,reason)=>{
      await field.fill(name);await field.press('Enter');
      await page.locator('#web-setup-name-error').filter({hasText:reason}).waitFor();
      assert.equal(await field.getAttribute('aria-invalid'),'true');
    };
    const accept=async name=>{await field.fill(name);await field.press('Enter');await selected(name);};
    const menu=async action=>{await page.click('#sim-setup',{button:'right'});await click('[data-setup-act='+action+']');};
    const names=()=>page.evaluate(async()=>{
      const team=window.TorqueWorkspace,entries=[];
      await team.flush();for await(const key of team.dir.keys())entries.push(key);
      return entries;
    });
    const read=name=>page.evaluate(async label=>{
      const team=window.TorqueWorkspace;
      await team.flush();
      const robot=await team.dir.getDirectoryHandle(label);
      return JSON.parse(await (await (await robot.getFileHandle('Robot.json')).getFile()).text());
    },name);

    await page.goto(url);await click('#web-folder-pick');await click('#robot-setup-tab');
    const demo='Starter Mecanum demo';
    await selected(demo);await click('#sim-setup-new');
    assert.equal(await field.inputValue(),'Robot 2');
    await reject('Starter MECANUM demo',/already|reserves/);
    await reject('RESET',/reserves/);await reject('nul',/Windows/);
    await reject('notes',/already/);await reject('robot 1',/already/);
    await page.screenshot({path:path.join(out,'collision.png')});
    await field.press('Escape');await selected(demo);
    assert.ok(!(await names()).includes('Robot 2'));
    // A sibling directory appears after the prompt opened. Recheck at submit.
    await click('#sim-setup-new');await field.fill('Newcomer');
    await page.evaluate(()=>window.TorqueWorkspace.dir.getDirectoryHandle('NEWCOMER',{create:true}).then(()=>{}));
    await field.press('Enter');await page.locator('#web-setup-name-error').filter({hasText:'already'}).waitFor();
    await accept('Pacific');
    assert.ok(!(await names()).includes('Robot 2'));
    const original=await read('Pacific');
    assert.equal(original.setupName,'Pacific');assert.ok(original.torqueOwner);

    await menu('clone');assert.equal(await field.inputValue(),'Pacific copy');
    await reject('pacific',/already/);await accept('Atlantic');
    assert.notEqual((await read('Atlantic')).setupId,original.setupId);
    await menu('rename');await reject('PACIFIC',/already/);await accept('Atlantic 2');
    assert.equal((await read('Atlantic 2')).setupName,'Atlantic 2');
    assert.ok(!(await names()).includes('Atlantic'));

    // An incoming Robot.json names its setup internally. It never binds the
    // imported robot's checkpoints back to the sender's file.
    const beforeImport=await read('Pacific');
    assert.deepEqual(beforeImport.robot,original.robot);
    await click('#sim-open');assert.equal(await field.inputValue(),'Pacific');
    await click('dialog[open] button.secondary');await selected('Atlantic 2');
    await click('#sim-open');await reject('PACIFIC',/already/);await accept('North Pacific');
    assert.notEqual((await read('North Pacific')).setupId,original.setupId);
    await page.click('#sim-setup-step-robot');await page.fill('#sim-length','15.25');await page.keyboard.press('Tab');
    await click('#sim-use-measurements');
    assert.equal((await read('North Pacific')).robot.length,15.25);
    assert.deepEqual(await read('Pacific'),beforeImport);
    assert.ok(!(await names()).includes('Robot'));
    await page.reload();await click('#robot-setup-tab');await selected('North Pacific');
    assert.equal((await read('North Pacific')).robot.length,15.25);
    assert.deepEqual(errors,[]);
    console.log('PASS: folder names, duplicate and reserved names, live changes, clone, rename, portable robot import and reload.');
  }catch(error){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
