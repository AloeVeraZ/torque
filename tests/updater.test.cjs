'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {Updater,repository,selectRelease,assetName,installRoot,prepareInstall,launchInstall,keepLocalCad}=require('../src/updater.cjs');
const options={version:'2.1.0',channel:'testing',platform:'win32',arch:'x64'};
const makeRelease=(v='2.2.0',extra={})=>({tag_name:`testing-v${v}`,prerelease:true,draft:false,assets:[{name:assetName(v,'win32','x64'),state:'uploaded',browser_download_url:`https://github.com/owner/robots/releases/download/testing-v${v}/DeckDriverStation-${v}-Windows.zip`}],...extra});
test('testing installs take the newest of testing and main releases; main installs only main; never a downgrade',()=>{const stable=makeRelease('9.0.0',{tag_name:'v9.0.0',prerelease:false});const fromMain=selectRelease([makeRelease('2.2.0'),stable],options);assert.equal(fromMain.status,'available');assert.equal(fromMain.latest,'9.0.0','a push to main reaches testing installs');assert.equal(selectRelease([makeRelease('9.1.0'),stable],options).latest,'9.1.0','and so does a newer testing build');const main={...options,channel:'main'};assert.equal(selectRelease([makeRelease('9.1.0'),stable],main).latest,'9.0.0','main installs never take testing builds');assert.equal(selectRelease([makeRelease('9.1.0')],main).status,'unpublished');assert.equal(selectRelease([makeRelease('2.0.0')],options).status,'current');assert.equal(selectRelease([makeRelease('2.3.0'),makeRelease('2.2.0')],options).latest,'2.3.0');assert.equal(selectRelease([makeRelease('2.1.0',{draft:true})],options).status,'unpublished');const none=selectRelease([makeRelease('2.2.0',{assets:[]})],options);assert.equal(none.status,'unavailable');assert.equal(none.asset,undefined);assert.match(none.message,/^Testing 2\.2\.0 has no download for Windows yet\. Nothing was downloaded; you’re still on 2\.1\.0\.$/);});
test('supported platform assets and repository validation',()=>{assert.match(assetName('2.2.0','linux','x64'),/SteamDeck/);assert.match(assetName('2.2.0','darwin','arm64'),/macOS-arm64/);assert.throws(()=>assetName('2.2.0','darwin','x64'));assert.equal(repository('https://github.com/owner/robots.git'),'owner/robots');assert.throws(()=>repository('http://evil/robots'));assert.throws(()=>repository('owner/../robots'));assert.equal(installRoot('/checkout','/runtime/electron','linux'),null);});
function fixture(t,handler){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-updates-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return new Updater({directory,repo:'owner/robots',...options,fetcher:async(url,init)=>handler(url,init)});}
test('release check/download verifies bytes and checksum; only channel is persisted',async t=>{const payload=Buffer.from('a real test download'),hash=createHash('sha256').update(payload).digest('hex');const release=makeRelease();Object.assign(release.assets[0],{digest:'sha256:'+hash,size:payload.length});const updater=fixture(t,url=>new Response(url.includes('api.github.com')?JSON.stringify([release]):payload));assert.equal((await updater.check()).status,'available');const result=await updater.download();assert.equal(result.verified,true);assert.deepEqual(fs.readFileSync(result.file),payload);assert.deepEqual(JSON.parse(fs.readFileSync(updater.file)),{channel:'testing'});});
test('legacy preferences and check arguments cannot redirect the packaged update source',async t=>{const urls=[],u=fixture(t,url=>{urls.push(url);return new Response('[]');});fs.writeFileSync(u.file,JSON.stringify({repository:'other/project',channel:'main'}));const reloaded=new Updater({directory:u.directory,repo:'owner/robots',...options,fetcher:u.fetcher});assert.equal(reloaded.info().channel,'main');await reloaded.check('other/project');assert.equal(reloaded.info().repository,'owner/robots');assert.ok(urls.every(url=>url.startsWith('https://api.github.com/repos/owner/robots/releases?')||url==='https://github.com/owner/robots/releases/download/main-channel/channel.json'),urls.join(' '));assert.deepEqual(JSON.parse(fs.readFileSync(u.file)),{channel:'main'});});
test('one update action verifies download before installation and blocks channel changes until handoff',async t=>{const payload='verified update',release=makeRelease();Object.assign(release.assets[0],{digest:'sha256:'+createHash('sha256').update(payload).digest('hex'),size:payload.length});const u=fixture(t,url=>new Response(url.includes('api.github.com')?JSON.stringify([release]):payload)),phases=[];u.onProgress=p=>phases.push(p.phase||'download');await u.check();let installs=0;assert.deepEqual(await u.downloadAndInstall(async download=>{installs++;assert.equal(fs.readFileSync(download.file,'utf8'),payload);assert.equal(u.busy,true);assert.throws(()=>u.setChannel('main'),/in progress/);await assert.rejects(u.check(),/in progress/);return {restarting:true};}),{restarting:true});assert.equal(installs,1);assert.deepEqual(phases,['download','installing']);assert.equal(u.busy,false);});
test('automatic updates never install a corrupt download and recover after install failure',async t=>{const payload='verified update',release=makeRelease();release.assets[0].digest='sha256:'+'0'.repeat(64);const u=fixture(t,url=>new Response(url.includes('api.github.com')?JSON.stringify([release]):payload));await u.check();let installs=0;await assert.rejects(u.downloadAndInstall(()=>installs++),/checksum mismatch/);assert.equal(installs,0);assert.equal(u.busy,false);release.assets[0].digest='sha256:'+createHash('sha256').update(payload).digest('hex');await u.check();await assert.rejects(u.downloadAndInstall(()=>{installs++;throw Error('fixture cannot install');}),/fixture cannot install/);assert.equal(installs,1);assert.equal(u.busy,false);u.setChannel('main');assert.equal(u.info().channel,'main');});
test('missing GitHub digest uses exact asset checksum file',async t=>{const payload='verified fallback',hash=createHash('sha256').update(payload).digest('hex'),r=makeRelease();const updater=fixture(t,url=>new Response(url.includes('api.github.com')?JSON.stringify([r]):url.endsWith('.sha256')?`${hash}  ${r.assets[0].name}\n`:payload));await updater.check();assert.equal((await updater.download()).verified,true);});
test('corrupt download is rejected and partial file removed',async t=>{const r=makeRelease();r.assets[0].digest='sha256:'+'0'.repeat(64);const u=fixture(t,url=>new Response(url.includes('api.github.com')?JSON.stringify([r]):'bad bytes'));await u.check();await assert.rejects(u.download(),/checksum mismatch/);const folder=path.join(u.directory,'updates');assert.deepEqual(fs.readdirSync(path.join(folder,fs.readdirSync(folder)[0])),[]);});
test('release download cannot escape selected repository',async t=>{const r=makeRelease();r.assets[0].browser_download_url='https://github.com/attacker/robots/releases/download/testing-v2.2.0/payload.zip';const u=fixture(t,()=>new Response(JSON.stringify([r])));await assert.rejects(u.check(),/must belong/);await assert.rejects(u.download(),/Check for updates/);});
test('network errors never report up to date; empty releases report unpublished',async t=>{const u=fixture(t,()=>new Response('{}',{status:403}));await assert.rejects(u.check(),/hourly limit .* used up/);const empty=fixture(t,()=>new Response('[]'));assert.equal((await empty.check()).status,'unpublished');});
test('development checkout cannot be overwritten by installer',async()=>{await assert.rejects(prepareInstall({folder:os.tmpdir(),version:'2.2.0'},{appPath:'/checkout',executable:'/runtime/electron',platform:'linux'}),/development copy/);});
test('channel preferences persist, testing needs confirmation, robot data stays untouched',async t=>{const u=fixture(t,()=>new Response('[]'));fs.writeFileSync(path.join(u.directory,'robots.json'),'saved robots');u.setChannel('main');assert.throws(()=>u.setChannel('testing'),/experimental/);assert.equal(u.info().channel,'main');u.setChannel('testing',true);assert.equal(JSON.parse(fs.readFileSync(u.file)).channel,'testing');assert.equal(new Updater({directory:u.directory,version:'2.1.0',repo:'owner/robots',channel:'main'}).info().channel,'testing');assert.equal(fs.readFileSync(path.join(u.directory,'robots.json'),'utf8'),'saved robots');});
test('switching from Testing to Main can install an older or equal stable desktop release',()=>{const stable=makeRelease('2.0.0',{tag_name:'v2.0.0',prerelease:false});const r=selectRelease([stable],{...options,installedChannel:'testing',channel:'main'});assert.equal(r.status,'available');assert.equal(r.latest,'2.0.0');assert.match(r.message,/Switch to main/);});

