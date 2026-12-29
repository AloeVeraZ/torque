'use strict';
// Built site in isolated Chrome. The USB chooser and every command to the Hub stay in memory.
const {env}=require('./no-robot.cjs');
const path=require('node:path'),fs=require('node:fs');
const shots=path.resolve(__dirname,'../test-results/web-hub-reset');fs.mkdirSync(shots,{recursive:true});
const assert=require('node:assert/strict');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs');

async function run(){
  const server=serve(process.argv[2]||process.env.TORQUE_WEB_DIR,0);
  await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      if(window!==top)return;
      let module,open=null,plugged=false;
      const serial='TESTHUB',listeners=new Set(),emit=why=>{for(const fn of listeners)fn({why});};
      const log=window.resetLog={picked:0,starts:[],writes:[]};
      document.addEventListener('click',e=>{
        if(e.target.closest?.('#hub-reset-start'))log.starts.push(performance.now());
      },true);
      const gone=()=>Object.assign(Error('The Control Hub disconnected.'),{code:'disconnected'});
      const attempted=action=>{
        log.writes.push({at:performance.now(),action});
        if(!log.settings)return 'Error: test stop';
        if(action.startsWith('am start -W'))return 'Status: ok\n';
        if(action.includes('uiautomator dump')){
          const idx=log.taps.length;
          const id=['android:id/title','com.android.settings:id/initiate_master_clear','com.android.settings:id/execute_master_clear'][idx];
          const title=['Factory data reset','Reset tablet','Erase everything'][idx];
          const y=100*(idx+1);
          if(idx===2&&log.blockFinal)return '<hierarchy><node package="com.android.systemui" text="Enter PIN"/></hierarchy>';
          return '<hierarchy><node package="com.android.settings" enabled="true" clickable="true" class="android.widget.Button" resource-id="'+id+'" text="'+title+'" bounds="[10,'+y+'][90,'+(y+40)+']"/></hierarchy>';
        }
        if(action.includes('input tap ')){
          log.taps.push(action.split('input tap ')[1].split(' &&')[0]);return 'tapped';
        }
        throw Error('Unexpected USB action');
      };
      const carrier={kind:'usb',host:'usb',id:'usb:'+serial,serial,
        async shell(command){
          if(!plugged)throw gone();
          if(command.includes('getprop ro.product.model'))
            return ['Control Hub v1.0','REV Robotics',log.otherSerial?'WRONG':serial,'25','1.1.6','rk3328_box','1'].join('\n');
          if(command.startsWith('cat /proc/net/udp '))return 'sl local_address rem_address';
          return attempted(command);
        },
        async push(){throw Error(attempted('push'));},
        async http(){throw Error(attempted('http'));},
        async robocol(){throw Error(attempted('robocol'));}
      };
      const fake={
        supported:true,
        devices:async()=>plugged?[{serial,name:'Control Hub v1.0'}]:[],
        choose:async()=>{log.picked++;return plugged?serial:null;},
        open:async id=>{
          if(!plugged||id!==serial)throw gone();
          if(!open){open=carrier;emit('opened');}
          return open;
        },
        current:()=>open,
        close:()=>{if(!open)return false;open=null;emit('dropped');return true;},
        onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}
      };
      Object.defineProperty(window,'TorqueUsb',{configurable:true,get:()=>module,set(v){module=Object.assign(v,fake);}});
      window.cable=on=>{plugged=on;if(!on)open=null;emit(on?'plugged':'unplugged');};
    });
    const page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.goto(url);await page.click('#web-browser-store');
    const dialog=page.locator('dialog#hub-reset:modal'),confirm=page.locator('#hub-reset-confirm');
    const start=page.locator('#hub-reset-start'),cancel=page.locator('#hub-reset-cancel');
    const choose=page.locator('#hub-reset-choose'),status=page.locator('#hub-reset-status');
    const shot=async name=>{
      for(const width of [1280,390]){
        await page.setViewportSize({width,height:800});
        assert.equal(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1),true);
        await page.screenshot({path:path.join(shots,name+'-'+width+'.png'),animations:'disabled'});
      }
      await page.setViewportSize({width:1280,height:800});
    };
    const log=()=>page.evaluate(()=>window.resetLog);
    const cable=on=>page.evaluate(on=>window.cable(on),on);
    const menu=async()=>{
      await page.click('#more');await page.click('#web-hub-reset');await dialog.waitFor();
      await choose.waitFor();
      assert.match(await dialog.innerText(),/USB[-‑]C/i);
    };
    const countdown=async()=>{
      const before=await log();
      await choose.click();
      await page.locator('#hub-reset-confirm:enabled').waitFor();
      assert.equal((await log()).picked,before.picked+1);
      assert.equal(await confirm.isChecked(),false,'each selection needs fresh confirmation');
      assert.equal(await start.isDisabled(),true);
      if(!before.starts.length)await shot('confirm');
      await confirm.check();await start.click();
      await status.filter({hasText:/\b10\b/}).waitFor();
      assert.equal((await log()).starts.length,before.starts.length+1);
      assert.deepEqual((await log()).writes,[],'no write on selection, acknowledgement or start');
    };

    await menu();
    await shot('prompt');
    assert.equal((await log()).picked,0,'the prompt precedes the USB chooser');
    await cable(true);
    await page.evaluate(()=>{window.resetLog.otherSerial=true;});
    await choose.click();await status.filter({hasText:/could not verify/}).waitFor();
    assert.ok(await start.isHidden());assert.ok(await confirm.isHidden());
    await page.evaluate(()=>{window.resetLog.otherSerial=false;});
    await countdown();
    await cancel.click();await dialog.waitFor({state:'hidden'});
    assert.deepEqual((await log()).writes,[],'cancel prevented reset');
    await menu();await countdown();
    await cable(false);
    await choose.waitFor();
    await status.filter({hasText:/disconnect|plug|cable/i}).waitFor();
    assert.ok(!await start.isVisible()||await start.isDisabled(),'cannot resume after unplug');
    assert.deepEqual((await log()).writes,[],'unplug prevented reset');

    // Keep this same page alive past all three deadlines. A stray earlier timer would issue a write too soon.
    await cable(true);await countdown();
    await page.waitForFunction(()=>window.resetLog.writes.length>0);
    await status.filter({hasText:/Settings/i}).waitFor();
    await cancel.waitFor();
    const {starts,writes}=await log();
    assert.equal(starts.length,3);
    assert.equal(writes.length,1,'the first failure stops all subsequent operations');
    assert.match(writes[0].action,/^am start -W/);
    assert.ok(writes[0].at-starts[2]>=10000,'a full ten seconds elapsed after the final Start');
    // Synthetic Android Settings. No physical device or USB API is ever reached.
    await cancel.click();await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>{window.resetLog.settings=true;window.resetLog.taps=[];window.resetLog.writes=[];});
    await menu();await countdown();await shot('countdown');
    await status.filter({hasText:/sent the reset request/i}).waitFor({timeout:20000});
    assert.deepEqual((await log()).taps,['50 120','50 220','50 320']);
    assert.equal((await log()).writes.filter(r=>r.action.includes('uiautomator dump')).length,4);
    assert.ok(await start.isHidden());await cancel.click();await dialog.waitFor({state:'hidden'});
    // A restriction, PIN prompt or unexpected package must stop before the final press.
    await page.evaluate(()=>{window.resetLog.blockFinal=true;window.resetLog.taps=[];window.resetLog.writes=[];});
    await menu();await countdown();await status.filter({hasText:/No erase was requested/}).waitFor({timeout:20000});
    assert.deepEqual((await log()).taps,['50 120','50 220']);
    await cancel.click();
    assert.deepEqual(errors,[]);
    console.log('web-hub-reset-ui: passed');
  }finally{await browser?.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
