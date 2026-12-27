'use strict';
// In-memory worker, browser and cache. No server, real browser or network.
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const scope='https://example.invalid/torque/';
const source=file=>fs.readFileSync(require.resolve('../web/'+file),'utf8');

function worker(assets={'index.html':'sha256-html','boot.js':'sha256-js','video.webm':'sha256-video'},stored={}){
  const events={}, files=new Map(), requests=[], deleted=[];
  // state.broken: the storage calls that fail now, as when a browser's storage is damaged or full.
  const works=call=>{if(state.broken.includes(call))throw new DOMException(call,'QuotaExceededError');};
  const store=map=>({
    keys:async()=>Array.from(map.keys(),url=>({url})),
    delete:async url=>map.delete(url),
    put:async(url,response)=>{works('put');map.set(url,response);},
    match:async url=>{works('match');return map.get(url)?.clone();}
  });
  const cache=store(files);
  // Earlier releases' caches, by name, as {url: body}.
  const others=Object.fromEntries(Object.entries(stored).map(([key,entries])=>
    [key,store(new Map(Object.entries(entries).map(([url,body])=>[url,new Response(body)])))]));
  const caches={
    open:async name=>works('open')||name==='torque:'+scope+':current'?cache:others[name]??store(new Map()),
    keys:async()=>['torque:'+scope+':old','torque:'+scope+':current','torque:other:current','projects',...state.newer],
    delete:async key=>deleted.push(key)
  };
  const self={registration:{scope},addEventListener:(type,handler)=>events[type]=handler,
    clients:{claim(){},matchAll:async()=>state.tabs},skipWaiting:async()=>{state.activated=true;}};
  const state={offline:false,broken:[],newer:[]};
  async function fetch(url,options){
    requests.push(url);
    assert.equal(options.integrity,assets[url.slice(scope.length)]);
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.equal(options.cache,'reload');
    if(state.offline)throw Error('Offline');
    return new Response('0123456789');
  }
  vm.runInNewContext(source('sw.js'),{self,caches,assets,version:'current',URL,Response,fetch,setTimeout,clearTimeout,crypto,btoa});
  function fire(type,params){
    let pending;
    const record=promise=>pending=promise;
    events[type]({waitUntil:record,respondWith:record,...params});
    return pending;
  }
  function get(url,range,method='GET'){
    return fire('fetch',{request:{method,url,headers:new Headers(range?{Range:range}:{})}});
  }
  async function check(){
    let result;
    await fire('message',{data:'torque-check-cache',source:{url:scope},ports:[{postMessage:message=>result=message.ok}]});
    return result;
  }
  return {files,requests,deleted,state,fire,get,check};
}

test('install and offline validation repair only missing manifest files, including an evicted cache',async()=>{
  const {fire,files,requests,state,check,deleted}=worker();
  await fire('install');
  assert.equal(files.size,3);
  assert.deepEqual(deleted,[]);
  await fire('activate');
  assert.deepEqual(deleted,['torque:'+scope+':old']);
  state.offline=true;
  assert.equal(await check(),true);
  assert.equal(requests.length,3);
  files.delete(scope+'boot.js');
  files.set(scope+'unexpected',new Response('unrelated'));
  assert.equal(await check(),false);
  state.offline=false;
  requests.length=0;
  assert.deepEqual(await Promise.all([check(),check()]),[true,true]);
  assert.deepEqual(requests,[scope+'boot.js']);
  files.clear();
  assert.equal(await check(),true);
  assert.equal(files.size,3);
});

