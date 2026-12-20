// One Driver Station link to each robot for the whole site, as sharedLink in src/ftc.cjs: the USB relay on the hub passes one station
// at a time and the Wi-Fi helper keeps one queue a tab, so Drive's Driver Station, Setup's short sessions and Torque Debug all ride
// the same link. Each user lets go of only its own listeners; the real link closes once its last user has let go.
const links=new Map(),closing=new Map();

function ended(e,why){
  if(e.done)return;e.done=true;
  if(links.get(e.id)===e)links.delete(e.id);
  for(const u of e.users)u.end(why);
  e.users.clear();
}

async function join(c){
  let e=links.get(c.id);
  // A different carrier for the same id is the hub plugged in again: its old link ends by itself.
  if(!e||e.carrier!==c){
    e={id:c.id,carrier:c,users:new Set(),done:false};
    const entry=e;
    // A link still closing keeps the relay's one place for a moment: the new one waits for it.
    e.ready=(closing.get(c.id)||Promise.resolve()).then(()=>c.robocol()).then(real=>{
      entry.real=real;real.onClose?.(why=>ended(entry,why));return real;
    },err=>{if(links.get(c.id)===entry)links.delete(c.id);throw err;});
    links.set(c.id,e);
  }
  const real=await e.ready;
  // It ended while this user waited: open a fresh one.
  if(e.done)return join(c);
  const offs=new Set(),closes=new Set();let gone=false;
  const u={end(why){if(gone)return;gone=true;for(const off of offs)off();offs.clear();for(const fn of closes)try{fn(why);}catch{}closes.clear();}};
  e.users.add(u);
  // send carries Driver Station packets: it can MOVE THE ROBOT.
  return {
    send:bytes=>{if(!gone)real.send(bytes);},
    onPacket(fn){if(gone)return()=>{};const off=real.onPacket(fn),once=()=>{off();offs.delete(once);};offs.add(once);return once;},
    onClose(fn){if(gone)fn();else closes.add(fn);},
    async close(){
      if(gone)return;u.end();e.users.delete(u);
      if(e.users.size||e.done)return;
      e.done=true;if(links.get(e.id)===e)links.delete(e.id);
      const shut=Promise.resolve().then(()=>real.close()).catch(()=>{});
      closing.set(e.id,shut);await shut;if(closing.get(e.id)===shut)closing.delete(e.id);
    }
  };
}

// A carrier like c whose robocol() joins the one real link for c.id.
export function shared(c){return {...c,robocol:()=>join(c)};}
