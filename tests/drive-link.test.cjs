'use strict';
// One link to the robot for the whole app: Setup and Calibrate talk to the robot Drive has open over Drive's own socket
// (src/ftc.cjs sharedLink), beside the Drive page's Driver Station, and never close it. The simulated Control Hub here is
// reached through an in-memory socket, so this runs without loopback addresses.
const {test}=require('node:test'),assert=require('node:assert/strict');
const Robocol=require('../ui/ftc/robocol.js'),{SimController,CONFIG_XML}=require('../tools/ftc-sim.cjs'),{sharedLink}=require('../src/ftc.cjs');
const {readRobot,writeConfiguration,readConfigurations,runCheck,runDebug}=require('../src/robot-link.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
// Drive's socket as main.cjs holds it: one address and port to the robot, packets to every listener.
function driveSocket(options){
  const listeners=new Set(),socket={host:'192.168.43.1',address:'192.168.43.1',listeners,closed:false,sent:0,
    onPacket(fn){listeners.add(fn);return()=>listeners.delete(fn);},send(bytes){if(socket.closed)return;socket.sent++;setImmediate(()=>sim.receive(bytes));},async close(){socket.closed=true;listeners.clear();}};
  const sim=new SimController({...options,send:bytes=>setImmediate(()=>{if(!socket.closed&&!socket.mute)for(const fn of [...listeners])fn(bytes);})}).start();
  return {socket,sim};
}
// The Drive page's station on it, as ui/ftc/ds.js runs one, with what it would show.
async function drivePage(socket,t){const ds=new Robocol.DriverStation({send:bytes=>socket.send(bytes)}),seen={toasts:[],commands:[],disconnects:0};
  socket.onPacket(bytes=>ds.receive(bytes));ds.on('toast',t=>seen.toasts.push(t.message));ds.on('command',c=>seen.commands.push(c.name));ds.on('disconnected',()=>seen.disconnects++);
  t.after(()=>ds.stop());ds.start();const end=Date.now()+3000;while(!ds.connected()&&Date.now()<end)await delay(20);assert.ok(ds.connected(),'Drive connects');return {ds,seen};}
const until=async(test,ms=4000)=>{const end=Date.now()+ms;while(Date.now()<end){if(test())return true;await delay(20);}return false;};

test('Setup reads the robot over the link Drive has open, Drive stays connected, and the link is left as it was',async t=>{
  const {socket,sim}=driveSocket();t.after(()=>{sim.stop();socket.close();});const drive=await drivePage(socket,t);
  const before=socket.listeners.size,link=sharedLink(socket);
  const r=await readRobot('192.168.43.1',{socket:link});assert.deepEqual(r.active,{name:'competition',dirty:false});assert.equal(r.xml,CONFIG_XML);assert.ok(r.opModes.length>0);
  const all=await readConfigurations('usb',{socket:link});assert.deepEqual(all.configurations,['competition']);
  await link.close();
  assert.equal(socket.closed,false,'a task never closes Drive\'s socket');assert.equal(socket.listeners.size,before,'its listeners go with it');
  await delay(300);assert.ok(drive.ds.connected(),'Drive is still connected');assert.equal(drive.seen.disconnects,0);
  // The answers Setup asked for reach the Drive page too, which asked for none of them and does nothing with them.
  assert.ok(drive.seen.commands.includes('CMD_REQUEST_PARTICULAR_CONFIGURATION_RESP'));assert.equal(drive.ds.state.opModeState,'stopped');
  drive.ds.stop();
});

test('a configuration saved from Setup restarts the robot, and Drive connects again by itself',async t=>{
  const {socket,sim}=driveSocket();t.after(()=>{sim.stop();socket.close();});const drive=await drivePage(socket,t),link=sharedLink(socket);
  const read=await readRobot('192.168.43.1',{socket:link}),saved=await writeConfiguration('192.168.43.1',{name:'competition Torque',xml:read.xml},{socket:link});
  assert.deepEqual(saved,{name:'competition Torque',devices:10,restarted:true});assert.equal(sim.restarts,1);await link.close();
  // Drive heard the save as any station does: the robot's active configuration is the new one.
  assert.ok(await until(()=>drive.ds.state.activeConfig?.name==='competition Torque'),'Drive shows the active configuration the robot announced');
  // A restart can keep the robot quiet for longer than a station waits (the simulated one only stops answering), and Drive's link drops: it is back by itself once the robot is.
  assert.ok(await until(()=>drive.seen.toasts.includes('Restarting Robot')));socket.mute=true;assert.ok(await until(()=>drive.seen.disconnects>0,4000),'the link drops');socket.mute=false;
  assert.ok(await until(()=>drive.ds.connected(),4000),'Drive is connected again, with nothing pressed');
  assert.equal(socket.closed,false);drive.ds.stop();
});

test('the guided check runs over Drive\'s link: Drive sees the op mode run and stop, and stays connected',async t=>{
  const {socket,sim}=driveSocket({opModes:[{flavor:'TELEOP',group:'Torque',name:'Test check (Torque)',source:'ONBOTJAVA'}]});t.after(()=>{sim.stop();socket.close();});
  const drive=await drivePage(socket,t),link=sharedLink(socket),check=runCheck('192.168.43.1','Test check (Torque)',{socket:link});
  assert.ok(await until(()=>sim.opState==='running'),'INIT, then START');assert.ok(await until(()=>drive.ds.state.opModeState==='running'),'Drive shows what runs on the robot');
  check.stop();assert.equal(await check.ended,'stopped');assert.equal(sim.opState,'stopped');await link.close();
  assert.ok(await until(()=>drive.ds.state.opModeState==='stopped'));await delay(300);assert.ok(drive.ds.connected());assert.equal(drive.seen.disconnects,0);drive.ds.stop();
});

test('a shared link lets go of only its own listeners, however often it is closed',async()=>{
  const listeners=new Set(),socket={host:'usb',address:'Control Hub on USB',onPacket(fn){listeners.add(fn);return()=>listeners.delete(fn);},send(){},close(){throw Error('never closed');}};
  const mine=()=>{};socket.onPacket(mine);const link=sharedLink(socket);link.onPacket(()=>{});const off=link.onPacket(()=>{});assert.equal(listeners.size,3);
  off();assert.equal(listeners.size,2);await link.close();await link.close();assert.deepEqual([...listeners],[mine]);assert.equal(link.host,'usb');assert.equal(link.shared,true);
});

test('the Pedro handoff requires the FTC controller to acknowledge STOP', async t => {
  const opMode = 'Torque_2026-12-02_Debug';
  const {socket,sim} = driveSocket({opModes: [{flavor: 'TELEOP', group: 'Torque', name: opMode, source: 'ONBOTJAVA'}]});
  t.after(() => {sim.stop();socket.close();});
  const start = () => runDebug('127.0.0.1', {socket, opMode, connect: {host: '127.0.0.1', port: 1}});
  const early = start();
  early.stop('stopped', true);
  await assert.rejects(early.ended, /before the robot could confirm/);
  // What the robot told a station that left at once is not heard by the next one as an answer to its own STOP.
  sim.pending = [];

  const stopping = start();
  assert.ok(await until(() => sim.opState === 'running'));
  stopping.stop('stopped', true);
  assert.equal(await stopping.ended, 'stopped');
  assert.equal(sim.opState, 'stopped');

  const stuck = start();
  assert.ok(await until(() => sim.opState === 'running'));
  const handle = sim.handle.bind(sim);
  sim.handle = (command, value) => {
    if (command !== 'CMD_INIT_OP_MODE' || value !== Robocol.STOP_OP_MODE) handle(command, value);
  };
  stuck.stop('stopped', true);
  await assert.rejects(stuck.ended, /did not confirm STOP/);
  assert.equal(sim.opState, 'running');
});