test('update checks ask GitHub\'s API for the releases and download the platform\'s one release file',async t=>{
 const payload='verified update',release=makeRelease();Object.assign(release.assets[0],{digest:'sha256:'+createHash('sha256').update(payload).digest('hex'),size:payload.length});
 const urls=[],u=fixture(t,url=>{urls.push(url);if(url.includes('api.github.com'))return new Response(JSON.stringify([release]));return new Response(payload);});
 const result=await u.check();assert.equal(result.status,'available');assert.equal(result.asset.name,'DeckDriverStation-2.2.0-Windows-Setup.exe');assert.deepEqual(urls,['https://api.github.com/repos/owner/robots/releases?per_page=100']);
 assert.equal((await u.download()).verified,true);assert.ok(!urls.some(x=>x.includes('channel.json')),'no channel manifest');
});
test('API checks reuse the saved list on 304 and when the GitHub hourly limit is used up',async t=>{
 const calls=[];let mode='fresh';const u=fixture(t,(url,init)=>{if(!url.includes('api.github.com'))return new Response('missing',{status:404});calls.push(init.headers['If-None-Match']||'');
  if(mode==='fresh')return new Response(JSON.stringify([makeRelease('2.2.0')]),{headers:{etag:'"v1"'}});if(mode==='same')return new Response(null,{status:304});return new Response('{}',{status:403,headers:{'x-ratelimit-reset':String(Math.floor(Date.now()/1000)+600)}});});
 assert.equal((await u.check()).latest,'2.2.0');mode='same';assert.equal((await u.check()).latest,'2.2.0');assert.deepEqual(calls,['','"v1"']);
 mode='limited';const limited=await u.check();assert.equal(limited.latest,'2.2.0');assert.match(limited.message,/hourly limit .* last check from/);
 const fresh=fixture(t,url=>url.includes('api.github.com')?new Response('{}',{status:429,headers:{'x-ratelimit-reset':String(Math.floor(Date.now()/1000)+600)}}):new Response('missing',{status:404}));
 await assert.rejects(fresh.check(),/hourly limit .* Try again after /);
});

