'use strict';
// What is plugged into a Control Hub's own USB ports, read over ADB with nothing installed on the hub. It only reads: usb-kinds.js says what each
// device is. See research_notes/Control Hub USB devices/usb-rules.md. A Limelight has never been plugged in while this ran, so its parts are
// tested against stand-ins only.
const {spawn}=require('node:child_process'),{adb,adbPath}=require('./robot-link.cjs'),R=require('../ui/ftc/hub-usb-read.js');
// The reading and parsing are shared with the website (ui/ftc/hub-usb-read.js). Here each command goes to the hub by its serial through adb, with the reader's own timeout.
const shell=(serial,run)=>(cmd,{timeout}={})=>adb(['-s',serial,'shell',cmd],{run,timeout});
const {READ,READ_PLAIN,parseUsb,parseUsbLine,mergeUsb3,parseIpAddr,limelightFrom,parseHttp,parseDrops}=R;
const readHubUsb=(serial,{run}={})=>R.readHubUsb(shell(serial,run));
const readDescriptors=(serial,path,{run}={})=>R.readDescriptors(shell(serial,run),path);
const readCameraDescriptors=(serial,devices,{run}={})=>R.readCameraDescriptors(shell(serial,run),devices);

// ---- knowing when to read again. One adb shell stays open, and the hub's shell looks at its own folders twice a second, saying something only when they
// changed. It looks at the devices, their interfaces, the drivers as they bind (a moment after the device) and the network interfaces. While a network
// interface called eth* has no address yet it keeps asking for one, because that is what Scan and a Limelight need. glob, print, sleep and cat are all builtins
// of the hub's shell, so nothing starts on each look: measured at 0.9% of one of the hub's four cores. It stops when its input closes. If adb's end goes
// away instead, the outer shell dies without running its kill, leaving the loop an orphan, which is why the loop also checks that the outer shell ($$) is there.
// The look is a function because this shell frees a while loop's memory only when the loop ends: inline it grew by 2.8 kB a look, 20 MB an hour. A function frees
// its own on each return. inotifyd on /dev/bus/usb would not see a network interface or a driver.
const WATCH=`(t(){ [ -d /proc/$$ ]||return 1;set -- /sys/bus/usb/devices/* /sys/bus/usb/devices/*/driver /sys/class/net/*;n="$*";[ "$n" = "$l" ]||{ l=$n;a=;};case "$n" in *net/eth*)[ -n "$a" ]||{ a=$(ip -o -4 addr 2>/dev/null|grep ' eth');a=\${a//$'\\n'/;};};;esac;[ "$n|$a" = "$o" ]||{ o="$n|$a";print -r -- "$o";};sleep 0.5;};o=;a=;l=;while t;do :;done)& p=$!;cat >/dev/null;kill $p`;
// "<paths>|<ip -o -4 addr lines>" -> {devices: names with no interface, net, addresses}. Root hubs are in devices, as in readHubUsb.
function parseWatchLine(line){const [names='',addr='']=String(line).replace(/\r$/,'').split('|'),all=names.split(/\s+/).filter(Boolean),leaf=p=>p.slice(p.lastIndexOf('/')+1);
  return {devices:all.filter(p=>p.startsWith('/sys/bus/usb/devices/')&&!p.endsWith('/driver')&&!leaf(p).includes(':')&&!leaf(p).includes('*')).map(leaf),
    net:all.filter(p=>p.startsWith('/sys/class/net/')&&!leaf(p).includes('*')).map(leaf),addresses:parseIpAddr(addr.replace(/;/g,'\n'))};}
// onChange({first, devices, net, addresses}) each time something changed, first for what is there at the start. Read again with readHubUsb to know what it was.
// Answers {ended, stop}: ended says {why:'stopped'} after stop, or {why:'gone', message} when adb ended by itself, such as for a pulled cable. It does not start again.
function watchHubUsb(serial,onChange,{start=spawn}={}){let finish,stopped=false,err='',text='',seen=false,done=false;const ended=new Promise(r=>{finish=r;});
  const child=start(adbPath(),['-s',serial,'shell',WATCH],{stdio:['pipe','pipe','pipe'],windowsHide:true});
  const close=()=>{if(done)return;done=true;finish(stopped?{why:'stopped'}:{why:'gone',message:err.trim()});};
  child.stdin?.on?.('error',()=>{});child.stderr?.on('data',d=>{err=(err+d).slice(-400);});child.on('error',close);child.on('exit',close);
  child.stdout?.on('data',d=>{text+=d;for(let at;(at=text.indexOf('\n'))>=0;text=text.slice(at+1)){const line=text.slice(0,at).trim();if(!line)continue;const change={first:!seen,...parseWatchLine(line)};seen=true;try{onChange(change);}catch{}}});
  return {ended,stop(){if(stopped||done)return;stopped=true;try{child.stdin?.end();}catch{}const t=setTimeout(()=>{try{child.kill();}catch{}},1000);t.unref?.();}};}

