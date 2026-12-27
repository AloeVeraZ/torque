'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const code = fs.readFileSync(require.resolve('../web/network.js'),'utf8').replace('export function','function');

function browser(saved) {
  const calls = [], elements = new Map();
  let refresh, focus;
  function find(id) {
    if (!elements.has(id)) elements.set(id, {
      parentElement:{}, insertAdjacentHTML(){}, focus(){focus = id;},
      replaceChildren(...options){ this.options = options; this.value = options[0]?.value; }
    });
    return elements.get(id);
  }
  const context = {
    URL, document:{getElementById:find},
    navigator:{clipboard:{async writeText(name){calls.push(['copy',name]);}}},
    Option:class {constructor(text,value){this.text=text;this.value=value;}},
    MutationObserver:class {
      constructor(fn){refresh=fn;}
      observe(node,options){assert.equal(node,find('wifi-popover'));assert.equal(options.attributeFilter[0],'hidden');}
    }
  };
  vm.runInNewContext(code, context);
  context.setupNetwork({robots:{list:()=>saved},open:async ({id})=>{
    calls.push(['open',id]);
    if (id==='blocked') throw Error('Allow pop-ups for Torque to open this page.');
    return {drive:{opened:true},silent:{opened:false,error:'Torque could not reach the robot at 10.0.0.5.'}}[id];
  }});
  return {
    calls, clipboard:context.navigator.clipboard,
    toggle(hidden=false){find('wifi-popover').hidden=hidden;refresh();return focus;},
    select:find('web-network-robot'), panel:find('web-network'), status:find('wifi-scan-message'),
    copy:find('web-network-copy'), launch:find('web-network-open')
  };
}
const robot = {id:'one',name:'Test Hub',ssid:'Team <A>',url:'http://192.168.43.1/'};

test('Wi-Fi shows only saved networks and each action requires an explicit click',async()=>{
  const saved = [{...robot,ssid:''},{...robot,url:'http://usb.control-hub/'},{...robot,url:'bad'},robot];
  const {calls,toggle,select,panel,status,copy,launch} = browser(saved);
  assert.equal(toggle(),'web-network-robot');
  assert.equal(select.options.length,1);
  assert.equal(select.options[0].text,'Team <A> · Test Hub');
  assert.deepEqual(calls,[]);
  await copy.onclick();
  assert.deepEqual(calls,[['copy',robot.ssid]]);
  await launch.onclick();
  assert.deepEqual(calls,[['copy',robot.ssid],['open','one']]);
  assert.match(status.textContent,/new tab/);
  toggle(true);
  saved.length=0;
  assert.equal(toggle(),'wifi-scan-message');
  assert.ok(panel.hidden);
  assert.match(status.textContent,/Manage robots/);
});

test('shared SSIDs preserve the chosen robot and report clipboard and pop-up failures',async()=>{
  const saved = [robot,{...robot,id:'blocked',name:'Second Hub'}];
  const {calls,clipboard,toggle,select,status,copy,launch} = browser(saved);
  toggle();
  select.value='blocked';select.onchange();
  toggle(true);saved.reverse();toggle();
  assert.equal(select.value,'blocked');
  delete clipboard.writeText;
  await copy.onclick();
  assert.match(status.textContent,/Team <A>/);
  await launch.onclick();
  assert.match(status.textContent,/Allow pop-ups/);
  assert.deepEqual(calls,[['open','blocked']]);
  select.value='one';select.onchange();
  assert.equal(status.textContent,'');
});

test('Open robot says where the robot opened, whatever kind it was saved as, and two named after one Wi-Fi show their addresses',async()=>{
  const {toggle,select,status,launch} = browser([{...robot,id:'drive',name:robot.ssid},{...robot,id:'silent',name:robot.ssid,url:'http://10.0.0.5/'}]);
  toggle();
  assert.deepEqual(Array.from(select.options,o=>o.text),['Team <A> · 192.168.43.1','Team <A> · 10.0.0.5']);
  await launch.onclick();
  assert.equal(status.textContent,'Opening the Driver Station in Drive.');
  select.value='silent';select.onchange();
  await launch.onclick();
  assert.equal(status.textContent,'Torque could not reach the robot at 10.0.0.5.');
});

test('a clipboard response for an old selection cannot overwrite the latest status',async()=>{
  const {clipboard,toggle,select,status,copy,launch} = browser([robot,{...robot,id:'blocked'}]);
  toggle();
  let finish;
  clipboard.writeText=()=>new Promise(resolve=>{finish=resolve;});
  const pending=copy.onclick();
  select.value='blocked';select.onchange();
  await launch.onclick();finish();await pending;
  assert.match(status.textContent,/Allow pop-ups/);
});
