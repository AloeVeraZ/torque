// The cable pulled while Drive's Driver Station is on it: Drive carries on over the same robot's Wi-Fi when this computer is on its
// network, now or later, as wifiHandoff in src/main.cjs. Nothing here starts an op mode: Drive opens a new Driver Station with nothing chosen.
const LOOKING='The cable was unplugged. Looking for the robot over Wi-Fi.';
const ON='Connected over Wi-Fi.',ENDED='The robot stopped its op mode when the cable was unplugged. To run it again, choose it and press INIT.';
// A Control Hub, then a Robot Controller phone, on the Wi-Fi it makes itself.
const HUB='192.168.43.1',OWN=[HUB,'192.168.49.1'];
// Another Driver Station would close Configure Robot with changes in it: said once, with the way to keep them and the way on.
const UNSAVED='Your configuration changes are not saved.',CANCEL='press Cancel in Configure Robot';
// The FTC SDK stops the op mode 2 s after it last heard its Driver Station. A new one that joined sooner would keep it running, as the
// robot can't tell the cable's from Wi-Fi's, so Torque stays quiet for 3 s and what it then says is true. SOON: how long it looks often.
const QUIET=3000,SOON=10000;
// The helper's own refusals (src/onbot/TorqueLink.java), which don't say what to do.
const HELD=/^(The robot is in use over its USB cable|Another Driver Station is using Torque's Wi-Fi link on this robot)\.$/;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),text=v=>typeof v==='string'?v:'';

// drive: web/station.js. saved(serial): {own, all}, the addresses saved for that hub and for every FTC robot. ping and rcInfo only ask an
// address; missing(host) says a robot there has no Torque Wi-Fi link; plug is what the cable's wait says; carrier(host) is the runtime's;
// open(carrier,{host,name,network,carried,ended,owed}) opens Drive's station on it without changing the page; back(serial) puts it on the cable.
export function unplug({drive,devices,saved,ping,rcInfo,missing,plug,carrier,open,back,page,calibrating=()=>false,toast}){
  // Who the hub on the cable is: its network's name and password together, as wifiOf in src/robot-link.cjs. Only in memory, never said.
  // air: the same of the robot Drive is on over Wi-Fi, by its station. carried: the station Drive is on over Wi-Fi since a pull, and that hub's serial and key.
  // searching: a lost Wi-Fi robot is being looked for at its other addresses, one try at a time.
  // said: the last toast of this loss, so a try made again does not say it again. gone: how long that loss had lasted, in ms.
  let known=null,air=null,turn=0,carried=null,searching=false,said='',gone=0;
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
  const say=said=>{if(page()!=='drive')toast(said);};
  // Drive's station for hub, the robot that answers at host, in the place of the one there now while still() holds and nothing in it would be
  // lost. {done} once it was tried, else {why} not yet, if there is a reason to say.
  const move=async(host,hub,{serial,ended='',still})=>{
    let c,link;
    // The helper refuses while the cable's relay on the hub is still ending: asked again.
    try{c=await carrier(host);link=await c.robocol();}catch(e){return {why:HELD.test(e.message)?`${e.message} Disconnect it there, and Torque connects by itself.`:e.message};}
    try{
      // Drive's station joins this same link (web/link.js), so it can't fail to open once this one is up.
      if(!await still()||drive.linked()||drive.unsaved())return {};
      const owed=drive.owed(true,true),later=drive.owed(false,true);
      try{
        if((await open(c,{host,name:hub.name,network:hub.network,carried:ON,ended,owed}))?.opened){carried=serial?{id:drive.current()?.id,serial,key:hub.key}:null;say([ON,ended,later].filter(Boolean).join(' '));}
      }catch(e){toast(e.message);}// the old station is closed by then, so the status line can't say it (storage full)
      return {done:true};
    }finally{await link.close().catch(()=>{});}
  };
  return {
    learn(c,info){const key=keyOf(info),who=key&&{key,name:text(info.deviceName)||text(info.networkName),network:text(info.networkName)||text(info.deviceName)};
      if(c?.kind==='usb'){if(who)known={...who,serial:c.serial};return;}
      air=who&&{...who,id:c?.id};if(key&&carried&&carried.id===c?.id&&carried.key!==key)carried=null;},// another hub answers there now
    // Drive opens a robot over Wi-Fi by a press or by itself, not from a pull: every Control Hub has the same id there, so nothing kept of the last one holds.
    forget(){carried=air=null;},
    // Called as the browser says a Control Hub left: which one, it doesn't say.
    async left(){
      const at=drive.current(),hub=known;if(at?.host!=='usb')return;
      // Going to these pages already stopped Drive's op mode (station pageChanged): one on there is Torque's own, not one to INIT again.
      // Nor is a calibration's, which goes on behind every page.
      const me=++turn,since=Date.now(),ran=!calibrating()&&!['setup','calibrate','export','simulation'].includes(page())&&drive.busy();let told=false,kept=false;
      // Still the same Driver Station waiting for its cable: not closed, not another robot, and this hub isn't back.
      const waiting=async()=>!await there(at.serial)&&me===turn&&drive.current()?.id===at.id;
      // Changes nobody saved hold everything here until they are saved over the cable or given up.
      const held=()=>{if(!drive.unsaved())return false;if(!kept){kept=told=true;toast(`${UNSAVED} Plug the cable back in to save them, or ${page()==='drive'?'':'open Drive and '}${CANCEL} to carry on over Wi-Fi.`);}return true;};
      // Which robot it was, it never said (unplugged as it started): that station is closed, so Drive connects to the one that answers as it does with nothing open.
      if(!hub||hub.serial!==at.serial){
        do{await sleep(QUIET);if(!await waiting()||drive.linked())return;}while(held());
        const later=drive.owed(false);await drive.close();if(later)toast(later);return;
      }
      try{
        if(!await waiting())return;
        drive.waiting(LOOKING);say(LOOKING);
        // For as long as that station waits, so joining the robot's Wi-Fi later connects too: often at first, then every 3 s.
        for(;;){
          const {own,all}=saved(at.serial),near=[...own,HUB];
          let {host,why}=await find([...new Set([...near,...all])],near,hub.key);
          if(host)await sleep(Math.max(0,since+QUIET-Date.now()));
          if(!await waiting())return;
          if(host&&!drive.linked()&&!held()){
            const r=await move(host,hub,{serial:at.serial,ended:ran?ENDED:'',still:waiting});if(r.done||drive.linked()||!await waiting())return;
            why=r.why;
          }
          // Not found soon: the waiting line says why, or how to connect, and off Drive that is said once.
          const late=Date.now()-since>=SOON;
          if(late&&drive.current()?.id===at.id){drive.waiting(why||'');if(!told){told=true;say(why||plug);}}
          await sleep(late?3000:500);
        }
      }finally{if(me===turn)drive.waiting('');}
    },
    // The station can't reach its robot over Wi-Fi, ms since its link went. One carried there gives way to its own cable, if that is in,
    // once the robot has stopped its op mode (QUIET). Any other is looked for at the robot's other addresses once it has been gone a while.
    async lost(ms){
      const at=drive.current(),to=carried?.id===at?.id?carried:null,same=()=>drive.current()?.id===at?.id&&!drive.linked();
      if(ms<QUIET||ms<gone)said='';gone=ms;// a new loss: its time starts again
      const once=text=>{if(said!==text)toast(said=text);};
      if(!at||ms<QUIET||searching||!same())return;
      searching=true;// one try at a time
      try{
        if(to&&await there(to.serial)){
          if(!same())return;
          if(drive.unsaved())return once(`${UNSAVED} Connect this computer to the robot’s Wi-Fi again to save them, or ${page()==='drive'?'':'open Drive and '}${CANCEL} to carry on over the cable.`);
          // Still on that station afterwards (the hub not up yet, or the runtime busy): the next try asks again.
          await back(to.serial).catch(e=>once(e.message));if(drive.current()?.id!==to.id)carried=null;return;
        }
        if(ms<=SOON)return;
        // The robot goes back to its own Wi-Fi when the one it was on has gone, and a router can give it another address.
        const hub=air?.id===at.id?air:to&&known?.serial===to.serial?known:null,own=OWN.filter(h=>h!==at.host);let why='';
        if(hub){
          const {host}=await find([...new Set([...own,...saved(to?.serial).all])].filter(h=>h!==at.host),[],hub.key);
          if(host&&same()){
            if(drive.unsaved())once(`${UNSAVED} The robot answers at ${host} now. To connect to it there, ${page()==='drive'?'':'open Drive and '}${CANCEL}.`);
            else why=(await move(host,hub,{serial:to?.serial,still:async()=>same()})).why||'';
          }
        }else{
          // Which robot Drive was on is not known, so it could be another team's: only said.
          const up=await Promise.all(own.map(h=>ping(h).then(p=>p?.helper,()=>false))),host=own.find((h,i)=>up[i]);
          if(host)why=`A robot answers at ${host}. If it is yours, press Close robot, then Connect over Wi-Fi.`;
        }
        if(same())drive.waiting(why);
      }finally{searching=false;}
    }
  };
}
