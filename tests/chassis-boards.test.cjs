'use strict';
// The chassis's boards (Setup → Mechanisms → Chassis): each Expansion Hub and Servo Hub the robot has in
// robot.wiring.hubs, and each other board of its own record, is an item with its own place (sensorPlace.boards). The robot's
// IMU stays sensorPlace.imu with hubLogo/hubUsb, so the exports never change; taking a hub off never moves another's ports.
const test=require('node:test'),assert=require('node:assert/strict');
globalThis.DeckSimConfig=require('../ui/sim-config.js');globalThis.DeckSensorPlace=require('../ui/sim-sensor-place.js');globalThis.DeckHubMount=require('../ui/sim-hub-mount.js');globalThis.DeckHardware=require('../ui/sim-hardware.js');
const SP=globalThis.DeckSensorPlace,C=globalThis.DeckSimConfig,H=globalThis.DeckHardware,W=require('../ui/sim-wiring.js'),P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js'),F=require('../ui/sim-ftc.js');

test('the boards are listed as the rail lists them: Control Hub, Expansion Hubs, Servo Hubs, then the rest by kind',()=>{
  let r=C.robot({wiring:{hubs:{expansion:{address:2},expansion2:{address:4},servoHub:{address:3}}}},'ftc');
  r=SP.addBoard(SP.addBoard(SP.addBoard(r,'webcam').robot,'externalImu').robot,'webcam').robot;
  assert.deepEqual(SP.boardIds(r),['control','expansion','expansion2','servoHub','externalImu1','webcam1','webcam2']);
  assert.deepEqual(['expansion','servoHub','webcam2','externalImu1'].map(id=>SP.boardTitle(r,id)),['Expansion Hub 2','Servo Hub 3','Webcam 2','REV 9-Axis IMU']);
  assert.deepEqual(SP.BOARD_GROUPS.map(g=>g[0]),['hub','odometry','imu','camera','octoquad','driver'],'the dialog’s groups in order');
  assert.ok(SP.BOARDS.every(b=>b.photo&&require('../ui/ftc/device-art.js').photoOf(b.photo)),'every kind has a real photo');});

test('a board’s place is kept, sanitized and given back; facings only where it has an IMU',()=>{
  let r=C.robot({wiring:{hubs:{expansion:{address:2},servoHub:{address:3}}}},'ftc');
  r=C.robot(SP.place(r,'expansion',{x:1.5,y:-2,z:3,from:'typed',a:'down',b:'left'}),'ftc');r=C.robot(SP.place(r,'servoHub',{x:4,y:5,a:'down'}),'ftc');
  assert.deepEqual(r.sensorPlace.boards,{expansion:{x:1.5,y:-2,z:3,from:'typed',a:'down',b:'left'},servoHub:{x:4,y:5}});
  assert.equal(SP.of(r).expansion.placed,true);assert.equal(SP.of(r).servoHub.a,'up','no facing kept for a board with no IMU');
  assert.deepEqual(SP.sanitize({boards:{nonsense:{x:1},webcam11:{x:1},expansion:{x:900}}}),{},'unknown boards and wild numbers are dropped');
  assert.equal(SP.facesHtml('servoHub',SP.of(r).servoHub),'','no facing pickers on a Servo Hub');
  assert.match(SP.facesHtml('expansion',SP.of(r).expansion),/Logo faces/);});

test('the IMU stays one record: the board holding it edits sensorPlace.imu, and the exports are unchanged by any board',()=>{
  const base=C.robot({hubLogo:'up',hubUsb:'left',wiring:{hubs:{expansion:{address:2},servoHub:{address:3}}},sensorPlace:{imu:{kind:'expansionHub',x:1,y:2,z:3}}},'ftc');
  assert.equal(SP.imuBoard(base),'expansion');assert.equal(SP.boardKey(base,'expansion'),'imu');assert.equal(SP.boardKey(base,'control'),'control');
  assert.equal(SP.imuBoard(C.robot({...base,wiring:{hubs:{expansion:false}}},'ftc')),'control','with no Expansion Hub it stays the Control Hub’s, as before');
  assert.equal(W.boardItem(base,'imu'),'expansion');assert.equal(W.boardItem(base,'control'),'controller');
  const start={x:20,y:20,heading:0},layout={name:'Boards',field:'empty',width:144,height:144,start,zones:[]},route=P.plan({start,zones:[],pins:[{x:50,y:50}],style:'sharp',clearance:1,defaultPower:.8},{front:8,rear:8,half:8});
  const files=robot=>F.files({route,layout,tuning:{},robot:{...robot,length:16,width:16},localization:'encoders',routeJava:X.java(route,layout,{polygon:P.polygon})}).files;
  let placed=C.robot(SP.place(base,'control',{x:-3,y:1,z:2,a:'down',b:'backward'}),'ftc');placed=C.robot(SP.place(placed,'servoHub',{x:5,y:5,z:1}),'ftc');placed=SP.addBoard(placed,'limelight').robot;
  assert.deepEqual(files(placed),files(base),'placing boards changes nothing the robot’s code is given');});

