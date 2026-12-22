'use strict';
require('./no-robot.cjs');
// web/bug-report.js: the filled-in GitHub issue the website opens, what it adds, and what it leaves out.
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),vm=require('node:vm');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules');
let code;
async function load(open=()=>({})){
  code??=await require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/bug-report.js')],bundle:true,write:false,format:'iife',
    globalName:'bug',platform:'browser',target:'es2022'}).then(r=>r.outputFiles[0].text);
  const window={open},context={window,URLSearchParams,navigator:{}};vm.runInNewContext(code+';window.bug=bug;',context);return window.bug;
}
const chrome={userAgentData:{platform:'macOS',brands:[{brand:'Not;A=Brand',version:'8'},{brand:'Chromium',version:'147'},{brand:'Google Chrome',version:'147'}]}};

test('the address opens a new issue on the desktop’s repository, and odd characters come through',async()=>{
  const {issueUrl}=await load(),body='50% & more #1 + a?b=c\n“quotes” 🤖 <b>';
  const {url,cut}=issueUrl({title:' A & B #2 ',body},'ABOUT'),u=new URL(url);
  assert.equal(u.origin+u.pathname,'https://github.com/AloeVeraZ/Torque-RobotController/issues/new');
  assert.equal(u.searchParams.get('title'),'A & B #2');assert.equal(u.searchParams.get('body'),body+'\n\n---\nABOUT');assert.equal(cut,false);
  assert.deepEqual([...u.searchParams.keys()],['title','body']);
});
test('a long description is cut with a mark, never through a character, and keeps the lines about Torque',async()=>{
  const {issueUrl}=await load();
  for(const letter of ['a','🤖','測','\n']){
    const {url,cut}=issueUrl({title:'t'.repeat(120),body:'x'+letter.repeat(4900)+'y'.repeat(5000).slice(0,letter==='🤖'?199:5000)},'ABOUT'),body=new URL(url).searchParams.get('body');
    assert.ok(cut&&encodeURIComponent(url).length<=7000&&url.length>3500,letter+' '+url.length);
    assert.match(body,/\n\n\(cut short: paste the rest here\)\n\n---\nABOUT$/);assert.ok(!body.includes('\ufffd'));
  }
});
test('it names the version, browser and connection, and nothing about which robot',async()=>{
  const {aboutText}=await load();
  const about=link=>aboutText({version:'9.9',channel:'testing',link,host:'192.168.43.1',serial:'SERIAL',name:'Team Wi-Fi'},chrome);
  assert.equal(about('usb'),'Torque 9.9 (testing) on the website\nBrowser: Google Chrome 147 on macOS\nRobot: connected over USB');
  assert.match(about('wifi'),/Robot: connected over Wi-Fi$/);assert.match(about(''),/Robot: none open/);
  assert.doesNotMatch(about('wifi'),/192\.168|SERIAL|Team/);
  assert.match(aboutText({version:'1',channel:'testing'},{userAgent:'Firefox/140.0'}),/Browser: Firefox\/140\.0\n/);
});
test('a blocked tab offers the download, an opened one says what is left to do, and an empty report opens nothing',async()=>{
  const blocked=(await load(()=>null)).openReport({title:'t',body:'b'},'A');
  assert.equal(blocked.opened,false);assert.equal(blocked.copy,true);assert.match(blocked.message,/Save report/);
  const tab={opener:1},calls=[],{openReport}=await load((...a)=>{calls.push(a);return tab;});
  const opened=openReport({title:'t',body:'b',images:[{},{}]},'A');
  assert.equal(opened.opened,true);assert.equal(opened.copy,false);assert.equal(tab.opener,null);assert.match(opened.message,/Drag your 2 pictures/);
  assert.equal(openReport({title:'t',body:'b'.repeat(9999)},'A').copy,true);
  assert.throws(()=>openReport({title:'t',body:'  '},'A'),/Say what happened/);assert.equal(calls.length,2);
});
