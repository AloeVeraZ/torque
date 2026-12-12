'use strict';
const {startUdpRobot}=require('./fixtures/robocol-loopback.cjs');
// A Control Hub on USB: its configurations read with ADB, the active one and Blocks' hardware list from its own web
// server, and each device turned into the Java that gets it from the hardware map.
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const R=require('../ui/ftc/robot-config.js'),L=require('../src/robot-link.cjs');
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<Robot type="FirstInspires-FTC">
    <Webcam name="Webcam 1" serialNumber="UC762" />
    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">
        <LynxModule name="Expansion Hub 2" port="2">
            <goBILDA5202SeriesMotor name="armMotor" port="0" />
        </LynxModule>
        <LynxModule name="Control Hub" port="173">
            <goBILDA5202SeriesMotor name="frontleft" port="0" />
            <Servo name="left claw" port="0" />
            <ContinuousRotationServo name="intake" port="1" />
            <RevTouchSensor name="liftHome" port="1" />
            <RevColorSensorV3 name="color" port="0" bus="1" />
            <goBILDAPinpoint name="pinpoint" port="0" bus="2" />
            <ControlHubImuBHI260AP name="imu" port="0" bus="0" />
        </LynxModule>
    </LynxUsbDevice>
</Robot>`;

test('each configured device as Java: its SDK type, import and hardwareMap.get line, as Blocks lists them',()=>{
  const j=R.javaOf(R.parse(XML).devices),line=n=>j.list.find(x=>x.device.name===n).declare;
  assert.equal(line('frontleft'),'DcMotorEx frontleft = hardwareMap.get(DcMotorEx.class, "frontleft");');
  assert.equal(line('left claw'),'Servo leftClaw = hardwareMap.get(Servo.class, "left claw");');
  assert.equal(line('intake'),'CRServo intake = hardwareMap.get(CRServo.class, "intake");');
  assert.equal(line('liftHome'),'TouchSensor liftHome = hardwareMap.get(TouchSensor.class, "liftHome");');
  assert.equal(line('color'),'NormalizedColorSensor color = hardwareMap.get(NormalizedColorSensor.class, "color");');
  assert.equal(line('pinpoint'),'GoBildaPinpointDriver pinpoint = hardwareMap.get(GoBildaPinpointDriver.class, "pinpoint");');
  assert.equal(line('Webcam 1'),'WebcamName webcam1 = hardwareMap.get(WebcamName.class, "Webcam 1");');
  assert.ok(j.imports.includes('import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;'));assert.equal(R.variableOf('class'),'classDevice');assert.equal(R.variableOf('2nd arm'),'device2ndArm');
  assert.deepEqual(['frontleft','backrightmotor','FL','left_front'].map(n=>R.tokens(n).join(' ')),['front left','back right','front left','front left'],'run-together names match their parts');
});

test('over USB: ADB lists and reads /sdcard/FIRST, the robot\'s web server names the active one and Blocks\' list',async()=>{
  const server=http.createServer((req,res)=>{if(req.url==='/js/rcInfo.json'){res.end(JSON.stringify({activeConfigName:'comp'}));return;}
    if(req.url==='/hardware'){res.end("var allHardwareIdentifiers = [ 'ControlHubAsREVModule', 'frontleftAsDcMotor', 'imuAsIMU', ];");return;}res.statusCode=404;res.end();});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port,calls=[];
  // A fake ADB: one hub, two configurations, and port forwarding onto the test server.
  const run=(file,args,opts,done)=>{calls.push(args.join(' '));const a=args.join(' ');
    if(a==='devices'||a==='devices -l')return done(null,'List of devices attached\nABC123\tdevice\n\n','');
    if(/shell ls -1t/.test(a))return done(null,'practice.xml\ncomp.xml\nFastLoadBundle.jar\n','');
    if(/shell cat '\/sdcard\/FIRST\/comp\.xml'/.test(a))return done(null,XML,'');if(/shell cat '\/sdcard\/FIRST\/practice\.xml'/.test(a))return done(null,XML.replace('frontleft','fl'),'');
    if(a==='-s ABC123 forward tcp:0 tcp:8080')return done(null,String(port),'');
    return done(null,'','');};
  try{const r=await L.readUsb({run});assert.equal(r.serial,'ABC123');assert.deepEqual(r.configurations,['practice','comp']);assert.deepEqual(r.active,{name:'comp'});
    assert.ok(r.devices.some(d=>d.name==='frontleft'&&d.port===0));assert.deepEqual(r.blocks,[{identifier:'frontleftAsDcMotor',name:'frontleft',type:'DcMotor'},{identifier:'imuAsIMU',name:'imu',type:'IMU'}]);
    assert.ok(calls.some(c=>/forward --remove tcp:/.test(c)),'the forwarded port is given back');
    calls.length=0;
    const checkpoint=await L.readUsb({run,expectedSerial:'ABC123',onlyConfig:'comp'});
    assert.deepEqual(checkpoint.active,{name:'comp'});assert.deepEqual(checkpoint.blocks,[]);
    assert.ok(!calls.some(c=>c.includes('practice.xml')),'checkpointing only opens the expected configuration');}
  finally{server.close();}
  // Still starting: its storage cannot be listed yet, and that is a wait, not a failure.
  const booting=up=>(f,a,o,done)=>{const c=a.join(' ');if(c==='devices'||c==='devices -l')return done(null,'List of devices attached\nX\tdevice\n','');if(/getprop sys.boot_completed/.test(c))return done(null,up?'1\n':'\n','');if(/ls -1t/.test(c))return done(Object.assign(Error('Command failed'),{code:1}),'','');return done(null,'','');};
  await assert.rejects(L.readUsb({run:booting(false)}),/still starting/);
  assert.deepEqual((await L.readUsb({run:booting(true)})).configurations,[],'fully started with no folder has no configurations');
  await assert.rejects(L.readUsb({run:(f,a,o,done)=>done(null,'List of devices attached\n\n','')}),/No Control Hub on USB/);
  await assert.rejects(L.readUsb({run:(f,a,o,done)=>done(null,'List of devices attached\nX\tunauthorized\n','')}),/has not allowed this computer/);
});

test('a robot Wi-Fi name must fit the 32-byte network name limit before changing the hub',async()=>{
  await assert.rejects(L.rcNetworkSettings('usb',{name:'é'.repeat(17)}),/robot name/);
});

test('a refused Wi-Fi connection cannot report that the robot accepted new settings',async t=>{
  t.mock.method(http,'request',()=>{
    const req=new (require('node:events').EventEmitter)();
    req.setTimeout=()=>{};req.write=()=>{};req.end=()=>req.emit('error',Object.assign(Error('refused'),{code:'ECONNREFUSED'}));return req;
  });
  await assert.rejects(L.rcNetworkSettings('127.0.0.1',{name:'Test-RC'}),/could not send the Wi-Fi settings/);
});

test('a robot is known on both links by its Wi-Fi: the same network name and password, never the password itself',()=>{
  const info={deviceName:'1234-RC',networkName:'1234-RC',passphrase:'password1'},a=L.wifiOf(info);
  assert.deepEqual([a.ssid,a.name],['1234-RC','1234-RC']);assert.equal(L.wifiOf({...info,currentChannel:6}).key,a.key);
  assert.notEqual(L.wifiOf({...info,passphrase:'other'}).key,a.key,'the same name with another password is another robot');
  assert.notEqual(L.wifiOf({...info,deviceName:'5678-RC',networkName:'5678-RC'}).key,a.key);
  assert.ok(!JSON.stringify(a).includes('password1'));
  assert.equal(L.wifiOf({deviceName:'1234-RC'}).ssid,'1234-RC','a Robot Controller that gives no network name: the robot\'s name');
  assert.equal(L.wifiOf({networkName:'1234-RC'}).key,null,'a name alone cannot identify the same robot on two links');
  assert.equal(L.wifiOf({}),null);assert.equal(L.wifiOf(null),null);
});
test('the Driver Station over the USB cable: Robocol packets framed over TCP reach the Robot Controller and its answers come back',async t=>{
  const dgram=require('node:dgram'),net=require('node:net'),{CONFIG_XML}=require('../tools/ftc-sim.cjs'),{UsbFtcSocket}=require('../src/ftc.cjs');
  let robot;try{robot=await startUdpRobot({address:'127.0.0.8'});}catch(e){t.skip('loopback unavailable: '+e.message);return;}t.after(()=>robot.close());
  // Stand-in for src/usb-relay/DeckUsbRelay.java on the hub: each TCP frame [2-byte length][packet] goes out as one datagram.
  const link=net.createServer(s=>{const udp=dgram.createSocket('udp4');udp.bind(20884,'127.0.0.9');let buf=Buffer.alloc(0);
    udp.on('message',m=>{const h=Buffer.alloc(2);h.writeUInt16BE(m.length);s.write(Buffer.concat([h,m]));});
    s.on('data',c=>{buf=Buffer.concat([buf,c]);while(buf.length>=2){const n=buf.readUInt16BE(0);if(buf.length<2+n)break;udp.send(buf.subarray(2,2+n),20884,'127.0.0.8');buf=buf.subarray(2+n);}});
    s.on('close',()=>udp.close());});
  await new Promise(r=>link.listen(0,'127.0.0.1',r));t.after(()=>link.close());
  const socket=await new UsbFtcSocket(async()=>({port:link.address().port})).open();
  try{const r=await L.readRobot('usb',{socket});assert.equal(r.active.name,'competition');assert.equal(r.xml,CONFIG_XML,'the whole configuration came through the link');}
  finally{await socket.close();}
  assert.ok(socket instanceof require('../src/ftc.cjs').FtcSocket,'Drive treats it as a Driver Station link');
});

test('USB comes first: the cable takes the robot from another Driver Station, and keeps it between uses',async t=>{
  const dgram=require('node:dgram'),net=require('node:net'),{UsbFtcSocket,usbHold}=require('../src/ftc.cjs'),wait=ms=>new Promise(r=>setTimeout(r,ms));
  let robot;try{robot=await startUdpRobot({address:'127.0.0.8',reject:true});}catch(e){t.skip('loopback unavailable: '+e.message);return;}t.after(()=>robot.close());
  let stations=0;const link=net.createServer(s=>{stations++;const udp=dgram.createSocket('udp4');udp.bind(20884,'127.0.0.9');let buf=Buffer.alloc(0);s.on('error',()=>{});
    udp.on('message',m=>{const h=Buffer.alloc(2);h.writeUInt16BE(m.length);s.write(Buffer.concat([h,m]));});
    s.on('data',c=>{buf=Buffer.concat([buf,c]);while(buf.length>=2){const n=buf.readUInt16BE(0);if(buf.length<2+n)break;udp.send(buf.subarray(2,2+n),20884,'127.0.0.8');buf=buf.subarray(2+n);}});
    s.on('close',()=>udp.close());});
  await new Promise(r=>link.listen(0,'127.0.0.1',r));t.after(()=>link.close());
  const connect=async()=>({port:link.address().port}),P=L.usbPriority,was={...P};t.after(()=>{Object.assign(P,was);usbHold.enable(null);});
  const use=async()=>{const socket=await new UsbFtcSocket(connect,{grace:100}).open();try{return await L.session('usb',async({tookOver})=>tookOver,{socket,timeout:2000});}finally{await socket.close();}};
  // Off (tests, tools): the robot is not touched, and it says who has it.
  let took=0;Object.assign(P,{on:false,at:0,take:async()=>{took++;robot.sim.reject=false;}});
  await assert.rejects(use(),/Another Driver Station is connected/);assert.equal(took,0);
  // On: the robot is taken once, and the session goes on as if it had answered at first.
  P.on=true;assert.equal(await use(),true);assert.equal(took,1);
  // Refused again straight after: it is not taken twice in a row, so two stations cannot fight over the robot.
  robot.sim.reject=true;await assert.rejects(use(),/Another Driver Station is connected/);assert.equal(took,1);robot.sim.reject=false;
  // Between uses a station stays connected through the relay, and lets go for the next use.
  usbHold.enable(connect);assert.equal(await use(),false);const before=stations;
  for(let n=0;n<40&&!usbHold.holding();n++)await wait(100);assert.equal(usbHold.holding(),true,'held while idle');assert.equal(stations,before+1);
  assert.equal(await use(),false);for(let n=0;n<40&&!usbHold.holding();n++)await wait(100);assert.equal(usbHold.holding(),true,'and again after the next use');
  await usbHold.enable(null);assert.equal(usbHold.holding(),false);
});

test('a Control Hub that hangs up on the cable says to plug it back in, and asks for nothing to be installed on the robot',async t=>{
  const net=require('node:net'),{UsbFtcSocket}=require('../src/ftc.cjs');
  const hangUp=net.createServer(s=>s.destroy());await new Promise(r=>hangUp.listen(0,'127.0.0.1',r));t.after(()=>hangUp.close());
  await assert.rejects(new UsbFtcSocket(async()=>({port:hangUp.address().port})).open(),/hung up on the USB cable.*plug it back in/);
  const keep=net.createServer(()=>{});await new Promise(r=>keep.listen(0,'127.0.0.1',r));t.after(()=>keep.close());
  const socket=await new UsbFtcSocket(async()=>({port:keep.address().port}),{grace:100}).open();assert.ok(socket.socket,'a link that stays connected opens');await socket.close();
});

test('a USB link closed while it opens leaves no connection behind, and two opens share one',async t=>{
  const net=require('node:net'),{UsbFtcSocket}=require('../src/ftc.cjs'),wait=ms=>new Promise(r=>setTimeout(r,ms));
  const open=new Set(),relay=net.createServer(s=>{open.add(s);s.on('close',()=>open.delete(s));});await new Promise(r=>relay.listen(0,'127.0.0.1',r));
  t.after(()=>{for(const s of open)s.destroy();relay.close();});
  let go;const slow=new UsbFtcSocket(()=>new Promise(r=>{go=()=>r({port:relay.address().port});}),{grace:50,held:true}),opening=slow.open();
  await wait(20);await slow.close();go();
  await assert.rejects(opening,/closed while it opened/);await wait(100);assert.equal(open.size,0,'nothing left connected to the relay');
  const twice=new UsbFtcSocket(async()=>({port:relay.address().port}),{grace:50,held:true});
  const [a,b]=await Promise.all([twice.open(),twice.open()]);assert.equal(a,b);await wait(50);assert.equal(open.size,1,'one connection for both');
  await twice.close();await wait(100);assert.equal(open.size,0);
});

test('a USB session stuck behind a stale station on the relay restarts the relay, and only then',async t=>{
  const net=require('node:net'),{UsbFtcSocket}=require('../src/ftc.cjs'),C=L.usbCrowdCheck,was={...C};t.after(()=>Object.assign(C,was));
  // The relay as the hub's was: it takes the connection and passes nothing, as it does for a station waiting behind another.
  const quiet=net.createServer(()=>{});await new Promise(r=>quiet.listen(0,'127.0.0.1',r));t.after(()=>quiet.close());
  const use=async()=>{const socket=await new UsbFtcSocket(async()=>({port:quiet.address().port}),{grace:50,held:true}).open();
    try{return await L.session('usb',async()=>'ran',{socket,timeout:300});}finally{await socket.close();}};
  let restarts=0;Object.assign(C,{floor:1500,after:50,crowded:async()=>true,restart:async()=>{restarts++;}});
  await assert.rejects(use(),e=>e.code==='USB_RELAY_RESTARTED');assert.equal(restarts,1);
  // Alone on the relay, a robot that does not answer is not a stale station: the usual message, and the relay is left alone.
  Object.assign(C,{crowded:async()=>false});
  await assert.rejects(use(),/did not answer over the USB cable/);assert.equal(restarts,1);
});

test('stations on the hub\'s relay are counted from its TCP table',()=>{
  // As read from a Control Hub: the relay listening (0A), one station connected to it (01) and that station's own end.
  const table=`   2: 0100007F:9582 0100007F:5195 01 00000000:00000000 00:00000000 00000000  2000        0 16247 2
   5: 0000000000000000FFFF00000100007F:5195 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  2000        0 8860 1
  10: 0000000000000000FFFF00000100007F:5195 0000000000000000FFFF00000100007F:9582 01 00000000:00000000 00:00000000 00000000  2000        0 16851 2`;
  assert.equal(L.relayStations(table),1);
  assert.equal(L.relayStations(table+`\n  11: 0000000000000000FFFF00000100007F:5195 0000000000000000FFFF00000100007F:9590 01 00000000:00000000 00:00000000 00000000  2000        0 16900 2`),2);
  // A station that cannot even finish connecting, because the relay's queue is full, waits in SYN_RECV (03).
  assert.equal(L.relayStations(table+`\n   2: 0100007F:5195 0100007F:962F 03 00000000:00000000 01:0000016D 00000005  2000        0 0 2`),2);
});

test('the scan leaves an open Control Hub\'s IMU UNKNOWN (FTC SDK 12.0); the Robot Controller\'s hub list says which one it is',()=>{
  // As a Control Hub v1.0 with a BHI260AP answered over USB, with nothing plugged into it.
  const scan=R.lynxModules('{"modules":[{"imuType":"UNKNOWN","isParent":true,"moduleAddress":173,"revProductNumber":3215698}],"serialNumber":"(embedded)"}');
  const hubs=[{firmwareVersion:'1.8.2',imuType:'BHI260AP',moduleAddress:173,name:'Control Hub',parentSerial:'(embedded)',revProductNumber:3215698}];
  assert.ok(R.unknownImus([scan]));const [filled]=R.withImus([scan],hubs);
  assert.equal(filled.modules[0].imu,'BHI260');assert.equal(R.IMU_TAGS[filled.modules[0].imu],'ControlHubImuBHI260AP');assert.equal(R.unknownImus([filled]),false);
  assert.equal(R.withImus([scan],[{...hubs[0],imuType:'BNO055'}])[0].modules[0].imu,'BNO055','an older Control Hub keeps its BNO055');
  assert.equal(R.withImus([scan],[])[0].modules[0].imu,'UNKNOWN','no list: still UNKNOWN, and no IMU is guessed');
  assert.equal(R.withImus([scan],[{...hubs[0],moduleAddress:2}])[0].modules[0].imu,'UNKNOWN','only the same hub answers');
});

test('a Driver Hub on USB is not taken for a Control Hub, and a missing USB tool says what to install',async()=>{
  const {usbStatus,usbCheck}=require('../src/robot-link.cjs');const answer=out=>(file,args,opts,cb)=>cb(null,out,'');
  assert.deepEqual(await usbStatus({run:answer('List of devices attached\n4315Q2U9R9 device product:PX30_RDS model:Driver_Hub device:PX30_RDS\n')}),{found:false,message:'Not plugged in.'});
  assert.deepEqual(await usbStatus({run:answer('List of devices attached\n4315Q2U9R9 device model:Driver_Hub\n57825145521d15f0 device model:Control_Hub\n')}),{found:true,serial:'57825145521d15f0'});
  const missing=await usbCheck({run:(file,args,opts,cb)=>cb(Object.assign(Error('spawn'),{code:'ENOENT'}),'','')});assert.equal(missing[0].ok,false);assert.match(missing[0].detail,/REV Hardware Client/);
});

test('a lost Control Hub gets one try to come back: an offline link is reset, a stuck ADB restarted, and a Driver Hub left alone',async()=>{
  const {usbRecover}=require('../src/robot-link.cjs');let now=1e9;const go=async out=>{const calls=[];now+=60000;const r=await usbRecover({now,run:(file,args,opts,cb)=>{calls.push(args.join(' '));cb(null,args[0]==='devices'?out:'','');}});return {did:r.did,calls:calls.filter(c=>c!=='devices -l')};};
  assert.deepEqual(await go('List of devices attached\nABC offline\n'),{did:'reconnect',calls:['reconnect offline']});
  assert.deepEqual(await go('List of devices attached\n'),{did:'restart',calls:['kill-server','start-server']});
  assert.deepEqual(await go('List of devices attached\nABC device\n'),{did:null,calls:[]});
  assert.deepEqual(await go('List of devices attached\n4315Q2U9R9 device model:Driver_Hub\n'),{did:null,calls:[]},'a Driver Hub keeps its connection');
  const again=[];now+=1000;assert.deepEqual(await usbRecover({now,run:(f,a,o,cb)=>{again.push(a);cb(null,'','');}}),{did:null});assert.deepEqual(again,[],'at most one try in 30 s');
});

test('USB tuning files bind physical measurements to a hub, setup and active configuration',async()=>{
  const {readFileSync}=require('node:fs'),files=new Map(),calls=[];
  const link={host:'usb',serial:'ABC',setupId:'preset:student robot',config:'Practice-'+require('../ui/sim-tune.js').hash('<Robot/>')};
  const record={config:link.config,progress:{at:'2026-12-11T14:00:00Z',options:{},rows:{checks:{state:'done',run:{axis:'Z'}}}},runs:[]};
  let serial=link.serial,model='Control_Hub_v1_0',failMove=false;
  const run=(_,args,opts,end)=>{
    calls.push(args);
    if(args[0]==='devices')return end(null,`List of devices attached\n${serial} device model:${model}\n`);
    assert.deepEqual(args.slice(0,2),['-s',serial]);
    if(args[2]==='push'){files.set(args[4],readFileSync(args[3],'utf8'));return end(null,'');}
    const cmd=args[3].split(' ');
    if(cmd[0]==='if')return end(null,files.get(cmd[3])??'missing\n');
    if(cmd[0]==='mkdir')return end(null,'');
    if(cmd[0]==='rm'){files.delete(cmd[2]);return end(null,'');}
    assert.equal(cmd[0],'mv');
    if(failMove)return end(Error('cable lost'));
    files.set(cmd[3],files.get(cmd[2]));files.delete(cmd[2]);return end(null,'');
  };
  const readConfig=async()=>({serial,active:{name:'Practice'},files:{Practice:'<Robot/>'}});
  const read=(more={})=>L.usbTuning('tuning-read',{...link,...more},{run,readConfig});
  const write=(r=record,more={})=>L.usbTuning('tuning-write',{...link,...more,record:r},{run,readConfig});
  assert.deepEqual(await read(),{record:null});
  const first=await write();assert.deepEqual(await read(),first);
  assert.match([...files.keys()][0],/^\/sdcard\/FIRST\/settings\/torque\/tuning\/[a-f0-9]{64}\.json$/);
  await assert.rejects(read({config:'Match'}),/active configuration changed/);
  assert.deepEqual(await read({setupId:'next setup'}),{record:null});
  const runs=[{source:'control-hub',id:'imu-still',at:'2026-12-11T14:02:01Z',noise:.01}];
  const latest=await Promise.all([write(),write({...record,progress:null,runs})]);
  assert.deepEqual(await read(),latest[1]);
  failMove=true;await assert.rejects(write(),/cable lost/);assert.equal(files.size,1);assert.deepEqual(await read(),latest[1]);
  const before=calls.length;
  await assert.rejects(write({...record,runs:[{...runs[0],source:'simulation'}]}),/Only measured/);
  await assert.rejects(write({...record,note:'x'.repeat(5*1024*1024)}),/too large/);
  await assert.rejects(write(record,{config:'Match'}),/different robot configuration/);
  await assert.rejects(read({host:'192.168.43.1'}),/over USB/);
  assert.equal(calls.length,before);
  serial='OTHER';await assert.rejects(write(),/expected Control Hub/);
  serial=link.serial;model='Phone';await assert.rejects(read(),/expected Control Hub/);
  model='Control_Hub';const key=[...files.keys()][0],saved=JSON.parse(files.get(key));
  files.set(key,JSON.stringify({...saved,setupId:'someone else'}));await assert.rejects(read(),/different robot setup/);
  files.set(key,'x'.repeat(4*1024*1024+1));await assert.rejects(read(),/too large/);
});

test('a changed USB target stops an export before opening a port',async()=>{
  const {usbForward}=require('../src/robot-link.cjs'),calls=[];
  const run=(file,args,opts,cb)=>{calls.push(args);cb(null,'List of devices attached\nNEXT device model:Control_Hub\n','');};
  await assert.rejects(usbForward({run,expectedSerial:'FIRST'}),/Control Hub on USB changed/);
  assert.deepEqual(calls,[['devices','-l']]);
});

test('USB forwarding keeps the checked serial during a concurrent reconnect and never replaces a mapping',async()=>{
  const {usbForward}=require('../src/robot-link.cjs');
  let attached='MOCK_A',list,release;const delayed=new Promise(resolve=>{release=resolve;}),mappings=[];
  const run=(_,args,options,cb)=>{
    if(args[0]==='devices')return cb(null,'List of devices attached\n'+attached+' device model:Control_Hub\n','');
    const [,serial,cmd,flag,local,remote]=args;
    assert.equal(cmd,'forward');
    if(flag==='--list'){list=()=>cb(null,mappings.join('\n'),'');release();return;}
    assert.equal(flag,'--no-rebind');
    mappings.push([serial,local,remote].join(' '));cb(null,'','');
  };
  const a=await usbForward({run,expectedSerial:'MOCK_A'}),waiting=usbForward({run,expectedSerial:'MOCK_A'});
  await delayed;attached='MOCK_B';
  const b=await usbForward({run,expectedSerial:'MOCK_B'});list();
  assert.equal(b.serial,'MOCK_B');
  assert.deepEqual(await waiting,a);
});