test('taking a hub out of the middle moves the ones after it down with their devices; its own devices lose their port',()=>{
  const w={hubs:{expansion:{address:2},expansion2:{address:4}},devices:{'robot.frontLeft':{hub:'expansion',port:1},'robot.frontRight':{hub:'expansion2',port:3},'robot.backLeft':{hub:'control',port:0}},sensors:[]};
  const {wiring,moved}=W.removeHub(w,'expansion');
  assert.deepEqual(moved,{expansion:null,expansion2:'expansion'});assert.deepEqual(H.hubsOfKind(wiring.hubs,'expansion'),['expansion']);assert.equal(wiring.hubs.expansion.address,4,'the hub that stayed keeps its address');
  assert.deepEqual(wiring.devices['robot.frontRight'],{hub:'expansion',port:3},'the other hub’s device stays on its own port');
  assert.equal(wiring.devices['robot.frontLeft']?.hub,undefined,'the removed hub’s device has no port, so Setup → Configure gives it one');
  assert.deepEqual(wiring.devices['robot.backLeft'],{hub:'control',port:0});
  assert.equal(W.removeHub({hubs:{expansion:{address:2}}},'expansion').wiring.hubs.expansion,false,'the last Expansion Hub off leaves none, for good');
  const r=SP.renameBoards(C.robot({wiring:w,sensorPlace:{boards:{expansion:{x:1,y:1},expansion2:{x:7,y:7}}}},'ftc'),moved);assert.deepEqual(r.sensorPlace.boards,{expansion:{x:7,y:7}},'and its place goes with it');});

test('a saved robot with Servo Power Modules opens without them, and the servos they fed stay on their hub ports',()=>{
  const saved={wiring:{hubs:{expansion:{address:2},spm:2},devices:{'intakes.0.servo':{hub:'control',port:0,spm:1},'shooters.0.hood':{hub:'expansion',port:2,spm:2}},sensors:[]},sensorPlace:{boards:{spm1:{x:1,y:1},expansion:{x:0,y:0}}}};
  const r=C.robot(saved,'ftc');
  assert.doesNotMatch(JSON.stringify(r),/spm/,'nothing of a Servo Power Module is kept');
  assert.deepEqual(r.wiring.devices,{'intakes.0.servo':{hub:'control',port:0},'shooters.0.hood':{hub:'expansion',port:2}});
  assert.deepEqual(r.sensorPlace.boards,{expansion:{x:0,y:0}});assert.deepEqual(SP.boardIds(r),['control','expansion']);
  W.boardsHtml(W.state({controller:'ftc',robot:r,sensors:{localization:'encoders'},mechanisms:{intakes:[],shooters:[]}}),{});});

test('Setup → Hubs’ − takes a hub’s place with it; the boards are parts the clash check knows, stacked hubs are no clash',()=>{
  let r=C.robot({wiring:{hubs:{expansion:{address:2},servoHub:{address:3}}},sensorPlace:{boards:{servoHub:{x:1,y:1},expansion:{x:0,y:0,z:6}},imu:{x:0,y:0,z:2}}},'ftc');
  r=SP.pruneBoards({...r,wiring:W.setHubCount(r.wiring,'servoHub',0)});assert.equal(r.sensorPlace.boards.servoHub,undefined);
  const p={controller:'ftc',robot:r,sensors:{localization:'encoders'},mechanisms:{}};const parts=W.placedParts(p);
  assert.ok(parts.some(q=>q.item==='expansion'&&q.title==='Expansion Hub'),'the Expansion Hub is a placed part');
  assert.deepEqual(W.clashes(p).filter(c=>c.kind==='board'),[],'an Expansion Hub stacked 4 in over the Control Hub is not on its place');
  const m=SP.middle(SP.of(r).imu),flat=C.robot({...r,sensorPlace:{...r.sensorPlace,boards:{expansion:{x:m.x,y:m.y,z:m.z+.5}}}},'ftc');
  assert.equal(W.clashes({...p,robot:flat}).filter(c=>c.kind==='board').length,1,'two boards on one place clash');});

