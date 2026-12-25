// Torque Debug from the website (Calibrate → Camera, Setup → Debug): the FTC Control Hub part of the debug-* actions in
// src/main.cjs, over the website's carrier. The page hears back through emit, as the desktop's robot-link-debug events.
const DEBUG_PAGES=new Set(['setup','calibrate','simulation']);
const ACTIONS=new Set(['debug-current','debug-install','debug-start','debug-send','debug-stop','debug-camera','debug-claim','debug-release']);
const SESSIONED=new Set(['debug-send','debug-stop','debug-claim','debug-release']);
// What waits while an install runs: a save or a restart would look like a crash to the guard, and a build is not to be interrupted.
const DEBUG_HOLDS=new Set(['check-start','read-usb','debug-start','debug-current','debug-install','rc-start','read','read-all','hubs','scan','delete-config','check','activate','configure','send','take-back']);
const BUSY='Torque Debug is busy with a test in Calibrate. Wait for the test to finish, or press the spacebar to cancel it, then try again.';
const LEFT='Torque left this page before the robot started.';
const CRASHED='Last time, the Robot Controller app on this robot crashed when it loaded Torque Debug, so Torque will not put it back by itself. Press Try again to put it on once more.';
const HOLD='so Torque has not put Torque Debug on this robot yet. Press Build in Program & Manage → OnBot Java first, because a build that fails can take your op modes off the robot. Then come back here. Press Try again to go ahead.';
const UNBUILT='OnBot Java has saved code that is not built, '+HOLD,UNSURE='Torque can’t tell whether all your code in OnBot Java is built, '+HOLD;
const WIFI_UNSURE='Over Wi-Fi, Torque can’t tell whether all your code in OnBot Java is built, so it has not put this version of Torque Debug on this robot yet. A build that fails can take your op modes off the robot. If you have code that is not built, press Build in Program & Manage → OnBot Java first. Then come back here and press Try again.';
// Without "press Try again" in it, the page tries again by itself (DEBUG_WAITS in ui/simulation.js).
const UNLISTED='The robot does not list Torque Debug yet. If this goes on, use Try again to build it once more.';
const delay=ms=>new Promise(r=>setTimeout(r,ms));

