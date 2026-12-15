'use strict';
// The Mac update path: where a development copy installs, update folders that delete completely (inside Electron too), and
// the real update-install.sh against fixture bundles in a temp folder. Nothing here opens an app, restarts the Dock or
// touches /Applications or ~/Applications, and every bundle it makes is unregistered from LaunchServices and deleted.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync,spawn,spawnSync}=require('node:child_process');
const {macInstalled,checkWritable,prepareInstall,pruneStages}=require('../src/updater.cjs');
const LSREGISTER='/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',mac=process.platform==='darwin';
const electron=path.join(__dirname,'../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),checkout=path.resolve(__dirname,'..');
const temp=(t,prefix)=>{const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),prefix)));t.after(()=>forget(dir));return dir;};
// Every .app under dir is unregistered (the script registers what it installs) before the folder goes.
const apps=dir=>mac?spawnSync('/usr/bin/find',[dir,'-name','*.app','-type','d','-prune','-print0']).stdout.toString().split('\0').filter(Boolean):[];
function forget(dir){spawnSync('/bin/chmod',['-R','u+w',dir]);for(const a of apps(dir))spawnSync(LSREGISTER,['-u',a]);fs.rmSync(dir,{recursive:true,force:true});}
// A bundle the script and codesign accept: a real (copied) executable, an icon file and the app's package.json.
// broken: an Info.plist codesign can't read (errSecCoreFoundationUnknown), so signing fails.
function bundle(at,{version,icon='tau',broken=false}){const c=path.join(at,'Contents'),r=path.join(c,'Resources');fs.mkdirSync(path.join(c,'MacOS'),{recursive:true});fs.mkdirSync(path.join(r,'app'),{recursive:true});
  fs.writeFileSync(path.join(c,'Info.plist'),broken?'garbage':`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.torque.update-fixture</string><key>CFBundleExecutable</key><string>Electron</string><key>CFBundleIconFile</key><string>deck.icns</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleName</key><string>Torque fixture</string></dict></plist>\n`);
  fs.copyFileSync('/usr/bin/true',path.join(c,'MacOS','Electron'));fs.chmodSync(path.join(c,'MacOS','Electron'),0o755);fs.writeFileSync(path.join(r,'deck.icns'),icon);fs.writeFileSync(path.join(r,'default_app.asar'),'not a real archive');
  fs.writeFileSync(path.join(r,'app','package.json'),JSON.stringify({name:'deck-driver-station',version}));return at;}
const version=app=>JSON.parse(fs.readFileSync(path.join(app,'Contents/Resources/app/package.json'))).version;
const devCopy={appPath:checkout,executable:electron,platform:'darwin',development:true};

