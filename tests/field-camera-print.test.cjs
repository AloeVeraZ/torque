// Calibrate → Field camera, the files to print the tags from (ui/field-camera-print.js): the STEP files read back by the
// app's own STEP reader (occt-import-js), the Bambu Studio .3mf unzipped and checked mesh by mesh, and the paper PNGs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const Print = require('../ui/field-camera-print.js');
const Tags = require('../ui/field-camera-tags.js');
const CODES = require('../ui/field-camera-36h11.js');

const TAGS = [{ id: 1, role: 'corner' }, { id: 2, role: 'corner' }, { id: 3, role: 'corner' }, { id: 4, role: 'corner' }, { id: 0, role: 'robot' }];
const whiteCells = (id) => Tags.cells(id, CODES).reduce((n, v) => n + v, 0);

// ---- STEP, through occt-import-js as the app loads it (sim-runtime/occt)
const occtDir = path.join(__dirname, '..', 'sim-runtime', 'occt');
const hasOcct = fs.existsSync(path.join(occtDir, 'occt-import-js.js')) && fs.existsSync(path.join(occtDir, 'occt-import-js.wasm'));
let occt = null;
const readStep = async (text) => {
  occt ||= await require(path.join(occtDir, 'occt-import-js.js'))();
  const r = occt.ReadStepFile(new Uint8Array(Buffer.from(text, 'utf8')), { linearUnit: 'millimeter' });
  assert.ok(r.success, 'the STEP file reads');
  return r.meshes;
};
const box = (meshes) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) { const p = m.attributes.position.array; for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[i + a]); hi[a] = Math.max(hi[a], p[i + a]); } }
  return [...lo, ...hi].map((v) => Math.round(v * 1000) / 1000);
};
// The area of a mesh's triangles facing up at height z.
const topArea = (m, z) => {
  const p = m.attributes.position.array, idx = m.index.array; let area = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map((i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    if (![a, b, c].every((v) => Math.abs(v[2] - z) < 1e-4)) continue;
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (cross > 0) area += cross / 2;
  }
  return area;
};
const meshVolume = (m) => {
  const p = m.attributes.position.array, idx = m.index.array; let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map((i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
};
const isWhite = (m) => m.color && m.color.every((v) => v > 0.99);
const isBlack = (m) => m.color && m.color.every((v) => v < 0.01);

test('two-colour STEP: separate white and black solids, in mm, flush on top, the white the size of the white cells', { skip: hasOcct ? false : 'sim-runtime/occt is not built' }, async () => {
  for (const s of [64, 30, 120]) {
    const cell = s / 10;
    for (const role of ['corner', 'robot']) {
      const id = role === 'robot' ? 0 : 7, text = Print.step(id, role, { kind: 'two-colour', sizeMm: s });
      assert.match(text, /AUTOMOTIVE_DESIGN/);
      assert.match(text, /SI_UNIT\(\.MILLI\.,\.METRE\.\)/);
      const meshes = await readStep(text), g = Tags.cells(id, CODES);
      const expected = Print._internal.pieceSolids(id, role, 'two-colour', s, CODES).length;
      assert.equal(meshes.length, expected, `${role} ${s}: one mesh per solid`);
      // Merged: far fewer solids than cells.
      assert.ok(expected < 60, `${role} ${s}: ${expected} solids`);
      const T = role === 'robot' ? 3 : 6;
      if (role === 'corner') assert.deepEqual(box(meshes), [-s, -88, 0, 88, s, 6], `${role} ${s} bounding box`);
      else assert.deepEqual(box(meshes), [-s / 2, -s / 2, 0, s / 2, s / 2, 3], `${role} ${s} bounding box`);
      const white = meshes.filter(isWhite), black = meshes.filter(isBlack);
      assert.equal(white.length + black.length, meshes.length, 'every solid is coloured white or black');
      assert.ok(white.length > 0 && black.length > 0);
      // The white solids are only the top 1.2 mm and their top faces are exactly the white cells.
      for (const m of white) { const b = box([m]); assert.ok(Math.abs(b[2] - (T - 1.2)) < 1e-6 && Math.abs(b[5] - T) < 1e-6, 'white is the top layer'); }
      const whiteTop = white.reduce((a, m) => a + topArea(m, T), 0), want = whiteCells(id) * cell * cell;
      assert.ok(Math.abs(whiteTop - want) / want < 0.01, `${role} ${s}: white top ${whiteTop.toFixed(1)} mm² vs ${want.toFixed(1)}`);
      // Flush: everything's top is at T; the whole top (white and black) covers the footprint less the holes.
      const allTop = meshes.reduce((a, m) => a + topArea(m, T), 0);
      const holes = role === 'corner' ? 4 * 48 / 2 * 2.25 * 2.25 * Math.sin(2 * Math.PI / 48) : 0;
      const foot = role === 'corner' ? s * s + 2 * 88 * 25 - holes : s * s;
      assert.ok(Math.abs(allTop - foot) / foot < 0.005, `${role} ${s}: top ${allTop.toFixed(1)} vs ${foot.toFixed(1)}`);
      // The black cells' top matches the tag's black cells.
      const tagBlackTop = black.reduce((a, m) => a + topArea(m, T), 0) - (foot - s * s);
      assert.ok(Math.abs(tagBlackTop - (100 - whiteCells(id)) * cell * cell) < 1, `${role} ${s}: black cells`);
      // No overlaps: the solids' volumes add up to the piece's.
      const vol = meshes.reduce((a, m) => a + meshVolume(m), 0), full = foot * T;
      assert.ok(Math.abs(vol - full) / full < 0.001, `${role} ${s}: volume ${vol.toFixed(1)} vs ${full.toFixed(1)}`);
      // The cells sit where cells(id) puts them: sample each cell's centre on the white solids' top faces.
      const x0 = role === 'robot' ? -s / 2 : -s, y0 = role === 'robot' ? -s / 2 : 0;
      for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
        const x = x0 + (c + 0.5) * cell, y = y0 + s - (r + 0.5) * cell;
        const inWhite = white.some((m) => { const b = box([m]); return x > b[0] && x < b[3] && y > b[1] && y < b[4]; });
        assert.equal(inWhite, !!g[r * 10 + c], `${role} ${s}: cell ${r},${c}`);
      }
    }
  }
});

test('one-colour STEP: each piece one flat-topped solid', { skip: hasOcct ? false : 'sim-runtime/occt is not built' }, async () => {
  const corner = await readStep(Print.step(5, 'corner', { kind: 'one-colour', sizeMm: 64 }));
  assert.equal(corner.length, 1);
  assert.deepEqual(box(corner), [-64, -88, 0, 88, 64, 6]);
  const holes = 4 * 48 / 2 * 2.25 * 2.25 * Math.sin(2 * Math.PI / 48);
  assert.ok(Math.abs(topArea(corner[0], 6) - (64 * 64 + 2 * 88 * 25 - holes)) < 0.5, 'one flat top over the footprint, less the holes');
  assert.ok(Math.abs(meshVolume(corner[0]) - (64 * 64 + 2 * 88 * 25 - holes) * 6) < 1, 'a closed solid');
  const robot = await readStep(Print.step(0, 'robot', { kind: 'one-colour', sizeMm: 50 }));
  assert.equal(robot.length, 1);
  assert.deepEqual(box(robot), [-25, -25, 0, 25, 25, 3]);
});

// ---- 3MF
function unzip(buf) {
  const files = new Map();
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'zip end record');
  const count = buf.readUInt16LE(end + 10); let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(at), 0x02014b50);
    const method = buf.readUInt16LE(at + 10), crc = buf.readUInt32LE(at + 16), csize = buf.readUInt32LE(at + 20), size = buf.readUInt32LE(at + 24);
    const nlen = buf.readUInt16LE(at + 28), xlen = buf.readUInt16LE(at + 30), clen = buf.readUInt16LE(at + 32), off = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nlen);
    const lnlen = buf.readUInt16LE(off + 26), lxlen = buf.readUInt16LE(off + 28), raw = buf.subarray(off + 30 + lnlen + lxlen, off + 30 + lnlen + lxlen + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    assert.equal(data.length, size, name);
    assert.equal(Print.crc32(data), crc, `${name} CRC`);
    files.set(name, data.toString('utf8'));
    at += 46 + nlen + xlen + clen;
  }
  return files;
}
// Well-formed: every tag closes in order, attributes are quoted, one root, nothing outside it.
function wellFormed(xml, name) {
  const body = xml.replace(/^<\?xml[^?]*\?>\s*/, '');
  const stack = []; let roots = 0, last = 0;
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|<!--[\s\S]*?-->/g; let m;
  while ((m = re.exec(body))) {
    const between = body.slice(last, m.index); last = re.lastIndex;
    assert.ok(!/[<>]/.test(between), `${name}: stray markup near ${between.slice(0, 40)}`);
    assert.ok(stack.length || !between.trim(), `${name}: text outside the root`);
    if (!m[2]) continue;
    if (m[1]) { assert.equal(stack.pop(), m[2], `${name}: </${m[2]}> closes the wrong tag`); }
    else if (!m[4]) { if (!stack.length) roots++; stack.push(m[2]); }
    else if (!stack.length) roots++;
  }
  assert.ok(!body.slice(last).trim(), `${name}: text after the root`);
  assert.equal(stack.length, 0, `${name}: unclosed ${stack.join(',')}`);
  assert.equal(roots, 1, `${name}: one root element`);
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;)/.test(body), `${name}: bare &`);
}
const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
function parseModel(xml) {
  const objects = new Map();
  for (const m of xml.matchAll(/<object ([^>]*)>([\s\S]*?)<\/object>/g)) {
    const a = attrs(m[1]), body = m[2];
    const vertices = [...body.matchAll(/<vertex ([^>]*)\/>/g)].map((v) => { const q = attrs(v[1]); return [Number(q.x), Number(q.y), Number(q.z)]; });
    const triangles = [...body.matchAll(/<triangle ([^>]*)\/>/g)].map((t) => { const q = attrs(t[1]); return [Number(q.v1), Number(q.v2), Number(q.v3)]; });
    const components = [...body.matchAll(/<component ([^>]*)\/>/g)].map((c) => attrs(c[1]));
    objects.set(a.id, { ...a, vertices, triangles, components });
  }
  const items = [...xml.matchAll(/<item ([^>]*)\/>/g)].map((m) => attrs(m[1]));
  const bases = [...xml.matchAll(/<base ([^>]*)\/>/g)].map((m) => attrs(m[1]));
  return { objects, items, bases, unit: /<model [^>]*unit="([^"]+)"/.exec(xml)?.[1] };
}
function parseSettings(xml) {
  const objects = new Map(), plates = [];
  for (const m of xml.matchAll(/<object id="(\d+)">([\s\S]*?)<\/object>/g)) {
    const parts = [...m[2].matchAll(/<part ([^>]*)>([\s\S]*?)<\/part>/g)].map((p) => ({ ...attrs(p[1]), meta: Object.fromEntries([...p[2].matchAll(/<metadata key="([^"]+)" value="([^"]*)"\/>/g)].map((x) => [x[1], x[2]])) }));
    objects.set(m[1], parts);
  }
  for (const m of xml.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
    plates.push({ id: Number(/key="plater_id" value="(\d+)"/.exec(m[1])[1]), objects: [...m[1].matchAll(/key="object_id" value="(\d+)"/g)].map((x) => x[1]) });
  }
  return { objects, plates };
}
// Closed and consistently wound: each directed edge once and its reverse once; volume positive.
function checkMesh({ vertices, triangles }, name) {
  assert.ok(triangles.length > 0, `${name}: has triangles`);
  const seen = new Map();
  for (const t of triangles) {
    assert.ok(t.every((i) => Number.isInteger(i) && i >= 0 && i < vertices.length), `${name}: index in range`);
    assert.ok(new Set(t).size === 3, `${name}: no degenerate triangle`);
    for (let k = 0; k < 3; k++) { const e = `${t[k]}>${t[(k + 1) % 3]}`; seen.set(e, (seen.get(e) || 0) + 1); }
  }
  for (const [e, n] of seen) {
    const [a, b] = e.split('>');
    assert.equal(n, 1, `${name}: edge ${e} used once each way`);
    assert.equal(seen.get(`${b}>${a}`), 1, `${name}: edge ${e} has its twin`);
  }
  let vol = 0;
  for (const [a, b, c] of triangles) { const [p, q, r] = [vertices[a], vertices[b], vertices[c]]; vol += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6; }
  assert.ok(vol > 0, `${name}: outward normals (volume ${vol})`);
  return vol;
}
const plateCols = (n) => { const v = Math.sqrt(n), r = Math.round(v); return v > r ? r + 1 : r; };

