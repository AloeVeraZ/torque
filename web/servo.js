// Setup → Servo Test from the website, over the USB cable: the servo-test-* actions of src/main.cjs on the website's carrier, and
// its OwnSwitch, which switches the Servo Test off on the robot once nothing needs it. The page hears back through emit, as the
// desktop's robot-link-servo events ({stage}, {update}, {ended}, {error}).
// THIS MOVES A SERVO, AND WRITES AND BUILDS ON THE ROBOT: its own op mode (src/onbot/TorqueServoTest.java) and its plan.
import Wire from '../ui/ftc/robot-wire.js';
import {OwnSwitch} from '../src/own-switch.cjs';

const ACTIONS=new Set(['servo-test-start','servo-test-stop','servo-test-hubs','servo-test-set']);
const USB_ONLY='The Servo Test runs over the USB cable only.',BUSY_ROBOT='The robot is busy. Wait for the current operation to finish.';
const delay=ms=>new Promise(r=>setTimeout(r,ms));

export function servoActions({own,over,hold,page,emit,giveWay,settle,busy,working,open,keep,released}){
  // servoTest: the test running, with finished, its whole end (the page told, the hub let go). servoLive: the slider's pulse now.
  // ends: raised by every stop and end, so a start still on its way does not start the op mode after one.
  let servoTest=null,servoLive=null,starting=0,ends=0,hubReads=0;
  const active=()=>starting>0||!!servoTest;
  // The slider: the pulse now, written to the robot's plan with a count the op mode watches. Writes never overlap (a newer pulse
  // waits for the one going out, and only the newest goes), and the plan is written again every second so the op mode knows Torque
  // is still there: 3 s without a new count and it turns the port off by itself.
  function liveWrite(){const l=servoLive;if(!l)return;if(l.writing){l.again=true;return;}l.writing=true;l.seq++;
    // WRITES ON ROBOT and MOVES THE SERVO: the pulse now.
    own.servoPlan(l.c,{port:l.port,hub:l.hub,enable:l.enable,live:true,us:l.us,seq:l.seq}).catch(()=>{}).finally(()=>{l.writing=false;if(servoLive===l&&l.again){l.again=false;liveWrite();}});}
  // Today's copy goes off (@Disabled) once Setup is left and the grace period is over, unless it is needed again by then.
  // Never while a test starts or runs, never while anything else of Torque's uses the robot.
  const ownSwitch=new OwnSwitch({grace:30000,kinds:['servo'],needed:()=>page()==='setup'||active(),busy:()=>busy()||working()||active(),off:(host,kind,{still})=>ownOff(kind,still)});
  // One switch-off, on the hub open on the cable now (it never opens one, and never starts the Robot Controller app), through the
  // Driver Station link first (debugIdle), which stops a Torque op mode left running and refuses when a team's op mode runs.
  async function ownOff(kind,still){
    try{const c=open();if(!c)throw Error('No Control Hub is open on the USB cable.');
      const free=()=>{if(active()||busy()||working())throw Error('Torque is using the robot.');};free();
      // WRITES AND BUILDS ON ROBOT: the Servo Test again with @Disabled.
      return await own.switchOff(c,kind,{still:()=>still()&&!busy()&&!working(),idle:async()=>{free();await own.debugIdle(c);free();}});}
    finally{released();}}
  // Its own op mode, over the cable only. The plan's pulses are written to the robot, the op mode is built if the robot's copy is not
  // this one (only its own file: no team file is touched or fixed), then run as a Driver Station runs one.
  async function start(data){
    if(data?.host!=='usb')throw Error(USB_ONLY);
    if(page()!=='setup'||globalThis.document?.hidden)throw Error('Open Setup → Servo Test first.');
    if(active())throw Error('A Servo Test is already running.');
    if(busy())throw Error(BUSY_ROBOT);
    own.servoPlanText(data);const say=stage=>emit({stage}),mine=ends;
    starting++;
    try{
      // As the desktop's gate: Torque Debug gives way or refuses; Torque's Wi-Fi link going on (which restarts the app) finishes first.
      await giveWay('servo-test-start');await settle();
      // The page's own hub read (every 5 s), and a switch-off it may be waiting on, count as robot work: waited for, not refused.
      while((hubReads||ownSwitch.running>0)&&ends===mine)await delay(100);
      if(ends!==mine)throw Error(page()!=='setup'?'Torque left this page before the test started.':'The servo port is off.');
      // A Torque Debug install building, or other robot work, still on: no servo moves under it.
      if(busy()||working())throw Error(BUSY_ROBOT);
      say('connecting');
      return await over('usb',data,async c=>{
        // Today's copy, on, built if the robot's is not that. It goes off again once nothing needs it (ownSwitch).
        ownSwitch.use('servo','usb');await ownSwitch.idle();const live=data.live===true;
        try{
          if(!await own.servoTestCurrent(c)){say('building');
            // WRITES AND BUILDS ON ROBOT: only the Servo Test's file; a copy it replaces is kept in this browser first.
            const built=await own.send(c,{[own.SERVO_TEST_FILE]:own.servoTestSource()},{backup:(name,text)=>keep(c.serial||c.host,name,text)});
            if(!built.built)throw Error(built.problem);}
          if(ends!==mine)throw Error(page()!=='setup'?'Torque left this page before the test started.':'The servo port is off.');
          if(live)servoLive={c,port:data.port??0,hub:data.hub??0,enable:data.enable!==false,us:Math.round(Number(data.us)||0),seq:0,writing:false,again:false,timer:null};
          say('plan');
          // WRITES ON ROBOT: the first plan. A pulse asked for meanwhile waits for it, and goes with the first keep-alive.
          if(live){servoLive.writing=true;try{await own.servoPlan(c,{port:servoLive.port,hub:servoLive.hub,enable:servoLive.enable,live:true,us:servoLive.us,seq:0});}finally{if(servoLive)servoLive.writing=false;}}
          else await own.servoPlan(c,data);
          // A Stop, a hidden tab or the hub leaving while Setup shows is an ordinary stop, which the page shows with this sentence.
          if(page()!=='setup')throw Error('Torque left this page before the test started.');if(ends!==mine)throw Error('The servo port is off.');}
        catch(e){servoLive=null;ownSwitch.release('servo');throw e;}
        // MOVES THE SERVO: the op mode runs and plays the plan.
        say('starting');const test=own.runServoTest(c,{live,opMode:own.servoTestName(),steps:live?0:data.steps.length,onUpdate:update=>emit({update})});servoTest=test;
        if(live){servoLive.timer=setInterval(liveWrite,1000);liveWrite();}
        // However it ends, the page hears it once, it goes off once nothing needs it, and the hub stays held until then.
        test.finished=hold(()=>test.ended.then(why=>emit({ended:why}),e=>emit({error:e.message})).finally(()=>{if(servoTest===test)servoTest=null;ownSwitch.release('servo');cancelLive();}));
        return true;});}
    finally{starting--;}}
  // Cancel both the heartbeat and any queued slider write immediately. STOP can take seconds to acknowledge.
  function cancelLive(){if(servoLive){clearInterval(servoLive.timer);servoLive=null;}}
  // Stops a running test and resolves once it has ended, 5 s at most.
  async function stop(){ends++;cancelLive();const test=servoTest;if(!test)return;test.stop();await Promise.race([test.finished,delay(5000)]);}
  // lost: the hub left (the op mode turns the port off by itself 3 s after Torque stops writing); stopped: the tab is closing or hidden,
  // whose STOP goes out at once (halt), before web/usb.js hushes the cable as the page goes.
  function end(why){ends++;cancelLive();if(why!=='lost')servoTest?.halt?.();servoTest?.stop(why);}
  // A hidden tab's timers slow to about one a second, so the keep-alive would come late: the test stops, as Torque Debug does.
  globalThis.document?.addEventListener?.('visibilitychange',()=>{if(globalThis.document.hidden)end('stopped');});
  async function run(action,data){
    if(action==='servo-test-start')return start(data);
    // ends too: a Stop while a test is still starting cancels it before its op mode runs.
    if(action==='servo-test-stop'){ends++;cancelLive();servoTest?.stop();return true;}
    // The hubs on the robot now, for the Servo Test's Hub picker: the Control Hub's own, and any Expansion Hub on its RS485. It never
    // starts the Robot Controller app and never opens the browser's device picker.
    if(action==='servo-test-hubs'){if(data?.host!=='usb')throw Error(USB_ONLY);hubReads++;
      try{await giveWay(action);return await over('usb',{...data,noStart:true,pressed:false},async c=>(await Wire.rcHubs(c)).map(h=>({address:h.moduleAddress,name:h.name,parent:h.parentSerial==='(embedded)'||h.moduleAddress===173,firmware:h.firmwareVersion})));}
      finally{hubReads--;}}
    // The slider moved: 0 (no pulse) to 2500 µs, sent at once.
    if(action==='servo-test-set'){const us=Math.round(Number(data?.us));if(!(us>=0&&us<=2500))throw Error('A pulse must be 0 to 2500 µs.');if(!servoLive)return false;servoLive.us=us;liveWrite();return true;}
    throw Error('Unknown Servo Test action.');}
  return {handles:action=>ACTIONS.has(action),run,active,stop,end,
    pending:()=>ownSwitch.pending('servo')||ownSwitch.running>0,
    idle:()=>ownSwitch.idle(),
    // Leaving Setup stops the test, and every page that uses the Servo Test left, it goes off once the grace period is over.
    async pageChanged(next,from){if(next!=='setup')await stop();if(next!=='setup'&&from==='setup')ownSwitch.release('servo');},
    connected:()=>ownSwitch.connected('usb'),
    unplugged(){end('lost');ownSwitch.unplugged('usb');}};
}
