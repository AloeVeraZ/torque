'use strict';
// Which robot networks this computer is on, watched. A Control Hub always hands out 192.168.43.x and a Robot Controller
// phone 192.168.49.x, on whichever adapter joined it (Wi-Fi, a second Wi-Fi adapter, Ethernet), so the computer's own
// addresses say it at once, without asking the system for the network's name: that is slow (networksetup, osascript), and
// newer macOS keeps it from apps. Several networks at once are each listed. A phone's own hotspot also hands out
// 192.168.43.x, so this is only where to look: the Robot Controller answering at .1 (main.cjs detect, a Robocol peer
// discovery) is what says it is a robot.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const LOG_MAX=200000;
// [{host, iface, address, kind: 'hub'|'phone'}], one for each adapter on a robot network.
function robotNets(interfaces){const out=[],seen=new Set();
  for(const [iface,list] of Object.entries(interfaces||{}))for(const a of list||[]){if(!a||a.internal||(a.family!=='IPv4'&&a.family!==4))continue;
    const m=/^192\.168\.(43|49)\.(\d+)$/.exec(a.address||'');if(!m||m[2]==='1')continue;const host=`192.168.${m[1]}.1`,key=host+'|'+iface;if(seen.has(key))continue;seen.add(key);
    out.push({host,iface,address:a.address,kind:m[1]==='43'?'hub':'phone'});}
  return out;}
// Looks every `every` ms (reading the addresses costs next to nothing) and calls onChange(nets, was) when they change.
// logFile: a small file of timed lines (wifi-watch.log), for reading what happened while this computer was offline.
class RobotNetWatch{
  constructor({interfaces=()=>os.networkInterfaces(),onChange=()=>{},logFile=null,every=1500,now=Date.now}={}){Object.assign(this,{interfaces,onChange,logFile,every,now,nets:[],key:'[]',timer:null});}
  start(){if(this.timer)return this.nets;this.check();this.timer=setInterval(()=>this.check(),this.every);this.timer.unref?.();return this.nets;}
  stop(){clearInterval(this.timer);this.timer=null;}
  check(){let nets=[];try{nets=robotNets(this.interfaces());}catch{}const key=JSON.stringify(nets);if(key===this.key)return this.nets;
    const was=this.nets;this.key=key;this.nets=nets;this.log(nets.length?`on ${nets.map(n=>`${n.kind} ${n.host} via ${n.iface} (${n.address})`).join(', ')}`:'on no robot network');
    try{this.onChange(nets,was);}catch{}return nets;}
  log(line){if(!this.logFile)return;try{const text=`${new Date(this.now()).toISOString()} ${line}\n`;this.logBytes??=fs.existsSync(this.logFile)?fs.statSync(this.logFile).size:0;
    fs.mkdirSync(path.dirname(this.logFile),{recursive:true});fs.appendFileSync(this.logFile,text);this.logBytes+=text.length;
    if(this.logBytes>LOG_MAX){const kept=fs.readFileSync(this.logFile,'utf8').slice(-LOG_MAX/2).replace(/^[^\n]*\n/,'');fs.writeFileSync(this.logFile,kept);this.logBytes=Buffer.byteLength(kept);}}catch{}}
}
module.exports={robotNets,RobotNetWatch};
