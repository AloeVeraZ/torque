'use strict';
// Setup → Axon Programmer and SWYFT Programmer on the website with simulated programmers and servos: what the bar says, and whether
// Apply can be pressed, after a Cancel, a programmer that resets or never answers, and a servo on the other generation's programmer.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {SimLink:Axon}=require('./fixtures/axon-sim.cjs'),{SimLink:Swyft}=require('./fixtures/swyft-sim.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const output=path.resolve(__dirname,'../test-results/web-programmers');fs.mkdirSync(output,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]&&path.resolve(process.argv[2]),0);await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
    // sim: the programmer plugged in now. gone: it has left USB. silent: it takes messages and never answers.
    async function open(kind,sim){
      const errors=[],x={sim,accept:true},ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
      await ctx.exposeFunction('programmerIO',async bytes=>{const s=x.sim;if(s.gone)return 'lost';if(s.silent)return null;await s.write(Buffer.from(bytes));const r=await s.read(1);return r?[...r]:null;});
      await ctx.addInitScript(()=>{
        const lost=()=>{throw Error('The device has been lost.');};
        const hid=navigator.hid=Object.assign(new EventTarget(),{requestDevice:async()=>[Object.assign(new EventTarget(),{vendorId:0x473,productId:0x13AA,productName:'Test Axon',
          async open(){this.opened=true;},async close(){this.opened=false;},
          async sendReport(id,b){const r=await window.programmerIO([id,...b]);if(r==='lost'){hid.dispatchEvent(Object.assign(new Event('disconnect'),{device:this}));lost();}
            if(r)this.dispatchEvent(Object.assign(new Event('inputreport'),{reportId:id,data:new DataView(new Uint8Array(r.slice(1)).buffer)}));}})]});
        navigator.serial={requestPort:async()=>({getInfo:()=>({usbVendorId:0x10C4,usbProductId:0xEA60}),
          async open(){let line;this.readable=new ReadableStream({start(c){line=c;}});this.writable=new WritableStream({async write(b){const r=await window.programmerIO([...b]);if(r==='lost'){line.error(Error('lost'));lost();}if(r)line.enqueue(new Uint8Array(r));}});},async close(){}})};
      });
      page=x.page=await ctx.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>x.accept?d.accept():d.dismiss());
      const has=x.has=(id,text)=>page.waitForFunction(([id,text])=>document.querySelector(id).innerText.includes(text),[id,text]);
      x.click=s=>page.locator(s).click();x.text=id=>page.locator(id).innerText();x.bar=text=>has(`#${kind}-banner`,text);
      x.connect=()=>x.click(`[data-web-connect=${kind}]`);x.close=async()=>{assert.deepEqual(errors,[]);await ctx.close();};
      x.shot=name=>page.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
      await page.goto(url);await x.click('#web-browser-store');await x.click('#robot-setup-tab');if(!await page.isVisible('#setup-tools'))await x.click('#setup-tools-toggle');
      await x.click(`#setup-tools [data-flow=${kind}]`);await x.connect();return x;
    }
    const live=x=>x.page.locator('#axon-tag[data-good]').waitFor();

    // SWYFT: Cancel is a choice, so Apply stays. A cable lost during the write is said, and forgotten once connected again.
    let x=await open('swyft',new Swyft());await x.has('#swyft-chips','Servo ·');
    await x.click('#swyft-model-speed');await x.click('#swyft-f-reverse-on');
    const apply=async()=>{await x.click('#swyft-apply');await x.click('#swyft-ask-0');};
    x.accept=false;await apply();await x.bar('Ready to write 1 change');assert.equal(await x.page.isEnabled('#swyft-apply'),true);
    x.accept=true;x.sim.gone=true;await apply();await x.bar('Press Connect programmer to connect again.');
    await x.click('#web-device-access .secondary');x.sim=new Swyft();await x.connect();await x.has('#swyft-chips','Servo ·');await x.bar('is ready');await x.close();

    // Axon: the same Cancel, then a programmer that resets during a position test.
    x=await open('axon',new Axon('v2','servo','MAXMK2'));await live(x);await x.bar('Change a setting, then press Apply.');
    await x.click('[data-axon-nudge="-1"][data-for=axon-f-pwm]');x.accept=false;await x.click('#axon-apply');
    await x.bar('Ready to write 1 change');assert.equal(await x.page.isEnabled('#axon-apply'),true);await x.click('#axon-discard');
    x.accept=true;await x.click('[data-view=test]');await x.click('#axon-test-go');await x.has('#axon-test-go','Testing');x.sim.gone=true;
    await x.bar('Press Connect programmer to connect again.');const reset=await x.text('#axon-banner');
    assert.match(reset,/pulled more current than the USB port gives/);assert.doesNotMatch(reset,/by itself/);await x.shot('axon-reset');
    // It comes back locked up: the replug advice takes the place of the reset, which said to press Connect again.
    x.sim=Object.assign(new Axon('v2','servo','MAXMK2'),{silent:true});await x.connect();await x.bar('Unplug it and plug it back in.');
    x.sim=new Axon('v2','servo','MAXMK2');await x.connect();await x.bar('is ready');await x.close();

    // Continuous rotation: a Cancel puts the slider back, and a reset while it spins says why.
    x=await open('axon',new Axon('v2','cr','MAXMK2'));await live(x);await x.click('[data-view=test]');
    const slider=x.page.locator('#axon-drive-speed');x.accept=false;await slider.fill('60');
    await x.page.waitForFunction(()=>document.querySelector('#axon-drive-speed').value==='0');await x.bar('is ready');assert.ok(!x.sim.pulses.some(Boolean),'nothing moved');
    x.accept=true;await slider.fill('60');await x.has('#axon-drive-speed-v','one way');x.sim.gone=true;
    await x.bar('while the servo moved. The servo may have pulled more current');await x.close();

    // It never answers: a replug, not the cable.
    x=await open('axon',Object.assign(new Axon('v2','servo','MAXMK2'),{silent:true}));await x.bar('The programmer is not answering');await x.bar('Unplug it and plug it back in.');await x.close();

    // A V1 servo on the V2 programmer: nothing offers to pick or switch the mode, which the website cannot do.
    x=await open('axon',new Axon('v1','servo','SA81BHMW',{bootOnly:true,pinsReport:true}));
    const honest=async()=>assert.doesNotMatch(await x.page.locator('.axon-tab:has(#axon-banner)').innerText()+await x.page.locator('#axon-ask').innerText(),/switch(ed)? (its |it|here|mode)|Switch mode|under Mode|Servo and Mode|its mode yourself/);
    await x.page.locator('#axon-ask[open]').waitFor();await honest();await x.click('#axon-ask-1');await x.click('#axon-model-max1');
    await x.bar('Press Identify and Torque finds its mode');await x.has('#axon-settings','Press Identify');await honest();await x.shot('axon-v1-on-v2');
    await x.click('#axon-identify');await x.click('#axon-ask-0');await x.page.waitForFunction(()=>document.querySelector('#axon-banner').innerText.includes('in servo mode'),null,{timeout:30000});
    await x.bar('changing its mode needs Axon\'s own software');await honest();await x.close();
    console.log('PASS: Axon and SWYFT programmers on the website: Cancel, resets, reconnecting, no answer, and a servo on the other programmer.');
  }catch(e){await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw e;}
  finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
