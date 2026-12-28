import {permissionDialog} from './device-permissions.js';
import {capability} from './capabilities.js';
import {AxonService} from '../src/axon-programmer.cjs';
import {SwyftService} from '../src/swyft-programmer.cjs';
import {chooseAxon, openAxon, chooseSwyft, openSwyft} from './servos-usb.js';

async function settingsFile(service, action, changes) {
  const ext = service.servo.family === 'v1' ? '.svo' : '.svp';
  if (action === 'save-settings') {
    const bytes = service.packSettings(changes);
    const name=(service.state().servo.name||'servo')+ext;
    if(window.TorqueWorkspace||window.TorqueTemporary)return {name:await window.TorqueFiles.saveAttachment(name,bytes)};
    const a = document.createElement('a');
    a.download = name;
    a.href = URL.createObjectURL(new Blob([bytes]));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    return {name: a.download};
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ext;
  const file = await new Promise(resolve => {
    input.onchange = () => resolve(input.files[0]);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (!file) return null;
  if (file.size > 95 || !file.name.toLowerCase().endsWith(ext)) throw Error('Choose a servo settings file ending in ' + ext + '.');
  return service.loadSettings(Buffer.from(await file.arrayBuffer()), file.name);
}

// Each connection owns its own service. Closing the page or changing programmers
// invalidates outstanding device pickers. Never reopen a port on an old grant.
function programmer(isAxon) {
  const Service = isAxon ? AxonService : SwyftService;
  const choose = isAxon ? chooseAxon : chooseSwyft;
  const open = isAxon ? openAxon : openSwyft;
  const name = isAxon ? 'Axon' : 'SWYFT';
  const idle = new Service({transport: {supported: capability(isAxon ? 'hid' : 'serial').available}});
  const listeners = new Set();
  const view = s => structuredClone(isAxon ? {...s, which: 'all'} : s);
  const publish = state => { for (const listener of listeners) listener(view(state)); };
  let service = idle, generation = 0, connecting = false, motionApproved = false;
  let closing = Promise.resolve();
  function halt() {
    motionApproved = false;
    if (!isAxon || service === idle) return;
    service.testStop();
    service.drive(null);
    service.transport.link.halt();
  }
  function disconnect(lost = false) {
    generation++;
    const old = service;
    // Read before halt() and before the old service clears them: lost while it moved the servo, or before it ever answered.
    const moving = lost && motionApproved && ['test','drive','identify'].includes(old.busy?.kind);
    // Identify moves the servo too: halt() ended its permission, so the loss is Torque's own stop.
    const stopped = lost && !motionApproved && old.busy?.kind === 'identify';
    const silent = lost && isAxon && old !== idle && !old.programmer.ready;
    halt();
    service = idle;
    // Request another device from the click handler, but finish releasing this
    // handle before opening the next one (which may be the very same device).
    if (old !== idle) closing = old.dispose().finally(() => old.transport.link.close());
    idle.programmer.handshakeFailed = silent;
    idle.programmer.error = !lost || silent ? null : stopped ? 'Torque stopped Identify because its tab was hidden. Press Connect programmer, then Identify again.' : moving ?
      'The programmer disconnected while the servo moved. The servo may have pulled more current than the USB port gives. Press Connect programmer, then try a smaller move or a powered USB hub.' :
      'The USB connection ended. Check the cable and press Connect programmer to try again.';
    publish(idle.state());
    return closing;
  }
  async function connect() {
    if (connecting || service.busy) throw Error('Wait for the programmer to finish first.');
    connecting = true;
    const current = generation;
    let selecting = true;
    try {
      const device = await choose();
      selecting = false;
      if (!device || current !== generation || document.hidden) return false;
      await disconnect();
      const token = current + 1;
      if (token !== generation || document.hidden) return false;
      const canMove = () => token === generation && motionApproved && !document.hidden &&
        (service.busy?.kind === 'identify' || service.busy?.kind === 'test' && !service.testStopAsked ||
          service.busy?.kind === 'drive' && service.driveTarget != null);
      const transport = await open(device, canMove);
      if (token !== generation || document.hidden) { await transport.link.close(); return false; }
      service = new Service({transport, onState: s => { if (token === generation) publish(s); }});
      transport.link.ended.then(() => {
        if (token === generation) void disconnect(true);
      });
      publish(service.start());
      return true;
    } catch (e) {
      if (['NotFoundError','AbortError'].includes(e.name)) {
        if (selecting) return false;
        throw Error('The programmer disconnected before it opened. Check the cable and press Connect programmer again.');
      }
      if (e.name === 'SecurityError' || e.name === 'NotAllowedError')
        throw Error(isAxon ? 'Allow USB access for HID devices in Torque’s site settings and try again.' :
          'Allow serial port access in Torque’s site settings and try again.', {cause:e});
      if (['NetworkError','InvalidStateError','NotReadableError'].includes(e.name)) {
        const platform = navigator.userAgentData?.platform || navigator.platform || '';
        const hint = /Linux/i.test(platform) ? (isAxon ? 'Check Linux permissions for the HID device.' : 'Check Linux permissions for the serial port.') :
          /Win/i.test(platform) && !isAxon ? 'Check the CP210x driver in Device Manager.' :
          /Mac/i.test(platform) ? 'Allow the USB accessory if macOS asks.' : 'Check USB permissions.';
        throw Error('Close other apps and tabs using this programmer. ' + hint);
      }
      throw e;
    } finally { connecting = false; }
  }
  function confirm(message) {
    if (document.hidden || connecting || service === idle || !service.prog) throw Error('Connect the programmer first.');
    if (service.busy) throw Error('Wait for the programmer to finish first.');
    // The programmer pages show an AbortError as a choice, not as a problem.
    if (!window.confirm(message)) throw Object.assign(Error('Cancelled. No changes were sent.'), {name:'AbortError'});
  }
  async function transfer(operation){
    try{return await operation();}
    catch(error){
      if(document.createElement)permissionDialog(isAxon?'hid':'serial',null,
        error.message+' Check your connection and read the settings again before making changes. Torque won’t repeat the transfer.');
      throw error;
    }
  }
  async function call(action, data = {}) {
    if (action === 'start') return isAxon ? [view(service.state())] : view(service.state());
    if (action === 'connect') return connect();
    if (action === 'stop' || action === 'disconnect') return disconnect();
    if (action === 'state') return view(service.state());
    if (action === 'trace') return service.traceLines.slice();
    if (action === 'read') return structuredClone(await transfer(()=>service.read()));
    if (action === 'write') {
      confirm('Write these settings to the connected ' + name + ' servo? Keep it plugged in until Torque verifies the changes.');
      return transfer(()=>service.write(structuredClone(data.changes)));
    }
    if (!isAxon) throw Error('Unknown SWYFT action.');
    if (action === 'preview') return structuredClone(service.preview(data.code, data.mode));
    if (action === 'open-settings' || action === 'save-settings') return settingsFile(service, action, data.changes);
    if (action === 'defaults') {
      confirm('Restore the connected Axon servo to factory settings? This replaces its current settings.');
      return transfer(()=>service.defaults());
    }
    if (action === 'test-stop') { halt(); return {ok:true}; }
    if (action === 'drive' && data.speed == null) {
      if (service.busy?.kind === 'drive') halt();
      return {ok:true};
    }
    if (action === 'drive' && motionApproved && service.busy?.kind === 'drive' && service.driveTarget != null && !document.hidden) return service.drive(data.speed);
    if (['test','drive','identify'].includes(action)) {
      confirm('Move the connected servo now? Remove any load and keep hands clear. Be ready to unplug the programmer if the browser stops responding.');
      motionApproved = true;
      if (action === 'drive') return service.drive(data.speed);
      if (action === 'test') return service.test(data.steps);
      return service.identify();
    }
    throw Error('Axon firmware changes and recovery are unavailable in the browser.');
  }
  window.addEventListener('pagehide', () => { void disconnect(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) halt(); });
  return {call, connected:()=>service!==idle, listen(fn) { listeners.add(fn); return () => listeners.delete(fn); }};
}

const axon = programmer(true), swyft = programmer(false);
window.TorqueServos = Object.freeze({connected:kind=>(kind==='axon'?axon:swyft).connected(), axon: axon.call, swyft: swyft.call, onAxon: axon.listen, onSwyft: swyft.listen});