test('a new release copies files whose bytes still match and downloads the changed ones',async()=>{
  const sri=text=>'sha256-'+require('node:crypto').createHash('sha256').update(text).digest('base64');
  // The previous build had the same model; boot.js changed and the old copy of index.html is damaged.
  const assets={'model.glb.gz':sri('same model'),'boot.js':sri('0123456789'),'index.html':sri('0123456789')};
  const old={[scope+'model.glb.gz']:'same model',[scope+'boot.js']:'old boot',[scope+'index.html']:'damaged'};
  const {fire,files,requests}=worker(assets,{['torque:'+scope+':old']:old,'torque:other:old':{[scope+'boot.js']:'0123456789'}});
  await fire('install');
  assert.deepEqual(requests.sort(),[scope+'boot.js',scope+'index.html']);
  assert.equal(await files.get(scope+'model.glb.gz').text(),'same model');
});

test('failed installation cannot delete the working cache or serve an unchecked response',async()=>{
  const {state,fire,deleted,get,files}=worker();
  state.offline=true;
  await assert.rejects(fire('install'),/Offline/);
  await assert.rejects(get(scope+'boot.js?stale'),/Offline/);
  assert.deepEqual(deleted,[]);
  assert.equal(files.size,0);
});

test('a file is served from the checked download when the cache cannot be opened, read or written, and never counts as saved',async()=>{
  for(const call of ['open','match','put','body']){
    const {get,check,state,files,requests}=worker();
    if(call==='body')files.set(scope+'boot.js',new Response(new ReadableStream({pull(c){c.error(Error('Damaged'));}})));
    else state.broken=[call];
    assert.equal(await (await get(scope+'boot.js')).text(),'0123456789',call);
    assert.deepEqual(requests,[scope+'boot.js'],call+': downloaded once');
    if(call==='body'){
      state.offline=true;
      assert.equal(await (await get(scope+'boot.js')).text(),'0123456789','the repaired copy is available offline');
      assert.equal(requests.length,1);
      continue;
    }
    // Two requests for one file can share a download. Each still gets all of it.
    const pair=await Promise.all([get(scope+'video.webm'),get(scope+'video.webm','bytes=2-5')]);
    assert.deepEqual(await Promise.all(pair.map(response=>response.text())),['0123456789','2345'],call);
    assert.equal(pair[1].status,206);
    if(call!=='match')assert.equal(await check(),false,call);
    state.offline=true;
    await assert.rejects(get(scope+'boot.js'),/Offline/);
  }
});

test('a damaged cached file cannot count as ready offline while repair is impossible',async()=>{
  const {fire,state,get,check,files}=worker();
  await fire('install');
  files.set(scope+'boot.js',new Response(new ReadableStream({pull(c){c.error(Error('Damaged'));}})));
  state.offline=true;
  await assert.rejects(get(scope+'boot.js'),/Offline/);
  assert.equal(await check(),false);
  state.offline=false;
  assert.equal(await check(),true);
});

test('a full disk fails the installation, so an incomplete version never waits for Update',async()=>{
  const {fire,state,files}=worker();
  state.broken=['put'];
  await assert.rejects(fire('install'));
  assert.equal(files.size,0);
});

test('a served file does not depend on the cached response, which Chrome can drop while it is still on its way',async()=>{
  const {fire,get,files}=worker();
  await fire('install');
  let served;
  const saved=files.get(scope+'boot.js');
  saved.clone=()=>served=new Response('0123456789',{headers:{'Content-Type':'text/javascript'}});
  const response=await get(scope+'boot.js');
  assert.notEqual(response,served);
  assert.equal(response.headers.get('Content-Type'),'text/javascript');
  assert.equal(await response.text(),'0123456789');
});

test('taking over keeps the files of a newer version that is still downloading or waiting',async()=>{
  const {fire,deleted,state}=worker();
  state.newer=['torque:'+scope+':newer'];
  await fire('activate');
  assert.deepEqual(deleted,['torque:'+scope+':old']);
});