test('a hub with devices on it says where they go when it comes off, and a second Expansion Hub says R701',()=>{
  const p={controller:'ftc',robot:C.robot({wiring:{hubs:{expansion:{address:2},expansion2:{address:4}},devices:{'robot.frontLeft':{hub:'expansion',port:1},'robot.frontRight':{hub:'control',port:0}}}},'ftc'),sensors:{localization:'encoders'},mechanisms:{intakes:[],shooters:[]}};
  const html=W.boardsHtml(W.state(p),{}),of=id=>html.split('data-module="').find(s=>s.startsWith(id+'"'))||'';
  assert.match(of('expansion'),/One device is plugged into it\. Deleting it unplugs that device, and Setup → Configure is where it gets a new port\./);
  assert.doesNotMatch(of('expansion2'),/plugged into it/);assert.match(of('expansion2'),/R701/);});

test('a Servo Hub is found on the REV board, never on a goBILDA servo horn or hub shaft, and two copies under one name are two',()=>{
  // Lunala's CAD: two REV Servo Hubs beside the Control Hub and the Expansion Hub, under one name in one assembly (so one
  // node of the tree), and goBILDA's "Servo Hub (GB)" horns and "Servo Hub Shaft - 16mm (GB)" on its mechanisms.
  const D=require('../ui/sim-discovery.js'),S=require('./fixtures/mechanism-shapes.cjs'),b=S.builder(),root=b.node('main assembly'),drive=b.node('drivetrain <1>',root),intake=b.node('intake v4 <1>',root),turret=b.node('turret final <2>',root),other=b.node('claw <1>',root);
  b.add(b.node('Frame',drive),S.box([-14,-8,0],[4,8,1]));
  const control=b.add(b.node('Control Hub',drive),S.box([-10.9,-2.72,8.44],[-6.84,2.91,9.6])),screw=b.add(b.node('Control Hub',drive),S.box([-7,2.9,9.6],[-6.9,3,9.8]));
  const expansion=b.add(b.node('Expansion Hub',drive),S.box([-1.81,-1.93,8.44],[2.24,3.7,9.6]));
  const hub1=b.add(b.node('REV Servo Hub',drive),S.box([-10.33,3.01,8.44],[-6.94,4.9,9.15])),hub2=b.add(b.node('REV Servo Hub',drive),S.box([-1.71,3.8,8.44],[1.68,5.69,9.15]));
  const shaft=b.add(b.node('Servo Hub Shaft - 16mm (GB)',intake),S.box([-12.13,-6.9,9.5],[-11.51,-5.64,10.76]));
  const horns=[[-.88,-3.83],[-9.15,5.32]].map(([x,y])=>b.add(b.node('Servo Hub (GB)',turret),S.box([x,y,11.83],[x+1.26,y+1.26,12.14])));
  const plain=b.add(b.node('Servo Hub',other),S.box([5,5,12],[6.26,6.26,12.3]));
  const ctx=D.prepare(b.arrays()),found=D.sensorsInCad(ctx,{inch:1}),servo=found.filter(f=>f.kind==='servoHub');
  assert.deepEqual(servo.map(f=>f.leaves),[[hub1],[hub2]],'each REV Servo Hub is its own board');
  assert.deepEqual(servo.map(f=>f.name),['REV Servo Hub','REV Servo Hub']);
  assert.ok(Math.abs((servo[0].lo[0]+servo[0].hi[0])/2-(-8.635))<.01,'its middle is its own, not halfway to the other');
  assert.ok(!found.some(f=>f.leaves.some(k=>[shaft,...horns,plain].includes(k))),'no horn, shaft or horn-sized “Servo Hub” is a board');
  assert.deepEqual(found.find(f=>f.kind==='controlHub').leaves,[control,screw],'a hub and its screw stay one board');
  assert.deepEqual(found.find(f=>f.kind==='expansionHub').leaves,[expansion]);
  assert.deepEqual(D.partBox(ctx,hub2,{inch:1}).leaves,[hub2],'clicking one Servo Hub takes that one only');
  assert.deepEqual([D.partBox(ctx,horns[0],{inch:1}).leaves,D.partBox(ctx,horns[0],{inch:1}).name],[[horns[0]],'Servo Hub (GB)'],'clicking a horn takes that horn, not every horn of its name');
  assert.ok(D.sensorsInCad(ctx).some(f=>f.leaves.includes(plain)),'with the CAD’s units unknown, a part named only “Servo Hub” is still taken by its name');
  for(const n of ['Servo Hub (GB)','Servo Hub Shaft - 16mm (GB)','1-Side 2-Post Servo Hub (25 Tooth Spline)','Hex Hub','Sonic Hub 8mm'])assert.equal(H.mechanicalHub(n),true,n);
  for(const n of ['REV Servo Hub','REV-11-1855','Servo Hub','Control Hub','Expansion Hub','REV-31-1595'])assert.equal(H.mechanicalHub(n),false,n);
  assert.equal(H.cadSensors([{name:'Servo Hub (GB)'},{name:'Servo Hub Shaft - 16mm (GB)'}]).servoHub,false,'Configure from CAD adds no Servo Hub for a horn');
  assert.equal(H.cadSensors([{name:'REV Servo Hub'}]).servoHub,true);});

