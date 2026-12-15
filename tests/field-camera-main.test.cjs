// Calibrate → Field camera, the main process's part (src/field-camera.cjs): the Pi's address, the MJPEG splitter, the Pi's
// status, stream and settings against the real server in test-image mode, the Pi files and the tag print files.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const FC = require('../src/field-camera.cjs');

const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64');
// A small fake JPEG with the markers in place and bytes that look like markers inside it.
const fake = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 0x41), Buffer.from([0xff, 0x00, 0xff, 0xd8, 0x10]), Buffer.from([0xff, 0xd9])]);
const part = (jpeg, length = true) => Buffer.concat([Buffer.from(`--frame\r\nContent-Type: image/jpeg\r\n${length ? `Content-Length: ${jpeg.length}\r\n` : ''}\r\n`), jpeg, Buffer.from('\r\n')]);

test('parseAddress takes a hostname or IPv4 with an optional port, http only, no path', () => {
  assert.deepEqual(FC.parseAddress('raspberrypi.local'), { host: 'raspberrypi.local', port: 8090, text: 'raspberrypi.local' });
  assert.deepEqual(FC.parseAddress(' 192.168.1.20:8091 '), { host: '192.168.1.20', port: 8091, text: '192.168.1.20:8091' });
  assert.deepEqual(FC.parseAddress('http://Pi-Cam:8090/'), { host: 'pi-cam', port: 8090, text: 'pi-cam' });
  for (const bad of ['', 'https://pi.local', 'ftp://pi', 'pi.local/stream.mjpg', 'pi.local?x=1', 'user@pi.local', '256.1.1.1', '1.2.3', '01.2.3.4',
    'pi.local:0', 'pi.local:70000', 'pi_cam', '-pi', 'a'.repeat(64) + '.local', 'pi local', '[::1]', 'pi.local:80:80', 'javascript:alert(1)'])
    assert.throws(() => FC.parseAddress(bad), undefined, bad);
});

test('MjpegSplitter cuts parts by Content-Length or by the JPEG end marker, in any chunking', () => {
  const frames = [fake(10), fake(300), fake(5), JPEG];
  const stream = Buffer.concat([part(frames[0]), part(frames[1], false), part(frames[2]), part(frames[3])]);
  for (const size of [1, 3, 7, 64, stream.length]) {
    const got = [];
    const s = new FC.MjpegSplitter((j) => got.push(j));
    for (let i = 0; i < stream.length; i += size) s.push(stream.subarray(i, i + size));
    assert.equal(got.length, frames.length, `chunk ${size}`);
    got.forEach((g, i) => assert.ok(g.equals(frames[i]), `frame ${i} chunk ${size}`));
  }
  // Rubbish before a frame is skipped, and a stream that never ends a frame does not grow without bound.
  const got = [];
  const s = new FC.MjpegSplitter((j) => got.push(j), { limit: 1000 });
  s.push(Buffer.from('garbage\r\n'));
  s.push(part(fake(20)));
  assert.equal(got.length, 1);
  s.push(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(2000, 1)]));
  assert.ok(s.buf.length <= 1000);
  s.push(part(fake(8)));
  assert.equal(got.length, 2);
});

test('PiStream hands over only the newest frame, and the next only after an ack', () => {
  const sent = [];
  const p = new FC.PiStream((f) => sent.push(f));
  p.latest = { seq: 1, bytes: Buffer.from([1]) }; p.pump();
  assert.equal(sent.length, 1);
  p.latest = { seq: 2, bytes: Buffer.from([2]) }; p.pump();
  p.latest = { seq: 3, bytes: Buffer.from([3]) }; p.pump();
  assert.equal(sent.length, 1, 'waits for the ack');
  p.ack();
  assert.deepEqual(sent.map((f) => f.seq), [1, 3], 'frame 2 was dropped');
  p.ack();
  assert.equal(sent.length, 2);
});

