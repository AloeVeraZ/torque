(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.DeckHubTuningSync=api;
})(globalThis,()=>{
  // Row timestamps let a later repair on one computer coexist with an earlier run of a different check.
  function merge(a,b,history){
    const rows={...a?.progress?.rows};
    const stamp=(r,p)=>r?.updatedAt||r?.measuredAt||p?.at||'';
    for(const [id,row] of Object.entries(b?.progress?.rows||{})){
      if(!rows[id]||stamp(row,b.progress)>=stamp(rows[id],a?.progress))rows[id]=row;
    }
    const latest=(a?.progress?.at||'')>(b?.progress?.at||'')?a.progress:b?.progress||a?.progress;
    const runs=new Map();
    for(const r of [...(a?.runs||[]),...(b?.runs||[])])if(r.source==='control-hub')runs.set(JSON.stringify([r.id,r.at,r.session]),r);
    return {config:b?.config||a?.config,progress:latest?{...latest,rows}:null,
      runs:history.sanitize([...runs.values()].sort((x,y)=>x.at.localeCompare(y.at)))};
  }
  function create({target,transfer,storage,history,restore,status,busy}){
    let current='',loaded=false,working=false,retryAt=0,message='',deferred=null;
    const key=t=>'torque-hub-checks:'+JSON.stringify([t.serial,t.setupId,t.config]);
    // What waits for the hub: in the browser's storage, or held here while that is full.
    const held=new Map(),read=k=>held.get(k)||storage.getItem(k),drop=k=>{held.delete(k);storage.removeItem(k);};
    const put=(k,text)=>{try{storage.setItem(k,text);held.delete(k);}catch{held.set(k,text);}};
    const pending=k=>{try{return JSON.parse(read(k)||'null');}catch{drop(k);return null;}};
    async function tick(update){
      const t=target(),k=t&&key(t),session=t&&JSON.stringify([k,t.connection]);
      if(current!==session){current=session;loaded=false;retryAt=0;message='';deferred=null;}
      if(!t){status('');return;}
      try{
        if(update){put(k,JSON.stringify(merge(pending(k),{...update,config:t.config},history)));retryAt=0;}
        status(message);
        if(working||performance.now()<retryAt)return;
        if(deferred&&!busy()){const saved=deferred;deferred=null;restore(saved,t);}
        if(loaded&&!read(k))return;
        working=true;
        try{
          const still=()=>{const v=target();return v&&key(v)===k&&v.connection===t.connection;};
          const {record}=await transfer('tuning-read',t);
          if(!still())return;
          const local=pending(k),snapshot=read(k);
          const combined=merge(record,local||{config:t.config},history);
          if(local){
            await transfer('tuning-write',{...t,record:combined});
            if(!still())return;
            if(read(k)===snapshot)drop(k);
          }
          loaded=true;
          if(record){if(busy())deferred=combined;else restore(combined,t);}
          message=record||local?'Checks synced to Control Hub over USB.':'Control Hub ready for checkpoints.';
        }finally{working=false;}
      }catch(e){if(current!==session)return;loaded=false;retryAt=performance.now()+10000;message='USB sync will retry. '+(e.message||e);}
      status(message);
    }
    return tick;
  }
  return {merge,create};
});