test('a Mac development copy installs into Torque.app, then Deck Driver Station.app, in /Applications and then ~/Applications',()=>{
  const roots=['/Sys','/Users/someone/Applications'],has=list=>p=>list.includes(p),at=(r,n)=>path.posix.join(r,n);
  assert.equal(macInstalled({roots,exists:has([at(roots[0],'Torque.app'),at(roots[0],'Deck Driver Station.app'),at(roots[1],'Torque.app')])}),'/Sys/Torque.app');
  assert.equal(macInstalled({roots,exists:has([at(roots[0],'Deck Driver Station.app'),at(roots[1],'Torque.app')])}),'/Sys/Deck Driver Station.app','a Mac with only the older bundle updates that one');
  assert.equal(macInstalled({roots,exists:has([at(roots[1],'Torque.app'),at(roots[1],'Deck Driver Station.app')])}),'/Users/someone/Applications/Torque.app');
  assert.equal(macInstalled({roots,exists:has([at(roots[1],'Deck Driver Station.app')])}),'/Users/someone/Applications/Deck Driver Station.app');
  assert.equal(macInstalled({roots,exists:has([])}),'/Users/someone/Applications/Torque.app','a fresh install goes to ~/Applications');
  if(!process.env.DECK_TEST_APPLICATIONS)assert.equal(macInstalled({home:'/Users/someone',exists:()=>false}),'/Users/someone/Applications/Torque.app','the folders are /Applications and the home folder\'s Applications');
});
test('a folder or app this account cannot change is named before the app quits',()=>{
  const exists=p=>['/Applications','/Applications/Torque.app','/Users/someone'].includes(p);
  assert.throws(()=>checkWritable('/Applications/Torque.app',{exists,writable:()=>false}),{message:"Torque can't replace /Applications/Torque.app because this account can't change /Applications. Move Torque into a folder you can change, such as Applications in your home folder, and try again."});
  assert.throws(()=>checkWritable('/Applications/Torque.app',{exists,writable:p=>p==='/Applications'}),/can't replace \/Applications\/Torque\.app because this account can't change that app\./);
  // A new ~/Applications is made inside the home folder, so that is the folder that must be changeable.
  assert.throws(()=>checkWritable('/Users/someone/Applications/Torque.app',{exists,writable:p=>p!=='/Users/someone'}),/can't install \/Users\/someone\/Applications\/Torque\.app because this account can't change \/Users\/someone\./);
  checkWritable('/Users/someone/Applications/Torque.app',{exists,writable:()=>true});
});
test('a development copy stops with that message before unpacking anything',{skip:process.platform==='win32'?'Windows folders ignore chmod':process.getuid?.()===0&&'root can write anywhere'},async t=>{
  const root=temp(t,'torque-devcopy-'),locked=path.join(root,'Applications'),folder=path.join(root,'stage');fs.mkdirSync(path.join(locked,'Torque.app'),{recursive:true});fs.mkdirSync(folder);fs.chmodSync(locked,0o555);
  await assert.rejects(prepareInstall({folder,version:'2.4.42',kind:'full',file:path.join(folder,'x.zip')},{...devCopy,roots:[locked]}),new RegExp(`can't replace ${locked}/Torque\\.app because this account can't change ${locked}\\.`));
  assert.ok(!fs.existsSync(path.join(folder,'extracted')));
});
test('only a development copy takes the Mac route; any other layout, or an App package, is refused',async t=>{
  const root=temp(t,'torque-devcopy-'),folder=path.join(root,'stage');fs.mkdirSync(folder);fs.mkdirSync(path.join(root,'Applications'));
  await assert.rejects(prepareInstall({folder,version:'2.4.42',kind:'full',file:path.join(folder,'x.zip')},{...devCopy,development:false,roots:[path.join(root,'Applications')]}),/development copy/,'a packaged copy in an odd layout never installs into Applications');
  await assert.rejects(prepareInstall({folder,version:'2.4.42',kind:'app',file:path.join(folder,'x.tar.gz')},{...devCopy,roots:[path.join(root,'Applications')]}),/development copy/,'an App package needs an installed runtime');
  assert.ok(!fs.existsSync(path.join(folder,'extracted')));
});
test('a Mac development copy prepares the downloaded zip for the installed app, never the checkout',{skip:!mac&&'macOS only'},async t=>{
  const root=temp(t,'torque-devcopy-'),sys=path.join(root,'Applications'),user=path.join(root,'home','Applications'),pkg=path.join(root,'pkg');fs.mkdirSync(sys);
  bundle(path.join(pkg,'Torque.app'),{version:'2.4.42'});const zip=path.join(pkg,'DeckDriverStation-2.4.42-macOS-arm64.zip');
  execFileSync('/usr/bin/ditto',['-c','-k','--keepParent',path.join(pkg,'Torque.app'),zip]);// the release zip holds Torque.app at its top
  const prepare=async(name,opts={})=>{const folder=path.join(root,name);fs.mkdirSync(folder);fs.copyFileSync(zip,path.join(folder,path.basename(zip)));return prepareInstall({folder,file:path.join(folder,path.basename(zip)),version:'2.4.42',kind:'full'},{...devCopy,roots:[sys,user],...opts});};
  fs.mkdirSync(path.join(user,'Deck Driver Station.app'),{recursive:true});
  const prepared=await prepare('s1',{pid:1234});assert.equal(prepared.plan.destination,path.join(user,'Deck Driver Station.app'));assert.equal(prepared.plan.source,path.join(root,'s1','extracted','Torque.app'));assert.equal(prepared.plan.pid,1234);assert.ok(fs.existsSync(prepared.script));
  fs.rmSync(path.join(user,'Deck Driver Station.app'),{recursive:true});
  assert.equal((await prepare('s2')).plan.destination,path.join(user,'Torque.app'),'with no Torque anywhere');
  // Bytes that are not a zip fail before anything moves (tests/ui.cjs relies on this).
  const bad=path.join(root,'s3');fs.mkdirSync(bad);fs.writeFileSync(path.join(bad,'x.zip'),'not a zip');
  await assert.rejects(prepareInstall({folder:bad,file:path.join(bad,'x.zip'),version:'2.4.42',kind:'full'},{...devCopy,roots:[sys,user]}),/could not be unpacked/);
});

