// The build prepends the SHA-256 manifest and content version. Only manifest URLs
// enter the cache. Project files and requests to robots never go through it.
const scope=self.registration.scope, prefix='torque:'+scope+':', name=prefix+version;
const manifest=new Map(Object.entries(assets).map(([file,hash])=>[new URL(file,scope).href,hash]));
const downloads=new Map();

// A file unchanged since the previous release is copied from its cache, but only
// when its bytes still hash to the new manifest entry. Anything else is fetched.
async function reuse(url,cache){
  for(const key of await caches.keys()){
    if(!key.startsWith(prefix)||key===name)continue;
    const old=await (await caches.open(key)).match(url);
    if(!old)continue;
    const bytes=await old.arrayBuffer(),sum=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    if('sha256-'+btoa(String.fromCharCode(...sum))!==manifest.get(url))continue;
    await cache.put(url,new Response(bytes,{headers:old.headers}));
    return true;
  }
  return false;
}
async function fetched(url){
  const response=await fetch(url,{integrity:manifest.get(url),cache:'reload',credentials:'omit',redirect:'error'});
  if(response.status!==200)throw Error('Incomplete download: '+url);
  return new Response(await response.blob(),{headers:response.headers});
}
// Rejects unless the file is saved. One that arrived but could not be saved (full storage) comes with the error, for serve().
function download(url,cache){
  if(!downloads.has(url)){
    downloads.set(url,(async()=>{
      if(await reuse(url,cache).catch(()=>false))return;
      const file=await fetched(url);
      await cache.put(url,file.clone()).catch(()=>{throw Object.assign(Error('Could not save '+url),{file});});
    })().finally(()=>downloads.delete(url)));
  }
  return downloads.get(url);
}

let checking;
function verify(){
  return checking??=(async()=>{
    const cache=await caches.open(name);
    const saved=new Set((await cache.keys()).map(request=>request.url));
    const missing=[...manifest.keys()].filter(url=>!saved.has(url));
    while(missing.length)await Promise.all(missing.splice(0,12).map(url=>download(url,cache)));
  })().finally(()=>{checking=undefined;});
}

// Installation alone never replaces the worker used by a running app.
self.addEventListener('install',event=>event.waitUntil(verify()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  // Oldest first. A cache made after this one belongs to a newer version still downloading or waiting, which clears up in its turn.
  const keys=await caches.keys();
  for(const key of keys.slice(0,Math.max(0,keys.indexOf(name))))if(key.startsWith(prefix))await caches.delete(key);
  await self.clients.claim();
})()));
// refresh.html, and tabs from builds before the Update button, still ask to activate only when alone.
async function activateIdle(source,port){
  async function alone(){
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const tabs=clients.filter(client=>client.url.startsWith(scope));
    return tabs.length===1&&tabs[0].id===source.id&&tabs[0].visibilityState==='visible'&&tabs[0].focused;
  }
  try{
    if(!await alone())return port.postMessage('busy');
    await verify();
    const confirmed=await new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(false),2000);
      port.onmessage=event=>{clearTimeout(timer);resolve(event.data==='activate');};
      port.postMessage('ready');
    });
    if(confirmed&&await alone())return await self.skipWaiting();
  }catch{ /* Keep the working cache if the staged update cannot activate. */ }
  port.postMessage('busy');
}
self.addEventListener('message',event=>{
  if(!event.source?.url?.startsWith(scope)||!event.ports?.[0])return;
  if(event.data==='torque-activate-idle')return event.waitUntil(activateIdle(event.source,event.ports[0]));
  // The bar's Update button: every open tab saves and reloads itself on controllerchange.
  if(event.data==='torque-update')return event.waitUntil(verify().then(()=>self.skipWaiting()).catch(()=>event.ports[0].postMessage('failed')));
  if(event.data!=='torque-check-cache')return;
  const reply=ok=>event.ports[0].postMessage({ok,version});
  event.waitUntil(verify().then(()=>reply(true),()=>reply(false)));
});

async function serve(url,range){
  let file,data;
  try{
    const cache=await caches.open(name);
    file=await cache.match(url);
    if(file){
      try{data=await file.blob();}
      catch{
        // A broken body still appears in cache.keys(). Evict it so verify()
        // cannot report Ready offline after a failed repair.
        await cache.delete(url);
      }
    }
    if(!data){
      // Fetch the complete version-pinned file, never the request's range, query or cookies.
      await download(url,cache);
      file=await cache.match(url);
      data=await file.blob();
    }
  }catch(error){
    // Storage that can't be read or is full: the checked download itself.
    file=error?.file?.clone()||await fetched(url);
    data=await file.blob();
  }
  // Never the cached response itself: Chrome can clear up this worker's memory while one is still on its way to the page, and the
  // page then loses the file (net::ERR_ABORTED). A blob does not depend on the worker.
  if(!range)return new Response(data,{headers:file.headers});
  const parts=/^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  const invalid=()=>new Response(null,{status:416,headers:{'Content-Range':'bytes */'+data.size}});
  if(!parts||!parts.slice(1).every(n=>Number.isSafeInteger(Number(n))))return invalid();
  const start=parts[1]?Number(parts[1]):Math.max(0,data.size-Number(parts[2]));
  const end=parts[1]&&parts[2]?Math.min(Number(parts[2]),data.size-1):data.size-1;
  if(start>end)return invalid();
  return new Response(data.slice(start,end+1),{status:206,headers:{'Content-Type':data.type,'Content-Length':String(end-start+1),'Content-Range':'bytes '+start+'-'+end+'/'+data.size}});
}
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||!request.url.startsWith(scope))return;
  const url=request.url.split(/[?#]/,1)[0];
  const key=url===scope?new URL('index.html',scope).href:url;
  if(manifest.has(key))event.respondWith(serve(key,request.headers.get('Range')));
});