test('make-files: checks the request, asks for a folder and writes every file into a folder of its own', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-print-'));
  try {
    const tags = [{ id: 1, role: 'corner' }, { id: 2, role: 'corner' }, { id: 0, role: 'robot' }];
    let asked = 0;
    const r = await FC.makeFiles({ kind: 'two-colour', sizeMm: 64, tags }, { chooseFolder: async () => { asked++; return dir; } });
    assert.equal(asked, 1);
    assert.equal(r.folder, path.join(dir, 'Torque field camera tags (64 mm, two colours)'));
    assert.deepEqual(fs.readdirSync(r.folder).sort(), ['Torque field camera tags.3mf', 'Torque tag 0 robot.step', 'Torque tag 1 corner.step', 'Torque tag 2 corner.step']);
    assert.deepEqual([...r.files].sort(), fs.readdirSync(r.folder).sort());
    assert.match(fs.readFileSync(path.join(r.folder, 'Torque tag 1 corner.step'), 'utf8'), /^ISO-10303-21;/);
    assert.equal(fs.readFileSync(path.join(r.folder, 'Torque field camera tags.3mf')).readUInt32LE(0), 0x04034b50, 'a zip');
    const one = await FC.makeFiles({ kind: 'one-colour', sizeMm: 40, tags }, { chooseFolder: async () => dir });
    assert.deepEqual(fs.readdirSync(one.folder).sort(), ['README.txt', 'Torque field camera tags.3mf', 'Torque tag 0 robot.step', 'Torque tag 0.png', 'Torque tag 1 corner.step', 'Torque tag 1.png', 'Torque tag 2 corner.step', 'Torque tag 2.png']);
    assert.equal(one.folder, path.join(dir, 'Torque field camera tags (40 mm, one colour)'));
    // Cancelled: nothing written.
    assert.equal(await FC.makeFiles({ kind: 'two-colour', sizeMm: 64, tags }, { chooseFolder: async () => null }), null);
    // Bad requests are refused before the folder picker shows.
    const bad = [null, 'two-colour', {}, { kind: 'four', tags }, { kind: 'two-colour', sizeMm: 29.9, tags }, { kind: 'two-colour', sizeMm: 200.1, tags }, { kind: 'two-colour', sizeMm: '64', tags },
      { kind: 'two-colour', tags: [] }, { kind: 'two-colour', tags: 'all' }, { kind: 'two-colour', tags: [{ id: -1, role: 'corner' }] }, { kind: 'two-colour', tags: [{ id: 587, role: 'corner' }] },
      { kind: 'two-colour', tags: [{ id: 1.5, role: 'corner' }] }, { kind: 'two-colour', tags: [{ id: '1', role: 'corner' }] }, { kind: 'two-colour', tags: [{ id: 1, role: 'floor' }] }, { kind: 'two-colour', tags: [null] },
      { kind: 'two-colour', tags: Array.from({ length: 9 }, (_, i) => ({ id: i, role: 'corner' })) }];
    for (const b of bad) await assert.rejects(FC.makeFiles(b, { chooseFolder: async () => { throw Error('the picker must not show'); } }), (e) => !/picker/.test(e.message), JSON.stringify(b));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('savePiFiles copies the Pi server into the folder picked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-pi-files-'));
  try {
    const dest = FC.savePiFiles(dir);
    for (const f of ['README.md', 'server.py', 'install.sh']) assert.ok(fs.existsSync(path.join(dest, f)), f);
    if (process.platform !== 'win32') assert.ok(fs.statSync(path.join(dest, 'install.sh')).mode & 0o100, 'install.sh stays runnable');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const hasPython = spawnSync('python3', ['--version']).status === 0;
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); s.on('error', reject); });

