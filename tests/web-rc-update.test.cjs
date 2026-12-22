'use strict';
require('./no-robot.cjs');
// web/rc-update.js with a fake cable: nothing here reaches a robot or the internet.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{createHash}=require('node:crypto');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules'),ready=fs.existsSync(path.join(deps,'esbuild'));
const upTest=(name,fn)=>test(name,{skip:ready?false:'Build simulation dependencies first.'},fn);
let code;
const bundle=()=>code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/rc-update.js')],bundle:true,write:false,format:'iife',globalName:'rc',platform:'browser',target:'es2022',
  plugins:[{name:'link',setup(b){b.onResolve({filter:/wifi-link\.js$/},()=>({path:'link',namespace:'link'}));
    b.onLoad({filter:/.*/,namespace:'link'},()=>({loader:'js',contents:'export const idle=c=>c.idle(),restartApp=c=>c.shell("restart app")'}));}}]}).then(r=>r.outputFiles[0].text);
// A fresh module each time, so what GitHub answered is not kept from one test to the next.
async function load(){const ctx={crypto:globalThis.crypto,AbortSignal,setTimeout,clearTimeout,Uint8Array};vm.createContext(ctx);vm.runInContext(await bundle()+';globalThis.rc=rc;',ctx);return ctx.rc.update;}

const dump=(name,code,flags='')=>`    versionCode=${code} minSdk=24\n    versionName=${name}\n    pkgFlags=[ HAS_CODE ${flags}]\n`;
const APK=new TextEncoder().encode('a stand-in for the app'),SUM=createHash('sha256').update(APK).digest('hex'),fileOf=bytes=>({size:bytes.length,arrayBuffer:async()=>bytes.slice().buffer});
const github=(tag='v13.0',sum=SUM)=>async()=>({ok:true,json:async()=>({tag_name:tag,assets:[{name:'FtcRobotController-release.apk',size:54e6,digest:'sha256:'+sum,browser_download_url:'https://github.com/x.apk'}]})});
const REMOTE='/data/local/tmp/torque-robot-controller.apk',PKG='com.qualcomm.ftcrobotcontroller';
const gone=()=>Object.assign(Error('The Control Hub disconnected.'),{code:'disconnected'});
// pm: what each pm install answers in turn, or a function that throws. idle: what each look for an op mode finds.
function hub({now=dump('12.0',63),pm=['Success'],idle=[true],running=true,push,boot='1',size=APK.length,wifi=''}={}){
  const log=[];let looks=0,installs=0,unpm;
  const c={serial:'HUB1',log,idle:async()=>idle[Math.min(looks++,idle.length-1)],
    async push(p,bytes,onSent){log.push('push '+p);if(push)return push();onSent(bytes.length);},
    async shell(cmd){log.push(cmd);if(cmd.startsWith('dumpsys'))return now;
      if(cmd.startsWith('getprop'))return boot+'\n';if(cmd.startsWith('stat'))return size+'\n';if(cmd.startsWith('grep'))return wifi;
      if(cmd.startsWith('pm uninstall')){if(typeof unpm==='function')return unpm();now='';return 'Success\n';}
      if(cmd.startsWith('pm install')){const a=pm[Math.min(installs++,pm.length-1)];if(typeof a==='function')return a();if(/Success/.test(a))now=dump('13.0',70);return a;}return '';}};
  const said=[];return {c,log,said,set unpm(f){unpm=f;},run:async(o={})=>(o.update||await load())(c,{fetch:github(),up:async()=>running,start:async()=>{log.push('wait for app');},progress:t=>said.push(t),...o})};
}
const changes=log=>log.filter(l=>!/^(dumpsys|getprop|stat|grep)/.test(l));

