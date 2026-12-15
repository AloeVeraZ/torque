'use strict';
// Setup → Configure for a MotionModule robot: its hardware.py read and edited as text (src/motionmodule-hardware.cjs), and
// Save putting the program's folder back on with only hardware.py changed (src/motionmodule-link.cjs saveHardware), against a
// fake MotionModule held in memory. The fixtures are a real MotionModule's GET /api/hardware-file and GET
// /api/projects/download (tests/fixtures/motionmodule). No request leaves this process.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const HW=require('../src/motionmodule-hardware.cjs'),MM=require('../src/motionmodule-link.cjs');
const DIR=path.join(__dirname,'fixtures','motionmodule'),TEXT=fs.readFileSync(path.join(DIR,'hardware.py'),'utf8'),ZIP=fs.readFileSync(path.join(DIR,'project.zip'));
const gpios=t=>HW.parse(t).motors.map(m=>[m.channel,m.forwardGpio,m.reverseGpio]);

test('hardware.py is read: each motor channel, its name, inverted and GPIOs, and the servos by board and channel', ()=>{
  const h=HW.parse(TEXT);
  assert.deepEqual(h.motors.slice(0,4).map(m=>[m.channel,m.name,m.inverted]),[[1,'front_left',false],[2,'rear_left',true],[3,'front_right',false],[4,'rear_right',true]]);
  assert.deepEqual(gpios(TEXT),[[1,26,19],[2,13,6],[3,21,20],[4,16,12],[5,11,9],[6,7,8],[7,22,27],[8,24,23]]);
  assert.equal(h.servos.channels.length,16);assert.deepEqual(h.servos.channels[3],{key:'3',name:'servo_3',board:0,channel:3});
  assert.deepEqual([h.servos.minPulse,h.servos.maxPulse,h.servos.addresses],[500,2500,[0x40]]);});

test('an edit changes only names and inverted, byte for byte, and never a GPIO', ()=>{
  assert.equal(HW.edit(TEXT,{}),TEXT);assert.equal(HW.edit(TEXT,{motors:{1:{name:'front_left',inverted:false}}}),TEXT,'the same values leave it as it was');
  const out=HW.edit(TEXT,{motors:{2:{inverted:false},5:{name:'intake'}},servos:{0:{name:'claw'}}});
  const a=TEXT.split('\n'),b=out.split('\n');assert.equal(a.length,b.length);
  const diff=a.map((l,i)=>[l,b[i]]).filter(([x,y])=>x!==y);assert.equal(diff.length,3,'three lines change, the comments and layout stay');
  assert.match(diff[0][1],/2: \{"name": "rear_left", "forward_gpio": 13, "reverse_gpio": 6, "inverted": False\},/);
  assert.match(diff[1][1],/5: \{"name": "intake", "forward_gpio": 11, "reverse_gpio": 9, "inverted": True\},/);
  assert.match(diff[2][1],/0: \{"name": "claw", "board": 0\},/);
  assert.deepEqual(gpios(out),gpios(TEXT));const h=HW.parse(out);assert.equal(h.motors[1].inverted,false);assert.equal(h.motors[4].name,'intake');});

test('MotionModule’s own generated file (single quotes, entries over several lines, no inverted yet) is edited the same way', ()=>{
  const gen=`"""MotionModule hardware definitions."""\n\nHARDWARE = {'module': {'pwm_hz': 1000, 'deadtime_ms': 15, 'watchdog_ms': 500},\n 'motors': {1: {'name': 'driver_1a',\n                'forward_gpio': 26,\n                'reverse_gpio': 19},\n            2: {'name': 'driver_1b', 'forward_gpio': 13, 'reverse_gpio': 6, 'inverted': False}},\n 'servos': {'enabled': True, 'addresses': [64], 'minimum_pulse_us': 500, 'maximum_pulse_us': 2500, 'output_enable_gpio': None,\n            'channels': {0: {'name': 'servo_0', 'board': 0, 'channel': 0}}}}\n`;
  const out=HW.edit(gen,{motors:{1:{name:'front_left',inverted:true},2:{inverted:true}}});
  assert.match(out,/1: \{'name': 'front_left',\n                'forward_gpio': 26,\n                'reverse_gpio': 19, 'inverted': True\}/);
  assert.match(out,/'inverted': True\}\},/);assert.deepEqual(gpios(out),gpios(gen));});

