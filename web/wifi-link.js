// Torque's Wi-Fi link goes on a Control Hub by itself, over the USB cable (web/usb.js), the first time Setup reads it.
import Wire from '../ui/ftc/robot-wire.js';
import linkSource from '../src/onbot/TorqueLink.java';

// WRITES AND BUILDS ON ROBOT, and restarts the Robot Controller app: puts Torque's Wi-Fi link (src/onbot/TorqueLink.java) on a
// Control Hub on the cable that lacks it, so the same reads and writes work over its Wi-Fi. Once per hub per visit, in the
// background. Never while an op mode runs or a build is running, never when the team's own code doesn't build (OnBot Java builds
// every file together), and a build that fails takes the file off again so the team's op modes come back.
const STOP_OP_MODE='$Stop$Robot$',linkTried=new Set();
export async function putWifiLink(c){
  if(linkTried.has(c.serial))return;linkTried.add(c.serial);
  const get=async path=>{const r=await c.http('GET',path,undefined,{timeout:20000});if(r.status!==200)throw Error(`${path}: HTTP ${r.status}`);return r.text;};
  const post=async(path,body)=>{const r=await c.http('POST',path,body,{timeout:20000});if(r.status!==200)throw Error(`${path}: HTTP ${r.status}`);};
  const form=text=>encodeURIComponent(text).replace(/[!'()*]/g,ch=>'%'+ch.charCodeAt(0).toString(16)); // as formEncode in src/robot-link.cjs
  const status=async()=>JSON.parse(await get('/java/build/status'));
  const idle=()=>Wire.session(c,async({ds,until})=>{await until(s=>s.opModes.length>0,4000,'').catch(()=>{});return ds.state.opModeState==='stopped'&&ds.state.activeOpMode===STOP_OP_MODE;});
  let wrote=false;
  try{
    try{if(JSON.parse((await c.http('GET','/torque/ping',undefined,{timeout:3000})).text).torque>=1)return;}catch{}
    const before=await status();
    // startTimestamp -1 is no build since the app started, not a failed one (buildFailed in src/robot-link.cjs).
    if(before.successful===false&&before.startTimestamp!==-1)return; // the team's code doesn't build: adding a file would not help
    // Busy now (a build, or an op mode running): try again on a later read.
    if(!before.completed||before.running||!await idle())return void linkTried.delete(c.serial);
    const on=await c.http('GET','/java/file/get?f=/src/TorqueLink.java',undefined,{timeout:20000}).catch(()=>null);
    if(on?.status!==200||on.text!==linkSource){
      wrote=true;await post('/java/file/save?f=/src/TorqueLink.java','data='+form(linkSource));
      const build=async()=>{const began=Number((await get('/java/build/start')).trim());
        for(let i=0;i<180;i++){await new Promise(r=>setTimeout(r,1000));const s=await status();if(s.completed&&!s.running&&s.startTimestamp>=began)return s.successful;}
        return false;};
      if(!await build()){await post('/java/file/delete','delete='+form(JSON.stringify(['/src/TorqueLink.java'])));await build();return;}
    }
    // Someone may have started an op mode during the build: restart later instead.
    if(!await idle())return void linkTried.delete(c.serial);
    await c.shell('am force-stop com.qualcomm.ftcrobotcontroller; am start -n com.qualcomm.ftcrobotcontroller/org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper');
    return true;
  }catch(e){
    // Nothing written yet (the Robot Controller app still starting, say): a later read tries again.
    if(!wrote)linkTried.delete(c.serial);
    console.warn('Torque could not put its Wi-Fi link on the robot:',e.message);
  }
  return false;
}