// Testing releases can be built for some devices only (package.json testingReleaseTargets).
const built=(v,suffixes,extra={})=>({tag_name:`testing-v${v}`,prerelease:true,draft:false,body:`notes ${v}`,assets:suffixes.map(s=>({name:`DeckDriverStation-${v}-${s}`,state:'uploaded',size:100,browser_download_url:`https://github.com/owner/robots/releases/download/testing-v${v}/DeckDriverStation-${v}-${s}`})),...extra});
const ALL=['SteamDeck.tar.gz','SteamDeck.run','Windows.zip','Windows-Setup.exe','macOS-arm64.zip','App-0123456789ab.tar.gz'];
test('a Windows-only testing release updates Windows and tells other devices, without an error, that it is not for them',()=>{
 const winOnly=built('2.4.23',['Windows.zip','Windows-Setup.exe']),at={version:'2.4.22',channel:'testing',base:'0123456789ab'};
 const win=selectRelease([winOnly],{...at,platform:'win32',arch:'x64'});assert.equal(win.status,'available');assert.equal(win.kind,'full');assert.equal(win.asset.name,'DeckDriverStation-2.4.23-Windows-Setup.exe');assert.equal(win.message,'Version 2.4.23 is available.');
 for(const [platform,arch,device] of [['linux','x64','Steam Deck / Linux'],['darwin','arm64','Apple Silicon Mac']]){
  const r=selectRelease([winOnly,built('2.4.22',ALL)],{...at,platform,arch});assert.equal(r.status,'unavailable',platform);assert.equal(r.asset,undefined);assert.equal(r.latest,'2.4.23');
  assert.equal(r.message,`Testing 2.4.23 has no download for ${device} yet (it was built for Windows only). Nothing was downloaded; you’re still on 2.4.22.`);
 }
 // Unsupported hardware is still an error, as before.
 assert.throws(()=>selectRelease([winOnly],{...at,platform:'darwin',arch:'x64'}),/Updates support/);
});
test('a device the newest testing release skips is offered the newest earlier release that has its download',()=>{
 const releases=[built('2.4.24',['Windows.zip']),built('2.4.23',['Windows.zip','macOS-arm64.zip']),built('2.4.22',ALL),built('2.4.21',ALL)],at={version:'2.4.21',channel:'testing',platform:'linux',arch:'x64',base:'0123456789ab'};
 const r=selectRelease(releases,at);assert.equal(r.status,'available');assert.equal(r.latest,'2.4.22');assert.equal(r.tag,'testing-v2.4.22');assert.equal(r.kind,'app');assert.equal(r.fullSize,100);assert.equal(r.notes,'notes 2.4.22');
 assert.equal(r.message,'Version 2.4.22 is available. Testing 2.4.24 has no download for Steam Deck / Linux yet (it was built for Windows only).');
 assert.equal(selectRelease(releases,{...at,platform:'darwin',arch:'arm64'}).latest,'2.4.23');
 // Never a downgrade or a reinstall on the same channel.
 assert.equal(selectRelease(releases,{...at,version:'2.4.22'}).status,'unavailable');assert.equal(selectRelease(releases,{...at,version:'2.4.24'}).status,'current');
 // Switching channel may install an older release, the newest one built for this device.
 const sw=selectRelease(releases,{...at,version:'2.5.0',installedChannel:'main'});assert.equal(sw.latest,'2.4.22');assert.match(sw.message,/^Switch to testing by installing version 2\.4\.22\..* Testing 2\.4\.24 has no download for Steam Deck \/ Linux yet/);
});
test('an App package reaches only devices its release was built for',()=>{
 // Older updaters take an App package alone, so partial releases never publish one; newer ones also need the full download beside it.
 const appOnly=built('2.4.23',['Windows.zip','App-0123456789ab.tar.gz']),at={version:'2.4.22',channel:'testing',base:'0123456789ab'};
 assert.equal(selectRelease([appOnly],{...at,platform:'win32',arch:'x64'}).kind,'app');
 for(const [platform,arch] of [['linux','x64'],['darwin','arm64']])assert.equal(selectRelease([appOnly],{...at,platform,arch}).status,'unavailable');
});
test('update check returns the no-download message as a normal result, and keeps no release to download',async t=>{
 const u=fixture(t,url=>new Response(url.includes('api.github.com')?JSON.stringify([built('2.4.23',['Windows-Setup.exe'])]):'missing',{status:url.includes('api.github.com')?200:404}));
 Object.assign(u,{version:'2.4.22',platform:'linux',arch:'x64'});const r=await u.check();assert.equal(r.status,'unavailable');assert.equal(r.asset,undefined);assert.match(r.message,/no download for Steam Deck \/ Linux yet/);await assert.rejects(u.download(),/Check for updates first/);
});
test('an update keeps locally installed field and robot CAD that release packages leave out',t=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'deck-cad-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(file,text)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);},old=path.join(root,'install','app'),next=path.join(root,'stage','app');
  put(path.join(old,'ui/vendor/models/biobuzz/field.glb'),'field');put(path.join(old,'ui/assets/robots/strafer.glb.gz'),'robot');put(path.join(old,'ui/assets/fields/decode.glb.gz'),'decode');put(path.join(old,'ui/app.js'),'old code');put(path.join(old,'ui/assets/robots/catalog.json'),'old catalog');
  put(path.join(next,'ui/app.js'),'new code');put(path.join(next,'ui/assets/robots/catalog.json'),'new catalog');put(path.join(next,'ui/assets/fields/decode.glb.gz'),'new decode');
  assert.equal(keepLocalCad(path.join(root,'stage'),path.join(root,'install'),'win32'),2);
  assert.equal(fs.readFileSync(path.join(next,'ui/vendor/models/biobuzz/field.glb'),'utf8'),'field');assert.equal(fs.readFileSync(path.join(next,'ui/assets/robots/strafer.glb.gz'),'utf8'),'robot');
  assert.equal(fs.readFileSync(path.join(next,'ui/assets/fields/decode.glb.gz'),'utf8'),'new decode');assert.equal(fs.readFileSync(path.join(next,'ui/app.js'),'utf8'),'new code');assert.equal(fs.readFileSync(path.join(next,'ui/assets/robots/catalog.json'),'utf8'),'new catalog');
});

