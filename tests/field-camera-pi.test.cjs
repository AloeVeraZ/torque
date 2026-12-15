// Runs the Pi field camera server in test-image mode (no camera, no cv2) and checks its endpoints.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// A 1x1 JPEG.
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64');

const hasPython = spawnSync('python3', ['--version']).status === 0;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

function request(port, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath,
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ res, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('Pi field camera server', { skip: hasPython ? false : 'python3 is not on PATH' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'field-camera-'));
  const img = path.join(dir, 'test.jpg');
  fs.writeFileSync(img, JPEG);
  const port = await freePort();
  const child = spawn('python3', [path.join(__dirname, '..', 'examples', 'field-camera-pi', 'server.py'),
    '--test-image', img, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });

  for (let i = 0; i < 50; i++) {
    try { await request(port, 'GET', '/status.json'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }

  await t.test('status.json', async () => {
    const { res, body } = await request(port, 'GET', '/status.json');
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['access-control-allow-origin'], '*');
    assert.equal(res.headers['cache-control'], 'no-store');
    const s = JSON.parse(body);
    assert.equal(s.app, 'torque-field-camera');
    assert.equal(s.version, 1);
    for (const k of ['camera', 'width', 'height', 'fps', 'ok', 'error']) assert.ok(k in s, k);
    assert.equal(s.ok, true);
  });

  await t.test('snapshot.jpg', async () => {
    const { res, body } = await request(port, 'GET', '/snapshot.jpg');
    assert.equal(res.headers['content-type'], 'image/jpeg');
    assert.equal(res.headers['access-control-allow-origin'], '*');
    assert.ok(body.equals(JPEG));
  });

  await t.test('stream.mjpg gives two frames then disconnects', async () => {
    await new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/stream.mjpg' }, (res) => {
        assert.match(res.headers['content-type'], /^multipart\/x-mixed-replace; boundary=frame/);
        assert.equal(res.headers['access-control-allow-origin'], '*');
        let buf = Buffer.alloc(0);
        res.on('data', (c) => {
          buf = Buffer.concat([buf, c]);
          if (buf.toString('latin1').split('--frame').length - 1 >= 2 && buf.includes(JPEG)) {
            req.destroy();
            resolve();
          }
        });
      });
      req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
      setTimeout(() => reject(new Error('no frames')), 5000).unref();
    });
    const { res } = await request(port, 'GET', '/status.json');
    assert.equal(res.statusCode, 200); // still serving after the disconnect
  });

  await t.test('setup page names Calibrate → Field camera', async () => {
    const { res, body } = await request(port, 'GET', '/');
    assert.match(res.headers['content-type'], /text\/html/);
    assert.ok(body.toString().includes('Calibrate → Field camera'));
  });

  await t.test('POST /settings', async () => {
    for (const bad of ['not json', '{"width":"big"}', '{"fps":9999}', '{"camera":-1}', '[1]']) {
      const { res } = await request(port, 'POST', '/settings', bad);
      assert.equal(res.statusCode, 400, bad);
    }
    const { res, body } = await request(port, 'POST', '/settings', JSON.stringify({ width: 640, height: 480, fps: 15, camera: 0 }));
    assert.equal(res.statusCode, 200);
    const s = JSON.parse(body);
    assert.equal(s.width, 640);
    assert.equal(s.height, 480);
  });
});