test('status and stream against the Pi server in test-image mode', { skip: hasPython ? false : 'python3 is not on PATH' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-pi-'));
  const img = path.join(dir, 'test.jpg');
  fs.writeFileSync(img, JPEG);
  const port = await freePort();
  const child = spawn('python3', [path.join(__dirname, '..', 'examples', 'field-camera-pi', 'server.py'), '--test-image', img, '--port', String(port)], { stdio: 'ignore' });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
  let s = null;
  for (let i = 0; i < 50 && !s; i++) { try { s = await FC.status(`127.0.0.1:${port}`); } catch { await new Promise((r) => setTimeout(r, 100)); } }
  assert.ok(s, 'the server answered');
  assert.equal(s.address, `127.0.0.1:${port}`);
  assert.equal(s.ok, true);

  const frames = [];
  const stream = new FC.PiStream((f) => frames.push(f));
  await stream.start(`127.0.0.1:${port}`);
  const until = Date.now() + 5000;
  while (frames.length < 3 && Date.now() < until) { await new Promise((r) => setTimeout(r, 50)); if (frames.length) stream.ack(); }
  stream.stop();
  assert.ok(frames.length >= 3, 'frames arrive one per ack');
  assert.ok(Buffer.from(frames[0].bytes).equals(JPEG));
  assert.ok(frames.every((f, i) => !i || f.seq > frames[i - 1].seq));

  // Something else on a port: not a field camera.
  const other = require('node:http').createServer((_q, r) => { r.setHeader('content-type', 'application/json'); r.end('{"app":"other"}'); });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  await assert.rejects(FC.status(`127.0.0.1:${other.address().port}`), /not a Torque field camera/);
  other.close();
  await assert.rejects(FC.status(`127.0.0.1:${await freePort()}`), /nothing answers/);

  // pi-settings: the new picture size and frame rate, and the Pi's status after it.
  const set = await FC.piSettings({ address: `127.0.0.1:${port}`, width: 640, height: 480, fps: 15 });
  assert.equal(set.address, `127.0.0.1:${port}`);
  assert.equal(set.width, 640); assert.equal(set.height, 480); assert.equal(set.ok, true);
  const after = await FC.status(`127.0.0.1:${port}`);
  assert.equal(after.width, 640); assert.equal(after.height, 480);
  for (const bad of [{ width: 100, height: 480, fps: 15 }, { width: 640, height: 4000, fps: 15 }, { width: 640, height: 480, fps: 0 }, { width: 640.5, height: 480, fps: 15 }, { width: '640', height: 480, fps: 15 }])
    await assert.rejects(FC.piSettings({ address: `127.0.0.1:${port}`, ...bad }), /whole number/);
  await assert.rejects(FC.piSettings({ address: 'https://pi.local', width: 640, height: 480, fps: 15 }), /plain address/);
  await assert.rejects(FC.piSettings({ address: `127.0.0.1:${await freePort()}`, width: 640, height: 480, fps: 15 }), /nothing answers/);
  // The Pi's own refusal comes through in its words.
  const refuse = require('node:http').createServer((_q, r) => { r.statusCode = 400; r.setHeader('content-type', 'application/json'); r.end('{"error":"width must be a whole number from 160 to 4096."}'); });
  await new Promise((r) => refuse.listen(0, '127.0.0.1', r));
  await assert.rejects(FC.piSettings({ address: `127.0.0.1:${refuse.address().port}`, width: 640, height: 480, fps: 15 }), /did not take those settings: width must be/);
  refuse.close();
  // A Pi that takes 3 s to reopen its camera, reached right after a status check (which leaves a kept-alive socket).
  const slow = require('node:http').createServer((q, r) => {
    const reply = () => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ app: 'torque-field-camera', version: 1, camera: '0', width: 800, height: 600, fps: 10, ok: true, error: '' })); };
    if (q.url === '/settings') setTimeout(reply, 3000); else reply();
  });
  slow.keepAliveTimeout = 10000;
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  const at = `127.0.0.1:${slow.address().port}`;
  await FC.status(at);
  const slowSet = await FC.piSettings({ address: at, width: 800, height: 600, fps: 10 });
  assert.equal(slowSet.width, 800);
  slow.closeAllConnections(); slow.close();
});