function check3mf(bytes, { kind, s, tags }) {
  const files = unzip(bytes);
  for (const name of ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model', 'Metadata/model_settings.config']) { assert.ok(files.has(name), name); wellFormed(files.get(name), name); }
  assert.match(files.get('_rels/.rels'), /Target="\/3D\/3dmodel.model"/);
  const model = parseModel(files.get('3D/3dmodel.model')), settings = parseSettings(files.get('Metadata/model_settings.config'));
  assert.equal(model.unit, 'millimeter');
  const two = kind === 'two-colour';
  assert.deepEqual(model.bases.map((b) => b.displaycolor), two ? ['#FFFFFFFF', '#000000FF'] : ['#000000FF'], 'display colours, white first');
  assert.equal(model.items.length, tags.length, 'one build item per piece');
  const plateOf = new Map(); settings.plates.forEach((p) => p.objects.forEach((o) => plateOf.set(o, p.id - 1)));
  const cols = plateCols(settings.plates.length), footprints = [];
  model.items.forEach((item, i) => {
    const obj = model.objects.get(item.objectid), t = tags[i], T = t.role === 'robot' ? 3 : 6;
    assert.equal(obj.components.length, two ? 2 : 1, `${obj.name}: parts`);
    const parts = settings.objects.get(item.objectid);
    assert.deepEqual(parts.map((p) => p.id), obj.components.map((c) => c.objectid), 'model_settings parts are the components');
    assert.deepEqual(parts.map((p) => p.meta.extruder), two ? ['1', '2'] : ['1'], 'filament 1 white, 2 black');
    assert.deepEqual(parts.map((p) => p.meta.name), two ? ['White', 'Black'] : ['Holder']);
    assert.ok(parts.every((p) => p.subtype === 'normal_part'));
    const m = item.transform.split(' ').map(Number), world = [];
    let volume = 0;
    obj.components.forEach((c, k) => {
      const part = model.objects.get(c.objectid);
      assert.equal(part.pid, '1'); assert.equal(part.pindex, String(two ? k : 0), 'display colour per part');
      volume += checkMesh(part, `${obj.name} ${parts[k].meta.name}`);
      const zs = part.vertices.map((v) => v[2]);
      assert.equal(Math.max(...zs), T, 'flush on top'); assert.equal(Math.min(...zs), two && k === 0 ? T - 1.2 : 0);
      for (const v of part.vertices) world.push([v[0] * m[0] + v[1] * m[3] + m[9], v[0] * m[1] + v[1] * m[4] + m[10]]);
      if (two && k === 0) {
        // The white part's top is the white cells.
        let top = 0; for (const [a, b, d] of part.triangles) { const [p, q, r] = [part.vertices[a], part.vertices[b], part.vertices[d]]; if (p[2] === T && q[2] === T && r[2] === T) top += ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / 2; }
        assert.ok(Math.abs(top - whiteCells(t.id) * s * s / 100) < 0.01, `${obj.name}: white top`);
      }
    });
    const holes = 4 * 48 / 2 * 2.25 * 2.25 * Math.sin(2 * Math.PI / 48);
    const want = t.role === 'robot' ? s * s * 3 : (s * s + 2 * 88 * 25 - holes) * 6;
    assert.ok(Math.abs(volume - want) < 0.01, `${obj.name}: the parts fill the piece without overlap (${volume} vs ${want})`);
    // On its plate.
    const k = plateOf.get(item.objectid); assert.ok(k !== undefined, 'every piece is on a plate');
    const ox = (k % cols) * 256 * 1.2, oy = -Math.floor(k / cols) * 256 * 1.2;
    for (const [x, y] of world) assert.ok(x >= ox - 1e-6 && x <= ox + 256 + 1e-6 && y >= oy - 1e-6 && y <= oy + 256 + 1e-6, `${obj.name} on plate ${k + 1}: ${x},${y}`);
    // Its footprint on a 1 mm grid, from the top caps of all its parts.
    const cells = new Set();
    obj.components.forEach((c) => {
      const part = model.objects.get(c.objectid);
      for (const tri of part.triangles) {
        const p = tri.map((i) => part.vertices[i]); if (!p.every((v) => v[2] === T)) continue;
        const w = p.map((v) => [v[0] * m[0] + v[1] * m[3] + m[9], v[0] * m[1] + v[1] * m[4] + m[10]]);
        const xs = w.map((q) => q[0]), ys = w.map((q) => q[1]);
        for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) {
          const cx = x + 0.5, cy = y + 0.5, side = (a, b) => (b[0] - a[0]) * (cy - a[1]) - (b[1] - a[1]) * (cx - a[0]);
          const d = [side(w[0], w[1]), side(w[1], w[2]), side(w[2], w[0])];
          if (d.every((v) => v >= 0) || d.every((v) => v <= 0)) cells.add(`${x},${y}`);
        }
      }
    });
    footprints.push(cells);
  });
  for (let a = 0; a < footprints.length; a++) for (let b = a + 1; b < footprints.length; b++)
    for (const c of footprints[a]) assert.ok(!footprints[b].has(c), `pieces ${a} and ${b} overlap at ${c}`);
  return { files, model, settings };
}

