'use strict';
// A disposable profile on loopback only. No device access or real team files.
const {env} = require('./no-robot.cjs');
const {isolate} = require('./fixtures/web-browser.cjs');
const {chromium} = require(process.env.DECK_PLAYWRIGHT || '../.cache/playwright/node_modules/playwright-core');
const {serve} = require('../tools/web.cjs');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const os = require('node:os'), crypto = require('node:crypto');
const results = path.resolve(__dirname,'../test-results/web');

(async () => {
  const server = serve(undefined,0);
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(),'torque-files-'));
  let browser;
  try {
    fs.mkdirSync(results,{recursive:true});
    await new Promise(resolve=>server.once('listening',resolve));
    const url = 'http://127.0.0.1:'+server.address().port+'/torque/';
    browser = await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx = await browser.newContext({viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    const click = selector=>page.locator(selector).click();
    const shot = name=>page.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    async function choose(selector,files) {
      const picker = page.waitForEvent('filechooser');
      await click(selector);
      await (await picker).setFiles(files);
    }
    async function download(selector) {
      const event = page.waitForEvent('download');
      await click(selector);
      const file = await event;
      return {name:file.suggestedFilename(),buffer:fs.readFileSync(await file.path()),mimeType:'application/octet-stream'};
    }
    await page.goto(url);
    await click('#web-browser-store');
    await page.locator('#web-offline').filter({hasText:'Ready offline'}).waitFor();
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    await click('#web-maintenance summary');
    await click('#web-backup');
    const folder = path.join(workspace,'TeamCode');
    fs.mkdirSync(path.join(folder,'src'),{recursive:true});
    fs.writeFileSync(path.join(folder,'src','Drive.java'),'class Drive {}');
    fs.writeFileSync(path.join(folder,'robot.xml'),'<Robot/>');
    fs.writeFileSync(path.join(folder,'TeleOp.blk'),'<xml/>');
    await choose('#archive-folder',folder);
    await page.locator('#archive-save').waitFor();
    const zip = await download('#archive-save');
    await click('#archive-clear');
    await choose('#archive-open',zip);
    await page.locator('#archive-status').filter({hasText:'ZIP checksums passed'}).waitFor();
    await page.selectOption('#archive-list','TeamCode/src/Drive.java');
    await shot('backup');
    const drive = await download('#archive-download');
    assert.equal(drive.name,'Drive.java');
    assert.equal(drive.buffer.toString(),'class Drive {}');
    await click('#web-backup-dialog form button');
    await click('#web-packages');
    const sample = {name:'Practice-update.zip',buffer:zip.buffer,mimeType:'application/zip'};
    const hash = crypto.createHash('sha256').update(sample.buffer).digest('hex');
    await choose('#package-choose',sample);
    await page.locator('#package-status').filter({hasText:'Saved in this browser'}).waitFor();
    await page.reload();
    await click('#web-maintenance summary');
    await click('#web-packages');
    await page.locator('#package-summary').filter({hasText:hash}).waitFor();
    await page.fill('#package-reference','0'.repeat(64));
    assert.equal(await page.isDisabled('#package-download'),true);
    await page.fill('#package-reference',hash);
    await shot('packages');
    const copy = await download('#package-download');
    assert.equal(copy.name,sample.name);
    assert.deepEqual(copy.buffer,sample.buffer);
    page.once('dialog',dialog=>dialog.dismiss());
    await click('#package-delete');
    assert.ok(await page.isVisible('#package-download'));
    page.once('dialog',dialog=>dialog.accept());
    await click('#package-delete');
    await page.locator('#package-choose').waitFor();
    await page.reload();
    await click('#web-maintenance summary');
    await click('#web-packages');
    await page.locator('#package-choose:enabled').waitFor();
    assert.ok(await page.isHidden('#package-download'));
    assert.deepEqual(errors,[]);
    console.log('Offline folder ZIP, selected file, update storage across reload, download and confirmed removal passed.');
  } finally {
    await browser?.close();
    server.close();
    fs.rmSync(workspace,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
