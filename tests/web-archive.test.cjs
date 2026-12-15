'use strict';
// In-memory File fixtures only. No user files, robot, network or app startup.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vendor = path.resolve(__dirname,'../.cache/simulation-deps/node_modules/three/examples/jsm/libs/fflate.module.js');
const zipTest = (title, fn) => test(title,{skip:fs.existsSync(vendor) ? false : 'Build simulation dependencies first.'},fn);
let teamFiles, teamZip, openTeamZip, setupArchive, library;
test.before(async () => {
  const source = fs.readFileSync(require.resolve('../web/archive.js'),'utf8');
  ({teamFiles,teamZip,openTeamZip,setupArchive} = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64')));
  if (fs.existsSync(vendor)) library = await import(require('node:url').pathToFileURL(vendor));
});
function local(name, text = '') {
  return Object.assign(new File([text], name.split('/').pop()), {webkitRelativePath:name});
}
const open = data => openTeamZip(new File([data],'team.zip'));
const bytes = text => new TextEncoder().encode(text);

zipTest('folder backup and individual files preserve paths and exact contents in ordinary ZIP tools',async () => {
  const files = [
    local('robot/java/src/team/Auto.java','class Auto {}'),
    local('robot/blocks/TeleOp.blk','<xml/>'),
    local('robot/配置.xml','<Robot/>'),
    local('robot/TeamCode/test.kt',''),
    new File([new Uint8Array([1,0,255])],'model.bin')
  ];
  const entries = await teamFiles(files);
  const packed = await teamZip(entries,library);
  assert.deepEqual(await open(packed),entries);
  assert.deepEqual(library.unzipSync(packed),Object.fromEntries(entries));
  assert.deepEqual(Array.from(entries.keys()),files.map(f=>f.webkitRelativePath || f.name));
});

zipTest('imports deflated entries, skips directory records and exports a fresh copy',async () => {
  const data = {'team/':bytes(''),'team/drive.js':bytes('throw Error("never run")'),'team/a/b.xml':bytes('xml')};
  const entries = await open(library.zipSync(data));
  assert.equal(entries.size,2);
  assert.deepEqual(entries.get('team/drive.js'),data['team/drive.js']);
  assert.deepEqual(await open(await teamZip(entries,library)),entries);
});

test('checks limits and collisions before reading a single file',async () => {
  const unread = {name:'test',size:32*1024*1024,arrayBuffer(){assert.fail('read');}};
  await assert.rejects(teamFiles([unread,local('extra','x')]),/32 MB/);
  await assert.rejects(teamFiles(Array(1001).fill(unread)),/1,000/);
  await assert.rejects(openTeamZip({...unread,size:35*1024*1024}),/32 MB/);
  await assert.rejects(teamFiles([unread,local('TEST')]),/duplicate/);
  await assert.rejects(teamFiles([local('team/é'),local('team/e\u0301')]),/duplicate/);
});

zipTest('rejects unsafe and conflicting names, duplicate records and symlinks',async () => {
  for (const name of ['../a','team/../a','/abs','C:/foo','a\\b','CON.txt','a./b','a//b','a\0b','__proto__/x']) {
    await assert.rejects(open(library.zipSync({[name]:bytes('')})),/safe relative/);
  }
  for (const name of ['A','a/b']) {
    await assert.rejects(open(library.zipSync({a:bytes(''),[name]:bytes('')})),/duplicate/);
  }
  const duplicate = library.zipSync({a:bytes(''),b:bytes('')},{level:0});
  duplicate[31+30] = duplicate[62+47+46] = 97;
  await assert.rejects(open(duplicate),/duplicate/);
  const link = library.zipSync({a:[bytes('../target'),{os:3,attrs:0xa1ff0000}]});
  await assert.rejects(open(link),/intact/);
});

zipTest('rejects damaged content, inconsistent headers, truncation and false expanded sizes',async () => {
  const archive = library.zipSync({a:bytes('test')},{level:0});
  await assert.rejects(open(archive.slice(0,-1)),/intact/);
  await assert.rejects(open(new Uint8Array()),/intact/);
  archive[31] ^= 1;
  await assert.rejects(open(archive),/checksum/);
  archive[30] ^= 1;
  await assert.rejects(open(archive),/intact/);
  const bomb = library.zipSync({a:new Uint8Array(4*1024*1024)});
  const header = new DataView(bomb.buffer);
  const directory = header.getUint32(bomb.length-6,true);
  for (const claimed of [1,0xffffffff]) {
    header.setUint32(22,claimed,true);
    header.setUint32(directory+24,claimed,true);
    await assert.rejects(open(bomb),claimed===1 ? /intact/ : /32 MB/);
  }
});

zipTest('local picker displays paths, downloads the selected bytes and clears stale files on failure',async t => {
  const controls = {}, options = [], clicks = [], downloads = [];
  const parent = {
    insertAdjacentHTML(_,html) {
      for (const [,id] of html.matchAll(/id="(archive-[a-z]+)"/g)) controls['#'+id] = {};
    },
    querySelector(id) { return controls[id]; }
  };
  // Supply only detached pickers and download links. No navigation or persistent file handle.
  const document = {createElement(tag) { return {tag,click(){clicks.push(this);}}; }};
  const Option = class { constructor(text,value) { Object.assign(this,{text,value}); } };
  for (const [key,value] of Object.entries({document,Option})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>previous ? Object.defineProperty(globalThis,key,previous) : delete globalThis[key]);
  }
  t.mock.method(URL,'createObjectURL',blob=>{ downloads.push(blob); return 'blob:test'; });
  t.mock.method(globalThis,'setTimeout',()=>0);
  setupArchive(parent);
  const get = name => controls['#archive-'+name];
  Object.assign(get('list'),{add(option){ options.push(option); },replaceChildren(){ options.length=0; }});
  get('folder').onclick();
  const folder = clicks.pop();
  assert.ok(folder.webkitdirectory);
  folder.files = [local('src/Drive.java','code'),local('src/TeleOp.blk','blocks')];
  await folder.onchange();
  assert.equal(get('results').hidden,false);
  assert.equal(options[1].value,'src/TeleOp.blk');
  get('list').value = options[1].value;
  get('download').onclick();
  assert.equal(clicks.pop().download,'TeleOp.blk');
  assert.equal(await downloads.pop().text(),'blocks');
  get('open').onclick();
  const picker = clicks.pop();
  assert.equal(picker.accept,'.zip');
  picker.files = [local('bad.zip','malformed')];
  await picker.onchange();
  assert.equal(get('results').hidden,true);
  assert.equal(options.length,0);
  assert.match(get('status').textContent,/intact/);
});
