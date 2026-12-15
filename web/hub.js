// A single read-only ADB stream. No keys, shell input, local server or USB reset.
(() => {
  'use strict';
  let usb, denied = false;
  try { usb = navigator.usb; } catch { denied = true; }
  const filter = {classCode: 255, subclassCode: 66, protocolCode: 1};
  // Keep the live USB handle private. A retry without a serial may only reuse this exact handle.
  const handles = new WeakMap();
  function describe(d) {
    const details = {name: d.productName || 'Android USB device', serial: d.serialNumber || '',
      vendorId: d.vendorId, productId: d.productId};
    handles.set(details, d);
    return details;
  }
  // REV Control Hub v1.0 exposes a Rockchip ADB interface. Do not run the query on unrelated Android devices.
  const isControlHub = d => /\bControl Hub\b/i.test(d.productName ?? d.name ?? '') &&
    ((d.vendorId === 0x2207 && d.productId === 0x0011) || /\bREV Robotics\b/i.test(d.manufacturerName || ''));
  const failure = (code, message) => Object.assign(new Error(message), {code});
  const invalid = () => failure('protocol', 'Torque could not read the Android USB reply.');
  const blocked = () => failure('blocked', 'Torque could not access the Hub. Check USB permissions for this site.');
  const disconnected = () => failure('disconnected', 'The Hub disconnected. Reconnect its USB-C cable.');
  const busy = () => failure('busy', 'Chrome found the Hub but could not claim its USB interface. Close other Torque tabs, REV Hardware Client and Android Studio. A background ADB service can keep the cable busy even after those apps close.');
  const inUse = new WeakMap();

  function adbInterface(d) {
    for (const config of d.configuration ? [d.configuration] : d.configurations || []) {
      for (const iface of config?.interfaces || []) {
        for (const alt of iface?.alternates || []) {
          if (alt?.interfaceClass !== filter.classCode || alt.interfaceSubclass !== filter.subclassCode ||
              alt.interfaceProtocol !== filter.protocolCode) continue;
          const bulk = direction => alt.endpoints?.find(e => e?.type === 'bulk' && e.direction === direction &&
            Number.isInteger(e.endpointNumber) && e.endpointNumber > 0 && e.endpointNumber <= 15 && e.packetSize > 0);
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
  async function inspect(d, {input, output}, check) {
    async function write(data) {
      check();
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
      check();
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

  function matchingHub(known, expected) {
    if (!expected) return known.length === 1 ? known[0] : undefined;
    const original = handles.get(expected);
    if (known.includes(original)) return original;
    if (!expected.serial) return;
    const matches = known.filter(d => d.vendorId === expected.vendorId && d.productId === expected.productId &&
      d.serialNumber === expected.serial);
    if (matches.length === 1) return matches[0];
  }

  async function choose({reuse=false, expected}={}) {
    if (denied) throw blocked();
    if (!usb) throw failure('unsupported', 'Open Torque in Chrome over HTTPS to use USB.');
    let d = reuse && matchingHub(await granted(), expected);
    try {
      if (!d) d = await usb.requestDevice({filters: [filter]});
    } catch (e) {
      if (['NotFoundError','AbortError'].includes(e.name)) throw failure('cancelled', 'No device was selected.');
      throw blocked();
    }
    const device = describe(d);
    if (!isControlHub(d)) throw Object.assign(failure('unsupported', 'Select a REV Control Hub to read its software versions.'), {device});
    const port = availablePort(d);
    if (!port) throw Object.assign(failure('interface','The Hub has no Android USB interface available. Check the USB-C data connection and the device driver.'), {device});
    if (d.opened || inUse.has(d)) throw Object.assign(failure('active','A USB check is already running. Wait for it to finish.'), {device});
    const {config, iface, alt} = port;
    const number = iface.interfaceNumber;
    let opened = false, claimed = false, interrupted, timer, onDisconnect, stage='open';
    const timeout = failure('timeout', 'The device took too long to answer. Check the cable and try again.');
    const session = {};
    function check() {
      if (interrupted) throw interrupted;
    }
    function unlock() {
      if (inUse.get(d) === session) inUse.delete(d);
    }
    let closing;
    function close() {
      return closing ??= d.close().then(unlock, () => {
        closing = undefined;
        if (d.opened) throw failure('disconnected', 'Chrome could not release the Hub. Unplug and reconnect its USB-C cable.');
      });
    }
    async function probe() {
      inUse.set(d, session);
      try {
        await d.open();
        opened=true;
        check();
        stage='configure';
        if (!d.configuration) await d.selectConfiguration(config.configurationValue);
        check();
        stage='claim';
        // On replug a previous handle can take a moment to release. Retry only
        // the claim, never the Android command or a declined permission request.
        for(let attempt=0;;attempt++){
          try {await d.claimInterface(number);break;}
          catch(e){
            if(e.name!=='NetworkError'||attempt>=2)throw e;
            await new Promise(resolve=>setTimeout(resolve,250*(attempt+1)));
            check();
          }
        }
        claimed = true;
        check();
        stage='configure';
        if (iface.alternate?.alternateSetting !== alt.alternateSetting) await d.selectAlternateInterface(number, alt.alternateSetting);
        check();
        stage='read';
        return {...device, ...await inspect(d, port, check)};
      } finally {
        try{
          if (!closing && claimed && d.opened) await d.releaseInterface(number).catch(() => {});
          if (opened && d.opened) await close();
        }finally{unlock();}
      }
    }
    try {
      return await Promise.race([probe(), new Promise((_, reject) => {
        function stop(error) {
          interrupted = error;
          reject(error);
          // A late open or failed close is cleaned up in probe. Once close succeeds,
          // a new session can start even if the old transfer never settles.
          if (opened && d.opened) close().catch(() => {});
        }
        onDisconnect = event => { if (event.device === d) stop(disconnected()); };
        usb.addEventListener('disconnect', onDisconnect);
        timer = setTimeout(() => stop(timeout), 8000);
      })]);
    } catch (e) {
      const error = typeof e.code === 'string' ? e :
        ['SecurityError', 'NotAllowedError'].includes(e.name) ? blocked() :
        e.name==='NotFoundError' ? disconnected() :
        stage==='claim' && e.name==='NetworkError' ? busy() :
        stage==='open' ? failure(stage,'Chrome could not open this USB device. Check the computer’s USB permissions and driver.') :
        stage==='read' ? failure(stage,'The USB connection opened but the version check was interrupted. Check that the Hub has finished starting.') :
        failure(stage,'Chrome could not select the Hub’s Android USB interface. Check the data cable and USB driver.');
      throw Object.assign(error, {device});
    } finally {
      clearTimeout(timer);
      usb.removeEventListener('disconnect', onDisconnect);
    }
  }

  function availablePort(d) {
    // Chrome may discard a disconnected device's descriptors during enumeration.
    try { return isControlHub(d) && adbInterface(d); } catch { return undefined; }
  }
  async function granted() {
    if (denied) throw blocked();
    if (!usb) return [];
    try { return (await usb.getDevices()).filter(availablePort); }
    catch { throw blocked(); }
  }
  async function devices(){return (await granted()).map(describe);}
  function watch(callback) {
    const changed = e => {
      if (e.type === 'disconnect' ? isControlHub(e.device) : availablePort(e.device)) callback(e.type, describe(e.device));
    };
    for (const type of ['connect', 'disconnect']) usb?.addEventListener(type, changed);
    return () => { for (const type of ['connect', 'disconnect']) usb?.removeEventListener(type, changed); };
  }
  window.TorqueHub = Object.freeze({supported: !!usb, choose, devices, watch, isControlHub});
})();
