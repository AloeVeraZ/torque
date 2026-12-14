// The build prepends an integrity manifest and a content-specific version. A failed
// download cannot supersede a working offline copy. Never cache projects or robot traffic.
const scope=self.registration.scope, prefix='torque:'+scope+':', name=prefix+version;
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(name);
  const entries=Object.entries(assets);
  while(entries.length){
    await Promise.all(entries.splice(0,12).map(async([path,integrity])=>{
      const url=new URL(path,scope);
      const response=await fetch(url,{integrity,cache:'reload',credentials:'omit',redirect:'error'});
      if(!response.ok)throw Error(path);
      await cache.put(url,response);
    }));
  }
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==name)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||!request.url.startsWith(scope))return;
  const file=request.url.slice(scope.length).split('?')[0]||'index.html';
  if(!Object.hasOwn(assets,file))return;
  event.respondWith((async()=>{
    const hit=await (await caches.open(name)).match(new URL(file,scope));
    if(!hit)return fetch(request);
    // Chromium requests ranges for offline video.
    const range=request.headers.get('Range')?.match(/^bytes=(\d+)-(\d*)$/);
    if(!range)return hit;
    const data=await hit.blob(), start=Number(range[1]), end=Math.min(Number(range[2]||data.size-1),data.size-1);
    if(start>end)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+data.size}});
    return new Response(data.slice(start,end+1),{status:206,headers:{'Content-Type':data.type,'Content-Length':String(end-start+1),'Content-Range':'bytes '+start+'-'+end+'/'+data.size}});
  })());
});
