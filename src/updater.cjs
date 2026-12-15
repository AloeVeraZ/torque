'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash,randomUUID}=require('node:crypto');
const {pipeline}=require('node:stream/promises');
const {Readable,Transform}=require('node:stream');
const {execFile,spawn}=require('node:child_process');
const {promisify}=require('node:util');const run=promisify(execFile);
const LIMIT=700*1024*1024,LSREGISTER='/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
// GitHub redirects a renamed repository's old URLs. Channel manifests keep the old name for installs from before the rename.
const RENAMED_FROM={'AloeVeraZ/Torque-RobotController':['AloeVeraZ/SteamDeck-RobotController']};
function repository(value){const s=String(value||'').trim().replace(/^https:\/\/github\.com\//,'').replace(/\.git$/,'').replace(/\/$/,'');if(!/^[\w-]+\/[\w.-]+$/.test(s))throw Error('Enter a GitHub repository as owner/repository.');return s;}
function compare(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]-y[i];return 0;}
// Each release has one download per platform, and the updater installs from that same file: the Windows installer
// (run silently), the Mac zip and the Steam Deck installer (its embedded package). Releases from before V2 had separate
// update packages (Windows.zip, SteamDeck.tar.gz), which still count when a release has them.
const DOWNLOAD={win32:['Windows-Setup.exe','Windows.zip'],linux:['SteamDeck.run','SteamDeck.tar.gz'],darwin:['macOS-arm64.zip']};
function assetNames(version,platform,arch){const ok=platform==='linux'&&arch==='x64'||platform==='win32'&&arch==='x64'||platform==='darwin'&&arch==='arm64';if(!ok)throw Error('Updates support Steam Deck x64, Windows x64, and Apple Silicon.');return DOWNLOAD[platform].map(s=>`DeckDriverStation-${version}-${s}`);}
function assetName(version,platform,arch){return assetNames(version,platform,arch)[0];}
// A release's App package holds only app/; it fits installs built on the same runtime base.
function appAssetName(version,base){return /^[a-f0-9]{12}$/.test(String(base||''))?`DeckDriverStation-${version}-App-${base}.tar.gz`:null;}
// Each platform's full download and the device name the update dialog uses for it.
const DEVICES=[[['SteamDeck.run','SteamDeck.tar.gz'],'Steam Deck / Linux'],[['Windows-Setup.exe','Windows.zip'],'Windows'],[['macOS-arm64.zip'],'Apple Silicon Mac']];
function selectRelease(releases,{version,channel,installedChannel=channel,platform,arch,base}){
  // Main installs take main releases (v1.2.3). Testing installs take the newest of testing (testing-v1.2.3) and main
  // releases, so whatever was pushed last to either branch reaches them.
  const pattern=channel==='testing'?/^(?:testing-)?v(\d+\.\d+\.\d+)$/:/^v(\d+\.\d+\.\d+)$/;
  const candidates=releases.filter(r=>!r.draft&&pattern.test(r.tag_name)&&(channel==='testing'||!r.prerelease)).map(r=>({...r,version:r.tag_name.match(pattern)[1]})).sort((a,b)=>compare(b.version,a.version));
  if(!candidates.length)return {status:'unpublished',message:`No ${channel} releases have been published yet.`};
  // The build already installed is never offered again. Switching channels offers the other channel's build of a
  // version, but a Main install that switches to Testing while Testing has nothing newer would be offered its own release
  // (v1.2.3) over and over: installing it changes nothing, so it is the same as being up to date.
  const same=c=>c.version===version&&c.tag_name===(installedChannel==='testing'?'testing-v':'v')+version;
  if(channel!==installedChannel){const other=candidates.filter(c=>!same(c));if(!other.length)return {status:'current',latest:candidates[0].version,message:`You’re up to date. Latest ${channel} release: ${candidates[0].version}. The next ${channel} release reaches you here.`};candidates.splice(0,candidates.length,...other);}
  const r=candidates[0];if(channel===installedChannel&&compare(r.version,version)<=0)return {status:'current',latest:r.version,message:`You’re up to date. Latest ${channel} release: ${r.version}.`};
  // A release can be built for only some devices (testing builds). It reaches this device only with
  // this device's full download; its App package fits every platform, so it counts only beside that.
  // Otherwise the newest earlier release with the download is offered while it is still an update.
  const uploaded=(c,n)=>n&&c.assets?.find(a=>a.name===n&&a.state==='uploaded');let hit=null;
  for(const c of candidates){if(channel===installedChannel&&compare(c.version,version)<=0)break;const full=assetNames(c.version,platform,arch).map(n=>uploaded(c,n)).find(Boolean);if(full){hit={c,full,small:uploaded(c,appAssetName(c.version,base))};break;}}
  const here=DEVICES.find(([list])=>list.some(s=>assetName(r.version,platform,arch).endsWith('-'+s)))[1],built=DEVICES.filter(([list])=>list.some(s=>uploaded(r,`DeckDriverStation-${r.version}-${s}`))).map(([,d])=>d);
  const skipped=`${channel==='testing'?'Testing':'Main'} ${r.version} has no download for ${here} yet${built.length?` (it was built for ${built.join(' and ')} only)`:''}.`;
  if(!hit)return {status:'unavailable',latest:r.version,message:`${skipped} Nothing was downloaded; you’re still on ${version}.`};
  const {c,full,small}=hit,asset=small||full,kind=small?'app':'full';
  return {status:'available',latest:c.version,tag:c.tag_name,asset,kind,fullSize:full.size||0,notes:String(c.body||'').slice(0,8000),message:(channel!==installedChannel?`Switch to ${channel} by installing version ${c.version}. Your saved robots and Wi-Fi settings are kept.`:`Version ${c.version} is available.`)+(c===r?'':` ${skipped}`)};
}
class Updater{
  constructor({directory,version,repo,channel='testing',platform=process.platform,arch=process.arch,base='',fetcher=fetch,onProgress=()=>{}}){Object.assign(this,{directory,version,channel,installedChannel:channel,platform,arch,base,fetcher,onProgress});this.file=path.join(directory,'update-settings.json');this.repo=repository(repo);try{const saved=JSON.parse(fs.readFileSync(this.file));if(['main','testing'].includes(saved.channel))this.channel=saved.channel;}catch{}this.release=null;this.busy=false;}
  info(){return {version:this.version,repository:this.repo,channel:this.channel,installedChannel:this.installedChannel,platform:this.platform,arch:this.arch};}
  persist(){fs.mkdirSync(this.directory,{recursive:true});fs.writeFileSync(this.file,JSON.stringify({channel:this.channel}),{mode:0o600});}
  setChannel(channel,confirmed=false){if(this.busy)throw Error('An update operation is already in progress.');if(!['main','testing'].includes(channel))throw Error('Choose Main or Testing.');if(channel==='testing'&&this.channel!=='testing'&&confirmed!==true)throw Error('Testing is experimental. Confirm the warning before switching.');this.channel=channel;this.release=null;this.downloaded=null;this.persist();return this.info();}
  async response(url,max=120000){const r=await this.fetcher(url,{headers:{'User-Agent':'DeckDriverStation','Accept':url.includes('api.github.com')?'application/vnd.github+json':'application/octet-stream','X-GitHub-Api-Version':'2022-11-28'},signal:AbortSignal.timeout(max)});if(!r.ok){if(r.status===404)throw Error('Repository or release not found. It may be private or not published yet.');if(r.status===403||r.status===429)throw Error('GitHub rate limit or access restriction. Try again later.');throw Error(`GitHub returned HTTP ${r.status}.`);}return r;}
  // Release list: GitHub's API with a cached ETag (a 304 reply is not counted against the hourly limit); if GitHub
  // refuses, the last saved list, or a clear time to try again. The Releases page holds only real releases.
  async releases(){
    const cacheFile=path.join(this.directory,'release-cache.json'),key=`${this.repo}#${this.channel}`;let cache=null;try{const saved=JSON.parse(fs.readFileSync(cacheFile,'utf8'));if(saved.key===key&&Array.isArray(saved.releases))cache=saved;}catch{}
    const url=`https://api.github.com/repos/${this.repo}/releases?per_page=100`;
    const r=await this.fetcher(url,{headers:{'User-Agent':'DeckDriverStation','Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(cache?.etag?{'If-None-Match':cache.etag}:{})},signal:AbortSignal.timeout(20000)});
    if(r.status===304&&cache)return {releases:cache.releases};
    if(r.status===403||r.status===429){
      const reset=Number(r.headers?.get?.('x-ratelimit-reset')),when=Number.isFinite(reset)&&reset>0?new Date(reset*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'';
      if(cache)return {releases:cache.releases,note:`(GitHub's hourly limit for this network is used up, so this is the last check from ${new Date(cache.time).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}.)`};
      throw Error(`GitHub's hourly limit for update checks on this network is used up${when?'. Try again after '+when:'. Try again in an hour'}.`);
    }
    if(!r.ok){if(r.status===404)throw Error('Repository or release not found. It may be private or not published yet.');throw Error(`GitHub returned HTTP ${r.status}.`);}
    const releases=await r.json();if(!Array.isArray(releases))throw Error('Invalid GitHub release response.');
    try{fs.writeFileSync(cacheFile,JSON.stringify({key,etag:r.headers?.get?.('etag')||'',time:Date.now(),releases}),{mode:0o600});}catch{}
    return {releases};
  }
  async check(){if(this.busy)throw Error('An update operation is already in progress.');this.busy=true;this.release=null;this.downloaded=null;try{this.persist();const {releases,note}=await this.releases();const result=selectRelease(releases,this);if(note)result.message+=' '+note;if(result.asset){this.validateUrl(result.asset.browser_download_url,result.tag);this.release=result;}return {...this.info(),...result,asset:result.asset?{name:result.asset.name,size:result.asset.size,kind:result.kind}:undefined};}finally{this.busy=false;}}
  validateUrl(url,tag){const u=new URL(url);if(u.protocol!=='https:'||u.hostname!=='github.com'||u.username||u.password||![this.repo,...(RENAMED_FROM[this.repo]||[])].some(repo=>u.pathname.startsWith(`/${repo}/releases/download/${encodeURIComponent(tag)}/`)))throw Error('The update download must belong to this GitHub repository and release.');return u.href;}
  async download(){if(this.busy)throw Error('An update operation is already in progress.');if(!this.release)throw Error('Check for updates first.');this.busy=true;try{
    const {asset,tag}=this.release;let hash=asset.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1].toLowerCase();
    if(!hash){const url=this.validateUrl(asset.browser_download_url,tag)+'.sha256';const text=await(await this.response(url,20000)).text();const match=text.trim().match(/^([a-f0-9]{64})\s+\*?([^\r\n]+)$/i);if(!match||match[2]!==asset.name)throw Error('The release has no valid SHA-256 checksum.');hash=match[1].toLowerCase();}
    const folder=path.join(this.directory,'updates',randomUUID());fs.mkdirSync(folder,{recursive:true,mode:0o700});const file=path.join(folder,asset.name),partial=file+'.part';let bytes=0;const digest=createHash('sha256');
    try{const response=await this.response(this.validateUrl(asset.browser_download_url,tag),300000);await pipeline(Readable.fromWeb(response.body),new Transform({transform:(chunk,_enc,cb)=>{bytes+=chunk.length;if(bytes>LIMIT)return cb(Error('Update download exceeds the size limit.'));digest.update(chunk);this.onProgress({bytes,total:asset.size||0});cb(null,chunk);}}),fs.createWriteStream(partial,{mode:0o600,flags:'wx'}));if(asset.size&&bytes!==asset.size)throw Error('Update download was incomplete.');if(digest.digest('hex')!==hash)throw Error('Update checksum mismatch. The update was not installed.');fs.renameSync(partial,file);}catch(e){fs.rmSync(partial,{force:true});throw e;}
    this.downloaded={file,folder,version:this.release.latest,kind:this.release.kind||'full'};return {...this.downloaded,verified:true};
  }finally{this.busy=false;}}
  async downloadAndInstall(install){const download=await this.download();this.busy=true;try{this.onProgress({phase:'installing'});return await install(download);}finally{this.busy=false;}}
}
// A full macOS package holds Torque.app; packages from before the rename hold Deck Driver Station.app.
// Each update leaves its folder behind in updates/ (the download, the unpacked copy, and the whole previous version), failed
// ones too, and nothing took them away: they filled the disk a version at a time. At start, every one more than a day old
// goes, but the newest that has an install.log is kept for it; a download that never got that far keeps nothing. Never one
// from the last day: an install may still be using it.
// What stays of a kept folder is only its log, plan and helper script, once it is a day old or its plan shows the swap is
// done (the unpacked copy is gone and the installed app is there; until the helper's second mv the copy is still there).
// Helpers up to 2.4.41 left previous.app behind, with the old icon, and that is what the first update to here runs.
// Inside Electron, fs reads an .asar as a folder, so rm stopped at previous.app's default_app.asar (ENOTEMPTY) and left a
// broken Torque that Spotlight listed; original-fs deletes it as the file it is. A Mac app is unregistered before it goes.
// A stage whose plan names a destination that is missing is left whole: a helper stopped between its two moves leaves
// previous.app (or previous/) as the only copy of Torque. On Windows and Linux the install folder stays, so there a stage
// with previous/ is also left whole while the install has no app/package.json (a rollback that failed).
// Helpers up to 2.4.41 never restarted the Dock either, so a Mac updating from the robot icon kept drawing it until the
// next login: when a finished stage's previous.app has another icon than the installed app, the icon is refreshed once,
// as the stage is stripped. The test switches of update-install.sh (DECK_NO_DOCK, DECK_NO_LAUNCH) skip it.
const KEEP=/^(install\.(log|sh|ps1)|install-plan\.json)$/;
function bundles(ofs,dir,depth=3){let list=[];try{list=ofs.readdirSync(dir,{withFileTypes:true});}catch{return [];}return list.filter(e=>e.isDirectory()).flatMap(e=>{const p=path.join(dir,e.name);return e.name.endsWith('.app')?[p]:depth>1?bundles(ofs,p,depth-1):[];});}
function planOf(ofs,dir){try{const plan=JSON.parse(ofs.readFileSync(path.join(dir,'install-plan.json'),'utf8'));return plan&&typeof plan==='object'?plan:null;}catch{return null;}}
async function iconFile(ofs,app){let name='deck';try{name=(await run('/usr/bin/plutil',['-extract','CFBundleIconFile','raw','-o','-',path.join(app,'Contents','Info.plist')],{timeout:15000})).stdout.trim()||name;}catch{}try{return ofs.readFileSync(path.join(app,'Contents','Resources',name.endsWith('.icns')?name:name+'.icns'));}catch{return null;}}
async function refreshIcon(app){const t=new Date();try{fs.utimesSync(app,t,t);}catch{}try{await run(LSREGISTER,['-f',app],{timeout:15000});}catch{}try{await run('/usr/bin/killall',['Dock'],{timeout:15000});}catch{}}
async function pruneStages(directory,{now=Date.now(),olderMs=24*3600e3,platform=process.platform,unregister=p=>run(LSREGISTER,['-u',p],{timeout:15000}),refresh=refreshIcon,env=process.env}={}){const ofs=process.versions.electron?require('original-fs'):fs,root=path.join(directory,'updates');let names=[];try{names=await ofs.promises.readdir(root);}catch{return [];}
  const found=[];for(const name of names){if(!/^[0-9a-f-]{36}$/i.test(name))continue;try{const st=await ofs.promises.stat(path.join(root,name));if(st.isDirectory())found.push({name,at:st.mtimeMs,log:ofs.existsSync(path.join(root,name,'install.log'))});}catch{}}
  found.sort((a,b)=>b.at-a.at);const keep=found.find(f=>f.log),removed=[];
  for(const f of found){const dir=path.join(root,f.name),plan=planOf(ofs,dir),dest=typeof plan?.destination==='string'?plan.destination:null;stage:{if(dest&&(!ofs.existsSync(dest)||platform!=='darwin'&&ofs.existsSync(path.join(dir,'previous'))&&!ofs.existsSync(path.join(dest,'app','package.json'))))break stage;
    const done=dest&&typeof plan.source==='string'&&!ofs.existsSync(plan.source),old=now-f.at>=olderMs,whole=f!==keep&&old;if(!whole&&!old&&!done)break stage;
    try{const previous=path.join(dir,'previous.app'),mine=platform==='darwin'&&done&&ofs.existsSync(previous)?await iconFile(ofs,previous):null,changed=mine&&!mine.equals(await iconFile(ofs,dest)||Buffer.alloc(0));
      if(platform==='darwin')for(const b of bundles(ofs,dir))try{await unregister(b);}catch{}
      if(whole){await ofs.promises.rm(dir,{recursive:true,force:true,maxRetries:2});removed.push(f.name);}else for(const n of ofs.readdirSync(dir))if(!KEEP.test(n))await ofs.promises.rm(path.join(dir,n),{recursive:true,force:true,maxRetries:2});
      if(changed&&env.DECK_NO_DOCK!=='1'&&env.DECK_NO_LAUNCH!=='1')try{await refresh(dest);}catch{}}catch{}}
    // lsd can register a moved bundle again after its -u: the paths an update moves or deletes are unregistered once they are gone.
    if(platform==='darwin'&&plan)for(const p of [path.join(dir,'previous.app'),path.join(dir,'extracted','Torque.app')])if(!ofs.existsSync(p))try{await unregister(p);}catch{}}
  return removed;}
// A prepare or launch that fails leaves no unpacked copy (a signed Torque.app Spotlight would list) and no download behind.
// files: the download (and the Steam Deck package taken out of it); by default the downloads of an update folder.
async function discard(folder,platform,files){const ofs=process.versions.electron?require('original-fs'):fs,stage=path.join(folder,'extracted');if(platform==='darwin')for(const b of bundles(ofs,stage))try{await run(LSREGISTER,['-u',b],{timeout:15000});}catch{}
  await ofs.promises.rm(stage,{recursive:true,force:true,maxRetries:2}).catch(()=>{});if(!files){files=[];if(/^[0-9a-f-]{36}$/i.test(path.basename(folder)))try{files=ofs.readdirSync(folder).filter(n=>/\.(zip|tar\.gz|run|part)$/.test(n)).map(n=>path.join(folder,n));}catch{}}
  for(const f of files)await ofs.promises.rm(f,{force:true}).catch(()=>{});}
function macBundle(stage){const named=path.join(stage,'Torque.app');return fs.existsSync(named)?named:path.join(stage,'Deck Driver Station.app');}
function installRoot(appPath,executable,platform){
  if(platform==='darwin'){const suffix=path.join('Contents','Resources','app');if(!appPath.endsWith(suffix))return null;const root=appPath.slice(0,-suffix.length-1);return path.resolve(executable)===path.join(root,'Contents','MacOS','Electron')?root:null;}
  const root=path.dirname(appPath);return path.basename(appPath)==='app'&&path.resolve(path.dirname(executable))===path.join(root,'runtime')?root:null;
}
// A development copy (npm start) on a Mac installs into the Torque that is installed, never the checkout: Torque.app, then
// the older Deck Driver Station.app, in /Applications and then ~/Applications, else a new ~/Applications/Torque.app.
// Tests point DECK_TEST_APPLICATIONS (folders, joined by :) away from both. Windows and Linux checkouts stay protected.
// A Mac's folders, so its paths are joined with / wherever this runs (the tests run on Windows too).
function macInstalled({home=os.homedir(),exists=fs.existsSync,roots=process.env.DECK_TEST_APPLICATIONS?.split(':').filter(Boolean)||['/Applications',path.posix.join(home,'Applications')]}={}){return roots.flatMap(r=>['Torque.app','Deck Driver Station.app'].map(n=>path.posix.join(r,n))).find(p=>exists(p))||path.posix.join(roots.at(-1),'Torque.app');}
// Checked before the app quits, so a folder this account can't change is said here instead of the update just stopping.
const canWrite=p=>{try{fs.accessSync(p,fs.constants.W_OK);return true;}catch{return false;}};
function checkWritable(destination,{exists=fs.existsSync,writable=canWrite}={}){let folder=path.dirname(destination);while(!exists(folder)&&path.dirname(folder)!==folder)folder=path.dirname(folder);const there=exists(destination),bad=!writable(folder)?folder:there&&!writable(destination)?destination:null;
  if(bad)throw Error(`Torque can't ${there?'replace':'install'} ${destination} because this account can't change ${bad===destination?'that app':bad}. Move Torque into a folder you can change, such as Applications in your home folder, and try again.`);}
async function prepareInstall(download,{appPath,executable,platform=process.platform,pid=process.pid,development=false,home,exists,writable,roots}){
  let destination=installRoot(appPath,executable,platform);
  if(!destination&&development&&platform==='darwin'&&download.kind!=='app'){destination=macInstalled({home,exists,roots});checkWritable(destination,{exists,writable});}
  if(!destination)throw Error('This is a development copy. Install the downloaded package first; in-app updates work in the installed app.');
  const stage=path.join(download.folder,'extracted');fs.mkdirSync(stage);
  try{return await unpack(download,{destination,stage,platform,pid});}catch(e){await discard(download.folder,platform,[download.file,path.join(download.folder,'package.tar.gz')].filter(Boolean));throw e;}
}
async function unpack(download,{destination,stage,platform,pid}){
  if(download.kind==='app'){const source=await assembleAppUpdate(download,{destination,stage,platform});return finishPrepare(download,{source,destination,pid,platform});}
  // Windows: the release's installer, run silently into this install once the app has exited (update-install.ps1).
  if(platform==='win32'&&download.file.endsWith('-Windows-Setup.exe'))return finishSetup(download,{destination,pid});
  // Steam Deck: the installer carries the package after a marker line, with its SHA-256 in the script above it.
  const archive=platform==='linux'&&download.file.endsWith('.run')?runPayload(download.file,path.join(download.folder,'package.tar.gz')):download.file;
  if(platform==='win32')await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'update-extract.ps1'),download.file,stage],{windowsHide:true,timeout:180000,maxBuffer:1024*1024});
  else if(platform==='darwin')await run('/usr/bin/ditto',['-x','-k',download.file,stage],{timeout:180000}).catch(()=>{throw Error('The downloaded update could not be unpacked. Nothing was changed; try Download and install again.');});
  else {const {stdout}=await run('tar',['-tzf',archive],{timeout:30000,maxBuffer:4*1024*1024});if(stdout.split('\n').some(s=>s.startsWith('/')||s.split('/').includes('..')))throw Error('Unsafe update archive path.');await run('tar',['-xzf',archive,'-C',stage],{timeout:180000});}
  const kind=platform==='win32'?'Windows':platform==='darwin'?'macOS':'SteamDeck';const source=platform==='darwin'?macBundle(stage):path.join(stage,`DeckDriverStation-${download.version}-${kind}`);
  return finishPrepare(download,{source,destination,pid,platform});
}
// The package inside a Steam Deck installer (tools/package.py): everything after the __ARCHIVE_BELOW__ line, checked
// against the SHA-256 the installer script itself verifies.
const RUN_MARKER=Buffer.from('\n__ARCHIVE_BELOW__\n');
function runPayload(file,out){
  const bytes=fs.readFileSync(file),at=bytes.indexOf(RUN_MARKER);if(at<0||at>65536)throw Error('The Steam Deck installer has no package inside it.');
  const hash=bytes.subarray(0,at).toString('utf8').match(/printf '%s  %s\\n' '([a-f0-9]{64})'/)?.[1],payload=bytes.subarray(at+RUN_MARKER.length);
  if(!hash||createHash('sha256').update(payload).digest('hex')!==hash)throw Error('The package inside the Steam Deck installer does not match its checksum.');
  fs.writeFileSync(out,payload);return out;
}
// The Windows installer needs no unpacking here: the helper moves app and runtime aside, runs it silently into the same
// folder, checks the version it installed, keeps locally prepared CAD and puts the old copy back if anything fails.
function finishSetup(download,{destination,pid}){
  const plan={setup:download.file,version:download.version,destination,pid,platform:'win32',stage:download.folder};const planPath=path.join(download.folder,'install-plan.json');fs.writeFileSync(planPath,JSON.stringify(plan),{mode:0o600});
  const script=path.join(download.folder,'install.ps1');fs.copyFileSync(path.join(__dirname,'update-install.ps1'),script);return {plan,planPath,script};
}
function tarCommand(platform){return platform==='win32'?path.join(process.env.SystemRoot||'C:\\Windows','System32','tar.exe'):'tar';}
// Combine the downloaded app/ with this install's own runtime and launchers, so the
// helper swaps a complete copy exactly as it does for a full package.
async function assembleAppUpdate(download,{destination,stage,platform}){
  const tar=tarCommand(platform),incoming=path.join(stage,'incoming');fs.mkdirSync(incoming);
  const {stdout}=await run(tar,['-tzf',download.file],{timeout:30000,maxBuffer:4*1024*1024,windowsHide:true});
  const entries=stdout.split(/\r?\n/).filter(Boolean);if(!entries.length||entries.some(e=>!e.startsWith('app/')||e.startsWith('/')||e.split(/[\\/]/).includes('..')))throw Error('Unsafe update archive path.');
  await run(tar,['-xzf',download.file,'-C',incoming],{timeout:120000,windowsHide:true});
  const app=path.join(incoming,'app');
  if(platform==='darwin'){
    const source=path.join(stage,'Torque.app'),resources=path.join(source,'Contents','Resources');
    await run('/usr/bin/ditto',[destination,source],{timeout:180000});
    fs.rmSync(path.join(resources,'app'),{recursive:true,force:true});fs.renameSync(app,path.join(resources,'app'));
    fs.copyFileSync(path.join(resources,'app','ui','icon.icns'),path.join(resources,'deck.icns'));
    const plist=path.join(source,'Contents','Info.plist');for(const [key,value] of [['CFBundleShortVersionString',download.version],['CFBundleVersion',download.version],['CFBundleName','Torque'],['CFBundleDisplayName','Torque']])await run('/usr/bin/plutil',['-replace',key,'-string',value,plist],{timeout:15000});
    return source;
  }
  const kind=platform==='win32'?'Windows':'SteamDeck',source=path.join(stage,`DeckDriverStation-${download.version}-${kind}`);fs.mkdirSync(source);
  fs.renameSync(app,path.join(source,'app'));
  fs.cpSync(path.join(destination,'runtime'),path.join(source,'runtime'),{recursive:true,verbatimSymlinks:true,preserveTimestamps:true});
  for(const name of platform==='win32'?['DeckDriverStation.exe']:['launch.sh'])if(fs.existsSync(path.join(destination,name)))fs.copyFileSync(path.join(destination,name),path.join(source,name));
  return source;
}
// Field and robot CAD whose terms forbid redistribution is left out of every release package, so a laptop that
// installed it locally (tools/simulation/install-local.ps1) would lose it on update and fall back to outline fields.
const LOCAL_CAD=[/^ui[\\/]vendor[\\/]models[\\/]/,/^ui[\\/]assets[\\/](fields|robots)[\\/][^\\/]+\.glb\.gz$/];
function keepLocalCad(source,destination,platform){
  const inner=platform==='darwin'?path.join('Contents','Resources','app'):'app',from=path.join(destination,inner),to=path.join(source,inner);let kept=0;
  if(!fs.existsSync(path.join(from,'ui')))return 0;
  for(const rel of fs.readdirSync(path.join(from,'ui'),{recursive:true}).map(r=>path.join('ui',r))){
    if(!LOCAL_CAD.some(r=>r.test(rel))||fs.existsSync(path.join(to,rel))||!fs.statSync(path.join(from,rel)).isFile())continue;
    fs.mkdirSync(path.dirname(path.join(to,rel)),{recursive:true});fs.copyFileSync(path.join(from,rel),path.join(to,rel));kept++;
  }
  return kept;
}
function finishPrepare(download,{source,destination,pid,platform}){
  const meta=JSON.parse(fs.readFileSync(path.join(source,platform==='darwin'?'Contents/Resources/app/package.json':'app/package.json')));if(meta.version!==download.version||meta.name!=='deck-driver-station')throw Error('The extracted update is not the expected application version.');
  keepLocalCad(source,destination,platform);
  const bin=path.join(source,platform==='darwin'?'Contents/MacOS/Electron':platform==='win32'?'runtime/electron.exe':'runtime/electron');if(!fs.statSync(bin).isFile())throw Error('The update runtime is missing.');
  const plan={source,destination,pid,platform,stage:download.folder};const planPath=path.join(download.folder,'install-plan.json');fs.writeFileSync(planPath,JSON.stringify(plan),{mode:0o600});
  const script=path.join(download.folder,platform==='win32'?'install.ps1':'install.sh');fs.copyFileSync(path.join(__dirname,platform==='win32'?'update-install.ps1':'update-install.sh'),script);return {plan,planPath,script};
}
async function launchInstall(prepared){const {plan,script,planPath}=prepared;const logPath=path.join(plan.stage,'install.log');
  if(plan.platform==='win32'){
    // Start-Process creates an independent hidden console. PowerShell otherwise
    // exits without running the helper when its console-owning launcher quits.
    await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'update-launch.ps1'),script,planPath,logPath],{windowsHide:true,timeout:15000});return;
  }
  try{const log=fs.openSync(logPath,'a');const child=spawn('/bin/bash',[script,plan.source,plan.destination,String(plan.pid),plan.platform,plan.stage],{detached:true,stdio:['ignore',log,log]});fs.closeSync(log);child.unref();await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});}catch(e){await discard(plan.stage,plan.platform);throw e;}}
module.exports={Updater,repository,selectRelease,compare,assetName,assetNames,installRoot,macInstalled,checkWritable,prepareInstall,launchInstall,keepLocalCad,runPayload,pruneStages};