// A stage as an update leaves it: the previous app with Electron's default_app.asar, its log, and an old time.
function stage(root,name,hours,{log=true,now,plan,extra=true}){const d=path.join(root,'updates',name),r=path.join(d,'previous.app','Contents','Resources');fs.mkdirSync(r,{recursive:true});
  const real=path.join(path.dirname(path.dirname(electron)),'Resources','default_app.asar');if(fs.existsSync(real))fs.copyFileSync(real,path.join(r,'default_app.asar'));else fs.writeFileSync(path.join(r,'default_app.asar'),'asar');
  if(log)fs.writeFileSync(path.join(d,'install.log'),'log');if(plan)fs.writeFileSync(path.join(d,'install-plan.json'),JSON.stringify(plan));
  if(extra){fs.writeFileSync(path.join(d,'install.sh'),'#!/bin/bash');fs.mkdirSync(path.join(d,'extracted'));fs.writeFileSync(path.join(d,'DeckDriverStation-2.4.41-macOS-arm64.zip'),'zip');}
  const at=new Date(now-hours*3600e3);fs.utimesSync(d,at,at);return d;}
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333';
const left=d=>fs.readdirSync(d).sort(),noDock=()=>assert.fail('the icon was not refreshed here');
test('old update folders go completely, and the kept one keeps only its log, plan and helper',async t=>{
  const root=temp(t,'torque-prune-'),now=Date.now(),kept=stage(root,A,48,{now,plan:{}});stage(root,B,72,{now});
  const unregistered=[];assert.deepEqual(await pruneStages(root,{now,platform:'darwin',unregister:p=>unregistered.push(p),refresh:noDock}),[B]);
  assert.ok(!fs.existsSync(path.join(root,'updates',B)),'nothing of it is left');assert.deepEqual(left(kept),['install-plan.json','install.log','install.sh']);
  // Before deleting, and again once gone (lsd can register a moved bundle again), for a stage with a plan.
  assert.deepEqual(unregistered.sort(),[path.join(kept,'extracted','Torque.app'),path.join(kept,'previous.app'),path.join(kept,'previous.app'),path.join(root,'updates',B,'previous.app')]);
});
test('a download that never reached install is cleared like any other old update folder, even as the newest',async t=>{
  const root=temp(t,'torque-prune-'),now=Date.now();stage(root,A,72,{now});const dl=path.join(root,'updates',C);fs.mkdirSync(dl);fs.writeFileSync(path.join(dl,'DeckDriverStation-2.4.42-macOS-arm64.zip.part'),'half');const at=new Date(now-30*3600e3);fs.utimesSync(dl,at,at);
  assert.deepEqual(await pruneStages(root,{now,platform:'linux'}),[C]);assert.ok(fs.existsSync(path.join(root,'updates',A)),'the newest with a log stays');
});
// What the helper before this version leaves: the swap done (no unpacked copy, the app installed) and previous.app kept.
function oldHelperLeftovers(root,now){const installed=path.join(root,'Applications','Torque.app');fs.mkdirSync(installed,{recursive:true});
  const done=stage(root,A,1,{now,plan:{source:path.join(root,'updates',A,'extracted','Torque.app'),destination:installed}});
  const running=stage(root,B,0.5,{now,plan:{source:path.join(root,'updates',B,'extracted','Torque.app'),destination:installed}});fs.mkdirSync(path.join(running,'extracted','Torque.app'));
  return {done,running};}
