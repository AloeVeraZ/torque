'use strict';
// save() in ui/simulation.js writes the project only when its JSON changed since this tab's last confirmed write, and reads it back:
// a store that dropped the write is forgotten so the next save retries. save() sits inside a page-sized closure, so the test runs
// its own write line, taken from the source, against a fake store.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const src=fs.readFileSync(path.join(__dirname,'../ui/simulation.js'),'utf8');
const line=src.match(/const text=JSON\.stringify\(project\);if\(text!==written\)\{[\s\S]*?\}\}(?=\n)/);
test('the write line is still in save()',()=>assert.ok(line));
const tab=(drops=0,browserStore=false)=>{const calls=[];let held=null,left=drops;const robotStore={setItem(k,v){calls.push(v);if(left>0){left--;return;}held=v;},getItem:()=>held,other:v=>{held=v;}};
  const run=new Function('project','robotStore','KEY','state','browserStore','window',`let written=state.written;${line[0]};state.written=written;`);
  return {calls,robotStore,save:project=>run(project,robotStore,'k',tab.state,browserStore,{TorqueStorageUI:{sameRobots:()=>false}})};};
function make(drops){const t=tab(drops),state={written:''};tab.state=state;return {calls:t.calls,save:p=>{tab.state=state;t.save(p);}};}
test('an unchanged project is not written twice',()=>{const t=make(0);t.save({a:1});t.save({a:1});assert.equal(t.calls.length,1);t.save({a:2});assert.equal(t.calls.length,2);});
test('a write the store dropped is tried again on the next save',()=>{const t=make(1);t.save({a:1});t.save({a:1});assert.equal(t.calls.length,2);t.save({a:1});assert.equal(t.calls.length,2);});
test('in browser storage a save after another tab saved stops instead of writing over it',()=>{
  const t=tab(0,true),state={written:''};tab.state=state;
  t.save({a:1});assert.equal(t.calls.length,1);
  t.robotStore.other('{"b":2}');
  assert.throws(()=>t.save({a:3}),e=>e.name==='TorqueOtherTab');
  assert.equal(t.calls.length,1);assert.equal(t.robotStore.getItem(),'{"b":2}');
});
test('saveNow hands on whether the save happened, so a reload or folder move can stop (web/offline.js, web/startup.js)',()=>{
  // An unreadable project never saves, so it answers null and never holds Update back.
  assert.match(src,/const saveNow=\(\)=>\{[^\n]*return unreadable\?null:save\(\);\};/);
});