test('two-colour 3MF: closed meshes, a white and a black part per piece with their filaments, laid out without overlap', () => {
  for (const s of [64, 30, 100]) {
    const m = Print.threeMf(TAGS, { kind: 'two-colour', sizeMm: s });
    const { settings } = check3mf(m.bytes, { kind: 'two-colour', s, tags: TAGS });
    assert.equal(settings.plates.length, m.plates);
    assert.equal(m.oversize, 0);
    if (s <= 64) assert.equal(m.plates, 1, 'four corners and the robot share one plate up to 64 mm tags');
  }
});

test('one-colour 3MF: one part per piece, one filament', () => {
  const m = Print.threeMf(TAGS, { kind: 'one-colour', sizeMm: 64 });
  check3mf(m.bytes, { kind: 'one-colour', s: 64, tags: TAGS });
});

test('plate layout: what fits on one 256 mm plate does; more pieces go on more plates; nothing overlaps', () => {
  const { places, plates } = Print._internal.arrange([...TAGS, { id: 5, role: 'corner' }, { id: 6, role: 'corner' }, { id: 7, role: 'robot' }], 64);
  assert.ok(plates >= 2);
  assert.ok(places.every((p) => !p.oversize));
  assert.equal(Print._internal.arrange([{ id: 1, role: 'corner' }, { id: 0, role: 'robot' }], 64).plates, 1);
  // Every layout keeps the X1/P1 plate's front-left 18 × 28 mm clear.
  for (const s of [30, 50, 64, 80, 120]) for (const p of Print._internal.arrange(TAGS, s).places) {
    if (p.plate !== 0) continue;
    const inside = (x, y) => { let inn = false; for (let i = 0, j = p.poly.length - 1; i < p.poly.length; j = i++) { const [xi, yi] = p.poly[i], [xj, yj] = p.poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inn = !inn; } return inn; };
    for (let y = 0.25; y < 28; y += 0.5) for (let x = 0.25; x < 18; x += 0.5) assert.ok(!inside(x, y), `${s} mm: clear of the excluded corner at ${x},${y}`);
  }
  // A corner piece wider than the plate gets a plate of its own and is marked.
  const big = Print._internal.arrange([{ id: 1, role: 'corner' }, { id: 0, role: 'robot' }], 200);
  assert.equal(big.places[0].oversize, true);
  assert.ok(!big.places[1].oversize);
});