test('only exact manifest GETs trigger a complete integrity-pinned download, including range misses',async()=>{
  const {get,requests,state}=worker();
  for(const bad of ['https://example.invalid/other/','http://192.168.43.1/',scope+'%zz',scope+'../boot.js',scope+'constructor']){
    assert.equal(get(bad),undefined);
  }
  assert.equal(get(scope+'boot.js',null,'POST'),undefined);
  assert.deepEqual(requests,[]);
  const partial=await get(scope+'video.webm?query','bytes=2-5');
  assert.equal(partial.status,206);
  assert.equal(await partial.text(),'2345');
  assert.equal(partial.headers.get('Content-Range'),'bytes 2-5/10');
  assert.deepEqual(requests,[scope+'video.webm']);
  await get(scope+'?launch');
  assert.equal(requests.at(-1),scope+'index.html');
  state.offline=true;
  assert.equal(await (await get(scope+'video.webm','bytes=-3')).text(),'789');
  for(const range of ['bytes=-','bytes=1-0','bytes=10-','bytes=0-3,4-5','bytes=-0']){
    assert.equal((await get(scope+'video.webm',range)).status,416);
  }
  assert.equal(await (await get(scope+'video.webm')).text(),'0123456789');
});

test('only a single visible tab can activate a verified waiting worker after confirming it is still idle',async()=>{
  const {state,fire,files}=worker();
  const source={url:scope,id:'a',focused:true,visibilityState:'visible'},other={...source,id:'b'};
  const request=confirm=>fire('message',{data:'torque-activate-idle',source,ports:[{
    postMessage(message){if(message==='ready')this.onmessage({data:confirm()});}
  }]});
  state.tabs=[source,other];
  await request(()=>assert.fail('Two clients'));
  state.tabs=[source];
  await request(()=>'busy');
  await request(()=>{state.tabs.push(other);return 'activate';});
  state.tabs=[source];state.offline=true;files.clear();
  await request(()=>assert.fail('Incomplete cache'));
  assert.ok(!state.activated);
  state.offline=false;
  await request(()=>'activate');
  assert.ok(state.activated);
});

test('the Update button activates a verified waiting worker with other tabs open, and reports a failed check',async()=>{
  const {state,fire,files}=worker();
  const source={url:scope,id:'a'},replies=[];
  const request=()=>fire('message',{data:'torque-update',source,ports:[{postMessage:message=>replies.push(message)}]});
  state.tabs=[source,{...source,id:'b'}];state.offline=true;
  await request();
  assert.deepEqual(replies,['failed']);assert.ok(!state.activated);
  state.offline=false;
  await request();
  assert.equal(files.size,3);assert.deepEqual(replies,['failed']);assert.ok(state.activated);
});

function browser(){
  const notes={'#web-cache-note':{}};
  const registration=new EventTarget();
  let count=0,ok=true;
  const worker=Object.assign(new EventTarget(),{
    state:'activated',
    postMessage(type,[port]){
      assert.equal(type,'torque-check-cache');
      port.postMessage({ok});
    }
  });
  registration.active=worker;
  registration.update=async()=>{};
  const navigator={serviceWorker:Object.assign(new EventTarget(),{async register(){count++;return registration;}})};
  const document=Object.assign(new EventTarget(),{querySelector:selector=>selector.split(',').map(id=>notes[id]).find(Boolean),
    visibilityState:'visible',hasFocus:()=>true,body:{}});
  const window=new EventTarget(),intervals=new Map(),clock={time:0,now:()=>clock.time},location={href:scope,reloads:0,reload(){this.reloads++;}};
  // The 60 s takeover fallback is kept here, to run by hand, instead of holding the test open.
  const fallbacks=new Set();
  const later=(fn,ms)=>{if(ms<60000)return setTimeout(fn,ms);const t={fn};fallbacks.add(t);return t;};
  const cancel=t=>fallbacks.has(t)?fallbacks.delete(t):clearTimeout(t);
  const context={document,window,navigator,MessageChannel,setTimeout:later,clearTimeout:cancel,URL,Date:clock,location,confirm:()=>window.answer,
    setInterval(fn,ms){intervals.set(ms,fn);return ms;},clearInterval(ms){intervals.delete(ms);}};
  vm.runInNewContext(source('offline.js').replace('export const offline','globalThis.offline'),context);
  return {offline:context.offline,notes,registration,worker,navigator,document,window,intervals,clock,location,fallbacks,count:()=>count,valid:value=>ok=value};
}

