// A REV Driver Hub on this browser's USB cable, for Self Inspect → Inspect Driver Station: the desktop's inspectDriverHub (src/robot-link.cjs) with the same
// rows, from the same commands (ui/ftc/driver-hub-read.js). It only reads, and holds the Driver Hub only while it reads. It has a connection and a tab lock
// of its own, so the Control Hub that Drive uses (web/usb.js) carries on. The approval on the Driver Hub's screen has not met a real one.
import {Adb,AdbDaemonTransport,AdbSignatureAuthenticator,AdbPublicKeyAuthenticator} from '@yume-chan/adb';
import {AdbDaemonWebUsbDevice,AdbDaemonWebUsbDeviceManager} from '@yume-chan/adb-daemon-webusb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import R from '../ui/ftc/driver-hub-read.js';
import {capability,iosRobot} from './capabilities.js';

const ALLOW='Look at the Driver Hub’s screen. It asks whether to allow USB debugging: tick Always allow from this computer, then tap Allow. Torque waits here for a minute.';
const REFUSED='The Driver Hub hasn’t allowed this computer. Unplug its USB cable, plug it back in and press Refresh. When the Driver Hub’s screen asks about USB debugging, tap Allow.';
const NO_USB='This browser can’t use USB devices. To read a Driver Hub, open Torque in Google Chrome or Microsoft Edge on a computer.';
const BLOCKED='The browser didn’t let Torque use USB. Press the icon at the left of the address bar, allow USB devices for this site, then press Choose Driver Hub.';
const BUSY='Another program is using the Driver Hub over USB. Quit desktop Torque, REV Hardware Client and Android Studio, then press Refresh. If that doesn’t help, restart this computer.';
const BUSY_WINDOWS=BUSY+' Windows may also need Google’s USB driver: install it from Android Studio’s SDK Manager, unplug the Driver Hub and plug it back in.';
const OTHER_TAB='Another Torque tab is reading the Driver Hub. Wait for it to finish, then press Refresh.';
const SILENT='The Driver Hub didn’t answer over USB. Unplug its USB cable, plug it back in, then press Refresh.';
const notOne=name=>`${name?`“${name}”`:'That USB device'} isn’t a REV Driver Hub. Plug the Driver Hub into this computer, press Choose Driver Hub and pick it from the list.`;
const windows=()=>/Windows/.test(navigator.userAgentData?.platform||navigator.userAgent||'');
let manager;try{manager=AdbDaemonWebUsbDeviceManager.BROWSER;}catch{}
// 2207:0017 is a Driver Hub on Android and 2207:0011 a Control Hub, both measured (src/usb-watch.cjs). The product name, for a Driver Hub that shows other ids, is what
// Windows recorded for one. The picker lists by the ADB interface alone (Tango's own filter), so no id has to be right for a Driver Hub to show in it.
const CONTROL_HUB={vendorId:0x2207,productId:0x0011};
const isDriverHub=d=>/\bDriver Hub\b/i.test(d.productName||'')||d.vendorId===0x2207&&d.productId===0x0017;
const within=(promise,ms,message)=>{let t;return Promise.race([promise,new Promise((_,no)=>{t=setTimeout(()=>no(Error(message)),ms);})]).finally(()=>clearTimeout(t));};

