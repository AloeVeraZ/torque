// Takes the robot back over the cable from another Driver Station (most often a Driver Hub left on), each time only on a press of
// Setup's Take the robot back, and draws the block that offers it. The desktop does the same by itself (usbTakeOver in
// src/robot-link.cjs, UsbHold in src/ftc.cjs).
import Wire from '../ui/ftc/robot-wire.js';
import Robocol from '../ui/ftc/robocol.js';
import {shared as join} from './link.js';
import {restartApp,STILL} from './wifi-link.js';

const HELD=/Another Driver Station is (connected|using)/;
const FIRST_AGAIN='Torque restarted the Robot Controller app, but the other Driver Station got the robot first again. Turn off the Driver Hub, or close the Driver Station on it.';
const APP_DOWN='Torque stopped the Robot Controller app to take the robot back, and the app has not started again. Turn the robot off and on, wait a minute, then press Check again.';

// ---- keeping the robot once it was taken. A Robot Controller gives itself to whoever asks next after about two seconds of silence,
// and Setup talks to it in short sessions, so the Driver Hub would have it back before the next one. Between sessions this stays
// connected as a Driver Station that sends no op mode command. It starts only after a press took the robot, steps aside while anything
// else is on the cable, never takes the robot itself, and ends with the hub's connection (letRobotGo).
let armed=null,users=0,mine=null,rising=false;
export function letRobotGo(){armed=null;rest();}
function rest(){const m=mine;mine=null;if(m){clearTimeout(m.late);clearInterval(m.fast);m.ds.stop();void m.link.close();}}
async function keep(){
  if(!armed||users||mine||rising)return;rising=true;
  try{
    const link=await armed.robocol();
    if(!armed||users)await link.close();
    else{
      const ds=new Robocol.DriverStation({send:bytes=>link.send(bytes)}),m=mine={link,ds,late:null,fast:null};
      link.onPacket(bytes=>ds.receive(bytes));link.onClose(()=>{if(mine===m)letRobotGo();});
      // An op mode whose own station has gone must stop, as it does when nobody is connected, and this station's company would keep it running. So it
      // lets the robot go unless the robot says within 800 ms of connecting that none runs (as idle in web/wifi-link.js hears it).
      ds.on('connected',()=>{const began=Date.now();clearTimeout(m.late);
        m.late=setTimeout(()=>{const s=ds.state;if(mine===m&&!(s.opModeState==='stopped'&&(s.uiStateAt>=began||s.telemetry.updated>=began&&s.telemetry.lines.includes(STILL))))letRobotGo();},800);});
      ds.on('state',s=>{if(mine!==m)return;
        if(s.connection!=='connected')clearTimeout(m.late);
        if(s.connection==='rejected'||s.opModeState!=='stopped')letRobotGo();});
      // Not connected, it asks as fast as a takeover does: after the app restarts (Torque's Wi-Fi link going on) it must be the one heard first.
      m.fast=setInterval(()=>{if(!ds.connected())ds.discover();},50);
      ds.start();
    }
  }catch{armed=null;}finally{rising=false;}
  void keep();
}
// web/link.js's shared, with the cable's users counted, so the kept station is only there when nobody else is.
export function shared(c){
  const bare=join(c);if(c.kind!=='usb')return bare;
  return {...bare,bare,robocol:async()=>{
    users++;let link;const done=()=>{users--;void keep();};
    try{link=await bare.robocol();}catch(e){done();throw e;}
    // Joined first, so the real link stays up as the kept station steps aside.
    rest();link.onClose(done);return link;}};
}

// STOPS THE OP MODE RUNNING ON THE ROBOT: the Robot Controller app is stopped and started, and this station, asking twenty times a
// second meanwhile, is the first it hears. Only when the robot itself says that another Driver Station has it.
export async function takeBack(c,rcUp){
  let took=false;const take=()=>{took=true;return restartApp(c);};
  try{
    // hooks of this one session's own: nothing after it may take the robot.
    await Wire.session({...c,hooks:{...c.hooks,priority:{on:true,at:0,every:0,wait:75000,take}}},async()=>{armed=c.bare;});
  }catch(e){
    if(!took||!/^Another Driver Station/.test(e.message))throw e;
    throw Error(await rcUp(c).catch(()=>true)?FIRST_AGAIN:APP_DOWN);
  }
}

// Setup → Hubs' block for a robot another Driver Station has, first under the title. conn(): Setup's connection; take(): the press; driving(): Drive has a robot
// open, which over Wi-Fi keeps Setup off the cable even with a hub on it.
export function robotHeld({box,conn,take,driving}){
  const el=document.createElement('div'),inner=document.createElement('div'),why=document.createElement('p'),what=document.createElement('p'),button=document.createElement('button');
  Object.assign(el,{id:'rs-held',className:'notice bad',hidden:true});el.setAttribute('role','alert');
  Object.assign(button,{type:'button',className:'secondary',textContent:'Take the robot back'});
  inner.append(why,what,button);el.append(inner);box.prepend(el);
  let text='',id=null,busy=false;
  const shown=()=>!!text&&!!conn()&&conn().id===id;
  function draw(){
    const usb=conn()?.host==='usb';el.hidden=!shown();button.hidden=!usb;button.disabled=busy;window.DeckMotion?.busy(button,busy);
    el.className='notice'+(busy?'':' bad');
    const now=busy?'Taking the robot back. The Robot Controller app is restarting, which can take a minute.':text,
      then=busy?'':usb?'When you press Take the robot back, the op mode running on the robot stops, even if someone is driving it now. The Robot Controller app restarts, and the other Driver Station is disconnected. To hand the robot back afterwards, unplug the USB-C cable. If you have already turned the other one off, press Check again.'
        :`To take the robot back from here, ${driving()?'press Close robot in Drive, then ':''}connect the Control Hub to this computer with a USB-C cable.`;
    // Written only when it changes: a screen reader says the block again each time.
    if(why.textContent!==now)why.textContent=now;if(what.textContent!==then)what.textContent=then;what.hidden=!then;
  }
  function say(next){text=next;id=conn()?.id;draw();}
  const held={shown,draw,
    clear(){if(!busy)say('');},
    // Whether message says another Driver Station has the robot: then it is here, and nowhere else. The check's own words, which can name the device, stay.
    say(message,{check=false}={}){const at=String(message||'').search(HELD);if(at<0||!conn())return false;if(!busy&&(check||!shown()))say(message.slice(at));return true;},
    // The check's steps without that one.
    steps(steps){const step=steps.find(s=>!s.ok&&HELD.test(s.detail));
      if(step)held.say(step.detail,{check:true});else if(!steps.some(s=>s.name.startsWith('Checking')))held.clear();
      return steps.filter(s=>s!==step);}};
  button.onclick=async()=>{if(busy||!shown())return;
    const was=id;busy=true;draw();let failed='';
    try{await take();}catch(e){failed=e.message;}
    busy=false;if(conn()?.id===was)say(failed);else draw();};
  return held;
}