test('startup waits for first activation, checks once and renders on Drive after the welcome page',async()=>{
  const {offline,notes,registration,worker,count}=browser();
  registration.active=null;
  registration.installing=worker;
  worker.state='installing';
  const start=offline.start();
  assert.equal(offline.start(),start);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(notes['#web-cache-note'].textContent,/Saving/);
  registration.active=worker;
  registration.installing=null;
  worker.state='activated';
  worker.dispatchEvent(new Event('statechange'));
  await start;
  assert.equal(notes['#web-cache-note'].textContent,'Ready offline');
  delete notes['#web-cache-note'];
  notes['#web-offline']={};
  offline.render();
  assert.equal(notes['#web-offline'].textContent,'Ready offline');
  assert.equal(count(),1);
});

test('failed checks report missing files, retry recovers and update failure preserves a working copy',async()=>{
  const {offline,notes,registration,valid}=browser();
  valid(false);
  await offline.start();
  assert.match(notes['#web-cache-note'].textContent,/couldn’t save/);
  valid(true);
  assert.equal((await offline.check()).status,'current');
  registration.update=async()=>{throw Error('Offline');};
  assert.match((await offline.check()).message,/Reconnect/);
  assert.equal(notes['#web-cache-note'].textContent,'Ready offline');
  registration.update=async()=>{registration.waiting={};};
  assert.match((await offline.check()).message,/Select Update in the bar/);
});

test('a first copy that was cut off, or whose worker never arrived, is saved again on reconnecting',async()=>{
  for(const cut of ['file','worker']){
    const {offline,notes,registration,worker,navigator,window,count}=browser(),register=navigator.serviceWorker.register;
    const button=notes['#web-update']={},toasts=[];window.toast=text=>toasts.push(text);
    navigator.serviceWorker.getRegistration=async()=>undefined;
    if(cut==='worker')navigator.serviceWorker.register=async()=>{throw Error('Offline');};
    else{registration.active=null;registration.installing=worker;worker.state='installing';}
    const start=offline.start();
    await new Promise(resolve=>setImmediate(resolve));
    if(cut==='file'){
      // The browser drops a registration whose first install failed.
      registration.installing=null;worker.state='redundant';worker.dispatchEvent(new Event('statechange'));
    }
    await start;
    assert.match(notes['#web-cache-note'].textContent,/couldn’t save/);
    // Nobody pressed the icon, so nothing pops up. A press that fails again says so in words, once, after "Saving…".
    assert.deepEqual(toasts,[]);
    const settle=()=>new Promise(resolve=>setTimeout(resolve,20));
    registration.active=null;
    navigator.serviceWorker.register=async()=>{
      await settle();
      if(cut==='worker')throw Error('Offline');
      registration.installing=worker;worker.state='installing';return registration;
    };
    button.onclick();await settle();await settle();
    if(cut==='file'){registration.installing=null;worker.state='redundant';worker.dispatchEvent(new Event('statechange'));await settle();}
    assert.equal(toasts.length,2,cut);assert.match(toasts[0],/^Saving Torque/);assert.match(toasts[1],/couldn’t save/);
    navigator.serviceWorker.register=()=>{worker.state='activated';registration.active=worker;return register();};
    window.dispatchEvent(new Event('online'));
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.equal(notes['#web-cache-note'].textContent,'Ready offline',cut);
    assert.equal(count(),cut==='file'?2:1);
    await button.onclick();await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(toasts.at(-1),'Torque is up to date.');
  }
});