// ---- PNG
function decodePng(buf) {
  assert.ok(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG signature');
  let at = 8; const chunks = []; const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8), data = buf.subarray(at + 8, at + 8 + len);
    assert.equal(buf.readUInt32BE(at + 8 + len), Print.crc32(buf.subarray(at + 4, at + 8 + len)), `${type} CRC`);
    chunks.push({ type, data }); if (type === 'IDAT') idat.push(data); at += 12 + len;
  }
  const ihdr = chunks[0]; assert.equal(ihdr.type, 'IHDR'); assert.equal(chunks.at(-1).type, 'IEND');
  const w = ihdr.data.readUInt32BE(0), h = ihdr.data.readUInt32BE(4);
  assert.equal(ihdr.data[8], 8); assert.equal(ihdr.data[9], 0, 'greyscale');
  const raw = zlib.inflateSync(Buffer.concat(idat)); assert.equal(raw.length, (w + 1) * h);
  const px = (x, y) => { assert.equal(raw[y * (w + 1)], 0, 'filter none'); return raw[y * (w + 1) + 1 + x]; };
  const gray = new Uint8Array(w * h); for (let y = 0; y < h; y++) gray.set(raw.subarray(y * (w + 1) + 1, (y + 1) * (w + 1)), y * w);
  return { w, h, px, gray, phys: chunks.find((c) => c.type === 'pHYs')?.data };
}