test('an update finished by an older helper loses its previous.app at once; one still installing is left alone',async t=>{
  const root=temp(t,'torque-prune-'),now=Date.now(),{done,running}=oldHelperLeftovers(root,now),unregistered=[];
  assert.deepEqual(await pruneStages(root,{now,platform:'darwin',unregister:p=>unregistered.push(p),refresh:noDock}),[]);
  assert.deepEqual(left(done),['install-plan.json','install.log','install.sh']);assert.deepEqual(unregistered,[path.join(done,'previous.app'),path.join(done,'previous.app'),path.join(done,'extracted','Torque.app')],'the still-installing stage\'s apps are never unregistered');
  assert.ok(fs.existsSync(path.join(running,'previous.app'))&&fs.existsSync(path.join(running,'extracted','Torque.app')),'until the second mv, nothing is touched');
});
test('a stage whose plan names a missing destination is never touched: its previous.app may be the only Torque',async t=>{
  const root=temp(t,'torque-prune-'),now=Date.now(),gone=path.join(root,'Applications','Torque.app'),plan=n=>({source:path.join(root,'updates',n,'extracted','Torque.app'),destination:gone});
  const kept=stage(root,A,48,{now,plan:plan(A)}),older=stage(root,B,72,{now,plan:plan(B)});
  const unregistered=[];assert.deepEqual(await pruneStages(root,{now,platform:'darwin',unregister:p=>unregistered.push(p),refresh:noDock}),[]);
  assert.deepEqual(unregistered.sort(),[path.join(kept,'extracted','Torque.app'),path.join(older,'extracted','Torque.app')].sort(),'only paths that are already gone');
  for(const d of [kept,older])assert.deepEqual(left(d),['DeckDriverStation-2.4.41-macOS-arm64.zip','extracted','install-plan.json','install.log','install.sh','previous.app']);
});
// A finished update by a helper that never restarted the Dock: previous.app with the robot icon, the installed app with τ.
function finished(root,now,{previous='robot',installed='tau',keepPrevious=true}={}){const dest=path.join(root,'Applications','Torque.app');fs.mkdirSync(path.join(dest,'Contents','Resources'),{recursive:true});fs.writeFileSync(path.join(dest,'Contents','Resources','deck.icns'),installed);
  const d=stage(root,A,1,{now,plan:{source:path.join(root,'updates',A,'extracted','Torque.app'),destination:dest}});if(keepPrevious)fs.writeFileSync(path.join(d,'previous.app','Contents','Resources','deck.icns'),previous);else fs.rmSync(path.join(d,'previous.app'),{recursive:true});return {d,dest};}
