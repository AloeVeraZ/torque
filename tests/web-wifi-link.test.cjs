'use strict';
require('./no-robot.cjs');
// web/wifi-link.js puts Torque's Wi-Fi link on a hub by itself over the cable: it must leave a hub alone while an op mode runs, while
// the team's code fails to build, or once the link answers, and a build it breaks must take the file off again.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules');
let code;
function bundle(){
  const wire={name:'wire',setup(b){b.onResolve({filter:/robot-wire\.js$/},()=>({path:'wire',namespace:'wire'}));
    b.onLoad({filter:/.*/,namespace:'wire'},()=>({loader:'js',contents:'module.exports={session:(c,task)=>c.session(task)}'}));}};
  return code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/wifi-link.js')],bundle:true,write:false,format:'iife',
    globalName:'link',platform:'browser',target:'es2022',loader:{'.java':'text'},plugins:[wire]}).then(r=>r.outputFiles[0].text);
}
const SOURCE=fs.readFileSync(path.join(__dirname,'../src/onbot/TorqueLink.java'),'utf8');
// A hub's web server and shell as OnBot Java and the Robot Controller app answer them.
function hub(serial,{helper=false,teamFails=false,running=[false],buildOk=[true]}={}){
  const log=[];let builds=0,idle=0,file=null;
  const status=()=>({completed:true,running:false,successful:teamFails?false:true,startTimestamp:teamFails?5:builds?100+builds:-1});
  const http=async(method,p,body)=>{log.push(method+' '+p.split('?')[0]);
    if(p==='/torque/ping')return helper?{status:200,text:'{"torque":1}'}:{status:500,text:'Mime type unknown'};
    if(p==='/java/build/status'){const s=status();if(builds)s.successful=buildOk[Math.min(builds-1,buildOk.length-1)];return {status:200,text:JSON.stringify(s)};}
    if(p==='/java/build/start'){builds++;return {status:200,text:String(100+builds)};}
    if(p.startsWith('/java/file/get'))return file===null?{status:404,text:''}:{status:200,text:file};
    if(p.startsWith('/java/file/save')){file=decodeURIComponent(body.slice(5));return {status:200,text:'{}'};}
    if(p==='/java/file/delete'){file=null;return {status:200,text:'{"success":"true"}'};}
    return {status:404,text:''};};
  const session=async task=>{const r=running[Math.min(idle++,running.length-1)];if(r==='down')throw Error('The robot did not answer.');
    return task({ds:{state:{opModeState:r?'running':'stopped',activeOpMode:r?'TeamAuto':'$Stop$Robot$'}},until:async()=>{}});};
  return {serial,http,session,shell:async cmd=>{log.push('shell '+cmd.split(' ')[0]+' '+cmd.split(' ')[1]);return '';},log,file:()=>file};
}
// Each load is a fresh module, so "once per hub per visit" starts over; the 1 s build poll runs at once.
async function load(){const vm=require('node:vm'),ctx={console:{warn(){}},setTimeout:f=>setTimeout(f,0)};
  vm.createContext(ctx);vm.runInContext(await bundle()+';globalThis.link=link;',ctx);return ctx.link;}
const linkTest=(name,fn)=>test(name,{skip:fs.existsSync(path.join(deps,'esbuild'))?false:'Build simulation dependencies first.'},fn);

linkTest('a hub without the link gets it, built, then the Robot Controller app restarts',async()=>{
  const {putWifiLink}=await load(),h=hub('A');
  assert.equal(await putWifiLink(h),true);
  assert.equal(h.file(),SOURCE,'the whole TorqueLink.java, byte for byte');
  assert.ok(h.log.includes('POST /java/file/save')&&h.log.includes('GET /java/build/start'));
  assert.equal(h.log.at(-1),'shell am force-stop','restarted last, after the build');
  assert.equal(await putWifiLink(h),undefined,'once per hub per visit');
});
linkTest('a hub whose link answers is left alone',async()=>{
  const {putWifiLink}=await load(),h=hub('B',{helper:true});
  await putWifiLink(h);assert.deepEqual([...h.log],['GET /torque/ping']);
});
linkTest('the team’s code failing to build: nothing is added',async()=>{
  const {putWifiLink}=await load(),h=hub('C',{teamFails:true});
  await putWifiLink(h);assert.ok(!h.log.some(l=>/save|build\/start|shell/.test(l)));
});
linkTest('an op mode running: nothing is written, and a later read tries again',async()=>{
  const {putWifiLink}=await load(),h=hub('D',{running:[true,false,false]});
  assert.notEqual(await putWifiLink(h),true);assert.ok(!h.log.some(l=>/save|build\/start|shell/.test(l)));
  assert.equal(await putWifiLink(h),true,'tried again once the op mode stopped');
});
linkTest('an op mode started during the build: no restart now, a later read restarts',async()=>{
  const {putWifiLink}=await load(),h=hub('E',{running:[false,true,false,false]});
  assert.notEqual(await putWifiLink(h),true);assert.ok(!h.log.some(l=>/^shell/.test(l)),'never restarted under a running op mode');
  assert.equal(await putWifiLink(h),true);assert.equal(h.log.filter(l=>/build\/start/.test(l)).length,1,'the file already there is not built again');
});
linkTest('a build that fails takes the file off and builds again, so the team’s op modes come back',async()=>{
  const {putWifiLink}=await load(),h=hub('F',{buildOk:[false,true]});
  assert.notEqual(await putWifiLink(h),true);
  assert.equal(h.file(),null);assert.equal(h.log.filter(l=>/build\/start/.test(l)).length,2);assert.ok(!h.log.some(l=>/^shell/.test(l)));
});
linkTest('the Robot Controller app not answering yet: nothing is written, and a later read tries again',async()=>{
  const {putWifiLink}=await load(),h=hub('G',{running:['down',false,false]});
  assert.equal(await putWifiLink(h),false);assert.ok(!h.log.some(l=>/save|build\/start|shell/.test(l)));
  assert.equal(await putWifiLink(h),true);
});
