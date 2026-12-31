'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{gunzipSync}=require('node:zlib');
// The robot CAD is git-ignored third-party CAD that public builds leave out, so only the robots present are checked.
const dir=path.join(__dirname,'../ui/assets/robots'),present=['strafer'].filter(id=>fs.existsSync(path.join(dir,id+'.glb.gz')));
test('MotionModule enclosure is available offline and retains its STEP scale',async()=>{
  const {SimulationHost}=require('../src/sim-bridge.cjs'),host=new SimulationHost({dataDir:__dirname});
  const glb=Buffer.from(await host.file(null,null,'motionmodule-model'));
  assert.equal(glb.readUInt32LE(0),0x46546c67);
  assert.equal(glb.readUInt32LE(8),glb.length);
  const document=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)));
  const mesh=document.meshes[0].primitives[0],pos=document.accessors[mesh.attributes.POSITION];
  assert.deepEqual(pos.max.map((v,i)=>Math.round((v-pos.min[i])*25.4)),[238,105,38]);
  assert.ok(document.accessors[mesh.indices].count>1000,'controller cutouts, holes and labels are retained');
});
test('curated robot assets match their source catalog and have explicit drive wheels',{skip:!present.length&&'no robot CAD in this checkout (public build)'},()=>{
  const catalog=JSON.parse(fs.readFileSync(path.join(dir,'catalog.json'),'utf8'));
  for(const id of present){const bytes=fs.readFileSync(path.join(dir,id+'.glb.gz'));assert.ok([catalog[id].assetSha256].flat().includes(crypto.createHash('sha256').update(bytes).digest('hex')));assert.match(catalog[id].stepSha256,/^[0-9a-f]{64}$/);
    const glb=gunzipSync(bytes);assert.equal(glb.readUInt32LE(0),0x46546c67);assert.equal(glb.readUInt32LE(8),glb.length);const document=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString('utf8')),wheels=document.nodes.filter(n=>n.extras?.deckWheel?.kind===(id==='strafer'?'mecanum':'swerve'));
    // The kit chassis has three wheel sets (96, 104 and 140 mm), four wheels each, and its hub, Pinpoint and pods as parts that move.
    if(id==='strafer'){for(const set of [96,104,140])assert.deepEqual(wheels.filter(w=>w.extras.deckWheel.set===set).map(w=>w.extras.deckWheel.corner).sort(),['backLeft','backRight','frontLeft','frontRight'],`${set} mm wheels`);
      assert.deepEqual([...new Set(document.nodes.map(n=>n.extras?.deckPart?.key).filter(Boolean))].sort(),['hub','pinpoint','podX','podY']);}
    else assert.equal(wheels.length,4);
    assert.ok(document.meshes.length<=24,'CAD parts are merged for efficient rendering');
    for(const mesh of document.meshes){const position=document.accessors[mesh.primitives[0].attributes.POSITION];assert.ok(position.count>0);assert.ok(position.min.every(Number.isFinite));assert.ok(position.max.every(Number.isFinite));}
    if(id==='swechanum'){assert.equal(document.nodes.filter(n=>n.extras?.deckSteerBody).length,4);for(const w of wheels)assert.ok(w.translation[2]< -6,'swerve wheels are below the frame in the curated robot orientation');}
  }
});

test('starter swerve CAD has one driven axle under each measured steering pivot',async()=>{
  const {SimulationHost}=require('../src/sim-bridge.cjs'),host=new SimulationHost({dataDir:__dirname});
  const {modulesOf}=require('../ui/sim-config.js');
  for(const [id,drive,diameter,centres] of [
    ['diffy','diffSwerve2',63.5,[[-.905,6.988],[-.905,-6.988]]],
    ['coax','coaxSwerve',52,[[3.835,3.892],[3.835,-3.892],[-3.960,3.892],[-3.960,-3.892]]]
  ]){
    const {bytes,meta}=await host.file(null,null,'builtin-model',id);
    assert.equal(meta.id,id);
    const glb=Buffer.from(bytes),{nodes}=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)));
    const pivots=nodes.filter(n=>n.extras?.deckSteer);
    assert.equal(pivots.length,centres.length);
    assert.equal(nodes.filter(n=>n.extras?.deckWheel).length,centres.length);
    for(const [i,{key}] of modulesOf(drive).entries()){
      const pivot=pivots.find(n=>n.extras.deckSteer.index===i);
      assert.equal(pivot.name,key);
      assert.deepEqual(pivot.matrix.slice(12,14).map(v=>Number(v.toFixed(3))),centres[i]);
      const axle=pivot.children.map(j=>nodes[j]).find(n=>n.extras?.deckWheel);
      assert.equal(axle.extras.deckWheel.module,i);
      assert.ok(Math.abs(axle.extras.deckWheel.radius*50.8-diameter)<1e-6);
      assert.ok(axle.children.some(j=>Number.isInteger(nodes[j].mesh)));
    }
  }
});
