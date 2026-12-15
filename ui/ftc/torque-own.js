'use strict';
// Torque's own tool op modes: what Torque puts on a robot to run for Setup, Calibrate and Simulate, and never for driving. Drive
// (ui/ftc/ds.js) lists none of them, and while one runs it says what is using the robot instead. Each is matched by its exact
// name, never by its group or a "Torque" start: the team's own exports are in group "Torque" too ("Torque TeleOp", "Torque
// Chassis", "<route> (Torque)", "<route> check (Torque)") and always show.
//   debug: Torque Debug, named Torque_<yyyy-MM-dd>_Debug for the day it went on (src/robot-link.cjs ownName). Robots may still
//          have an older copy: TorqueDebug-<hh.mm-MM-dd-yy>, plain TorqueDebug, a hidden $Torque$Debug$...$ one, or before
//          2.4.27 "Deck Debug" (DeckDebug.java).
//   servo: the Servo Test (src/onbot/TorqueServoTest.java), named Torque_<yyyy-MM-dd>_ServoTest; before that TorqueServoTest.
//   turn:  the IMU turn test 2.4.33's Calibrate → Autonomous sent (class TorqueTurnTest, c18cef9 to 9ce8604).
//   tune:  the IMU tuning it ran on the robot before it moved into Torque Debug: "Torque IMU tuning" (an autonomous, class
//          TorqueTurnTune, from 48666a9; then a TeleOp, class TorqueImuTune, from f74f6fe) and "Torque IMU tuning (aggressive)"
//          (class TorqueImuTuneHard, f74f6fe to 9c22311).
(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.DeckTorqueOwn=value;})(typeof globalThis==='object'?globalThis:this,()=>{
  // Torque Debug and the Servo Test as they are named now, and Torque Debug's older names.
  const DEBUG=/^Torque_\d{4}-\d\d-\d\d_Debug$|^TorqueDebug(-\d\d\.\d\d-\d\d-\d\d-\d\d)?$|^\$Torque\$Debug\$(\d\d\.\d\d-\d\d-\d\d-\d\d\$)?$/,SERVO=/^Torque_\d{4}-\d\d-\d\d_ServoTest$/;
  const NAMES={'Deck Debug':'debug',TorqueServoTest:'servo','$Torque$ServoTest$':'servo','Torque IMU turn test':'turn','Torque IMU tuning':'tune','Torque IMU tuning (aggressive)':'tune'};
  // Which of Torque's own a name is ('debug', 'servo', 'turn', 'tune'), or '' for anything else.
  function kind(name){const n=typeof name==='string'?name:'';if(DEBUG.test(n))return 'debug';if(SERVO.test(n))return 'servo';return Object.hasOwn(NAMES,n)?NAMES[n]:'';}
  // The op modes a Driver Station may list: all but Torque's own.
  const listed=list=>(Array.isArray(list)?list:[]).filter(m=>m&&!kind(m.name));
  return {kind,listed,NAMES:Object.keys(NAMES)};
});
