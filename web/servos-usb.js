import {capability} from './capabilities.js';
import * as A from '../src/axon-servo.cjs';
import * as S from '../src/swyft-servo.cjs';

// Bound the last pulse-off request as well. A stalled HID write must not
// prevent the close that releases the handle for a subsequent selection.
async function sendWithTimeout(write) {
  let timer;
  try {
    await Promise.race([write(), new Promise((_, reject) => {
      timer = setTimeout(reject, 1500);
    })]);
  } finally { clearTimeout(timer); }
}

// Both services issue one request at a time. Replies can arrive before the write resolves.
// Keep a single reader across timeouts so a late reply cannot steal the next read.
function inbox(DeviceLost) {
  const pending = [];
  let wake, error, retire;
  const ended = new Promise(resolve => { retire = resolve; });
  function lost() {
    if (error) return error;
    error = new DeviceLost('The USB connection was lost. Reconnect the programmer.');
    retire();
    wake?.();
    return error;
  }
  return {
    lost, ended,
    push(bytes) {
      if (pending.length >= 64) { lost(); return; }
      pending.push(bytes);
      wake?.();
    },
    flush() { if (error) throw error; pending.length = 0; },
    async read(ms) {
      if (!pending.length && !error) await new Promise(resolve => {
        const timer = setTimeout(resolve, ms);
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = null;
      if (error) throw error;
      return pending.shift() ?? null;
    },
    async send(write) {
      if (error) throw error;
      try { await sendWithTimeout(write); return true; }
      catch { throw lost(); }
    }
  };
}

const axonIds = [A.VID_V1, A.VID_V2];
export async function chooseAxon() {
  const support = capability('hid');
  if (!support.available) throw Error(support.label + '. ' + support.message);
  const [device] = await navigator.hid.requestDevice({filters: axonIds.map(vendorId => ({vendorId, productId: A.PID}))});
  if (!device) return null;
  if (!axonIds.includes(device.vendorId) || device.productId !== A.PID) throw Error('Choose an Axon programmer.');
  if (!window.confirm('Connect this Axon programmer and power and read its servo? Close other programmer apps first. Keep the servo off the robot and clear of anything it could move.')) return null;
  return device;
}

export async function openAxon(device, canMove) {
  const info = {vid: device.vendorId, pid: device.productId, product: device.productName};
  const box = inbox(A.DeviceLost);
  let closed = false, activePulse = false;
  const input = ({reportId, data}) => {
    if (reportId !== 4 || data.byteLength < A.REPORT - 1) return;
    const frame = A.frame();
    frame.set(new Uint8Array(data.buffer, data.byteOffset, A.REPORT - 1), 1);
    box.push(frame);
  };
  const disconnected = e => {
    if (e.device === device) box.lost();
  };
  await device.open();
  device.addEventListener('inputreport', input);
  navigator.hid.addEventListener('disconnect', disconnected);

  // WebHID carries the report ID separately. Never send firmware records, or the
  // V1-only update-mode command to V2 (it would change the programmer's identity).
  const send = frame => device.sendReport(frame[0], frame.subarray(1));
  const off = () => sendWithTimeout(() => send(A.frame(0xAC))).catch(() => {});
  const link = {
    ended: box.ended, read: box.read, flush: box.flush,
    async write(frame) {
      const command = frame[1];
      if (command === 0x81 || command === 0x82 || (command === 0x90 && info.vid !== A.VID_V1)) throw box.lost();
      const moving = command === 0xAC && frame.subarray(3).some(Boolean);
      if (moving && !canMove()) { await off(); throw box.lost(); }
      if (moving) activePulse = true;
      try { await box.send(() => send(frame)); }
      catch (e) {
        // A failed handshake can happen before the service has taken ownership.
        await link.close();
        throw e;
      }
      if (command === 0xAC && !moving) activePulse = false;
      return true;
    },
    halt() { if (activePulse && device.opened) void off(); },
    async close() {
      if (closed) return;
      closed = true;
      // A rejected handshake also retires this one-shot browser grant.
      box.lost();
      navigator.hid.removeEventListener('disconnect', disconnected);
      device.removeEventListener('inputreport', input);
      if (activePulse && device.opened) await off();
      if (device.opened) await device.close().catch(() => {});
    }
  };
  return {link, find: async (vid, pid) => !closed && vid === info.vid && pid === info.pid ? [info] : [], open: async () => link};
}

const swyftId = {usbVendorId: 0x10C4, usbProductId: 0xEA60};
export async function chooseSwyft() {
  const support = capability('serial');
  if (!support.available) throw Error(support.label + '. ' + support.message);
  const port = await navigator.serial.requestPort({filters: [swyftId]});
  const info = port.getInfo();
  if (info.usbVendorId !== swyftId.usbVendorId || info.usbProductId !== swyftId.usbProductId) throw Error('Choose the SWYFT programmer.');
  if (!window.confirm('Is this the SWYFT servo programmer? Other USB adapters can appear under the same name. Continue only if you are sure. Torque will send a settings request.')) return null;
  return port;
}

export async function openSwyft(port) {
  await port.open({baudRate: S.BAUD, dataBits: 8, parity: 'none', stopBits: 2, flowControl: 'none'});
  const box = inbox(S.DeviceLost);
  let reader, writer, closed = false;
  try {
    if (!port.readable || !port.writable) throw Error('The serial port closed. Reconnect the SWYFT programmer.');
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
  } catch (e) {
    reader?.releaseLock();
    await port.close().catch(() => {});
    throw e;
  }
  async function listen() {
    try {
      while (!closed) {
        let got;
        // A framing, parity, break or overrun error ends only this stream: the port gives a new one. Unplugged, it gives none.
        try { got = await reader.read(); }
        catch (e) {
          if (closed || !/^(Framing|Parity|Break|BufferOverrun)Error$/.test(e.name) || !port.readable) break;
          reader.releaseLock(); reader = port.readable.getReader(); continue;
        }
        if (got.done) break;
        box.push(got.value);
      }
    } catch {} finally { box.lost(); }
  }
  const listening = listen();
  const link = {
    ended: box.ended, read: box.read, flush: box.flush,
    write: bytes => box.send(() => writer.write(bytes)),
    async close() {
      if (closed) return;
      closed = true;
      await reader.cancel().catch(() => {});
      await listening;
      reader.releaseLock();
      writer.releaseLock();
      await port.close().catch(() => {});
    }
  };
  const info = {port: 'USB', name: 'CP2102', vid: swyftId.usbVendorId, pid: swyftId.usbProductId};
  return {link, ports: async () => closed ? [] : [info], open: async () => link};
}
