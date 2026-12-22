'use strict';
// Puts the current FTC Robot Controller app on a Control Hub plugged into this computer, as the REV Hardware Client does:
// FIRST's own release APK from GitHub, checked against its published SHA-256, installed with ADB. The APK is kept, so a
// second hub needs no download. An app signed by someone else (an Android Studio build) or newer than the release cannot
// be updated in place: Android needs it removed first, which takes the team's Android Studio code with it, so that step
// waits for the team to agree. /sdcard/FIRST (configurations, OnBot Java, Blocks) is not touched either way.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {PACKAGE,ASSET,LATEST,KNOWN,installed,versionOf,newer,pick,fallback,mustReplace,putApp}=require('./rc-release.cjs');
// How long a download may go without a byte arriving before it is given up.
const IDLE_MS=60000;

// The newest release and where its APK is. Offline, the newest one already kept here, else the release known when this was written.
async function latest({fetch=globalThis.fetch,cache}={}){
  try{const r=await fetch(LATEST,{headers:{Accept:'application/vnd.github+json','User-Agent':'Torque'},signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error(String(r.status));
    return pick(await r.json());}
  catch{return cached(cache)||fallback();}
}
function cached(cache){try{const tags=fs.readdirSync(cache).filter(t=>fs.existsSync(path.join(cache,t,ASSET))&&fs.existsSync(path.join(cache,t,'sha256'))).sort((a,b)=>newer(a,b)?-1:1);
  if(!tags.length)return null;const tag=tags[0];return {tag,file:path.join(cache,tag,ASSET),sha256:fs.readFileSync(path.join(cache,tag,'sha256'),'utf8').trim()};}catch{return null;}}
const hashOf=file=>new Promise((ok,fail)=>{const h=crypto.createHash('sha256');fs.createReadStream(file).on('data',d=>h.update(d)).on('error',fail).on('end',()=>ok(h.digest('hex')));});
// The APK on this computer, downloaded once and checked every time it is used.
async function apk(rel,{fetch=globalThis.fetch,cache,progress=()=>{}}){
  const dir=path.join(cache,rel.tag),file=path.join(dir,ASSET);
  if(fs.existsSync(file)&&await hashOf(file)===rel.sha256)return file;
  if(!rel.url)throw Error('The Robot Controller download is not on this computer, and there is no internet to fetch it. Connect to the internet, then try again.');
  fs.mkdirSync(dir,{recursive:true});const part=file+'.part';
  // The download is given up only when nothing has arrived for a minute: a slow connection that keeps going is let finish.
  const quiet=new AbortController();let idle=null;const heard=()=>{clearTimeout(idle);idle=setTimeout(()=>quiet.abort(Error('nothing arrived for a minute')),IDLE_MS);};heard();
  let out=null,digest='';
  try{const r=await fetch(rel.url,{headers:{'User-Agent':'Torque'},redirect:'follow',signal:quiet.signal});
    if(!r.ok||!r.body)throw Object.assign(Error(`The Robot Controller download failed (${r.status}). Check the internet connection, then try again.`),{said:true});
    const total=Number(r.headers.get('content-length'))||rel.size||0,h=crypto.createHash('sha256');let got=0,said=-1;out=fs.createWriteStream(part);
    // A disk that fills up (or any other failed write) ends the download: without this the wait for the file to take more never ends.
    const broke=new Promise((_,fail)=>out.once('error',fail));broke.catch(()=>{});
    for await(const chunk of r.body){heard();h.update(chunk);got+=chunk.length;if(!out.write(chunk))await Promise.race([new Promise(ok=>out.once('drain',ok)),broke]);
      const pct=total?Math.floor(got*100/total):-1;if(pct!==said&&pct%5===0){said=pct;progress(total?`Downloading ${pct}%`:'Downloading…');}}
    await Promise.race([new Promise((ok,fail)=>out.end(e=>e?fail(e):ok())),broke]);
    digest=h.digest('hex');}
  catch(e){out?.destroy();try{fs.rmSync(part,{force:true});}catch{}if(e?.said)throw e;
    throw Error(e?.code==='ENOSPC'?'This computer’s disk is full, so the Robot Controller app could not be downloaded. Free some space, then try again.':`The Robot Controller download stopped: ${quiet.signal.aborted?'nothing arrived for a minute':e.message}. Check the internet connection, then try again.`);}
  finally{clearTimeout(idle);}
  if(digest!==rel.sha256){fs.rmSync(part,{force:true});throw Error('The downloaded Robot Controller app did not match FIRST\'s published checksum, so it was not installed. Try again.');}
  fs.renameSync(part,file);fs.writeFileSync(path.join(dir,'sha256'),rel.sha256);return file;
}
// update({serial, adb, controller, cache, replace}): replace = the team agreed to remove an app that cannot be updated in place.
// Resolves {upToDate} | {needsReplace, message} | {installed, versionName}.
async function update({serial,adb,controller,cache,replace=false,progress=()=>{},fetch}){
  const sh=cmd=>adb(['-s',serial,'shell',cmd]),now=installed(await sh(`dumpsys package ${PACKAGE}`).catch(()=>''));
  progress('Checking for the latest version…');const rel=await latest({fetch,cache});const target=versionOf(rel.tag);
  if(now&&!now.debug&&!newer(target,now.versionName))return {upToDate:true,versionName:now.versionName};
  const asked=mustReplace(now,rel.tag);if(asked&&!replace)return {...asked,serial};
  const file=await apk(rel,{fetch,cache,progress});
  const refused=await putApp({now,tag:rel.tag,replace,progress,uninstall:()=>adb(['-s',serial,'uninstall',PACKAGE],{timeout:60000}),
    install:()=>adb(['-s',serial,'install','-r','-g',file],{timeout:240000}).catch(e=>String(e.message||e))});
  if(refused)return {...refused,serial};
  progress('Starting the Robot Controller…');await controller(serial);
  const after=installed(await sh(`dumpsys package ${PACKAGE}`).catch(()=>''));
  return {installed:true,versionName:after?.versionName||target};
}
module.exports={update,installed,newer,latest,apk,KNOWN,PACKAGE};
