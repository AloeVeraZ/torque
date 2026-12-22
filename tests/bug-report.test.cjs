'use strict';
// Bug reports: what the app accepts and the GitHub issue it fills in (src/bug-report.cjs), and the download counts (tools/download-stats.cjs).
const {test}=require('node:test'),assert=require('node:assert/strict');
const B=require('../src/bug-report.cjs'),S=require('../tools/download-stats.cjs');
const PNG=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(32)]).toString('base64');
const good={title:'It stops',body:'Press Run and it stops @someone #12',images:[{name:'a.png',data:PNG}]};

test('the app turns away a report it cannot send, in words the person can act on',()=>{
  assert.throws(()=>B.clean({title:'',body:'x'}),/title/);assert.throws(()=>B.clean({title:'x',body:' '}),/what happened/);
  assert.throws(()=>B.clean({...good,images:Array(4).fill(good.images[0])}),/up to 3/);
  assert.throws(()=>B.clean({...good,images:[{name:'a.exe',data:Buffer.from('MZ not a picture at all').toString('base64')}]}),/a\.exe is not a PNG/);
  const big=Buffer.concat([Buffer.from(PNG,'base64'),Buffer.alloc(B.MAX_IMAGE_BYTES)]).toString('base64');assert.throws(()=>B.clean({...good,images:[{name:'big.png',data:big}]}),/over 3 MB/);
  assert.equal(B.clean(good).images[0].type,'png');
});

test('the report opens on GitHub, filled in, with where to put its pictures',()=>{
  const u=new URL(B.issueUrl(good,{repo:'git+https://github.com/me/app.git',about:'Torque 1 (testing)'}));assert.equal(u.origin+u.pathname,'https://github.com/me/app/issues/new');
  assert.equal(u.searchParams.get('title'),'It stops');assert.match(u.searchParams.get('body'),/Press Run[\s\S]*Torque 1 \(testing\)[\s\S]*Drag the picture/);
});

test('download counts add up installers and zips by release, not checksums',()=>{
  const {rows,total}=S.summarize([{tag_name:'v2',published_at:'2026-02-01T00:00:00Z',assets:[{name:'a-Setup.exe',download_count:5},{name:'a-Setup.exe.sha256',download_count:50},{name:'a.zip',download_count:2}]},{tag_name:'v1',published_at:'2026-01-01T00:00:00Z',prerelease:true,assets:[{name:'a-Setup.exe',download_count:3}]}]);
  assert.deepEqual(rows.map(r=>[r.tag,r.downloads,r.prerelease]),[['v2',7,false],['v1',3,true]]);assert.equal(total,10);
});
