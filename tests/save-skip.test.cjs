'use strict';
// save() in ui/simulation.js writes the project only when its JSON changed since this tab's last confirmed write, and reads it back:
// a store that dropped the write is forgotten so the next save retries. save() sits inside a page-sized closure, so the test runs
// its own write line, taken from the source, against a fake store.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const src=fs.readFileSync(path.join(__dirname,'../ui/simulation.js'),'utf8');
const line=src.match(/const text=JSON\.stringify\(project\);if\(text!==written\)\{[^\n]*?\}(?=\n)/);
test('the write line is still in save()',()=>assert.ok(line));
const tab=(drops=0)=>{const calls=[];let held=null,left=drops;const robotStore={setItem(k,v){calls.push(v);if(left>0){left--;return;}held=v;},getItem:()=>held};
  const run=new Function('project','robotStore','KEY','state',`let written=state.written;${line[0]};state.written=written;`);
  return {calls,save:project=>run(project,robotStore,'k',tab.state)};};
function make(drops){const t=tab(drops),state={written:''};tab.state=state;return {calls:t.calls,save:p=>{tab.state=state;t.save(p);}};}
test('an unchanged project is not written twice',()=>{const t=make(0);t.save({a:1});t.save({a:1});assert.equal(t.calls.length,1);t.save({a:2});assert.equal(t.calls.length,2);});
test('a write the store dropped is tried again on the next save',()=>{const t=make(1);t.save({a:1});t.save({a:1});assert.equal(t.calls.length,2);t.save({a:1});assert.equal(t.calls.length,2);});