test('a place clicked on the model is kept as the team’s: marked clicked until Find, typing or Reset puts it somewhere else',()=>{
  let r=C.robot({wiring:{hubs:{servoHub:{address:3}}}},'ftc');
  r=C.robot(SP.place(r,'servoHub',{x:1,y:2,z:3,from:'cad',part:'Servo Hub (GB)',clicked:true}),'ftc');
  assert.deepEqual(r.sensorPlace.boards.servoHub,{x:1,y:2,z:3,from:'cad',part:'Servo Hub (GB)',clicked:true},'whatever part is clicked is taken as it is');
  assert.equal(SP.of(r).servoHub.clicked,true);
  r=C.robot(SP.place(r,'pinpoint',{x:1,y:1,from:'cad',part:'GB Pinpoint Computer',clicked:true}),'ftc');r=C.robot(SP.place(r,'pinpoint',{a:'up',b:'left'}),'ftc');
  assert.equal(SP.of(r).pinpoint.clicked,true,'turning it keeps the mark');
  assert.equal(C.robot(SP.place(r,'servoHub',{x:4,y:5,from:'cad',part:'REV Servo Hub'}),'ftc').sensorPlace.boards.servoHub.clicked,undefined,'Find takes the mark off');
  assert.equal(C.robot(SP.place(r,'pinpoint',{x:2,from:'typed'}),'ftc').sensorPlace.pinpoint.clicked,undefined,'so does typing');
  assert.equal(C.robot(SP.place(r,'servoHub',{x:null,y:null,z:null,from:null,part:null}),'ftc').sensorPlace?.boards?.servoHub,undefined,'and Reset');
  assert.deepEqual(SP.sanitize({boards:{servoHub:{x:1,y:1,from:'typed',clicked:true}}}),{boards:{servoHub:{x:1,y:1,from:'typed'}}},'only a place from the CAD can be a click');});

test('Configure from CAD adds each board the CAD shows that the chassis does not have, one for each copy, and takes none off',()=>{
  let r=C.robot({wiring:{hubs:{expansion:{address:2},servoHub:{address:3}}}},'ftc');
  const lunala=['controlHub','expansionHub','servoHub','servoHub','pinpoint'],o=W.boardsFromCad(r,lunala);r=C.robot(o.robot,'ftc');
  assert.deepEqual(SP.boardIds(r),['control','expansion','servoHub','servoHub2'],'Lunala’s second REV Servo Hub is added');
  assert.deepEqual(o.found.map(f=>[f.kind,f.n,f.added]),[['expansion',1,0],['servoHub',2,1]]);
  assert.deepEqual(W.boardsFromCad(r,lunala).found.map(f=>f.added),[0,0],'pressed again, nothing more is added');
  const big=C.robot(W.boardsFromCad(C.robot({},'ftc'),['controlHub','controlHub','webcam','webcam','limelight','octoquad']).robot,'ftc');
  assert.deepEqual(SP.boardIds(big),['control','expansion','limelight1','webcam1','webcam2','octoquad1'],'a second hub-shaped board is an Expansion Hub; each camera and OctoQuad is its own');
  const more=C.robot({wiring:{hubs:{expansion:{address:2},expansion2:{address:4}}}},'ftc'),kept=C.robot(W.boardsFromCad(more,['controlHub','expansionHub']).robot,'ftc');
  assert.deepEqual(SP.boardIds(kept),SP.boardIds(more),'a board the CAD does not show stays');
  assert.equal(SP.boardIds(C.robot(W.boardsFromCad(C.robot({},'ftc'),Array(9).fill('webcam')).robot,'ftc')).filter(id=>/^webcam/.test(id)).length,4,'within Torque’s limits');});
