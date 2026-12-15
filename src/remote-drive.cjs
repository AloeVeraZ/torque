'use strict';
// The public side speaks only a small driver protocol. Robot packets, address,
// selected TeleOp and the decision to grant access all stay on the host.
const {randomBytes}=require('node:crypto');
const {FtcSocket}=require('./ftc.cjs');
const R=require('../ui/ftc/robocol.js'),own=require('../ui/ftc/torque-own.js');
const LIMIT=500;
const buttons=['a','b','x','y','left_bumper','right_bumper','left_trigger','right_trigger','back','start',
  'left_stick_button','right_stick_button','dpad_up','dpad_down','dpad_left','dpad_right','guide'];
function gamepad(pad,id){
  if(pad===null)return null;
  const valid=(a,n,min)=>Array.isArray(a)&&a.length===n&&a.every(v=>Number.isFinite(v)&&v>=min&&v<=1);
  if(!valid(pad?.axes,4,-1)||!valid(pad.buttons,17,0))throw Error('Gamepad data is incomplete.');
  const g={id,timestamp:Date.now(),gamepadType:R.GamepadType.XBOX_360};
  pad.axes.forEach((v,i)=>g[R.AXES[i]]=Math.abs(v)<.1?0:v);
  pad.buttons.forEach((v,i)=>g[buttons[i]]=i===6||i===7?(v<.05?0:v):v>.5);
  return g;
}
function allowedMode(name){
  return typeof name==='string'&&name.length>0&&name.length<=120&&name.trim()===name&&
    !/[\x00-\x1f]/.test(name)&&name!==R.STOP_OP_MODE&&!own.kind(name);
}
function createDrive({ftc,teleop,transport,now=Date.now,onStop}){
  if(!allowedMode(teleop))throw Error('Choose one team TeleOp, excluding Torque tools.');
  if(process.env.DECK_NO_ROBOT==='1'&&!transport)throw Error('A simulated transport is required in tests.');
  let active;
  function disconnect(){
    const session=active;
    if(!session)return;
    active=null;
    session.closing=true;
    const {ds,link,timer}=session;
    clearInterval(timer);
    // Discard all unacknowledged INIT/START commands before the stop packets.
    ds.drop();
    if(ds.connected()&&session.armed)ds.stopOpMode();
    ds.shutdown();ds.stop();session.closing=false;
    void link.close().catch(()=>{});
  }
  function stop(reason){
    disconnect();
    onStop(reason);
  }
  function fresh(session){
    const time=now(),age=time-session.last;
    return age>=0&&age<LIMIT&&(session.lastRobot==null||time-session.lastRobot<LIMIT);
  }
  function check(session){
    if(active!==session)return false;
    if(!fresh(session)){
      stop('Driver or robot connection timed out. Access revoked.');return false;
    }
    return true;
  }
  function available(ds){
    const s=ds.state;
    return ds.connected()&&s.opModes.some(m=>m.flavor==='TELEOP'&&m.name===teleop)&&!s.pendingAction&&!s.systemError;
  }
  function report(session){
    const {ds}=session,s=ds.state;
    session.ticket=randomBytes(16).toString('hex');
    const match=s.opModes.some(m=>m.flavor==='TELEOP'&&m.name===teleop);
    return {ticket:session.ticket,connected:ds.connected(),mode:teleop,phase:s.opModeState,
      ready:available(ds),
      battery:s.battery?.volts?String(s.battery.volts)+' V':'',
      telemetry:s.telemetry.lines.slice(0,30).map(text=>String(text).slice(0,300)),
      warning:String(s.systemError||s.systemWarning||(s.opModes.length&&!match?'The selected TeleOp is unavailable.':'')).slice(0,400)};
  }
  async function connect(){
    if(active)throw Error('A driver is already connected.');
    const link=transport?transport():new FtcSocket(ftc);
    const session={link,last:now(),armed:false};
    // Recheck freshness inside the actual transmitter too. A suspended event
    // loop can wake with a gamepad tick already ahead of the watchdog.
    const ds=session.ds=new R.DriverStation({send:bytes=>{
      if(session.closing||(session===active&&fresh(session)))link.send(bytes);
    }});
    active=session;
    session.timer=setInterval(()=>check(session),25);
    try{await link.open();}
    catch{if(active===session)stop('Robot link unavailable.');throw Error('Could not reach the Control Hub. Check the robot network at the host.');}
    if(!check(session)){await link.close();throw Error('Connection cancelled.');}
    link.onPacket(bytes=>{
      if(!check(session))return;
      const before=ds.lastReceive;
      try{ds.receive(bytes);}catch{stop('The robot sent an invalid response.');return;}
      if(active!==session)return;
      if(ds.connected()&&before!==ds.lastReceive)session.lastRobot=now();
      if(session.armed&&!ds.state.pendingAction&&ds.state.opModeState==='stopped')return stop('The robot stopped.');
      if(ds.state.connection==='rejected'||ds.state.connection==='incompatible'||ds.state.systemError||
        ds.state.robotState==='EMERGENCY_STOP'||(ds.state.activeOpMode!==R.STOP_OP_MODE&&
          (!session.armed||ds.state.activeOpMode!==teleop)))stop('The robot could not continue safely. Access revoked.');
    });
    ds.on('disconnected',()=>stop('The robot disconnected.'));
    ds.on('command-failed',()=>{if(active===session&&session.armed)stop('The robot did not confirm a command.');});
    ds.start();
    return report(session);
  }
  async function handle(data){
    if(data?.action==='stop'){stop('The driver stopped the session.');return {stopped:true};}
    const started=active;
    try{
      if(data?.action==='connect')return await connect();
      const s=active;
      if(!s||!check(s)||data?.ticket!==s.ticket||!s.ticket)throw Error('Driver input expired.');
      s.ticket=null;
      if(!Array.isArray(data.pads)||data.pads.length!==2)throw Error('Invalid gamepad selection.');
      const pads=data.pads.map((p,i)=>gamepad(p,i+1));
      const {ds}=s;
      if(s.armed&&!pads[0])throw Error('Gamepad disconnected.');
      if(data.action==='init'||data.action==='start'){
        const init=data.action==='init';
        if(!pads[0]||!pads.every(R.atRest)||!available(ds)||
          (init?s.armed||ds.state.opModeState!=='stopped':!s.armed||ds.state.opModeState!=='init'||ds.state.activeOpMode!==teleop))
          throw Error('Check the selected TeleOp and center the controllers.');
        if(init){s.armed=true;ds.initOpMode(teleop);}
        else ds.startOpMode(teleop);
      }else if(data.action!=='input')throw Error('Unsupported driver action.');
      s.last=now();
      for(const i of [0,1])ds.setGamepad(i+1,ds.state.opModeState==='running'?pads[i]:null);
      return report(s);
    }catch(error){
      if(active&&active===started)stop('Driver input failed. Access revoked.');
      throw error;
    }
  }
  return {handle,disconnect};
}
module.exports={createDrive,allowedMode};
