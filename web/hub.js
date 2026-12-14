// A single read-only ADB stream. No keys, shell input, local server or USB reset.
(() => {
  'use strict';
  const usb = navigator.usb;
  const filter = {classCode: 255, subclassCode: 66, protocolCode: 1};
  const describe = d => ({name: d.productName || 'Android USB device', serial: d.serialNumber || '',
    vendorId: d.vendorId, productId: d.productId});
  // REV Control Hub v1.0 exposes a Rockchip ADB interface. Do not run the query on unrelated Android devices.
  const isControlHub = d => /\bControl Hub\b/i.test(d.name || d.productName || '') &&
    ((d.vendorId === 0x2207 && d.productId === 0x0011) || /\bREV Robotics\b/i.test(d.manufacturerName || ''));
  const failure = (code, message) => Object.assign(new Error(message), {code});
  const invalid = () => failure('protocol', 'Torque could not read the Android USB reply.');
  const blocked = () => failure('blocked', 'Check USB permissions in your browser and operating system.');
  const busy = () => failure('busy', 'Close the REV Hardware Client and other apps using ADB, then try again. Check the USB driver if this continues.');

  function adbInterface(d) {
    for (const config of d.configuration ? [d.configuration] : d.configurations) {
      for (const iface of config.interfaces) {
        for (const alt of iface.alternates) {
          if (alt.interfaceClass !== filter.classCode || alt.interfaceSubclass !== filter.subclassCode ||
              alt.interfaceProtocol !== filter.protocolCode) continue;
          const bulk = direction => alt.endpoints.find(e => e.type === 'bulk' && e.direction === direction);
          const input = bulk('in'), output = bulk('out');
          if (input && output) return {config, iface, alt, input, output};
        }
      }
    }
  }

  // ADB 1.0 uses separate bulk transfers for the header and body, with an additive checksum.
  const encoder = new TextEncoder();
  const checksum = data => data.reduce((sum, byte) => sum + byte, 0);
  const query = 'shell:getprop ro.product.model; getprop ro.product.name; getprop ro.controlhub.os.version; ' +
    'getprop ro.build.version.release; dumpsys package com.qualcomm.ftcrobotcontroller | grep versionName';
  async function inspect(d, {input, output}) {
    async function write(data) {
      const r = await d.transferOut(output.endpointNumber, data);
      if (r.status !== 'ok' || r.bytesWritten !== data.length) throw invalid();
    }
    async function send(command, a, b, text) {
      const body = encoder.encode(text ? text + '\0' : '');
      const header = new Uint8Array(24);
      header.set(encoder.encode(command));
      const view = new DataView(header.buffer);
      [a, b, body.length, checksum(body), ~view.getUint32(0, true)].forEach((n, i) => view.setUint32(4*i+4, n, true));
      await write(header);
      if (body.length) {
        await write(body);
        if (body.length % output.packetSize === 0) await write(new Uint8Array());
      }
    }
    async function read(size) {
      const {status, data} = await d.transferIn(input.endpointNumber, size);
      if (status !== 'ok' || data?.byteLength !== size) throw invalid();
      return data;
    }
    async function receive() {
      const header = await read(24);
      const word = i => header.getUint32(i*4, true);
      if ((word(0) ^ word(5)) !== -1 || word(3) > 4096) throw invalid();
      const body = word(3) ? await read(word(3)) : new DataView(new ArrayBuffer(0));
      if (checksum(new Uint8Array(body.buffer, body.byteOffset, body.byteLength)) !== word(4)) throw invalid();
      return {command: String.fromCharCode(...[0,1,2,3].map(i => header.getUint8(i))), a: word(1), b: word(2), body};
    }

    await send('CNXN', 0x01000000, 4096, 'host::');
    const hello = await receive();
    if (hello.command === 'AUTH') throw failure('auth', 'This device requires ADB authorization. Torque did not send a key.');
    const decoder = new TextDecoder();
    if (hello.command !== 'CNXN' || !decoder.decode(hello.body).startsWith('device:')) throw invalid();
    await send('OPEN', 1, 0, query);
    const opened = await receive();
    if (opened.command !== 'OKAY' || opened.b !== 1 || !opened.a) throw invalid();
    let result = '';
    for (;;) {
      const {command, a, b, body} = await receive();
      if (a !== opened.a || b !== 1) throw invalid();
      if (command === 'CLSE') {
        await send('CLSE', 1, a);
        break;
      }
      if (command !== 'WRTE' || result.length + body.byteLength > 8192) throw invalid();
      result += decoder.decode(body, {stream: true});
      await send('OKAY', 1, a);
    }
    const [model, product, os, android, ...pkg] = (result + decoder.decode()).replace(/\r/g, '').split('\n').map(s => s.trim());
    if (!model || android === undefined) throw invalid();
    const rc = /^versionName=(\S+)/m.exec(pkg.join('\n'))?.[1] || '';
    return {model, product, os, android, rc};
  }

  async function choose() {
    if (!usb) throw failure('unsupported', 'Open Torque in Chrome over HTTPS to use USB.');
    let d;
    try {
      d = await usb.requestDevice({filters: [filter]});
    } catch (e) {
      if (e.name === 'NotFoundError') throw failure('cancelled', 'No device was selected.');
      throw blocked();
    }
    const device = describe(d);
    if (!isControlHub(d)) throw Object.assign(failure('unsupported', 'Select a REV Control Hub to read its software versions.'), {device});
    const port = adbInterface(d);
    if (!port) throw Object.assign(invalid(), {device});
    if (d.opened) throw Object.assign(busy(), {device});
    const {config, iface, alt} = port;
    const number = iface.interfaceNumber;
    let claimed = false, timedOut = false, timer;
    const timeout = failure('timeout', 'The device took too long to answer. Check the cable and try again.');
    async function probe() {
      try {
        await d.open();
        if (timedOut) throw timeout;
        if (!d.configuration) await d.selectConfiguration(config.configurationValue);
        if (timedOut) throw timeout;
        await d.claimInterface(number);
        claimed = true;
        if (timedOut) throw timeout;
        if (iface.alternate.alternateSetting !== alt.alternateSetting) await d.selectAlternateInterface(number, alt.alternateSetting);
        if (timedOut) throw timeout;
        return {...device, ...await inspect(d, port)};
      } finally {
        if (claimed) await d.releaseInterface(number).catch(() => {});
        if (d.opened) await d.close().catch(() => {});
      }
    }
    try {
      return await Promise.race([probe(), new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          // Closing cancels a pending bulk read. A late open/claim is cleaned up in probe.
          if (d.opened) d.close().catch(() => {});
          reject(timeout);
        }, 8000);
      })]);
    } catch (e) {
      const error = typeof e.code === 'string' ? e :
        ['SecurityError', 'NotAllowedError'].includes(e.name) ? blocked() :
        claimed || e.name === 'NotFoundError' ? failure('disconnected', 'Check the USB cable and reconnect the device.') : busy();
      throw Object.assign(error, {device});
    } finally {
      clearTimeout(timer);
    }
  }

  async function devices() {
    if (!usb) return [];
    try { return (await usb.getDevices()).filter(d => isControlHub(d) && adbInterface(d)).map(describe); }
    catch { throw blocked(); }
  }
  function watch(callback) {
    const changed = e => { if (isControlHub(e.device) && adbInterface(e.device)) callback(e.type, describe(e.device)); };
    for (const type of ['connect', 'disconnect']) usb?.addEventListener(type, changed);
    return () => { for (const type of ['connect', 'disconnect']) usb?.removeEventListener(type, changed); };
  }
  window.TorqueHub = Object.freeze({supported: !!usb, choose, devices, watch, isControlHub});
})();