test('switching channels never offers the build already installed: a Main install on Testing with nothing newer is up to date',()=>{
  const {selectRelease,assetName}=require('../src/updater.cjs'),rel=(tag,v,pre=false)=>({tag_name:tag,draft:false,prerelease:pre,body:'',assets:[{name:assetName(v,'darwin','arm64'),state:'uploaded',size:1}]});
  const ask=(rs,o)=>selectRelease(rs,{platform:'darwin',arch:'arm64',base:'',...o});
  // Main 2.4.35 installed, Testing chosen, only v2.4.35 published: installing it would change nothing, again and again.
  const a=ask([rel('v2.4.35','2.4.35')],{version:'2.4.35',channel:'testing',installedChannel:'main'});assert.equal(a.status,'current');assert.match(a.message,/The next testing release reaches you here/);
  // The testing build of the same version is a different build: it is offered, and after it the channels agree.
  assert.equal(ask([rel('v2.4.35','2.4.35'),rel('testing-v2.4.35','2.4.35',true)],{version:'2.4.35',channel:'testing',installedChannel:'main'}).tag,'testing-v2.4.35');
  assert.equal(ask([rel('v2.4.35','2.4.35'),rel('testing-v2.4.35','2.4.35',true)],{version:'2.4.35',channel:'testing',installedChannel:'testing'}).status,'current');
  // Testing back to Main still installs Main's build, the same version or an older one.
  assert.equal(ask([rel('v2.4.35','2.4.35')],{version:'2.4.35',channel:'main',installedChannel:'testing'}).tag,'v2.4.35');assert.equal(ask([rel('v2.4.35','2.4.35')],{version:'2.4.36',channel:'main',installedChannel:'testing'}).tag,'v2.4.35');
});