test('a press during a download says so, one that is cut off is never called up to date, and a ready build is announced once in words',async()=>{
  const {offline,notes,registration,window}=browser();
  const button=notes['#web-update']={},toasts=[],settle=()=>new Promise(resolve=>setTimeout(resolve,20));
  await offline.start();await offline.check();
  const download=()=>{
    const next=Object.assign(new EventTarget(),{state:'installing'});
    next.become=state=>{next.state=state;registration.installing=null;registration.waiting=state==='installed'?next:null;next.dispatchEvent(new Event('statechange'));};
    registration.installing=next;registration.dispatchEvent(new Event('updatefound'));
    return next;
  };
  window.toast=text=>toasts.push(text);
  registration.update=async()=>{if(!registration.installing)download();};
  button.onclick();await settle();
  assert.match(toasts.pop(),/is downloading\. The icon turns red/);assert.equal(button.title,'Check for updates');
  registration.installing.become('redundant');await settle();
  assert.match(toasts.pop(),/could not finish downloading/);assert.equal(button.title,'Check for updates');
  // The five-minute check failing the same way says nothing by itself.
  await offline.check();registration.installing.become('redundant');await settle();
  assert.deepEqual(toasts,[]);
  // One that fails before the press is answered.
  registration.update=async()=>download().become('redundant');
  button.onclick();await settle();
  assert.match(toasts.pop(),/could not finish downloading/);assert.deepEqual(toasts,[]);
  // Found before the app has a toast: said once it does, and only once.
  delete window.toast;
  registration.update=async()=>{};download().become('installed');await offline.check();
  assert.equal(button.title,'Update');
  window.toast=text=>toasts.push(text);
  offline.render();offline.render();await offline.check();
  assert.deepEqual(toasts,['A new version of Torque is ready. Select Update in the bar to use it.']);
  // A takeover that fails says so and gives the button back.
  registration.waiting.postMessage=(type,[port])=>port.postMessage('failed');
  button.onclick();await settle();
  assert.match(toasts.at(-1),/could not finish downloading/);assert.equal(button.disabled,false);
});

test('an update refused while the robot is written shows why and keeps the Update button',async()=>{
  const {offline,notes,navigator,window,location}=browser();
  const button=notes['#web-update']={},toasts=[],settle=()=>new Promise(resolve=>setTimeout(resolve,20));
  await offline.start();
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
  window.toast=text=>toasts.push(text);window.TorqueLeaving=async()=>{throw Error('Still working on the robot.');};
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));await settle();
  assert.deepEqual(toasts,['Still working on the robot.']);assert.equal(location.reloads,0);assert.equal(button.title,'Update');
});
test('Update pressed while the robot is written never asks the new version to take over',async()=>{
  const {offline,registration,notes,window,location}=browser(),button=notes['#web-update']={},toasts=[],settle=()=>new Promise(resolve=>setTimeout(resolve,20));
  await offline.start();let asked=0,left=0;registration.waiting={postMessage(){asked++;}};await offline.check();
  window.toast=text=>toasts.push(text);window.TorqueWriting=()=>'Still writing.';window.TorqueLeaving=async()=>{left++;};
  button.onclick();await settle();
  assert.deepEqual([toasts.at(-1),asked,left,location.reloads,button.title,button.disabled],['Still writing.',0,0,0,'Update',false]);
});

test('online, visible, restored and periodic checks share one update request at a time',async()=>{
  const {offline,registration,document,window,intervals}=browser();
  let updates=0;
  registration.update=async()=>{updates++;};
  await offline.start();await offline.check();
  assert.equal(updates,1);
  window.dispatchEvent(new Event('online'));await offline.check();
  assert.equal(updates,2);
  document.dispatchEvent(new Event('visibilitychange'));await offline.check();
  assert.equal(updates,3);
  window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));await offline.check();
  assert.equal(updates,4);
  intervals.get(5*60*1000)();await offline.check();
  assert.equal(updates,5);
});

