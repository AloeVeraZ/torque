'use strict';
const {execFile,spawn}=require('node:child_process');const {promisify}=require('node:util');const fs=require('node:fs'),os=require('node:os'),path=require('node:path');const {cleanSsid}=require('./library.cjs');
const nativeRun=promisify(execFile);
function splitEscaped(line){const out=[];let value='',escaped=false;for(const c of line){if(escaped){value+=c;escaped=false;}else if(c==='\\')escaped=true;else if(c===':'){out.push(value);value='';}else value+=c;}out.push(value);return out;}
// Signal as 1–4 bars, the way the system's own menus draw it: from a percent (Windows, Linux) or from dBm (macOS).
const barsFromPercent=p=>Number.isFinite(p)&&p>0?p>=75?4:p>=50?3:p>=25?2:1:0,barsFromRssi=r=>Number.isFinite(r)&&r<0?r>=-55?4:r>=-67?3:r>=-75?2:1:0;
// Only the current interface may identify the active network. A nearby access point can share its channel and signal.
const MAC_CURRENT=`ObjC.import('CoreWLAN');function run(argv){const i=$.CWWiFiClient.sharedWiFiClient.interfaceWithName($(argv[0]));if(!i||i.isNil())return '{}';const ch=i.wlanChannel;return JSON.stringify({rssi:Number(i.rssiValue),channel:ch.isNil()?0:Number(ch.channelNumber),name:ObjC.unwrap(i.ssid)||''});}`;
const MAC_DISCONNECT=`ObjC.import('CoreWLAN');function run(argv){const i=$.CWWiFiClient.sharedWiFiClient.interfaceWithName($(argv[0]));if(!i||i.isNil())throw Error('Wi-Fi interface is unavailable');const ssid=ObjC.unwrap(i.ssid);if(ssid&&ssid!=='<redacted>'&&ssid!==argv[1])throw Error('The network has changed');i.disassociate;}`;
// The system's networks from its last scan (CoreWLAN cachedScanResults), and a fresh scan; both as [{ssid, signal (dBm), security}].
const MAC_NETWORK=`n=>({ssid:ObjC.unwrap(n.ssid)||'',signal:Number(n.rssiValue),security:n.supportsSecurity(0)?'':'Secured'})`;
const MAC_CACHED=`ObjC.import('CoreWLAN'); const iface=$.CWWiFiClient.sharedWiFiClient.interface; const list=iface&&!iface.isNil()?iface.cachedScanResults:null; JSON.stringify(list&&!list.isNil()?list.allObjects.js.map(${MAC_NETWORK}).filter(n=>n.ssid):[]);`;
const MAC_SCAN=`ObjC.import('CoreWLAN'); const iface=$.CWWiFiClient.sharedWiFiClient.interface; if(!iface)throw Error('No Wi-Fi interface'); const error=Ref(); const result=iface.scanForNetworksWithSSIDError($(),error); if(!result)throw Error('macOS could not scan Wi-Fi. Use system Wi-Fi settings and allow location access if requested.'); JSON.stringify(result.allObjects.js.map(${MAC_NETWORK}).filter(n=>n.ssid));`;
const SCAN_SCRIPT=path.join(__dirname,'wifi-scan.ps1');
// The Torque Wi-Fi app (src/mac-wifi, built by tools/build-mac-wifi.cjs): the network's name on a Mac, where macOS gives it only to
// apps allowed to use Location Services.
const MAC_HELPER=path.join(__dirname,'mac-wifi','TorqueWiFi.app');
// One row per network name, keeping its strongest access point.
function strongestFirst(entries){const unique=new Map();for(const e of [...entries].sort((a,b)=>b.signal-a.signal))if(e.ssid&&!unique.has(e.ssid))unique.set(e.ssid,e);return [...unique.values()];}
function linuxNetworks(raw){return strongestFirst(raw.split('\n').filter(Boolean).map(splitEscaped).filter(r=>r[1]).map(r=>({ssid:r[1],signal:Number(r[2]),security:r[3],active:r[0]==='*'})));}
// Signal as bars from either unit: macOS gives dBm (below zero), Windows and Linux a percent.
const barsOf=signal=>Number(signal)<0?barsFromRssi(Number(signal)):barsFromPercent(Number(signal));
// Puts a new scan in the order of the list already on screen, so rows do not jump under the pointer. The new scan decides which
// networks are listed; the order is the connected network first, then by signal bars, and networks with the same bars keep the
// place they had. A small change in signal, within the same bars, never moves a row. The connected network is always listed.
// partial: a reading taken while a scan is still running, which adds and updates rows but removes none (the scan's answer does).
function mergeNetworks(previous,incoming,{connected='',partial=false}={}){
  const place=new Map((previous||[]).map((n,i)=>[n.ssid,i]));
  const list=strongestFirst((incoming||[]).filter(n=>n&&typeof n.ssid==='string'));
  if(partial)for(const n of previous||[])if(!list.some(r=>r.ssid===n.ssid))list.push(n);
  if(connected&&!list.some(n=>n.ssid===connected))list.push({ssid:connected,signal:null,security:''});
  const rows=list.map((n,i)=>({...n,active:!!connected&&n.ssid===connected,bars:barsOf(n.signal),order:i}));
  const old=n=>place.has(n.ssid)?place.get(n.ssid):Infinity;
  rows.sort((a,b)=>Number(b.active)-Number(a.active)||b.bars-a.bars||old(a)-old(b)||a.order-b.order);
  return rows.map(({order,...n})=>n);
}
// Windows: one PowerShell kept running with wifi-scan.ps1 -Serve, so its wlanapi type is compiled once rather than on every scan.
// Torque writes "scan <id>" on a line; the helper starts a scan and answers "<id> <adapters that started a scan>" (-1: wlanapi failed).
// Each wait has a time limit; a helper that stops answering, exits or cannot start is ended, and after two failures it is not used again.
class WifiScanHelper {
  constructor(spawner){this.spawner=spawner;this.child=null;this.ready=false;this.failures=0;this.next=0;this.pending=null;}
  start(){
    const child=this.spawner('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',SCAN_SCRIPT,'-Serve'],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    this.child=child;this.ready=false;let text='';
    const gone=()=>{if(this.child!==child)return;this.child=null;this.fail('The Wi-Fi scan helper stopped.');};
    child.on('error',gone);child.on('exit',gone);child.stdin.on('error',()=>{});
    child.stdout.setEncoding?.('utf8');
    child.stdout.on('data',chunk=>{text+=chunk;let at;while((at=text.indexOf('\n'))>=0){const line=text.slice(0,at).trim();text=text.slice(at+1);this.answer(line);}});
  }
  answer(line){
    if(line==='ready'){this.ready=true;return;}
    const [id,started]=line.split(' ').map(Number);const p=this.pending;
    if(!p||id!==p.id)return; // a late answer to a request that already timed out
    clearTimeout(p.timer);this.pending=null;this.failures=0;p.resolve(started);
  }
  fail(message){const p=this.pending;if(!p)return;clearTimeout(p.timer);this.pending=null;p.reject(Error(message));}
  scan(){
    if(this.failures>=2)return Promise.reject(Error('The Wi-Fi scan helper is off after failing twice.'));
    if(this.pending)return Promise.reject(Error('A Wi-Fi scan is already waiting.'));
    try{if(!this.child)this.start();}catch(e){this.failures++;this.child=null;return Promise.reject(e);}
    const id=++this.next,wait=this.ready?6000:20000; // the first answer waits for the type to compile
    return new Promise((resolve,reject)=>{
      this.pending={id,resolve,reject,timer:setTimeout(()=>{this.fail('The Wi-Fi scan helper did not answer.');this.stop();},wait)};
      try{this.child.stdin.write(`scan ${id}\n`);}catch(e){this.fail(e.message);this.stop();}
    }).catch(e=>{this.failures++;throw e;});
  }
  stop(){const child=this.child;this.child=null;this.fail('The Wi-Fi scan helper was stopped.');if(child){try{child.stdin.end();}catch{}try{child.kill();}catch{}}}
}
function wifiError(message,code='NETWORK_ERROR'){const e=Error(message);e.code=code;return e;}
// A Control Hub hands out 192.168.43.x and a Robot Controller phone 192.168.49.x; the robot is .1.
const robotHostOf=ip=>/^192\.168\.(43|49)\.\d+$/.test(ip)?ip.replace(/\d+$/,'1'):'';
class Network {
  // robotName(host): the name the robot at host gives its own Wi-Fi network, '' when it does not say (named()).
  constructor({platform=process.platform,runner=nativeRun,spawner=spawn,sleep=ms=>new Promise(r=>setTimeout(r,ms)),interfaces=()=>os.networkInterfaces(),robotName=null,macHelper}={}){this.platform=platform;this.macHelper=macHelper!==undefined?macHelper:platform==='darwin'&&runner===nativeRun&&fs.existsSync(MAC_HELPER)?MAC_HELPER:null;this.helperRuns=0;this.runner=runner;this.sleep=sleep;this.interfaces=interfaces;this.robotName=robotName;this.names=new Map();this.joined=null;this.busy=false;this.saved$=null;this.scanning=null;this.scanHelper=new WifiScanHelper(spawner);}
  async run(file,args,timeout=5000){return (await this.runner(file,args,{timeout,maxBuffer:500000,windowsHide:true,env:{...process.env,LC_ALL:'C',LANG:'C'}})).stdout.trim();}
  // This computer's IPv4 address on a network device. A self-assigned 169.254 address (DHCP has not answered) is none.
  ipOf(device){return (this.interfaces()[device]||[]).find(a=>a.family==='IPv4'&&!a.internal&&!a.address.startsWith('169.254.'))?.address||'';}
  // macOS, and Windows without Location access, keep the name of the network to themselves. Torque names it when it can: by the
  // robot on it (its Robot Controller says its own network's name), else by the join Torque made, while that join's address holds.
  async named(s){
    if(!s.connected){this.names.clear();this.seen=null;if(this.joined?.device===s.device)this.joined=null;return s;}
    if(!s.nameHidden){if(this.joined?.device===s.device)this.joined=null;this.seen=s.address?{device:s.device,address:s.address,ssid:s.ssid}:null;return s;}
    const {nameHidden,location,...known}=s;
    // A name the system gave on this same address a moment ago: a Mac now and then leaves it out of one read.
    if(this.seen?.device===s.device&&this.seen.address===s.address)return {...known,ssid:this.seen.ssid};
    const robot=s.robotHost&&s.address&&this.robotName?await this.robotNamed(s.robotHost,s.address):'';if(robot)return {...known,ssid:robot};
    const j=this.joined;if(j?.device===s.device){if(j.address===s.address)return {...known,ssid:j.ssid};if(s.address)this.joined=null;}
    return s;
  }
  // The robot's answer, kept per address. The first is waited for; after that it is asked again in the background (every 30 s,
  // or 10 s while it has not answered), and a robot that stops answering keeps the name it gave.
  async robotNamed(host,address){
    const key=`${host} ${address}`;let entry=this.names.get(key);if(!entry)this.names.set(key,entry={name:'',at:-Infinity,asking:null});
    if(!entry.asking&&Date.now()-entry.at>=(entry.name?30000:10000))entry.asking=Promise.resolve().then(()=>this.robotName(host)).then(n=>{if(typeof n==='string'&&n)entry.name=n;},()=>{}).finally(()=>{entry.asking=null;entry.at=Date.now();});
    if(!entry.name&&entry.asking)await entry.asking;
    return entry.name;
  }
  // What the Torque Wi-Fi app says ({location, ssid, rssi, channel, device}), or null. It is started through open, so macOS counts it
  // as an app of its own and not as part of Torque (which cannot ask for Location Services); open keeps no output, so it writes a
  // file. ask: it asks for Location Services first, if it has not been asked, and waits for the answer.
  async macWifi({ask=false}={}){
    if(!this.macHelper)return null;
    const file=path.join(os.tmpdir(),`torque-wifi-${process.pid}-${++this.helperRuns}.json`);
    try{await this.run('/usr/bin/open',['-W','-g','-n',this.macHelper,'--args',...(ask?['--ask']:[]),'--out',file],ask?130000:5000);
      const said=JSON.parse(fs.readFileSync(file,'utf8'));return said&&typeof said==='object'?said:null;}
    catch{return null;}finally{fs.rmSync(file,{force:true});}
  }
  async status(deviceName=''){
    try{
      if(this.platform==='linux'){
        const rows=(await this.run('nmcli',['-t','--escape','yes','-f','DEVICE,TYPE,STATE,CONNECTION','device','status'])).split('\n').map(splitEscaped);
        const wifi=rows.filter(r=>r[1]==='wifi'&&(!deviceName||r[0]===deviceName));
        const device=wifi.find(r=>r[2]==='connected')||wifi[0];
        let ssid='';if(device?.[2]==='connected'){const uuid=await this.run('nmcli',['-g','GENERAL.CON-UUID','device','show',device[0]]);ssid=splitEscaped(await this.run('nmcli',['-g','802-11-wireless.ssid','connection','show','uuid',uuid])).join(':');}
        const bars=ssid?barsFromPercent(Number(splitEscaped((await this.run('nmcli',['-t','--escape','yes','-f','IN-USE,SIGNAL','device','wifi','list','--rescan','no']).catch(()=>'')).split('\n').find(l=>l.startsWith('*'))||'')[1])):0;
        return {available:!!device,connected:!!ssid,ssid,device:device?.[0]||'',native:true,...(bars?{bars}:{})};
      }
      if(this.platform==='win32'){
        const s=await this.run('netsh',['wlan','show','interfaces']);
        const adapters=s.split(/(?=^[ \t]*Name[ \t]*:)/m).filter(b=>/^[ \t]*Name[ \t]*:/m.test(b));
        const rows=adapters.map(block=>{
          const name=block.match(/^[ \t]*Name[ \t]*:[ \t]*(.*)$/m)?.[1].trim()||'';
          const reported=block.match(/^[ \t]*SSID[ \t]*:[ \t]*(.*)$/m)?.[1].trim()||'';
          const state=block.match(/^[ \t]*State[ \t]*:[ \t]*(.*)$/m)?.[1].trim();
          const ssid=reported==='<redacted>'?'':reported,connected=state?state.toLowerCase()==='connected':!!ssid;
          const bars=connected?barsFromPercent(Number(block.match(/^[ \t]*Signal[ \t]*:[ \t]*(\d+)[ \t]*%/m)?.[1])):0,ip=connected?this.ipOf(name):'',robotHost=robotHostOf(ip);
          return {available:true,connected,ssid:connected?ssid:'',device:name,native:true,...(connected&&!ssid?{nameHidden:true}:{}),...(bars?{bars}:{}),...(ip?{address:ip}:{}),...(robotHost?{robotHost}:{})};
        });
        const row=deviceName?rows.find(r=>r.device===deviceName):rows.find(r=>r.connected)||rows[0];
        return row?await this.named(row):{available:false,connected:false,ssid:'',device:'',native:true};
      }
      if(this.platform==='darwin'){
        const ports=await this.run('/usr/sbin/networksetup',['-listallhardwareports']);
        const devices=Array.from(ports.matchAll(/Hardware Port: (?:Wi-Fi|AirPort)\r?\nDevice: (\S+)/g),m=>m[1]);
        const device=deviceName?devices.find(name=>name===deviceName):devices[0];
        if(!device)return {available:false,connected:false,ssid:'',device:'',native:true};
        const helper=await this.macWifi().then(h=>h&&(!h.device||h.device===device)?h:null),told=typeof helper?.ssid==='string'&&helper.ssid?helper.ssid:'';
        const raw=told?'':await this.run('/usr/sbin/networksetup',['-getairportnetwork',device]).catch(()=>'');
        const here=told?{rssi:helper.rssi,channel:helper.channel,name:told}:await this.run('/usr/bin/osascript',['-l','JavaScript','-e',MAC_CURRENT,device],4000).then(JSON.parse).catch(()=>({}));
        const ssid=[told,raw.match(/Current Wi-Fi Network: (.+)/)?.[1],here.name].find(n=>typeof n==='string'&&n&&n!=='<redacted>')||'';
        // macOS can report “not associated” when only the name is private. Read the Wi-Fi interface's link state separately.
        const summary=ssid?'':await this.run('/usr/sbin/ipconfig',['getsummary',device]).catch(()=>'');
        const link=summary.match(/^\s*LinkStatusActive\s*:\s*(TRUE|FALSE)\s*$/im)?.[1];
        const bars=barsFromRssi(Number(here.rssi));
        const linked=link?link.toUpperCase()==='TRUE':!!ssid||!!(bars&&here.channel)||/status: active/.test(await this.run('/sbin/ifconfig',[device]).catch(()=>''));
        const ip=linked?this.ipOf(device):'',robotHost=robotHostOf(ip);
        // location: why the name is hidden, when the Torque Wi-Fi app could say: ask (not asked yet), denied, or off (Location Services).
        return await this.named({available:true,connected:linked,ssid,device,native:true,...(linked&&!ssid?{nameHidden:true,...(['ask','denied','off'].includes(helper?.location)?{location:helper.location}:{})}:{}),...(linked&&bars?{bars}:{}),...(ip?{address:ip}:{}),...(robotHost?{robotHost}:{})});
      }
    }catch{}
    return {available:false,connected:false,ssid:'',native:false,message:'Wi-Fi details are unavailable. Open system Wi-Fi settings, or use Ethernet.'};
  }
  // The networks this computer already knows, by name only: Torque never reads a password. The system keeps those, and its own join
  // command uses them. Answers a Map of network name to its Windows profile name or NetworkManager UUID,
  // kept for 30 s. Never throws: a system that cannot say gives an empty map.
  savedMap(fresh=false){
    if(!fresh&&this.saved$&&Date.now()-this.saved$.at<30000)return this.saved$.map;
    const map=this.readSaved().catch(()=>new Map());const entry={at:Date.now(),map};this.saved$=entry;
    return map.then(m=>{if(!m.size&&this.saved$===entry)this.saved$=null;return m;});
  }
  async saved(fresh=false){return [...(await this.savedMap(fresh)).keys()];}
  async readSaved(){
    const out=new Map();
    if(this.platform==='darwin'){
      const ports=await this.run('/usr/sbin/networksetup',['-listallhardwareports']);const device=ports.match(/Hardware Port: (?:Wi-Fi|AirPort)\r?\nDevice: (\S+)/)?.[1]||'en0';
      const raw=await this.run('/usr/sbin/networksetup',['-listpreferredwirelessnetworks',device]);
      for(const line of raw.split('\n').slice(1)){if(!/^\s/.test(line))continue;const name=line.trim();if(name)out.set(name,name);}
    }else if(this.platform==='win32'){
      const raw=await this.run('netsh',['wlan','show','profiles']);
      const names=raw.split('\n').map(l=>l.match(/Profile\s*:\s*(.+?)\s*$/)?.[1]).filter(Boolean);
      // A profile is usually named for its network, but not always: its own page says which network it is.
      const ssids=await Promise.all(names.map(n=>this.run('netsh',['wlan','show','profile',`name=${n}`]).then(t=>t.match(/^\s*SSID name\s*:\s*"(.*)"\s*$/m)?.[1]||'').catch(()=>'')));
      names.forEach((n,i)=>{if(ssids[i]&&!out.has(ssids[i]))out.set(ssids[i],n);});
    }else if(this.platform==='linux'){
      const rows=(await this.run('nmcli',['-t','--escape','yes','-f','UUID,TYPE,NAME','connection','show'])).split('\n').map(splitEscaped).filter(r=>['wifi','802-11-wireless'].includes(r[1]));
      const ssids=await Promise.all(rows.map(r=>this.run('nmcli',['-g','802-11-wireless.ssid','connection','show','uuid',r[0]]).then(t=>splitEscaped(t).join(':')).catch(()=>'')));
      rows.forEach((r,i)=>{if(ssids[i]&&!out.has(ssids[i]))out.set(ssids[i],r[0]);});
    }
    return out;
  }
  // Nearby networks, strongest first, one row per name. {cached:true} returns what the system saw last, without scanning (well under
  // a second on every platform); otherwise the system scans now, and onProgress gets each list that comes in before the last one.
  // Only one fresh scan runs at a time: a second caller shares the first one's answer.
  scan({cached=false,onProgress}={}){
    if(cached)return this.cachedScan();
    if(!this.scanning)this.scanning=this.freshScan(onProgress).finally(()=>{this.scanning=null;});
    return this.scanning;
  }
  async cachedScan(){
    if(this.platform==='linux')return linuxNetworks(await this.run('nmcli',['-t','--escape','yes','-f','IN-USE,SSID,SIGNAL,SECURITY','device','wifi','list','--rescan','no'],3000));
    if(this.platform==='win32')return this.windowsNetworks();
    if(this.platform==='darwin')return strongestFirst(JSON.parse(await this.run('/usr/bin/osascript',['-l','JavaScript','-e',MAC_CACHED],3000)));
    return [];
  }
  async freshScan(onProgress){
    if(this.platform==='linux')return linuxNetworks(await this.run('nmcli',['-t','--escape','yes','-f','IN-USE,SSID,SIGNAL,SECURITY','device','wifi','list','--rescan','yes'],18000));
    if(this.platform==='win32'){
      // netsh only reports Windows' cached scan, which often holds just the connected network; ask for a fresh scan first, then
      // read netsh a few times while the scan fills in, passing on each reading.
      const fresh=await this.windowsRescan();
      let list=await this.windowsNetworks();
      for(let i=0,stable=0;fresh&&i<6&&stable<2;i++){onProgress?.(list);await this.sleep(800);const next=await this.windowsNetworks();stable=i>=2&&next.length===list.length?stable+1:0;list=next;}
      return list;
    }
    if(this.platform==='darwin'){
      // A scan of every band takes macOS about 13 s, but it fills the system's list as it goes (most networks are in by about 5 s):
      // read that list every 1.5 s meanwhile and pass it on.
      let done=false;const scan=this.run('/usr/bin/osascript',['-l','JavaScript','-e',MAC_SCAN],25000).then(out=>strongestFirst(JSON.parse(out))).finally(()=>{done=true;});
      if(onProgress)void(async()=>{while(!done){await this.sleep(1500);const list=done?null:await this.cachedScan().catch(()=>null);if(list&&!done)onProgress(list);}})();
      return scan;
    }
    return [];
  }
  // Starts a Windows Wi-Fi scan (WlanScan). The kept-alive helper answers in milliseconds; if it cannot start or stops answering,
  // wifi-scan.ps1 runs on its own as before (it compiles its wlanapi type each time, so it is slow, but it works). True if a scan started.
  async windowsRescan(){
    try{return await this.scanHelper.scan()>0;}catch{}
    return this.run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',SCAN_SCRIPT],15000).then(out=>Number(out)>0).catch(()=>false);
  }
  // Ends the Windows scan helper (when the app quits).
  stop(){this.scanHelper.stop();}
  async context(){
    const wifi=await this.status();if(!wifi.connected||!wifi.device)return {...wifi,internet:'unknown'};
    try{
      if(this.platform==='win32')return {...wifi,...JSON.parse(await this.run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'wifi-context.ps1'),'-Device',wifi.device]))};
      if(this.platform==='linux'){
        const [gateway,address,connectivity]=await Promise.all([this.run('nmcli',['-g','IP4.GATEWAY','device','show',wifi.device]),this.run('nmcli',['-g','IP4.ADDRESS','device','show',wifi.device]),this.run('nmcli',['-g','GENERAL.IP4-CONNECTIVITY','device','show',wifi.device]).catch(()=>'unknown')]);
        const [ip,prefix]=address.split('\n')[0].split('/');return {...wifi,address:ip,prefix:Number(prefix),gateway:gateway.split('\n')[0],internet:/full|^4\b/i.test(connectivity)?'full':/limited|^3\b/i.test(connectivity)?'limited':/portal|^2\b/i.test(connectivity)?'portal':'unknown'};
      }
      if(this.platform==='darwin'){
        const [address,gateway,mask]=await Promise.all([this.run('/usr/sbin/ipconfig',['getifaddr',wifi.device]),this.run('/usr/sbin/ipconfig',['getoption',wifi.device,'router']),this.run('/usr/sbin/ipconfig',['getoption',wifi.device,'subnet_mask'])]);
        const binary=mask.split('.').map(n=>Number(n).toString(2).padStart(8,'0')).join('');return {...wifi,address,gateway:gateway.split(/\s/)[0],prefix:/^1+0*$/.test(binary)?binary.indexOf('0')===-1?32:binary.indexOf('0'):0,internet:'unknown'};
      }
    }catch{}
    return {...wifi,internet:'unknown'};
  }
  async windowsNetworks(){
    const raw=await this.run('netsh',['wlan','show','networks','mode=bssid']);const entries=[];let item;
    for(const line of raw.split('\n')){const m=line.match(/^SSID \d+\s*:\s*(.*)/);if(m){item={ssid:m[1].trim(),signal:0,security:'',active:false};if(item.ssid)entries.push(item);}else if(item){const n=line.match(/Signal\s*:\s*(\d+)/);if(n)item.signal=Number(n[1]);const a=line.match(/Authentication\s*:\s*(.*)/);if(a)item.security=a[1].trim();}}
    if(!entries.length&&/location/i.test(raw))throw wifiError('Windows needs Location access to list Wi-Fi networks. Turn on Settings › Privacy & security › Location and “Let desktop apps access your location”.','SYSTEM_WIFI');
    return strongestFirst(entries);
  }
  // password: for a network this computer has not saved, the one its robot gave over the cable. A WPA2 passphrase (8 to 63
  // printable characters) or nothing. Joining with it leaves the network saved on the computer, as joining in its own settings does.
  async join(ssid,{password=''}={}){
    ssid=cleanSsid(ssid);if(!ssid)throw wifiError('Choose a Wi-Fi network.');
    const pass=typeof password==='string'&&/^[\x20-\x7e]{8,63}$/.test(password)?password:'';
    if(this.busy)throw wifiError('A Wi-Fi change is already in progress.');
    this.busy=true;
    const system=()=>wifiError(`Use system Wi-Fi settings to join ${ssid}.`,'SYSTEM_WIFI');
    try{
      const current=await this.status();
      if(current.connected&&current.ssid===ssid)return current;
      if(!current.available||!current.device)throw system();
      const profile=(await this.savedMap(true)).get(ssid);
      if(this.platform==='win32'){
        // netsh connects by profile name; the SSID can differ from that name.
        const name=profile||(pass?await this.addProfile(ssid,pass):'');
        if(!name)throw system();
        const said=await this.run('netsh',['wlan','connect',`name=${name}`,`ssid=${ssid}`,`interface=${current.device}`],10000);
        if(/not available/i.test(said))throw wifiError(`${ssid} is out of reach.`,'JOIN_FAILED');
        if(/not found|fail|error/i.test(said))throw system();
      }else if(this.platform==='linux'||this.platform==='darwin'){
        if(!profile&&!pass){
          const ap=(await this.scan({cached:true})).find(n=>n.ssid===ssid);
          if(!ap||!['','--'].includes(ap.security))throw system();
        }
        if(this.platform==='linux'){
          const args=profile?['connection','up','uuid',profile]:['device','wifi','connect',ssid,...(pass?['password',pass]:[])];
          await this.run('nmcli',['--wait','30',...args,'ifname',current.device],35000);
        }else{
          const said=await this.run('/usr/sbin/networksetup',['-setairportnetwork',current.device,ssid,...(profile||!pass?[]:[pass])],35000);
          if(/could not find/i.test(said))throw wifiError(`${ssid} is out of reach.`,'JOIN_FAILED');
          if(/fail|error/i.test(said))throw system();
        }
      }else throw system();
      const result=await this.settle(ssid,current);
      if(result)return result;
      throw system();
    }catch(e){
      if(['JOIN_FAILED','SYSTEM_WIFI'].includes(e.code))throw e;
      if(/no suitable|timed? ?out|timeout|not available/i.test(e.stderr||e.message))throw wifiError(`Could not reach ${ssid}. Check that it is nearby and try again.`,'JOIN_FAILED');
      throw system();
    }finally{this.busy=false;this.saved$=null;}
  }
  // A Windows profile for a robot's WPA2 network, joined only when asked (connectionMode manual), so the computer never moves to a
  // robot's network by itself. Its file holds the password, so it is only this user's and is removed at once. Returns the profile's name.
  async addProfile(ssid,password){
    const x=t=>t.replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`),file=path.join(os.tmpdir(),`torque-wifi-${process.pid}-${Date.now()}.xml`);
    fs.writeFileSync(file,`<?xml version="1.0"?><WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>${x(ssid)}</name><SSIDConfig><SSID><name>${x(ssid)}</name></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>manual</connectionMode><MSM><security><authEncryption><authentication>WPA2PSK</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption><sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>${x(password)}</keyMaterial></sharedKey></security></MSM></WLANProfile>`,{mode:0o600});
    try{await this.run('netsh',['wlan','add','profile',`filename=${file}`,'user=current'],10000);}finally{fs.rmSync(file,{force:true});}
    return ssid;
  }
  // After the system's join command reported no problem: the network the computer is on, named ssid, or null when it did not move.
  // Where the system keeps the name to itself, the join counts once the link is up with an address that is new, or that went away
  // and came back. A Mac's networksetup returns only once it has joined (Windows' netsh only asks), so there the link up for 2 s
  // is enough. Torque keeps the name while that address holds (named()).
  async settle(ssid,before){
    this.names.clear();let moved=false;
    for(let i=0;i<16;i++){
      if(i)await this.sleep(500);
      const s=await this.status(before.device);if(!s.available)break;
      if(s.connected&&s.ssid===ssid)return s;
      if(!s.connected||!s.address){moved=true;continue;}
      if(s.nameHidden&&(moved||!before.connected||s.address!==before.address||this.platform==='darwin'&&i>=4)){
        this.joined={ssid,device:s.device,address:s.address};const {nameHidden,...named}=s;return {...named,ssid};}
    }
    return null;
  }
  async disconnect(target){
    const ssid=typeof target==='string'?cleanSsid(target):'';
    const hiddenDevice=target?.ssid===''&&typeof target.device==='string'?target.device:'';
    if(!ssid&&!hiddenDevice)throw wifiError('Use system Wi-Fi settings to disconnect this network.','SYSTEM_WIFI');
    if(this.busy)throw wifiError('A Wi-Fi change is already in progress.');
    this.busy=true;
    try{
      const current=await this.status();
      if(!current.available||!current.device)throw wifiError('Use system Wi-Fi settings to check the current network.','SYSTEM_WIFI');
      if(hiddenDevice&&(current.device!==hiddenDevice||!current.connected||!current.nameHidden||current.ssid))throw wifiError('Your Wi-Fi connection changed. Select it again to disconnect.','NETWORK_CHANGED');
      if(!hiddenDevice&&current.nameHidden)throw wifiError('Use system Wi-Fi settings to check the current network.','SYSTEM_WIFI');
      if(!current.connected)return current;
      if(ssid&&current.ssid!==ssid)throw wifiError('Your Wi-Fi network changed. Select the current network to disconnect.','NETWORK_CHANGED');
      if(this.platform==='linux')await this.run('nmcli',['--wait','10','device','disconnect',current.device],12000);
      else if(this.platform==='win32')await this.run('netsh',['wlan','disconnect',`interface=${current.device}`],10000);
      else if(this.platform==='darwin')await this.run('/usr/bin/osascript',['-l','JavaScript','-e',MAC_DISCONNECT,current.device,ssid]);
      else throw wifiError('Use system Wi-Fi settings to disconnect.','SYSTEM_WIFI');
      const done=s=>s.native&&s.available&&(!s.connected||!!ssid&&!!s.ssid&&s.ssid!==ssid);
      const result=await this.waitForChange(done,{allowHidden:!!hiddenDevice,device:current.device});
      if(done(result))return this.status();
      throw wifiError('The system could not confirm the disconnection. Check system Wi-Fi settings.','SYSTEM_WIFI');
    }catch(e){
      if(e.code==='SYSTEM_WIFI'||e.code==='NETWORK_CHANGED')throw e;
      throw wifiError('Use system Wi-Fi settings to disconnect this network.','SYSTEM_WIFI');
    }finally{this.busy=false;}
  }
  async waitForChange(done,{allowHidden=false,device=''}={}){
    let state=await this.status(device);
    for(let i=0;i<12&&!done(state)&&(allowHidden||!state.nameHidden)&&state.available;i++){
      await this.sleep(500);state=await this.status(device);
    }
    return state;
  }
}
module.exports={Network,WifiScanHelper,mergeNetworks,splitEscaped};
