'use strict';
// Self Inspect → Inspect Driver Station on the website's own Driver Station page, with a stand-in for the page around it: choosing a Driver Hub,
// waiting for its tap, its rows, and a problem. The cable itself is tests/driver-hub.test.cjs.
const {env}=require('./no-robot.cjs'),{isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core'),{serve}=require('../tools/web.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),results=path.resolve(__dirname,'../test-results/web-driver-hub');fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port+'/torque/';let browser;
  try{
    const executablePath=process.env.TORQUE_CHROMIUM;browser=await chromium.launch({...(executablePath?{executablePath}:{channel:'chrome'}),env:env()});
    for(const [size,viewport] of [['desktop',{width:1180,height:760}],['narrow',{width:390,height:760}]]){
      const ctx=await browser.newContext({viewport});await isolate(ctx,base);
      await ctx.addInitScript(()=>{
        const calls=window.calls=[],notes=new Set();let answer;window.say=t=>notes.forEach(fn=>fn(t));window.answer=v=>answer(v);
        const host={info:async()=>({name:'24038-RC',host:'10.0.0.5',address:'10.0.0.5',ssid:'',controllerCount:2,theme:'dark',look:null}),onDriverHubNote:fn=>{notes.add(fn);return()=>notes.delete(fn);},
          inspectDriverHub:async()=>{calls.push('read');return {found:false};},chooseDriverHub:()=>{calls.push('choose');return new Promise(r=>{answer=r;});}};
        window.ftcHost=new Proxy(host,{get:(t,k)=>k in t?t[k]:/^on[A-Z]/.test(k)?()=>()=>{}:['updateRobotController','controllerInput'].includes(k)?undefined:async()=>null});
      });
      const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(8000);await p.goto(base+'ftc/index.html');
      const shot=async name=>{assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflows');await p.screenshot({path:path.join(results,`${size}-${name}.png`),animations:'disabled'});};
      const report=p.locator('#inspect-report'),has=text=>report.getByText(text).first().waitFor();
      await p.click('#ds-more');await p.click('#menu-inspect');await p.click('#inspect-ds');
      await has('press Choose Driver Hub');await shot('none');
      const choose=p.getByRole('button',{name:'Choose Driver Hub'});await choose.click();assert.deepEqual(await p.evaluate(()=>calls),['read','choose']);
      await p.evaluate(()=>say('Look at the Driver Hub’s screen, then tap Allow.'));await report.locator('.notice.warn').waitFor();await shot('waiting');
      await p.evaluate(()=>answer({found:true,serial:'DH1',report:{mfr:'REV Robotics',mdl:'Driver Hub',os:'10',sdk:29,dhOs:'1.2.0',dhOsNum:21,bat:.91,bt:false,loc:true,wfEn:true,wfConn:true,connectedToName:'24038-RC',name:'24038-DS',networks:['24038-RC','School Guest'],rcIn:false,dsIn:true,aVmj:12,aVmn:0,aVpt:0,bldTs:'2026-09'}}));
      await has('1 thing fails inspection');await has(/School Guest/);await has(/R711\.D/);await has('1.2.0');await has('91%');await shot('rows');
      // A problem is the first and only thing under the title.
      await choose.click();await p.evaluate(()=>answer({found:false,problem:'The Driver Hub didn’t answer over USB.'}));await report.locator('.notice.bad').waitFor();
      assert.equal(await report.locator(':scope > *').count(),1);await shot('problem');
      // An answer that lands after the page moved to the robot's report stays off it.
      await choose.click();await p.click('#page-back');await p.click('#inspect-rc');await p.evaluate(()=>answer({found:false,problem:'late'}));await has('Not connected');assert.equal(await report.getByText('late').count(),0);
      assert.deepEqual(errors,[]);await ctx.close();
    }
    console.log('Driver Hub inspection page passed.');
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
