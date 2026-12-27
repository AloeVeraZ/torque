'use strict';
// Exported autonomous code has a commented place for the team's own mechanism code at the start, along each leg and at
// each pin where the robot stops (RobotActions.java), and the autonomous calls them there. Torque sets up the chassis only
// for now, so this is where mechanisms go (DeckMechanismTypes.CHASSIS_ONLY).
const {test}=require('node:test'),assert=require('node:assert/strict');
const P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js'),F=require('../ui/sim-ftc.js'),C=require('../ui/sim-config.js'),Pedro=require('../ui/sim-pedro.js'),TY=require('../ui/sim-mechanism-types.js');
const start={x:20,y:20,heading:0},layout={name:'Places',field:'empty',width:144,height:144,start,zones:[]};
// Pin 1 and pin 3 stop (a pause); the robot drives through pin 2, so paths 2 and 3 are one leg.
const route=P.plan({start,zones:[],pins:[{x:40,y:20,wait:.5},{x:40,y:60},{x:40,y:100,wait:.5}],style:'sharp',clearance:1,defaultPower:.8},{front:8,rear:8,half:8});
const robot={...C.robot({},'ftc'),length:16,width:16};
const compiles=require('./fixtures/java-compiles.cjs');

test('RobotActions has a place at the start, one per leg and one per pin where the robot stops',()=>{
  const legs=X.legs(route);assert.deepEqual(legs.map(l=>[l.fromPath,l.path,l.pin]),[[1,1,1],[2,3,3]]);
  const files=F.files({route,layout,tuning:{},robot,localization:'odometry',routeJava:X.java(route,layout,{polygon:P.polygon})}).files;
  const mine=Object.entries(files).find(([k])=>k.endsWith('/RobotActions.java'))[1],base=Object.entries(files).find(([k])=>k.endsWith('/RouteActions.java'))[1],auto=Object.entries(files).find(([k])=>k.endsWith('Auto.java'))[1];
  assert.match(mine,/public boolean atStart\(Step step\)/);
  assert.match(mine,/case 1: \/\/ Path 1: from the start to pin 1 \(40, 20\)/);
  assert.match(mine,/case 2: \/\/ Paths 2 and 3: from pin 1 to pin 3 \(40, 100\)/);
  assert.match(mine,/case 1: \/\/ Pin 1 \(40, 20\)\n.*stays at pin 1 until you return true, then drives to pin 3/);
  assert.match(mine,/case 3: \/\/ Pin 3 \(40, 100\)/);assert.doesNotMatch(mine,/case 2: \/\/ Pin 2/);
  for(const m of ['atStart(Step step)','whileDriving(int leg, Step step)','atPin(int pin, Step step)'])assert.ok(base.includes(m),m);
  for(const call of ['actions.atStart(','actions.whileDriving(i + 1,','actions.atPin('])assert.ok(auto.includes(call),call);
  compiles(files);
});

test('a pin that only changes the power gets no place of its own: the robot may drive straight through it',()=>{
  const r=P.plan({start,zones:[],pins:[{x:40,y:20,wait:.5},{x:40,y:60,path:{power:.5}},{x:40,y:100,wait:.5}],style:'sharp',clearance:1,defaultPower:.8},{front:8,rear:8,half:8});
  assert.deepEqual(X.legs(r).map(l=>[l.path,l.pin]),[[1,1],[2,2],[3,3]]);
  const files=F.files({route:r,layout,tuning:{},robot,localization:'odometry',routeJava:X.java(r,layout,{polygon:P.polygon})}).files,mine=Object.entries(files).find(([k])=>k.endsWith('/RobotActions.java'))[1];
  assert.match(mine,/case 2: \/\/ Path 2: from pin 1 to pin 2 \(40, 60\)/);
  assert.match(mine,/case 1: \/\/ Pin 1/);assert.match(mine,/case 3: \/\/ Pin 3/);assert.doesNotMatch(mine,/case 2: \/\/ Pin 2/);
  compiles(files);
});

test('the Pedro autonomous calls the same places',()=>{
  const out=Pedro.files({route,layout,robot,localization:'odometry',setupName:'Places'}).files,auto=Object.entries(out).find(([k])=>k.endsWith('Pedro.java'))[1],mine=Object.entries(out).find(([k])=>k.endsWith('/RobotActions.java'))[1];
  for(const call of ['actions.atStart(','actions.whileDriving(i + 1,','actions.atPin('])assert.ok(auto.includes(call),call);
  assert.match(mine,/case 2: \/\/ Paths 2 and 3: from pin 1 to pin 3/);
  // Pushed off its pin while the team's code runs, the robot stops instead of driving on from the wrong place.
  assert.ok(auto.includes('"Stopped: moved during your code at pin "'));
  // An action named like one of the places gets a slot of its own.
  assert.equal(X.slot('At start'),'atStartAction');
});

test('drive wheels, swerve steering and odometry are the chassis, mechanisms are not',()=>{
  assert.equal(TY.CHASSIS_ONLY,false);
  for(const kind of ['drive-wheel','swerve-steer','odometry-pod'])assert.ok(TY.isChassis({kind}),kind);
  for(const kind of ['claw','lift','roller-intake','flywheel','turret'])assert.ok(!TY.isChassis({kind}),kind);
  assert.ok(TY.isChassis({drive:{signal:'wheel'}}));assert.ok(!TY.isChassis({drive:{signal:'action'}}));
});

test('an action named like another pin\'s steps ("Lift then Claw") runs those steps, and the files compile',()=>{
  const r=P.plan({start,zones:[],pins:[{x:40,y:20,action:'Lift then Claw'},{x:40,y:60,steps:[{action:'Lift'},{action:'Claw'}]}],style:'sharp',clearance:1,defaultPower:.8},{front:8,rear:8,half:8});
  const files=F.files({route:r,layout,tuning:{},robot,localization:'odometry',routeJava:X.java(r,layout,{polygon:P.polygon})}).files,base=Object.entries(files).find(([k])=>k.endsWith('/RouteActions.java'))[1];
  assert.equal(base.split('case "Lift then Claw":').length,2);assert.match(base,/case "Lift then Claw": return steps\(/);
  compiles(files);
  // The export asks before a TeamCode folder's shared files go from one route to another, by the name in their header.
  const next=base.replace('"Places"','"Blue"');assert.notEqual(next,base);assert.equal(F.otherRoute(base,base),'');assert.match(F.otherRoute(base,next),/“Places”.*“Blue”/);assert.equal(F.otherRoute('class Mine {}',next),'');
  // The Pedro export of the same route writes the same file names for Pedro's own Pose, so the autonomous already there would stop building.
  const pedro=(name=layout.name)=>Object.entries(Pedro.files({route:r,layout:{...layout,name},setupName:'Test'}).files).find(([k])=>k.endsWith('/RouteActions.java'))[1];
  for(const [there,now] of [[base,pedro()],[pedro(),base]])assert.match(F.otherRoute(there,now),/Pedro Pathing 3.*use OnBot Java instead of TeamCode folder/);
  assert.equal(F.otherRoute(pedro(),pedro()),'');assert.match(F.otherRoute(pedro(),pedro('Blue')),/“Places”.*“Blue”.*Java package/);assert.doesNotMatch(F.otherRoute(pedro(),pedro('Blue')),/OnBot/);
});