test('a name MotionModule would refuse, or one name for two outputs, is refused before anything is sent', ()=>{
  assert.throws(()=>HW.edit(TEXT,{motors:{1:{name:'1st'}}}),/has to start with a letter/);
  assert.throws(()=>HW.edit(TEXT,{motors:{1:{name:'front left'}}}),/has to start with a letter/);
  assert.throws(()=>HW.edit(TEXT,{motors:{1:{name:'Rear_Left'}}}),/Motor 1 and Motor 2 are both called|Motor 2 and Motor 1/);
  assert.throws(()=>HW.edit(TEXT,{servos:{0:{name:'front_left'}}}),/both called “front_left”/);
  assert.throws(()=>HW.edit(TEXT,{motors:{9:{name:'x'}}}),/no motor on channel 9/);
  assert.throws(()=>HW.parse('MOTORS = {}'),/no HARDWARE/);});

test('the folder MotionModule gives is read from its zip, and checked against what its deploy takes back', ()=>{
  const files=HW.readZip(ZIP);
  assert.deepEqual(Object.keys(files).sort(),['Mecanum/README.md','Mecanum/dashboard.py','Mecanum/hardware.py','Mecanum/robot.py','Mecanum/test.py']);
  assert.equal(files['Mecanum/hardware.py'].toString('utf8'),TEXT);assert.deepEqual(HW.deployable(files),{root:'Mecanum',problems:[]});
  const more={...files,'Mecanum/notes.json':Buffer.from('{}')},r=HW.deployable(more);assert.equal(r.problems.length,1);assert.match(HW.deployable({...files,'Mecanum/build/team.txt':Buffer.from('notes')}).problems[0],/would be omitted/);assert.match(r.problems[0],/notes\.json is not a \.py, \.md, \.txt or \.ino file/);
  assert.deepEqual(HW.stillUsed(files,['front_left','driver_3a'],['Mecanum/hardware.py']),[{name:'front_left',file:'Mecanum/robot.py'}],'a name in a comment only does not count');});

