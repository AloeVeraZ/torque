'use strict';
// Fake origin-private storage. No app, device or user's filesystem is opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../web/updates.js'),'utf8');
const moduleURL = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const file = new File(['abc'],'Control Hub OS.zip');
const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

function fixture() {
  const db = {
    quota: 1e9, usage: 0,
    async getDirectory(){return db;},
    async estimate(){return db;},
    async removeEntry(){delete db.file;},
    async getFileHandle(slot,options) {
      if (!db.file && !options?.create) throw new DOMException('Missing','NotFoundError');
      db.file ??= new File([],slot);
      return {
        async getFile(){return db.file;},
        async createWritable(){
          const parts = [];
          return {
            async write(data){parts.push(data);},
            async close(){
              if (db.fail) throw Error('Full');
              db.file = new File(parts,slot);
            },
            async abort(){db.aborted = true;}
          };
        }
      };
    }
  };
  return db;
}

test('restores offline package after reload and detects damage before download',async () => {
  const {storePackage,packageInfo,readPackage} = await import(moduleURL);
  const db = fixture();
  const info = await storePackage(db,file);
  assert.deepEqual(info,{name:file.name,size:3,hash:digest});
  assert.deepEqual(await packageInfo(db.file),info);
  const result = await readPackage(db.file);
  assert.equal(result.name,file.name);
  assert.equal(await result.payload.text(),'abc');
  await assert.rejects(storePackage(db,file),/Remove/);
  await assert.rejects(readPackage(new Blob([db.file.slice(0,-1),'d'])),/damaged/);
  await assert.rejects(readPackage(db.file.slice(0,-1)),/damaged/);
  await assert.rejects(readPackage(new Blob(['{}'])),/damaged/);
});

test('checks names, size, quota and interrupted writes without leaving a broken slot',async () => {
  const {storePackage} = await import(moduleURL);
  const db = fixture();
  await assert.rejects(storePackage(db,new File(['a'],'../x.apk')),/simple name/);
  await assert.rejects(storePackage(db,new File(['a'],'virus.exe')),/simple name/);
  await assert.rejects(storePackage(db,new File([],'empty.bin')),/nonempty/);
  await assert.rejects(storePackage(db,{name:'big.img',size:513*1024*1024}),/512/);
  db.usage = db.quota-1;
  await assert.rejects(storePackage(db,file),/Free up/);
  assert.equal(db.file,undefined);
  db.usage = 0;
  db.fail = true;
  await assert.rejects(storePackage(db,file),/Full/);
  assert.ok(db.aborted);
  assert.equal(db.file,undefined);
});

test('compares a publisher hash, retrieves the original and requires confirmation to remove it',async t => {
  const {setupPackages} = await import(moduleURL);
  const storage = fixture(), clicks = [], downloads = [];
  let allowed = false;
  const browser = {
    navigator:{storage,locks:{request:(key,fn)=>fn()}},
    document:{createElement:()=>({click(){clicks.push(this);}})},
    confirm:()=>allowed
  };
  for (const [key,value] of Object.entries(browser)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>previous ? Object.defineProperty(globalThis,key,previous) : delete globalThis[key]);
  }
  t.mock.method(URL,'createObjectURL',blob=>{downloads.push(blob);return 'blob:test';});
  t.mock.method(globalThis,'setTimeout',()=>0);
  async function open() {
    const controls = {};
    await setupPackages({
      insertAdjacentHTML(_,html) {
        for (const [,id] of html.matchAll(/id="(package-[a-z]+)"/g)) controls['#'+id] = {};
      },
      querySelector(id){return controls[id];}
    });
    return name=>controls['#package-'+name];
  }
  const first = await open();
  first('choose').onclick();
  const picker = clicks.pop();
  picker.files = [file];
  await picker.onchange();
  assert.match(first('summary').textContent,/Control Hub OS.zip/);
  const get = await open();
  assert.ok(get('summary').textContent.includes(digest));
  get('reference').value = '0'.repeat(64);
  get('reference').oninput();
  assert.ok(get('download').disabled);
  get('reference').value = digest.toUpperCase();
  get('reference').oninput();
  assert.match(get('match').textContent,/match/);
  assert.equal(get('download').disabled,false);
  await get('download').onclick();
  assert.equal(clicks.pop().download,file.name);
  assert.equal(await downloads.pop().text(),'abc');
  await get('delete').onclick();
  assert.ok(storage.file);
  allowed = true;
  await get('delete').onclick();
  assert.equal(storage.file,undefined);
  assert.equal(get('choose').hidden,false);
  const {storePackage} = await import(moduleURL);
  await storePackage(storage,new File(['xyz'],'Firmware.bin'));
  await first('delete').onclick();
  assert.ok(storage.file);
  assert.match(first('status').textContent,/changed in another tab/);
  assert.match(first('summary').textContent,/Firmware.bin/);
});