test('PNG: 600 dpi at true size, pixel-exact cells, a grey cut line on the edge', () => {
  for (const [id, s] of [[0, 64], [17, 30], [586, 200], [3, 51.5]]) {
    const { w, h, px, phys } = decodePng(Print.png(id, { sizeMm: s }));
    const N = Math.round(s / 25.4 * 600);
    assert.equal(w, N); assert.equal(h, N);
    assert.ok(phys, 'pHYs'); assert.equal(phys.readUInt32BE(0), 23622); assert.equal(phys.readUInt32BE(4), 23622); assert.equal(phys[8], 1, 'per metre');
    const g = Tags.cells(id, CODES), edge = (i) => Math.round(i * N / 10);
    for (let r = 1; r < 9; r++) for (let c = 1; c < 9; c++) {
      const x = Math.floor((edge(c) + edge(c + 1)) / 2), y = Math.floor((edge(r) + edge(r + 1)) / 2);
      assert.equal(px(x, y), g[r * 10 + c] ? 255 : 0, `tag ${id} cell ${r},${c}`);
      // Pixel-exact: only black or white inside a cell, right up to its edges.
      for (const [xx, yy] of [[edge(c), edge(r)], [edge(c + 1) - 1, edge(r + 1) - 1]]) assert.equal(px(xx, yy), g[r * 10 + c] ? 255 : 0);
    }
    assert.equal(px(0, 0), 0xc8); assert.equal(px(N - 1, N >> 1), 0xc8, 'cut line');
    assert.equal(px(edge(0) + 5, edge(5)), 255, 'white ring inside the line');
    assert.equal(px(N >> 1, Math.round(edge(1) * 0.6)), 0xc8, 'the up mark in the top of the white ring');
    assert.equal(px(N >> 1, N - Math.round(edge(1) * 0.6)), 255, 'and not in the bottom');
  }
  // Torque's own reader finds each picture, upright: corner 3 (upper left of the black square) at the top left.
  for (const [id, s] of [[0, 64], [17, 30], [3, 51.5]]) {
    const { w, gray } = decodePng(Print.png(id, { sizeMm: s })), f = 4, W = Math.floor(w / f);
    // Shrink by 4 (box filter) with a white margin round it, as a camera would see a sheet on a table.
    const pad = 40, size = W + 2 * pad, small = new Uint8Array(size * size).fill(255);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { let sum = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) sum += gray[(y * f + j) * w + x * f + i]; small[(y + pad) * size + x + pad] = sum / (f * f); }
    const found = Tags.detect(small, size, size, { codes: CODES });
    assert.deepEqual(found.map((t) => t.id), [id], `tag ${id} read back`);
    const c3 = found[0].corners[3], c1 = found[0].corners[1], cell = W / 10;
    assert.ok(Math.hypot(c3[0] - (pad + cell), c3[1] - (pad + cell)) < 3, `tag ${id}: corner 3 at the top left (${c3})`);
    assert.ok(Math.hypot(c1[0] - (pad + 9 * cell), c1[1] - (pad + 9 * cell)) < 3, `tag ${id}: corner 1 at the bottom right`);
  }
});

