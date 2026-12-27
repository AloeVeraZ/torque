'use strict';
// Build the prepared checkout once. Never fetch dependencies or test the hosted site.
const {env}=require('../tests/no-robot.cjs');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const out=path.join(root,'test-results/web');
const files=fs.readdirSync(path.join(root,'tests')).sort();
const units=files.filter(f=>/^web-.*\.test\.cjs$/.test(f)||f==='test-isolation.test.cjs');
const ui=files.filter(f=>/^web.*-ui\.cjs$/.test(f));
const local=env();
delete local.TORQUE_WEB_ORIGIN;
delete local.ELECTRON_RUN_AS_NODE;
const webTools=path.join(root,'.cache/web-tests/node_modules/playwright-core');
local.DECK_PLAYWRIGHT||=fs.existsSync(webTools)?webTools:path.join(root,'.cache/playwright/node_modules/playwright-core');
// The shell and entry tests share a bundled Chromium when available. Tests
// specific to the installed Chrome channel continue to exercise that browser.
if(!local.TORQUE_CHROMIUM){
  try{
    const executable=require(local.DECK_PLAYWRIGHT).chromium.executablePath();
    if(fs.existsSync(executable))local.TORQUE_CHROMIUM=executable;
  }catch(error){console.warn('Playwright unavailable:',error.message);}
}

const report=[];
function save(){
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
}
async function run(name,args){
  const log=name+'.log',start=Date.now();
  console.log('Running',name);
  const fd=fs.openSync(path.join(out,log),'w');
  let status='failed';
  try{
    // Hub Wi-Fi exercises the full minute waiting for readiness, a 40-second
    // recovery and multiple restarts. The scenario takes over five minutes.
    const timeout=name==='web-hub-wifi-ui.cjs'?480000:300000;
    const child=spawn(process.execPath,args,{cwd:root,env:local,stdio:['ignore',fd,fd],timeout});
    const [code,signal]=await require('node:events').once(child,'close');
    if(code===0)status='passed';
    else fs.writeSync(fd,'\nExited with '+(signal||code)+'\n');
  }catch(error){
    fs.writeSync(fd,error.stack+'\n');
  }finally{fs.closeSync(fd);}
  report.push({name,status,log,durationMs:Date.now()-start});
  save();
  console.log(status,name);
  return status==='passed';
}

(async()=>{
  fs.mkdirSync(out,{recursive:true});
  const built=await run('build',['tools/web.cjs','--build'])&&await run('package',['tools/package-web.cjs']);
  // Unit checks can still run after a failed build. Never use a stale site.
  const queue=units.map(name=>({name,args:['--test','tests/'+name]}));
  if(built)for(const name of ui)queue.push({name,args:['tests/'+name]});
  else for(const name of ui)report.push({name,status:'skipped',reason:'Build failed'});
  async function worker(){
    while(queue.length){
      const {name,args}=queue.shift();
      await run(name,args);
    }
  }
  await Promise.all([worker(),worker()]);
  save();
  const failed=report.filter(r=>r.status==='failed');
  console.log(units.length+' unit suites, '+ui.length+' UI suites. See test-results/web/report.json');
  for(const result of failed)console.error('Failed:',result.name,'see test-results/web/'+result.log);
  if(failed.length)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