upTest('the version is read, and the newest release asks for its file before anything is sent',async()=>{
  const h=hub(),r=await h.run();
  assert.equal(r.needsFile,true);assert.equal(r.to,'13.0');assert.equal(r.url,'https://github.com/x.apk');assert.equal(r.serial,'HUB1');
  assert.match(r.message,/The Control Hub has Robot Controller 12\.0\. Download the new one \(54 MB\)/);
  assert.match(r.message,/checksum GitHub lists for 13\.0, because Torque has none of its own/,'a version Torque has no sum for says so');
  assert.deepEqual(changes(h.log),[]);
  const current=hub({now:dump('13.0',70)});assert.deepEqual({...await current.run()},{upToDate:true,versionName:'13.0'});
  assert.deepEqual(changes(current.log),[`rm -f ${REMOTE}`],'an app that runs is left running');
});
upTest('a file whose checksum is wrong is refused before any push, and may be chosen again',async()=>{
  for(const file of [fileOf(new Uint8Array(9)),{size:3e8,arrayBuffer:async()=>{throw Error('read');}}]){
    const h=hub(),r=await h.run({file});assert.equal(r.needsFile,true);assert.match(r.problem,/not FIRST’s FtcRobotController-release\.apk for version 13\.0.*nothing was sent/);assert.deepEqual(changes(h.log),[]);}
  const h=hub(),r=await h.run({file:{size:9,arrayBuffer:async()=>{throw Error('NotReadable');}}});assert.match(r.problem,/could not read that file/);assert.deepEqual(changes(h.log),[]);
});
upTest('a GitHub answer for a release Torque knows must carry its checksum',async()=>{
  const r=await hub({now:dump('11.0',60)}).run({fetch:github('v12.0',SUM),file:fileOf(APK)});
  assert.equal(r.needsFile,true);assert.match(r.problem,/version 12\.0/);assert.match(r.url,/^https:\/\/github\.com\/FIRST-Tech-Challenge\//);
});
upTest('the right file is copied, installed and removed, and the app starts again, in that order',async()=>{
  const h=hub(),r=await h.run({file:fileOf(APK)});
  assert.deepEqual({...r},{installed:true,versionName:'13.0'});
  assert.deepEqual(h.log,[`dumpsys package ${PKG}`,`rm -f ${REMOTE}`,`push ${REMOTE}`,`stat -c %s ${REMOTE}`,`am force-stop ${PKG}`,`pm install -r -g ${REMOTE}`,`rm -f ${REMOTE}`,'restart app','wait for app',`dumpsys package ${PKG}`,"grep '^name=' /sdcard/FIRST/settings/torque/wifi.properties 2>/dev/null"]);
  assert.ok(h.said.includes('Copying to the Control Hub 100%'));
});
upTest('what pm says becomes a sentence, and the app that is there starts again',async()=>{
  for(const [pm,words] of [['Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]',/out of storage\. Delete old files/],['Failure [INSTALL_FAILED_INTERNAL_ERROR]',/did not take the Robot Controller app: Failure \[INSTALL_FAILED_INTERNAL_ERROR\]\./],['',/no reason given/]]){
    const h=hub({pm:[pm]});await assert.rejects(h.run({file:fileOf(APK)}),e=>words.test(e.message)&&!/already removed/.test(e.message));
    assert.deepEqual(h.log.slice(-2),[`rm -f ${REMOTE}`,'restart app']);}
  await assert.rejects(hub({push:async()=>{throw Error('write failed: No space left on device');}}).run({file:fileOf(APK)}),/out of storage/);
});
upTest('an app that cannot be updated in place is removed only after a second press',async()=>{
  for(const why of ['UPDATE_INCOMPATIBLE: signatures do not match','VERSION_DOWNGRADE']){
    const h=hub({pm:[`Failure [INSTALL_FAILED_${why}]`,`Failure [INSTALL_FAILED_${why}]`,'Success']}),ask=await h.run({file:fileOf(APK)});
    assert.equal(ask.needsReplace,true);assert.match(ask.message,/any team code built in Android Studio\. Configurations, OnBot Java and Blocks programs stay/);
    assert.ok(!h.log.some(l=>l.startsWith('pm uninstall')));
    assert.equal((await h.run({file:fileOf(APK),replace:true,serial:'HUB1'})).installed,true);assert.equal(h.log.filter(l=>l.startsWith('pm uninstall')).length,1);}
  // An Android Studio build is known before the file is asked for.
  const h=hub({now:dump('12.0',63,'DEBUGGABLE ')}),ask=await h.run({file:fileOf(APK)});
  assert.equal(ask.needsReplace,true);assert.match(ask.message,/built in Android Studio/);assert.deepEqual(changes(h.log),[]);
  await h.run({file:fileOf(APK),replace:true});assert.deepEqual(h.log.filter(l=>l.startsWith('pm')),[`pm uninstall ${PKG}`,`pm install -r -g ${REMOTE}`]);
  // Agreed for one hub, never done to another.
  const other=hub();await assert.rejects(other.run({file:fileOf(APK),replace:true,serial:'HUB2'}),/different Control Hub/);assert.deepEqual(other.log,[]);
  // Removed, and then the install fails: it says the hub has no app now.
  await assert.rejects(hub({now:dump('12.0',63,'DEBUGGABLE '),pm:['Failure [X]']}).run({file:fileOf(APK),replace:true}),/already removed, so the hub has no Robot Controller app now/);
});
upTest('an op mode refuses it, also one started during the copy; an app that is not running does not',async()=>{
  let h=hub({idle:[false]});await assert.rejects(h.run({file:fileOf(APK)}),/An op mode is running/);assert.deepEqual(h.log,[]);
  h=hub({idle:[true,false]});await assert.rejects(h.run({file:fileOf(APK)}),/An op mode is running/);
  assert.deepEqual(changes(h.log),[`rm -f ${REMOTE}`,`push ${REMOTE}`,`rm -f ${REMOTE}`],'the app is neither closed nor changed');
  // Too old an app to say is updated; one that does not answer is left alone.
  h=hub();h.c.idle=async()=>{throw Error('This robot runs an FTC SDK older than this app supports (Robocol 111).');};assert.equal((await h.run({file:fileOf(APK)})).installed,true);
  h=hub();h.c.idle=async()=>{throw Error('The robot did not say whether an op mode is running.');};await assert.rejects(h.run({file:fileOf(APK)}),/did not say/);assert.deepEqual(h.log,[]);
  h=hub({idle:[false],running:false});assert.equal((await h.run({file:fileOf(APK)})).installed,true);
});
upTest('a cable pulled during the copy or the install says so, and the next try removes the file first',async()=>{
  let h=hub({push:async()=>{throw gone();}});await assert.rejects(h.run({file:fileOf(APK)}),/before the whole file was copied, so its Robot Controller app was not changed/);
  assert.equal(h.log.at(-1),`push ${REMOTE}`,'nothing more is asked of a hub that has gone');
  h=hub({pm:[()=>{throw gone();},'Success']});await assert.rejects(h.run({file:fileOf(APK)}),/the update may not have finished/);assert.match(h.log.at(-1),/^pm install/);
  h.log.length=0;await h.run({file:fileOf(APK)});assert.deepEqual(changes(h.log).slice(0,2),[`rm -f ${REMOTE}`,`push ${REMOTE}`]);
});
upTest('GitHub out of answers: it says so, and still updates to the release Torque knows',async()=>{
  const limited=async()=>({ok:false,status:403});
  const r=await hub({now:dump('11.0',60)}).run({fetch:limited});assert.equal(r.to,'12.0');assert.match(r.note,/this network has used them up.*try again in an hour/);assert.match(r.message,/against FIRST’s release/);
  const same=await hub().run({fetch:limited});assert.equal(same.upToDate,true);assert.match(same.note,/used them up.*The Control Hub has 12\.0\./);
  assert.match((await hub({now:dump('11.0',60)}).run({fetch:async()=>{throw Error('offline');}})).note,/GitHub did not answer/);
});
upTest('after a cable pulled mid-install, the next press removes the copy and starts the app it left closed',async()=>{
  const h=hub({now:dump('13.0',70),running:false}),r=await h.run();
  assert.equal(r.upToDate,true);assert.deepEqual(changes(h.log),[`rm -f ${REMOTE}`,'restart app','wait for app']);
});
upTest('an uninstall the cable cuts sends no install, and says the old app may be gone',async()=>{
  const h=hub({now:dump('12.0',63,'DEBUGGABLE ')});h.unpm=()=>{throw gone();};
  await assert.rejects(h.run({file:fileOf(APK),replace:true}),/while the old app was being removed, so the hub may have no Robot Controller app now\./);
  assert.match(h.log.at(-1),/^pm uninstall/,'nothing more is sent');
});
upTest('a cable pulled between the copy and the install, or before the app starts, is said as the cable',async()=>{
  let h=hub(),looks=0;h.c.idle=async()=>{if(looks++)throw gone();return true;};
  await assert.rejects(h.run({file:fileOf(APK)}),/after the file was copied and before the app was installed, so its Robot Controller app was not changed/);
  await assert.rejects(hub().run({file:fileOf(APK),start:async()=>{throw gone();}}),/is installed, but the USB connection ended before it started/);
});
upTest('a copy that is not whole never replaces the app',async()=>{
  const h=hub({size:3,now:dump('12.0',63,'DEBUGGABLE ')});await assert.rejects(h.run({file:fileOf(APK),replace:true}),/did not arrive whole.*was not changed/);
  assert.ok(!h.log.some(l=>/^(pm|am)/.test(l)));assert.equal(h.log.at(-1),`rm -f ${REMOTE}`);
});
upTest('a hub still starting is not said to have no app',async()=>{
  await assert.rejects(hub({now:'Unable to find package',boot:''}).run({file:fileOf(APK)}),/still starting up\. Wait a minute, then press Update Robot Controller again/);
  assert.equal((await hub({now:'Unable to find package'}).run()).needsFile,true);
});
upTest('a file that passed is kept after a failed try for that hub only, and forgotten once installed',async()=>{
  const update=await load(),h=hub({pm:['Failure [X]','Success']});await assert.rejects(h.run({update,file:fileOf(APK)}),/did not take/);
  const other=hub();other.c.serial='HUB2';assert.equal((await other.run({update})).needsFile,true);
  assert.equal((await h.run({update})).installed,true);assert.equal((await hub().run({update})).needsFile,true);
});
upTest('a robot with a saved Wi-Fi is said to have one',async()=>{
  assert.equal((await hub({wifi:'name=School\n'}).run({file:fileOf(APK)})).wifi,true);
});