test('Update turns red only for a waiting build, saves before reloading and every tab reloads on a real takeover',async()=>{
  const {offline,notes,registration,navigator,window,location}=browser();
  const settle=()=>new Promise(resolve=>setTimeout(resolve,450));
  const button=notes['#web-update']={};
  await offline.start();
  assert.equal(button.ariaLabel,'Up to date');assert.equal(button.className,'more');
  // A first install's claim is not an update.
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));await settle();
  assert.equal(location.reloads,0);
  // Another tab's update leaves a temporary session alone until its student presses Update.
  window.TorqueTemporary={};
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));await settle();
  assert.equal(location.reloads,0);assert.equal(button.ariaLabel,'Update');assert.equal(button.className,'more ready');
  delete window.TorqueTemporary;
  let asked=0;
  registration.waiting={postMessage(type,[port]){assert.equal(type,'torque-update');asked++;port.close();}};
  await offline.check();
  assert.equal(button.ariaLabel,'Update');
  assert.equal(notes['#web-cache-note'].textContent,'Ready offline');
  // Opt out: Cancel changes nothing.
  window.TorqueTemporary={};window.answer=false;
  button.onclick();
  assert.equal(asked,0);
  window.answer=true;button.onclick();
  assert.equal(asked,1);assert.equal(button.disabled,true);
  delete window.TorqueTemporary;
  // A folder save in flight finishes first; a failed one keeps the tab and its button.
  let flushes=0;
  window.TorqueWorkspace={dirty:true,async flush(){flushes++;throw Error('Denied');}};
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));await settle();
  assert.equal(location.reloads,0);assert.equal(flushes,1);
  registration.waiting=null;offline.render();
  assert.equal(button.ariaLabel,'Update');assert.equal(button.disabled,false);
  window.TorqueWorkspace={dirty:true,async flush(){flushes++;this.dirty=false;}};
  button.onclick();await settle();
  assert.equal(location.reloads,1);assert.equal(flushes,2);
});

test('a tab using a robot waits for its student, and Update stops the robot before letting go of the hub',async()=>{
  const {offline,notes,navigator,window,location}=browser();
  const settle=()=>new Promise(resolve=>setTimeout(resolve,450));
  const button=notes['#web-update']={};
  await offline.start();
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));await settle();
  // Another tab's update never reloads this one while its Driver Station or Torque Debug is open.
  window.TorqueRobotBusy=()=>true;
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));await settle();
  assert.equal(location.reloads,0);assert.equal(button.ariaLabel,'Update');
  const order=[];
  window.TorqueUsb={async release(){order.push('release');}};
  // A stop that fails keeps the tab and its button instead of reloading.
  window.TorqueLeaving=async()=>{throw Error('Stop failed');};
  button.onclick();await settle();
  assert.equal(location.reloads,0);assert.equal(button.disabled,false);assert.deepEqual(order,[]);
  window.TorqueLeaving=async()=>{order.push('stop');};
  button.onclick();await settle();
  assert.deepEqual(order,['stop','release']);assert.equal(location.reloads,1);
});

test('Update in a temporary session offers a robot folder first, and Not now gives the old warning',async()=>{
  const {offline,notes,registration,window}=browser();
  const button=notes['#web-update']={};
  await offline.start();
  let asked=0,prompts=0,answer;
  registration.waiting={postMessage(type,[port]){asked++;port.close();}};
  await offline.check();
  window.TorqueTemporary={};
  // As the real prompt (web/startup.js): 'later' when closed, and no answer at all once it reopens Torque in a folder.
  window.TorqueSavePrompt=()=>{prompts++;return answer==='later'?Promise.resolve('later'):new Promise(()=>{});};
  // Saving to a folder reopens Torque itself: no warning, no update from this press.
  window.answer=true;
  void button.onclick();await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(prompts,1);assert.equal(asked,0);
  // Not now, then Cancel on the warning, changes nothing; Not now, then OK, updates as before.
  answer='later';window.answer=false;
  await button.onclick();
  assert.equal(prompts,2);assert.equal(asked,0);
  window.answer=true;
  await button.onclick();
  assert.equal(prompts,3);assert.equal(asked,1);
});

