'use strict';
// The wheel finder's keepsake (ui/wheel-map.js): the names a configuration gives the drive motors so each name says its wheel,
// the configuration itself (DeckRobotConfig.withMotorNames), and the sheet to print. Nothing here talks to a robot.
const test=require('node:test'),assert=require('node:assert/strict');
const W=require('../ui/wheel-map.js'),R=require('../ui/ftc/robot-config.js');

const xml=(names,{notes='',extra=''}={})=>`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<Robot type="FirstInspires-FTC">${notes?`\n    <!-- Deck wiring: ${notes} -->`:''}
    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">
        <LynxModule name="Control Hub" port="173">
${names.map((n,i)=>`            <goBILDA5202SeriesMotor name="${n}" port="${i}" />`).join('\n')}
${extra}            <LynxEmbeddedIMU name="imu" port="0" bus="0" />
        </LynxModule>
    </LynxUsbDevice>
</Robot>
`;
// What the finder found on a robot whose motors are named lf, rf, lb, rb on ports 0-3: lf and rb are really on each other's
// wheels, and rf runs backward.
const map={wheels:[{key:'frontLeft',label:'Front left',name:'rb',forward:1},{key:'frontRight',label:'Front right',name:'rf',forward:-1},
  {key:'backLeft',label:'Back left',name:'lb',forward:1},{key:'backRight',label:'Back right',name:'lf',forward:1}],imuFlipped:false};

test('a name says its wheel however a team writes it',()=>{
  for(const [n,k] of [['lf','frontLeft'],['leftFront','frontLeft'],['front_right_motor','frontRight'],['BackLeft','backLeft'],['rearRight','backRight'],['br','backRight'],['motor0',null],['left',null]])
    assert.equal(W.cornerOf(n),k,n);});

test('the team’s own names move to the motors really on their wheels',()=>{
  const p=W.plan(map,R.parse(xml(['lf','rf','lb','rb'])));assert.equal(p.problem,undefined);
  assert.deepEqual(p.renames,{rb:'lf',lf:'rb'},'a swap, and only what changes');
  assert.deepEqual(p.rows.map(r=>[r.label,r.name,r.to,r.hub,r.port,r.direction]),[['Front left','rb','lf','Control Hub',3,'FORWARD'],['Front right','rf','rf','Control Hub',1,'REVERSE'],
    ['Back left','lb','lb','Control Hub',2,'FORWARD'],['Back right','lf','rb','Control Hub',0,'FORWARD']]);});

test('names that do not say a wheel become Setup’s wheel names',()=>{
  const m={...map,wheels:map.wheels.map((w,i)=>({...w,name:`motor${[3,1,2,0][i]}`}))};
  const p=W.plan(m,R.parse(xml(['motor0','motor1','motor2','motor3'])));
  assert.deepEqual(p.renames,{motor3:'frontLeft',motor1:'frontRight',motor2:'backLeft',motor0:'backRight'});});

test('a new name another device has, or a motor the configuration lacks, is said and not written',()=>{
  const m={...map,wheels:map.wheels.map((w,i)=>({...w,name:`m${i}`}))};
  assert.match(W.plan(m,R.parse(xml(['m0','m1','m2','m3'],{extra:'            <Servo name="frontLeft" port="0" />\n'}))).problem,/already called frontLeft/);
  assert.match(W.plan(map,R.parse(xml(['lf','rf','lb']))).problem,/no motor named rb/);});

test('the configuration: every motor renamed at once, its wiring note with it, nothing else touched',()=>{
  const before=xml(['lf','rf','lb','rb'],{notes:'{"lf":{"encoder":true},"rb":{"gear":"3:1"}}'}),after=R.withMotorNames(before,{rb:'lf',lf:'rb'});
  assert.deepEqual(R.parse(after).devices.map(d=>[d.name,d.port]),[['rb',0],['rf',1],['lb',2],['lf',3],['imu',0]]);
  assert.deepEqual(R.notesOf(after),{rb:{encoder:true},lf:{gear:'3:1'}},'the notes follow the motors');
  const quoted=before.replace('name="lf"',`note=" name='keep'" name="driver's left"`);
  assert.equal(R.withMotorNames(quoted,{"driver's left":'frontLeft'}),quoted.replace(`name="driver's left"`,'name="frontLeft"'));
  assert.equal(R.withMotorNames(before,{}),before);
  assert.throws(()=>R.withMotorNames(before,{imu:'x'}),/no motor named imu/);assert.throws(()=>R.withMotorNames(before,{lf:'imu'}),/already called imu/);
  assert.throws(()=>R.withMotorNames(before,{lf:'a<b'}),/cannot be a name/);});

test('the sheet names each wheel’s motor, its port and its way round, as on the robot now or after the new names',()=>{
  const p=W.plan(map,R.parse(xml(['lf','rf','lb','rb']))),now=W.sheetHtml(p,{robot:'Lunala Red',configuration:'robot',date:'8 December 2026'}),after=W.sheetHtml(p,{renamed:true});
  assert.match(now,/<td>Front left<\/td><td>rb<\/td><td>Control Hub, motor port 3<\/td><td>FORWARD<\/td>/);assert.match(now,/<td>Front right<\/td><td>rf<\/td><td>Control Hub, motor port 1<\/td><td>REVERSE<\/td>/);
  assert.match(after,/<td>Front left<\/td><td>lf<\/td><td>Control Hub, motor port 3<\/td>/);assert.match(now,/Lunala Red · configuration robot · 8 December 2026/);
  assert.match(W.sheetHtml(p,{robot:'<b>'}),/&lt;b&gt;/,'words are escaped');});

test('a long motor name is fitted into its box on the sheet, and a short one is left as it is',()=>{
  const m={...map,wheels:map.wheels.map((w,i)=>i?w:{...w,name:'left_front_drive_motor'})},html=W.sheetHtml(W.plan(m,null));
  assert.match(html,/<text x="85" y="80" class="n" textLength="140" lengthAdjust="spacingAndGlyphs">left_front_drive_motor</);assert.match(html,/<text x="315" y="80" class="n">rf</);});