test('stripping an update an older helper finished refreshes the icon once, only when it changed',async t=>{
  const refresh=async(o={},env={})=>{const root=temp(t,'torque-prune-'),now=Date.now(),{d,dest}=finished(root,now,o),called=[];await pruneStages(root,{now,platform:'darwin',unregister:()=>{},refresh:p=>called.push(p),env});assert.deepEqual(left(d),['install-plan.json','install.log','install.sh']);
    const again=[];await pruneStages(root,{now,platform:'darwin',unregister:()=>{},refresh:p=>again.push(p),env});assert.deepEqual(again,[],'once per stage');return {called,dest};};
  const changed=await refresh();assert.deepEqual(changed.called,[changed.dest],'robot icon to τ');
  assert.deepEqual((await refresh({installed:'robot'})).called,[],'the same icon');
  assert.deepEqual((await refresh({keepPrevious:false})).called,[],'no previous.app to compare');
  assert.deepEqual((await refresh({},{DECK_NO_DOCK:'1'})).called,[],'DECK_NO_DOCK');assert.deepEqual((await refresh({},{DECK_NO_LAUNCH:'1'})).called,[],'DECK_NO_LAUNCH');
});
test('a prepare that fails after unpacking leaves no unpacked Torque.app and no download',{skip:!mac&&'macOS only'},async t=>{
  const root=temp(t,'torque-devcopy-'),pkg=path.join(root,'pkg'),folder=path.join(root,'stage'),user=path.join(root,'Applications');fs.mkdirSync(folder);fs.mkdirSync(path.join(user,'Torque.app'),{recursive:true});
  bundle(path.join(pkg,'Torque.app'),{version:'9.9.9'});const file=path.join(folder,'DeckDriverStation-2.4.42-macOS-arm64.zip');execFileSync('/usr/bin/ditto',['-c','-k','--keepParent',path.join(pkg,'Torque.app'),file]);
  await assert.rejects(prepareInstall({folder,file,version:'2.4.42',kind:'full'},{...devCopy,roots:[user]}),/not the expected application version/);
  assert.deepEqual(apps(folder),[]);assert.ok(!fs.existsSync(path.join(folder,'extracted'))&&!fs.existsSync(file),'the unpacked copy and the download are gone');
});
test('a stage with a plan has its moved and deleted app paths unregistered again, once they are gone',async t=>{
  const root=temp(t,'torque-prune-'),now=Date.now(),d=path.join(root,'updates',C),dest=path.join(root,'Applications','Torque.app');fs.mkdirSync(dest,{recursive:true});fs.mkdirSync(d,{recursive:true});
  for(const f of ['install.log','install.sh'])fs.writeFileSync(path.join(d,f),'x');fs.writeFileSync(path.join(d,'install-plan.json'),JSON.stringify({source:path.join(d,'extracted','Torque.app'),destination:dest}));
  const unregistered=[];await pruneStages(root,{now,platform:'darwin',unregister:p=>unregistered.push(p),refresh:noDock});
  assert.deepEqual(unregistered,[path.join(d,'previous.app'),path.join(d,'extracted','Torque.app')]);
  const none=[];await pruneStages(root,{now,platform:'linux',unregister:p=>none.push(p)});assert.deepEqual(none,[],'only on a Mac');
});
const inElectron=(root,extra='')=>{const script=`const {pruneStages}=require(${JSON.stringify(path.join(checkout,'src/updater.cjs'))});pruneStages(${JSON.stringify(root)},{platform:'darwin',unregister:()=>{},refresh:()=>{throw Error('no Dock here')}${extra}}).then(r=>process.stdout.write(JSON.stringify({removed:r,electron:!!process.versions.electron})));`;
  const out=spawnSync(electron,['-e',script],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:60000});assert.equal(out.status,0,out.stderr);const r=JSON.parse(out.stdout);assert.ok(r.electron);return r.removed;};
test('inside Electron (asar-aware fs) a stage with default_app.asar is deleted completely, and stripped completely',{skip:!fs.existsSync(electron)&&'no Electron binary in node_modules'},t=>{
  const root=temp(t,'torque-prune-'),now=Date.now();stage(root,C,1,{now,extra:false});stage(root,B,48,{now});
  assert.deepEqual(inElectron(root),[B]);assert.ok(!fs.existsSync(path.join(root,'updates',B)),'default_app.asar is gone with its folder');
  const other=temp(t,'torque-prune-'),{done,running}=oldHelperLeftovers(other,now);assert.deepEqual(inElectron(other),[]);
  assert.deepEqual(left(done),['install-plan.json','install.log','install.sh'],'previous.app with default_app.asar is stripped');assert.ok(fs.existsSync(path.join(running,'previous.app')));
});