test('a reload Torque starts itself takes a waiting build with it, and a failed takeover reloads on the old one',async()=>{
  const {offline,registration,location,notes}=browser();
  notes['#web-update']={};
  await offline.start();
  offline.reloadInto();
  assert.equal(location.reloads,1,'nothing waiting: a plain reload');
  let reply;
  registration.waiting={postMessage(type,[port]){assert.equal(type,'torque-update');reply=port;}};
  offline.reloadInto();
  assert.equal(location.reloads,1,'the takeover reloads the tab');
  reply.postMessage('failed');await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(location.reloads,2);
});

test('Update on a page loaded without a worker (Ctrl+Shift+R) reloads on the takeover, and one that never comes reloads after 60 s',async()=>{
  for(const comes of [true,false]){
    const {offline,notes,registration,navigator,location,fallbacks}=browser();
    const button=notes['#web-update']={};
    await offline.start();
    registration.waiting={postMessage(type,[port]){assert.equal(type,'torque-update');port.close();}};
    await offline.check();
    button.onclick();
    assert.equal(button.disabled,true);assert.equal(fallbacks.size,1);
    if(comes){
      navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));await new Promise(resolve=>setTimeout(resolve,20));
      assert.equal(fallbacks.size,0,'the takeover cancels the fallback');
    }else{for(const t of fallbacks)t.fn();await new Promise(resolve=>setTimeout(resolve,20));}
    assert.equal(location.reloads,1);
  }
});

test('the 60 s fallback saves and stops the robot first, and never reloads while a robot is driven',async()=>{
  const {offline,notes,registration,window,location,fallbacks}=browser();
  const button=notes['#web-update']={};
  await offline.start();
  registration.waiting={postMessage(type,[port]){port.close();}};
  await offline.check();
  const order=[],toasts=[];
  window.TorqueSaveNow=()=>{order.push('save');return true;};
  window.TorqueLeaving=async()=>{order.push('stop');};
  window.TorqueUsb={async release(){order.push('release');}};
  window.toast=message=>toasts.push(message);
  // Still driving: no reload, and Update waits for the student.
  window.TorqueRobotBusy=()=>true;
  button.onclick();
  for(const t of [...fallbacks])t.fn();fallbacks.clear();await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(location.reloads,0);assert.deepEqual(order,[]);
  assert.equal(button.disabled,false);assert.equal(button.ariaLabel,'Update');
  assert.match(toasts[0],/Stop the robot, then select Update in the bar/);
  // Stopped: the fallback goes through the same save and stop as Update.
  window.TorqueRobotBusy=()=>false;
  button.onclick();
  for(const t of [...fallbacks])t.fn();fallbacks.clear();await new Promise(resolve=>setTimeout(resolve,20));
  assert.deepEqual(order,['save','stop','release']);assert.equal(location.reloads,1);
});

test('a refused save keeps the tab and its Update button instead of reloading',async()=>{
  const {offline,notes,registration,navigator,window,location}=browser();
  const button=notes['#web-update']={};
  await offline.start();
  registration.waiting={postMessage(type,[port]){port.close();}};
  await offline.check();
  window.TorqueSaveNow=()=>false;
  let stopped=0;window.TorqueLeaving=async()=>{stopped++;};
  button.onclick();
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(location.reloads,0);assert.equal(stopped,0);assert.equal(button.disabled,false);assert.equal(button.ariaLabel,'Update');
  window.TorqueSaveNow=()=>true;
  button.onclick();
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(location.reloads,1);
});

test('an offline registration error can still validate the previous worker for this site only',async()=>{
  for(const same of [true,false]){
    const {navigator,registration,offline,notes}=browser();
    registration.scope=same?scope:'https://example.invalid/';
    navigator.serviceWorker.register=async()=>{throw Error('Offline');};
    navigator.serviceWorker.getRegistration=async()=>registration;
    await offline.start();
    assert.equal(notes['#web-cache-note'].textContent==='Ready offline',same);
  }
});