test('README and makeFiles: the files for each kind, in their folder', () => {
  const text = Print.readme(64);
  assert.match(text, /100 %/); assert.match(text, /actual size/); assert.match(text, /51\.2 mm/); assert.match(text, /not recommended/);
  assert.match(text, /curls/); assert.match(text, /right way up/); assert.match(text, /grey line/); assert.match(text, /triangle/);
  const two = Print.makeFiles({ kind: 'two-colour', sizeMm: 64, tags: TAGS });
  assert.equal(two.folder, 'Torque field camera tags (64 mm, two colours)');
  assert.deepEqual(two.files.map((f) => f.name), ['Torque tag 1 corner.step', 'Torque tag 2 corner.step', 'Torque tag 3 corner.step', 'Torque tag 4 corner.step', 'Torque tag 0 robot.step', 'Torque field camera tags.3mf']);
  const one = Print.makeFiles({ kind: 'one-colour', sizeMm: 50, tags: TAGS });
  assert.equal(one.folder, 'Torque field camera tags (50 mm, one colour)');
  assert.deepEqual(one.files.map((f) => f.name).slice(5), ['Torque field camera tags.3mf', 'Torque tag 1.png', 'Torque tag 2.png', 'Torque tag 3.png', 'Torque tag 4.png', 'Torque tag 0.png', 'README.txt']);
  for (const bad of [{ kind: 'three', tags: TAGS }, { kind: 'two-colour', sizeMm: 29, tags: TAGS }, { kind: 'two-colour', sizeMm: 201, tags: TAGS }, { kind: 'two-colour', tags: [] },
    { kind: 'two-colour', tags: [{ id: 587, role: 'corner' }] }, { kind: 'two-colour', tags: [{ id: 1, role: 'wall' }] }, { kind: 'two-colour', tags: Array.from({ length: 9 }, (_, i) => ({ id: i, role: 'corner' })) }])
    assert.throws(() => Print.makeFiles(bad), undefined, JSON.stringify(bad).slice(0, 80));
});