async function connect(device,note){
  let connection,asked=false,silent;const pending=device.connect();
  try{connection=await within(pending,10000,SILENT);}
  // A claim that comes after the wait is let go, or this page would keep the Driver Hub.
  catch(e){pending.then(()=>device.raw.close(),()=>{}).catch(()=>{});throw e instanceof AdbDaemonWebUsbDevice.DeviceBusyError||['SecurityError','NetworkError'].includes(e?.name)?Error(windows()?BUSY_WINDOWS:BUSY):e;}
  // Tango offers its public key only when the Driver Hub knows none of this browser's keys: that is when the Driver Hub asks on its screen.
  const askOnScreen=async function*(store,next){for await(const packet of AdbPublicKeyAuthenticator(store,next)){asked=true;clearTimeout(silent);note(ALLOW);yield packet;}};
  const auth=AdbDaemonTransport.authenticate({serial:device.serial,connection,credentialStore:new AdbWebCredentialStore('Torque'),authenticators:[AdbSignatureAuthenticator,askOnScreen]});
  const quiet=new Promise((_,no)=>{silent=setTimeout(()=>no(Object.assign(Error(SILENT),{outOfStep:true})),5000);});
  try{return new Adb(await within(Promise.race([auth,quiet]),65000,REFUSED));}
  catch(e){auth.then(t=>t.close(),()=>{});throw asked?Error(REFUSED):e;}
  finally{clearTimeout(silent);}
}
// A cable pulled part way ends a command's stream as if it had finished (Tango closes it cleanly), so each command says when it is done.
const DONE='torque-ok';
const shell=adb=>async cmd=>{const out=(await adb.subprocess.noneProtocol.spawnWaitText(cmd+'; echo '+DONE)).trimEnd();if(!out.endsWith(DONE))throw Error(SILENT);return out.slice(0,-DONE.length);};
async function read(device,note){
  let adb;
  try{
    try{adb=await connect(device,note);}
    // A cable not in step (the note in web/usb.js) drops the first packet, and the Driver Hub seems dead: a USB reset clears it, and it is tried
    // once more. Chrome can't reset a USB device on Windows: that throws, and the student is asked to replug.
    catch(e){if(!e?.outOfStep)throw e;
      await within(device.raw.reset(),5000,SILENT);await within(device.raw.close(),1000,'').catch(()=>{});
      // The reset may bring it back as a new device: found again, and that one is let go below.
      let back;for(let i=0;i<20&&!(back=(await manager.getDevices()).find(d=>d.serial===device.serial&&isDriverHub(d.raw)));i++)await new Promise(r=>setTimeout(r,250));
      if(!back)throw e;device=back;
      // Nobody else had it a moment ago: a claim refused now is the reset's doing.
      adb=await connect(device,note).catch(e=>{throw e?.message===REFUSED?e:Error(SILENT);});}
    // Words still up about tapping Allow are done with.
    note(said?'Reading the Driver Hub…':'');
    const report=await within(R.readDriverHub(shell(adb)),20000,SILENT);
    if(!/Driver Hub/i.test(report.mdl)&&!report.dhOs)return {found:false,problem:notOne(report.mdl)};
    return {found:true,serial:device.serial,report};
  }catch(e){
    // Only Torque's own words reach the page: anything else is the browser's or Tango's, from a cable pulled or a link that ended.
    return {found:false,problem:[BUSY,BUSY_WINDOWS,REFUSED].includes(e?.message)?e.message:SILENT};
  }finally{for(const end of [()=>adb?.close(),()=>device.raw.close()])try{await within(Promise.resolve().then(end),1000,'');}catch{}}
}
// One read at a time: Refresh while the Driver Hub waits for its tap joins that read, and is told again what it waits for.
let reading=null,of='',said='';const notes=new Set(),tell=text=>{said=text;if(text)for(const fn of notes)fn(text);};
async function start(device,note){
  if(!reading)of=device.serial;else if(device&&device.serial!==of)return {found:false,problem:'Torque is still reading another Driver Hub. Wait for it to finish, then press Refresh.'};
  notes.add(note);if(reading&&said)note(said);
  try{return await(reading??=navigator.locks.request('torque-driver-hub',{ifAvailable:true},lock=>lock?read(device,tell):{found:false,problem:OTHER_TAB}).finally(()=>{reading=null;said='';}));}
  finally{notes.delete(note);}
}
const usable=()=>{const usb=capability('usb');return usb.available&&manager?'':usb.status==='missing'||usb.available?iosRobot()||NO_USB:usb.message;};
export const driverHub={
  // {found, serial, report}, {found:false} when this site has been given no Driver Hub, {found:false, problem} with what to do, or
  // {found:false, noUsb} with why this browser can read none.
  async read(note){const noUsb=usable();if(noUsb)return {found:false,noUsb};
    const device=(await manager.getDevices()).find(d=>isDriverHub(d.raw));return device||reading?start(device,note):{found:false};},
  // The browser's own list of USB devices; it needs a press. Nothing picked reads the Driver Hub already allowed, if there is one.
  async choose(note){const noUsb=usable();if(noUsb)return {found:false,noUsb};
    let device;try{device=await manager.requestDevice({exclusionFilters:[CONTROL_HUB]});}catch{return {found:false,problem:BLOCKED};}
    if(!device)return driverHub.read(note);
    return isDriverHub(device.raw)?start(device,note):{found:false,problem:notOne(device.raw.productName)};}
};