// ---- Save, against a fake MotionModule
function zipOf(files){const parts=[],dir=[];let at=0;for(const [name,data] of Object.entries(files)){const n=Buffer.from(name),d=zlib.deflateRawSync(data),h=Buffer.alloc(30),crc=zlib.crc32(data);
    h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt16LE(8,8);h.writeUInt32LE(crc,14);h.writeUInt32LE(d.length,18);h.writeUInt32LE(data.length,22);h.writeUInt16LE(n.length,26);parts.push(h,n,d);
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(8,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(d.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(at,42);dir.push(c,n);at+=30+n.length+d.length;}
  const cd=Buffer.concat(dir),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(Object.keys(files).length,8);e.writeUInt16LE(Object.keys(files).length,10);e.writeUInt32LE(cd.length,12);e.writeUInt32LE(at,16);return Buffer.concat([...parts,cd,e]);}
function fake({active='teleop/Mecanum',zip=ZIP,hardware=TEXT,afterDownload,afterRestart}={}){const mm={token:'t1',active,list:['teleop/Mecanum','teleop/Torque'],selects:[],deploys:[],downloads:0};
  mm.fetch=async(url,{method='GET',headers={},body}={})=>{const u=new URL(url),route=u.pathname+u.search,out=(s,d)=>new Response(typeof d==='string'||d instanceof Uint8Array?d:JSON.stringify(d),{status:s});
    if(route==='/')return out(200,`<script>const dashboardToken = "${mm.token}";</script>`);if(route==='/healthz')return out(200,{ok:true});
    if(route.startsWith('/api/programs?'))return out(200,{ok:true,available:true,loading:false,active:mm.active,programs:mm.list.filter(id=>id.startsWith(u.searchParams.get('mode')+'/')).map(id=>({id}))});
    if(route==='/api/hardware-file')return out(200,hardware);
    if(headers['X-MotionModule-Token']!==mm.token)return out(403,{ok:false,error:'Invalid dashboard session'});
    if(route==='/api/projects/download'){mm.downloads++;mm.downloadedFrom=mm.active;afterDownload?.(mm);return out(200,new Uint8Array(zip));}
    if(route==='/api/programs/select'){const b=JSON.parse(body);mm.selects.push(b.program);mm.active=b.program;return out(200,{ok:true});}
    if(route==='/api/projects/deploy'){const paths=body.getAll('paths'),files=body.getAll('files'),got={};for(let i=0;i<paths.length;i++)got[paths[i]]=Buffer.from(await files[i].arrayBuffer());
      mm.deploys.push({name:body.get('project_name'),files:got});mm.token='t'+(mm.deploys.length+1);mm.active=afterRestart||'teleop/'+body.get('project_name');return out(202,{ok:true,restarting:true});}
    return out(404,{ok:false});};return mm;}
const quick={wait:5000,expectedProgram:'teleop/Mecanum',expectedHardware:TEXT};

test('Save sends the program’s own folder back with only hardware.py changed, under the folder’s own name', async()=>{
  const mm=fake(),c=MM.client('127.0.0.1:5000',{fetch:mm.fetch}),files=HW.readZip(ZIP);
  const r=await MM.saveHardware(c,{edits:{motors:{2:{inverted:false},5:{name:'intake'}}},...quick});
  assert.equal(r.changed,true);assert.equal(r.program,'teleop/Mecanum');assert.deepEqual(r.renamed,[{old:'driver_3a',now:'intake',what:'motor 5'}]);
  assert.equal(mm.deploys.length,1);const d=mm.deploys[0];assert.equal(d.name,'Mecanum');assert.deepEqual(Object.keys(d.files).sort(),Object.keys(files).sort());
  for(const p of Object.keys(files))if(p!=='Mecanum/hardware.py')assert.ok(d.files[p].equals(files[p]),`${p} goes back byte for byte`);
  const sent=d.files['Mecanum/hardware.py'].toString('utf8');assert.deepEqual(gpios(sent),gpios(TEXT));assert.equal(HW.parse(sent).motors[1].inverted,false);});

test('with Torque’s own program selected, the team’s is selected first, so it is their folder that is read and sent', async()=>{
  const mm=fake({active:'teleop/Torque'}),c=MM.client('127.0.0.1:5000',{fetch:mm.fetch});
  await assert.rejects(MM.saveHardware(c,{edits:{motors:{2:{inverted:false}}},...quick}),e=>e.code==='NO_PROGRAM');assert.equal(mm.deploys.length,0);assert.equal(mm.downloads,0);
  await MM.saveHardware(c,{edits:{motors:{2:{inverted:false}}},previous:{program:'teleop/Mecanum',mode:'teleop'},...quick});
  assert.deepEqual(mm.selects,['teleop/Mecanum']);assert.equal(mm.downloadedFrom,'teleop/Mecanum');assert.equal(mm.deploys[0].name,'Mecanum');});

test('nothing is sent when a file would be lost, a renamed motor is still in the code, or nothing changed', async()=>{
  const files=HW.readZip(ZIP),extra=fake({zip:zipOf({...files,'Mecanum/tune.json':Buffer.from('{}')})});
  await assert.rejects(MM.saveHardware(MM.client('127.0.0.1:5000',{fetch:extra.fetch}),{edits:{motors:{2:{inverted:false}}},...quick}),e=>e.code==='CANT_RESEND'&&/tune\.json/.test(e.message));assert.equal(extra.deploys.length,0);
  const used=fake();await assert.rejects(MM.saveHardware(MM.client('127.0.0.1:5000',{fetch:used.fetch}),{edits:{motors:{1:{name:'left_front'}}},...quick}),e=>e.code==='IN_USE'&&/“front_left” is still used in robot\.py/.test(e.message));assert.equal(used.deploys.length,0);
  const same=fake();const r=await MM.saveHardware(MM.client('127.0.0.1:5000',{fetch:same.fetch}),{edits:{motors:{1:{inverted:false}}},...quick});assert.equal(r.changed,false);assert.equal(same.deploys.length,0);});


test('Save refuses a different program, archive or hardware file, including changes during the download', async()=>{
  const files=HW.readZip(ZIP),otherRoot=zipOf(Object.fromEntries(Object.entries(files).map(([path,bytes])=>[path.replace('Mecanum/','Other/'),bytes])));
  const edits={motors:{2:{inverted:false}}};
  for(const options of [
    {active:'teleop/Other'}, {zip:otherRoot}, {hardware:TEXT+'# edited on robot'},
    {zip:zipOf({...files,'Mecanum/hardware.py':Buffer.from(TEXT+'# edited on disk')})},
    {afterDownload:mm=>{mm.active='teleop/Other';}}
  ]){
    const mm=fake(options);
    await assert.rejects(MM.saveHardware(MM.client('127.0.0.1',{fetch:mm.fetch}),{edits,...quick}),/program or hardware.py changed/);
    assert.equal(mm.deploys.length,0);
  }
  const mm=fake({afterRestart:'teleop/Other'});
  await assert.rejects(MM.saveHardware(MM.client('127.0.0.1',{fetch:mm.fetch}),{edits,...quick}),/restarted with teleop\/Other selected/);
});

test('Save preserves the line endings from the original project folder', async()=>{
  const files=HW.readZip(ZIP);
  files['Mecanum/hardware.py']=Buffer.from(TEXT.replace(/\n/g,'\r\n'));
  const mm=fake({zip:zipOf(files)});
  await MM.saveHardware(MM.client('127.0.0.1',{fetch:mm.fetch}),{edits:{motors:{2:{inverted:false}}},...quick});
  assert.equal(mm.deploys[0].files['Mecanum/hardware.py'].toString(),HW.edit(files['Mecanum/hardware.py'].toString(),{motors:{2:{inverted:false}}}));
});


test('Configure ignores a reply from a previously connected MotionModule', async()=>{
  require('../ui/sim-mm-setup.js');
  let connection={mm:true,host:'mm:first'};const reply=new Map();
  const setup=globalThis.DeckMmSetup.create({conn:()=>connection,api:{motionModule:{
    info:({host})=>new Promise(resolve=>reply.set(host,resolve))
  }}});
  const first=setup.refresh();
  connection={mm:true,host:'mm:second'};setup.connChanged();
  reply.get('mm:second')({teamProgram:'teleop/Second'});await Promise.resolve();
  reply.get('mm:first')({teamProgram:'teleop/First'});await first;
  assert.equal(setup.info().teamProgram,'teleop/Second');
});


test('Save refuses a corrupt download before deploying even when the length is correct', async()=>{
  const zip=zipOf(HW.readZip(ZIP)),directory=zip.readUInt32LE(zip.length-6),local=zip.readUInt32LE(directory+42);
  const wrong=(zip.readUInt32LE(directory+16)+1)>>>0;
  zip.writeUInt32LE(wrong,directory+16);zip.writeUInt32LE(wrong,local+14);
  const mm=fake({zip});
  await assert.rejects(MM.saveHardware(MM.client('127.0.0.1',{fetch:mm.fetch}),{edits:{motors:{2:{inverted:false}}},...quick}),/download is damaged/);
  assert.equal(mm.deploys.length,0);
});

test('archive limits and duplicate paths are checked before decompression', ()=>{
  const small=Buffer.from('a'),zip=zipOf({'Mecanum/a.py':small}),dir=zip.readUInt32LE(zip.length-6);
  const size=HW.DEPLOY.fileBytes+1;zip.writeUInt32LE(size,22);zip.writeUInt32LE(size,dir+24);
  assert.throws(()=>HW.readZip(zip),/larger than 2 MiB.*Save hardware.py to a file/);
  assert.throws(()=>HW.readZip(zipOf({'Mecanum/a.py':small,'Mecanum/A.py':small})),/duplicate path/);
});