// Every update left its folder behind (the download, the unpacked copy, the whole previous version): they are cleared at start.
test('old update folders are cleared at start: all but the newest, and none from the last day',async()=>{
  const {pruneStages}=require('../src/updater.cjs'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-stages-')),root=path.join(dir,'updates'),now=Date.now();
  const make=(name,ageHours)=>{const d=path.join(root,name);fs.mkdirSync(path.join(d,'previous','app'),{recursive:true});fs.writeFileSync(path.join(d,'install.log'),'log');const t=new Date(now-ageHours*3600e3);fs.utimesSync(d,t,t);return d;};
  const old1=make('11111111-1111-4111-8111-111111111111',72),old2=make('22222222-2222-4222-8222-222222222222',30),recent=make('33333333-3333-4333-8333-333333333333',2),newest=make('44444444-4444-4444-8444-444444444444',1);
  fs.mkdirSync(path.join(root,'not-an-update'));fs.writeFileSync(path.join(root,'note.txt'),'kept');
  try{assert.deepEqual((await pruneStages(dir,{now})).sort(),['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222']);
    assert.ok(!fs.existsSync(old1)&&!fs.existsSync(old2));assert.ok(fs.existsSync(recent)&&fs.existsSync(newest),'what an install may still be using stays');assert.ok(fs.existsSync(path.join(root,'not-an-update'))&&fs.existsSync(path.join(root,'note.txt')),'only update folders are touched');
    // A single old one is the newest: it stays, for its log.
    fs.rmSync(recent,{recursive:true});fs.rmSync(newest,{recursive:true});const only=make('55555555-5555-4555-8555-555555555555',500);assert.deepEqual(await pruneStages(dir,{now}),[]);assert.ok(fs.existsSync(only));
    assert.deepEqual(await pruneStages(path.join(dir,'nowhere')),[]);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