// The real helper against fixtures: a dead pid (it has "exited") unless one is given, DECK_NO_LAUNCH=1 so it opens nothing
// and leaves the Dock. refuse: a mv first on PATH that won't move that path ('old' out, or 'new' in), as a full disk would,
// or ('signal') moves the old app out and then stops the helper with SIGTERM, before the new one is moved in.
function helper(t,{icon='tau',old=true,refuse='',broken=false,pid='99999999',env:extra={}}={}){
  const root=temp(t,'torque-swap-'),st=path.join(root,'updates','44444444-4444-4444-8444-444444444444'),source=bundle(path.join(st,'extracted','Torque.app'),{version:'2.4.42',broken}),destination=path.join(root,'Applications','Torque.app');
  if(old)bundle(destination,{version:'2.4.41',icon});for(const f of ['install.log','install-plan.json','install.sh','DeckDriverStation-2.4.42-macOS-arm64.zip'])fs.writeFileSync(path.join(st,f),'x');
  const bin=path.join(root,'bin'),env={...process.env,DECK_NO_LAUNCH:'1',...extra};
  if(refuse){const blocked=refuse==='new'?source:destination,act=refuse==='signal'?`/bin/mv "$@"; echo 'moved, then TERM'; kill -TERM $PPID; exit 0`:`echo 'mv refused'; exit 1`;fs.mkdirSync(bin);fs.writeFileSync(path.join(bin,'mv'),`#!/bin/bash\nif [[ "$2" == ${JSON.stringify(blocked)} ]]; then ${act}; fi\necho "moved $2"\nexec /bin/mv "$@"\n`,{mode:0o755});env.PATH=bin+':'+env.PATH;}
  const out=spawnSync('/bin/bash',[path.join(checkout,'src/update-install.sh'),source,destination,String(pid),'darwin',st],{env,encoding:'utf8',timeout:120000});
  return {st,destination,status:out.status,log:out.stdout+out.stderr};}
