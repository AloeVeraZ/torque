// The cable pulled while Drive's Driver Station is on it: Drive carries on over the same robot's Wi-Fi when this computer is on its
// network, now or later, as wifiHandoff in src/main.cjs. Nothing here starts an op mode: Drive opens a new Driver Station with nothing chosen.
const LOOKING='The cable was unplugged. Looking for the robot over Wi-Fi.';
const ON='Connected over Wi-Fi.',ENDED='The robot stopped its op mode when the cable was unplugged. To run it again, choose it and press INIT.';
const HUB='192.168.43.1';
// The FTC SDK stops the op mode 2 s after it last heard its Driver Station. A new one that joined sooner would keep it running, as the
// robot can't tell the cable's from Wi-Fi's, so Torque stays quiet for 3 s and what it then says is true. SOON: how long it looks often.
const QUIET=3000,SOON=10000;
// The helper's own refusals (src/onbot/TorqueLink.java), which don't say what to do.
const HELD=/^(The robot is in use over its USB cable|Another Driver Station is using Torque's Wi-Fi link on this robot)\.$/;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),text=v=>typeof v==='string'?v:'';

// drive: web/station.js. saved(serial): {own, all}, the addresses saved for that hub and for every FTC robot. ping and rcInfo only ask an
// address; missing(host) says a robot there has no Torque Wi-Fi link; plug is what the cable's wait says; carrier(host) is the runtime's;
// open(carrier,{host,name,network,carried,ended}) opens Drive's station on it without changing the page; back(serial) puts it on the cable.
export function unplug({drive,devices,saved,ping,rcInfo,missing,plug,carrier,open,back,page,toast}){
  // Who the hub on the cable is: its network's name and password together, as wifiOf in src/robot-link.cjs. Only in memory, never said.
  // carried: the station Drive is on over Wi-Fi since a pull, and that hub's serial.
  let known=null,turn=0,carried=null;
  const keyOf=info=>{const ssid=text(info?.networkName)||text(info?.deviceName),pass=text(info?.passphrase);return ssid&&pass?JSON.stringify([ssid,pass]):null;};
  const there=async serial=>(await devices().catch(()=>[])).some(h=>h.serial===serial);
  // The first of these addresses where that same robot answers; else why not, as far as this hub's own addresses (near) tell:
  // another saved robot answering at its own address is no reason. 192.168.43.1 is every Control Hub's own address.
  const find=async(hosts,near,key)=>{
    const seen=await Promise.all(hosts.map(async h=>{const p=await ping(h).catch(()=>null);
      if(!p?.helper)return p?.robot&&near.includes(h)?{why:missing(h)}:{};
      const other=keyOf(await rcInfo(h).catch(()=>null));
      if(other===key)return {host:h};
      return other&&near.includes(h)?{why:`A different robot answers over Wi-Fi at ${h}. Join this robot’s Wi-Fi, or plug its cable back in.`}:{};}));
    return seen.find(s=>s.host)||seen.find(s=>s.why)||{};
  };
  return {
    learn(c,info){const key=keyOf(info);if(c?.kind==='usb'&&key)known={serial:c.serial,key,name:text(info.deviceName)||text(info.networkName),network:text(info.networkName)||text(info.deviceName)};},
    // Called as the browser says a Control Hub left: which one, it doesn't say.
    async left(){
      const at=drive.current(),hub=known;if(at?.host!=='usb'||hub?.serial!==at.serial)return;
      // Going to these pages already stopped Drive's op mode (station pageChanged): one on there is Torque's own, not one to INIT again.
      const me=++turn,since=Date.now(),ran=!['setup','calibrate','export','simulation'].includes(page())&&drive.busy();let link=null,told=false;
      // Still the same Driver Station waiting for its cable: not closed, not another robot, and this hub isn't back.
      const waiting=async()=>!await there(at.serial)&&me===turn&&drive.current()?.id===at.id;
      const say=said=>{if(page()!=='drive')toast(said);};
      try{
        if(!await waiting())return;
        drive.waiting(LOOKING);say(LOOKING);
        // For as long as that station waits, so joining the robot's Wi-Fi later connects too: often at first, then every 3 s.
        for(;;){
          const {own,all}=saved(at.serial),near=[...own,HUB];
          let {host,why}=await find([...new Set([...near,...all])],near,hub.key);
          if(host)await sleep(Math.max(0,since+QUIET-Date.now()));
          if(!await waiting())return;
          if(host&&!drive.linked()){
            let c;
            // The helper refuses while the cable's relay on the hub is still ending: asked again.
            try{c=await carrier(host);link=await c.robocol();}catch(e){why=HELD.test(e.message)?`${e.message} Disconnect it there, and Torque connects by itself.`:e.message;}
            if(link){
              // Drive's station joins this same link (web/link.js), so it can't fail to open once this one is up.
              if(!await waiting()||drive.linked())return;
              const ended=ran?ENDED:'';
              try{
                if((await open(c,{host,name:hub.name,network:hub.network,carried:ON,ended}))?.opened){carried={id:drive.current()?.id,serial:at.serial};say(ended?`${ON} ${ended}`:ON);}
              }catch(e){toast(e.message);}// the cable's station is closed by then, so the status line can't say it (storage full)
              return;
            }
          }
          // Not found soon: the waiting line says why, or how to connect, and off Drive that is said once.
          const late=Date.now()-since>=SOON;
          if(late&&drive.current()?.id===at.id){drive.waiting(why||'');if(!told){told=true;say(why||plug);}}
          await sleep(late?3000:500);
        }
      }finally{if(me===turn)drive.waiting('');await link?.close().catch(()=>{});}
    },
    // The station can't reach its robot over Wi-Fi, ms since its link went. One carried there gives way to its own cable, if that is in,
    // once the robot has stopped its op mode (QUIET).
    async lost(ms){
      const to=carried,same=()=>carried===to&&drive.current()?.id===to.id&&!drive.linked();
      if(to&&ms<QUIET)to.said='';// a new loss
      if(!to||ms<QUIET||!same()||!await there(to.serial)||!same())return;
      carried=null;// one try at a time
      await back(to.serial).catch(e=>{if(to.said!==e.message)toast(to.said=e.message);});
      // Still on that station (the hub not up yet, or the runtime busy): the next try asks again.
      if(drive.current()?.id===to.id)carried??=to;
    }
  };
}