export function debugActions({own,over,hold,kept=()=>false,page,emit,progress,read,write,keep,servoRunning,otherWork}){
  let robotDebug=null,debugBusy=null,starting=0,guarding=null;
  // hub -> why its last build with Torque Debug failed: every build takes the team's op modes off, so only a press builds again. Kept in this browser, as a crash is.
  const failures=()=>{const all=read('debug-failed',{});return all&&typeof all==='object'?all:{};};
  const failed=(hub,why)=>{const all=failures();if((all[hub]||'')===why)return;if(why)all[hub]=why;else delete all[hub];try{write('debug-failed',all);}catch{}};
  const hostOf=data=>data?.host==='usb'||data?.host==null?'usb':data.host;
  const debugStop=async(confirm=false)=>{const debug=robotDebug;if(!debug)return true;debug.stop('stopped',confirm);const over=await Promise.race([debug.ended.then(why=>why,()=>null),delay(5000).then(()=>false)]);
    // Given up on: what comes next must not be reached by a late stop of this one's. The page still hears that it ended.
    if(over===false&&!debug.told){debug.told=true;debug.abandon();emit({session:debug.session,ended:'stopped'});}if(robotDebug===debug)robotDebug=null;
    return over==='stopped'||over==='ended';};
  // A hub whose Robot Controller app really crashed on Torque Debug: it does not go on that hub again until someone presses for it. Kept in this browser, so a reload does not try again.
  const trips=()=>{const all=read('debug-crashes',{});return all&&typeof all==='object'?all:{};};
  const trip=(serial,on)=>{const all=trips();if(!!all[serial]===on)return;if(on)all[serial]=new Date().toISOString();else delete all[serial];try{write('debug-crashes',all);}catch{}};
  // The crash guard's watch after a build, beside whatever comes next, holding the hub while it watches. A newer build has its own.
  function debugWatch(c,before,serial,target){const me={};guarding=me;
    void hold(()=>own.debugGuard(c,{before,serial,still:()=>guarding===me})).catch(e=>{if(!e.crashed)return;trip(serial,true);emit({error:e.message,target:target??null});}).finally(()=>{if(guarding===me)guarding=null;});}
  // Torque Debug onto the robot and built. auto: Calibrate → Camera asked, so nothing goes on unless the robot is free and that page
  // still shows. noStart with it: nobody pressed anything, which never happens on a hub it has crashed.
  const debugInstall=data=>over(hostOf(data),data,async c=>{const usb=c.kind==='usb',nobody=data?.noStart===true,serial=usb?c.serial:null,here=()=>{if(!DEBUG_PAGES.has(page()))throw Error(LEFT);};
    const hub=serial||c.host;if(!nobody)failed(hub,'');else if(failures()[hub])throw Error(failures()[hub]);
    // Nobody pressed: the team's code that is saved and not built is never built for them. Only the cable can tell, so Wi-Fi waits for the
    // press; a copy that is on the robot already, only not listed yet (the app just restarted), is waited for instead.
    if(nobody&&!c.shell)throw Error((await own.debugCurrent(c)).current?UNLISTED:WIFI_UNSURE);
    if(data?.auto){here();if(nobody&&trips()[serial])throw Error(CRASHED);await own.debugIdle(c,{});here();}
    if(nobody){const left=await own.unbuilt(c);if(left)throw Error(left==='clock'?UNSURE:UNBUILT);here();}
    if(serial&&!nobody)trip(serial,false);
    const watch=usb&&!!c.shell,before=watch&&own.usbCrashes?await own.usbCrashes(c):undefined;
    // WRITES ON ROBOT: Torque Debug's file goes on and OnBot Java builds; Torque's old tool files go.
    // A file it replaces is kept in this browser first (keep, web/runtime.js); one that can't be kept is not written over.
    const built=await own.send(c,{[own.DEBUG_FILE]:own.debugSource()},{retired:own.RETIRED_FILES,still:()=>DEBUG_PAGES.has(page()),backup:(name,text)=>keep(c.serial||c.host,name,text),onProgress:(stage,file)=>progress({stage,file})});
    if(built.built&&watch)debugWatch(c,before,serial,data?.target);
    if(!built.built)failed(hub,`The last build with Torque Debug did not work, so Torque does not build again by itself. ${built.problem} Press Try again to build it once more.`);
    return {...built,opMode:own.debugName()};});
  // What any other robot work does first, as on the desktop: an install finishes, a session nobody claimed gives way, and one in use refuses.
  // own: the install's own turn, which waits for the install before it, not for itself.
  async function giveWay(action,own=false){
    if(!own&&debugBusy&&DEBUG_HOLDS.has(action))await debugBusy.catch(()=>{});
    if(robotDebug?.auto||robotDebug&&!kept()&&(action==='configure'||action==='activate'))await debugStop();
    if(robotDebug)throw Error(BUSY);}
  // The robot runs one op mode at a time: Torque Debug waits while the Servo Test runs (web/servo.js).
  const servoFree=()=>{if(servoRunning?.())throw Error('The Servo Test is using the robot. Torque Debug starts again once it stops.');};
  async function start(data){
    starting++;
    try{return await over(hostOf(data),data,async c=>{
      // The page may have changed while the link came up, and Torque Debug only runs while Setup, Calibrate or Simulate shows.
      if(!DEBUG_PAGES.has(page()))throw Error('The session changed before Torque Debug could start.');
      // Hidden while the link came up, when there was no session to end yet (the listener below).
      if(globalThis.document?.hidden&&!kept())throw Error(LEFT);
      // Another start got there while this one waited: one link only, so every stop reaches it.
      if(robotDebug)throw Error(BUSY);
      const session=data?.session??null,report=event=>emit({...event,session});
      // MOVES THE ROBOT: runs Torque Debug on the robot as a Driver Station does; its outputs follow the page's commands.
      let seen=false,again=false;
      const run=()=>own.runDebug(c,{opMode:typeof data?.opMode==='string'?data.opMode:null,onManifest:manifest=>{seen=true;report({manifest});},onFrame:frame=>report({frame}),onCamera:bytes=>report({camera:Uint8Array.from(bytes)})});
      let inner=run();
      const debug={send:line=>inner.send(line),camera:on=>inner.camera(on),halt:()=>inner.halt?.(),stop(...a){debug.halted=true;return inner.stop(...a);},abandon(){debug.halted=true;return inner.abandon();}};
      // A stale station dropped with the relay (USB_RELAY_RESTARTED) before Torque Debug said anything gets one more try, as overLink.
      debug.ended=inner.ended.catch(e=>{if(e?.code!=='USB_RELAY_RESTARTED'||seen||again||debug.halted||robotDebug!==debug)throw e;again=true;inner=run();return inner.ended;});
      robotDebug=debug;debug.session=session;debug.serial=data?.serial;debug.usb=c.kind==='usb';debug.auto=data?.auto===true;
      // The hub stays held until the session has ended.
      void hold(()=>debug.ended.then(why=>{if(!debug.told)report({ended:why});},e=>{if(!debug.told)report({error:e.message});}).finally(()=>{if(robotDebug===debug)robotDebug=null;}));
      return true;});}
    finally{starting--;}}
  async function run(action,data){
    if(data?.session&&SESSIONED.has(action)&&robotDebug&&robotDebug.session!==data.session)return false;
    if(action==='debug-camera')return !!robotDebug?.camera(data?.on===true);
    // MOVES THE ROBOT: one command to Torque Debug's outputs.
    if(action==='debug-send')return !!robotDebug?.send(String(data?.line||''));
    if(action==='debug-stop'){const confirm=data?.confirm===true;
      // As the desktop: an install, the Servo Test, a send or any other robot work keeps it from taking the robot.
      if(confirm&&(debugBusy||servoRunning?.()||otherWork?.()))throw Error('Stop the other robot work before opening Pedro AutoTune.');
      return await debugStop(confirm)||!confirm;}
    // Calibrate → Camera runs it by itself, and that gives way to anything a student asks of the robot, until something has driven an output (debug-claim).
    if(action==='debug-claim'){if(robotDebug)robotDebug.auto=false;return true;}
    if(action==='debug-release'){if(robotDebug)robotDebug.auto=true;return true;}
    // An install asked for while one runs waits for it, so two never build at once: debugBusy is set before anything waits.
    if(action==='debug-install'){const before=debugBusy,job=(async()=>{await before?.catch(()=>{});await giveWay(action,true);servoFree();return debugInstall(data);})(),done=()=>{if(debugBusy===job)debugBusy=null;};debugBusy=job;job.then(done,done);return job;}
    await giveWay(action);
    if(action==='debug-start')servoFree();
    if(action==='debug-current')return over(hostOf(data),data,c=>own.debugCurrent(c));
    if(action==='debug-start')return start(data);
    throw Error('Unknown Torque Debug action.');}
  // A hidden tab's timers slow to about one a second, so the 100 ms heartbeat would come late and an output would pulse on and off
  // with nobody watching: the session ends, and the page starts it again by itself when it shows. A calibration that is running keeps
  // its session, hidden or on another page (kept): ui/steady-timers.js keeps its heartbeat on time.
  globalThis.document?.addEventListener?.('visibilitychange',()=>{if(globalThis.document.hidden&&!kept())end('stopped');});
  // end: lost, the link has gone, so the page hears it now rather than when it times out; stopped, the tab is closing or hidden,
  // whose STOP goes out at once (halt), before web/usb.js hushes the cable as the page goes.
  // usbOnly: the hub on the cable left, so only a session over the cable ends; one over Wi-Fi carries on.
  function end(why,{usbOnly=false}={}){const debug=robotDebug;if(!debug||usbOnly&&!debug.usb)return;if(why==='lost'){robotDebug=null;debug.told=true;debug.stop('lost');emit({ended:'lost',session:debug.session});}else{debug.halt();debug.stop(why);}}
  return {handles:action=>ACTIONS.has(action),run,giveWay,end,
    // Ends a session and waits for its STOP (5 s at most): for leaving the page.
    stop:()=>debugStop(),
    // Torque Debug drives the robot's outputs: it only runs while Setup, Calibrate or Simulate shows, and any other page stops it.
    // Moving between those, a test's claim on it ends: on the next page it gives way to anything asked of the robot.
    async pageChanged(next,from){if(kept())return;if(!DEBUG_PAGES.has(next))await debugStop();else if(robotDebug&&next!==from)robotDebug.auto=true;},
    // Going on the robot or being built there, not a session that only runs.
    installing:()=>!!debugBusy,
    running:()=>!!robotDebug,
    active:()=>starting>0||!!robotDebug||!!debugBusy};
}