// ---- one hub at a time, for the main process. While it is there one watch runs and each change is read, one read at a time, with a change during a read read after it; onChange
// hears only a list that differs, {serial, devices, addresses, at}. follow(null), or another serial, ends what runs: that is all it takes to leave no adb shell behind. If the watch's
// adb ends while the hub is still followed (its server restarted), it starts again.
const WATCH_AGAIN_MS=[1000,2000,5000,10000];
// Which hub to follow, from what src/usb-watch.cjs says: one ADB can talk to.
const hubToFollow=state=>state?.hub?.state==='device'?state.hub.serial:null;
class HubUsbFollower{
  constructor({onChange=()=>{},run,start}={}){Object.assign(this,{onChange,run,start,serial:null,watch:null,list:null,addresses:[],pending:null,again:false,watchTimer:null,readTimer:null,tries:0,fails:0,gen:0});}
  latest(){return this.list;}
  follow(serial){const next=serial||null;if(next===this.serial)return;this.end();this.serial=next;if(next)this.startWatch();}
  end(){this.gen++;clearTimeout(this.watchTimer);clearTimeout(this.readTimer);this.watchTimer=this.readTimer=null;const w=this.watch;this.watch=null;w?.stop();Object.assign(this,{list:null,addresses:[],pending:null,again:false,tries:0,fails:0});}
  startWatch(){const w=watchHubUsb(this.serial,c=>{if(this.watch!==w)return;this.tries=0;this.addresses=c.addresses;void this.read();},{start:this.start});this.watch=w;
    void w.ended.then(()=>{if(this.watch!==w)return;this.watch=null;this.watchTimer=setTimeout(()=>{this.watchTimer=null;if(this.serial&&!this.watch)this.startWatch();},WATCH_AGAIN_MS[Math.min(this.tries++,WATCH_AGAIN_MS.length-1)]);this.watchTimer.unref?.();});}
  // The list now. A read under way counts, and one more follows it, since something may have changed after it began.
  read(){if(!this.serial)return Promise.resolve(null);if(this.pending){this.again=true;return this.pending;}return this.pending=this.readOnce(this.gen,this.serial);}
  async readOnce(gen,serial){let devices=null;try{devices=await readHubUsb(serial,{run:this.run});}catch{}if(gen!==this.gen)return null;this.pending=null;
    if(devices){this.fails=0;const was=this.list,list={serial,devices,addresses:this.addresses,at:Date.now()};this.list=list;if(JSON.stringify([was?.devices,was?.addresses])!==JSON.stringify([devices,this.addresses])){try{this.onChange(list);}catch{}}}
    else if(this.fails++<3){this.readTimer=setTimeout(()=>{this.readTimer=null;void this.read();},1000);this.readTimer.unref?.();}
    if(this.again){this.again=false;void this.read();}return this.list;}
}
// Once, for a page that asks with nothing following that hub.
const readHubUsbList=(serial,{run}={})=>R.readHubUsbList(shell(serial,run),serial);

// ---- a Limelight on the hub's USB, and drops from the kernel log: see ui/ftc/hub-usb-read.js.
const limelightAddress=(serial,{run}={})=>R.limelightAddress(shell(serial,run));
const limelightGet=(serial,path,{run,host,timeout}={})=>R.limelightGet(shell(serial,run),path,{host,timeout});
const readLimelight=(serial,{run}={})=>R.readLimelight(shell(serial,run));
const recentDrops=(serial,{run}={})=>R.recentDrops(shell(serial,run));

module.exports={readHubUsb,readHubUsbList,HubUsbFollower,hubToFollow,parseUsb,parseUsbLine,mergeUsb3,readDescriptors,readCameraDescriptors,watchHubUsb,parseWatchLine,limelightAddress,limelightFrom,limelightGet,readLimelight,parseIpAddr,parseHttp,recentDrops,parseDrops,READ,READ_PLAIN,WATCH};