const clean=r=>{assert.deepEqual(apps(r.st),[],'no app is left in the stage');assert.equal(r.log.match(/Unregistered \d+ old app paths again/g)?.length,1,'the paths are unregistered once more at the end');assert.ok(!fs.existsSync(path.join(r.st,'extracted')));assert.ok(!fs.existsSync(path.join(r.st,'DeckDriverStation-2.4.42-macOS-arm64.zip')),'the download is deleted');assert.ok(['install.log','install-plan.json','install.sh'].every(f=>fs.existsSync(path.join(r.st,f))),'the log, plan and helper stay');};
test('the Mac helper swaps the app in, leaves no other Torque behind, and restarts the Dock only for a new icon',{skip:!mac&&'macOS only'},t=>{
  const changed=helper(t,{icon:'robot'});assert.equal(changed.status,0,changed.log);assert.equal(version(changed.destination),'2.4.42');clean(changed);
  assert.match(changed.log,/The icon changed; Dock left alone \(DECK_NO_LAUNCH\)/);assert.doesNotMatch(changed.log,/restarting the Dock/);assert.match(changed.log,/Update installed/);assert.match(changed.log,/Not opening .*Torque\.app \(DECK_NO_LAUNCH\)/);
  const noDock=helper(t,{icon:'robot',env:{DECK_NO_DOCK:'1'}});assert.equal(noDock.status,0,noDock.log);assert.match(noDock.log,/The icon changed; Dock left alone \(DECK_NO_DOCK\)/);
  const same=helper(t);assert.equal(same.status,0,same.log);assert.equal(version(same.destination),'2.4.42');clean(same);assert.doesNotMatch(same.log,/Dock/,'the same icon leaves the Dock alone');
  const fresh=helper(t,{old:false});assert.equal(fresh.status,0,fresh.log);assert.equal(version(fresh.destination),'2.4.42','a first install creates ~/Applications/Torque.app');clean(fresh);assert.doesNotMatch(fresh.log,/Dock/);
});
test('the Mac helper puts the old app back and reopens it when the new one cannot be moved in',{skip:!mac&&'macOS only'},t=>{
  const r=helper(t,{refuse:'new'});assert.equal(r.status,1,r.log);assert.match(r.log,/moved .*Applications\/Torque\.app\n/,'the old app was moved out first');assert.match(r.log,/mv refused/);
  assert.equal(version(r.destination),'2.4.41','the old app is back in place');clean(r);assert.match(r.log,/Not opening .*Torque\.app \(DECK_NO_LAUNCH\)/,'and it is opened again');assert.doesNotMatch(r.log,/Update installed/);
});
test('a failed signing or a first move that fails leaves the old app and no signed copy in the stage',{skip:!mac&&'macOS only'},t=>{
  for(const [what,r,why] of [['signing',helper(t,{broken:true}),/errSecCoreFoundationUnknown/],['moving the old app out',helper(t,{refuse:'old'}),/mv refused/]]){assert.match(r.log,why,what);
    assert.equal(r.status,1,what+': '+r.log);assert.equal(version(r.destination),'2.4.41',what);clean(r);assert.match(r.log,/Not opening .*Torque\.app \(DECK_NO_LAUNCH\)/,what+': the old app is opened again');assert.doesNotMatch(r.log,/Update installed/);}
});
test('an app that does not exit cancels the update and the unpacked copy still goes',{skip:!mac&&'macOS only'},t=>{
  const alive=spawn('/bin/sleep',['60']);t.after(()=>alive.kill());
  const r=helper(t,{pid:alive.pid,env:{DECK_UPDATE_WAIT:'1'}});assert.equal(r.status,1,r.log);assert.match(r.log,/App did not exit; update cancelled/);assert.equal(version(r.destination),'2.4.41');clean(r);
});
test('a signal between the two moves puts the old app back and leaves no app in the stage',{skip:!mac&&'macOS only'},t=>{
  const r=helper(t,{refuse:'signal'});assert.equal(r.status,143,r.log);assert.match(r.log,/moved, then TERM/);
  assert.equal(version(r.destination),'2.4.41','the old app is back in place');assert.ok(!fs.existsSync(path.join(r.st,'previous.app')));clean(r);assert.doesNotMatch(r.log,/Update installed/);
});
test('on Windows and Linux a stage whose previous/ holds the only app is never stripped or deleted',async t=>{
  const root=temp(t,'torque-prune-'),now=Date.now(),install=path.join(root,'install'),fine=path.join(root,'fine');fs.mkdirSync(install);fs.mkdirSync(path.join(fine,'app'),{recursive:true});fs.writeFileSync(path.join(fine,'app','package.json'),'{}');
  const make=(name,hours,destination)=>{const d=path.join(root,'updates',name);fs.mkdirSync(path.join(d,'previous','app'),{recursive:true});fs.writeFileSync(path.join(d,'previous','app','package.json'),'{}');fs.writeFileSync(path.join(d,'install.log'),'log');fs.writeFileSync(path.join(d,'install-plan.json'),JSON.stringify({source:path.join(d,'extracted','pkg'),destination}));const at=new Date(now-hours*3600e3);fs.utimesSync(d,at,at);return d;};
  const kept=make(A,48,install),older=make(B,72,install);
  assert.deepEqual(await pruneStages(root,{now,platform:'linux'}),[]);for(const d of [kept,older])assert.ok(fs.existsSync(path.join(d,'previous','app','package.json')),'a failed rollback keeps its copy');
  // With the install whole again, the same stages go as usual.
  const plan=JSON.stringify({source:'x',destination:fine});for(const d of [kept,older])fs.writeFileSync(path.join(d,'install-plan.json'),plan);for(const d of [kept,older]){const at=new Date(now-(d===kept?48:72)*3600e3);fs.utimesSync(d,at,at);}
  assert.deepEqual(await pruneStages(root,{now,platform:'win32'}),[B]);assert.deepEqual(left(kept),['install-plan.json','install.log']);
});
