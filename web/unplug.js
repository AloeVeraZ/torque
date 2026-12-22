// The cable pulled while Drive's Driver Station is on it: Drive carries on over the same robot's Wi-Fi when this computer is already on
// its network, as wifiHandoff in src/main.cjs. Nothing here starts an op mode: Drive opens a new Driver Station with nothing chosen.
const LOOKING='The cable was unplugged. Looking for the robot over Wi-Fi.';
const ON='Connected over Wi-Fi.',ENDED=' The robot stopped its op mode when the cable was unplugged. To run it again, choose it and press INIT.';
const HUB='192.168.43.1';
// The FTC SDK stops the op mode 2 s after it last heard its Driver Station. A new one that joined sooner would keep it running, as the
// robot can't tell the cable's from Wi-Fi's, so Torque stays quiet for 3 s and what it then says is true.
const QUIET=3000,LOOK=10000;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),text=v=>typeof v==='string'?v:'';

// drive: web/station.js. saved(serial): {own, all}, the addresses saved for that hub and for every FTC robot. ping and rcInfo only ask an
// address; carrier(host) is the runtime's; open(carrier,{host,name},said) opens Drive's station on it without changing the page.
export function unplug({drive,devices,saved,ping,rcInfo,carrier,open,page,toast}){
  // Who the hub on the cable is: its network's name and password together, as wifiOf in src/robot-link.cjs. Only in memory, never said.
  let known=null,turn=0;
  const keyOf=info=>{const ssid=text(info?.networkName)||text(info?.deviceName),pass=text(info?.passphrase);return ssid&&pass?JSON.stringify([ssid,pass]):null;};
  // The first of these addresses where that same robot answers, else undefined: 192.168.43.1 is every Control Hub's own address.
  const find=async(hosts,key)=>{const same=await Promise.all(hosts.map(async h=>(await ping(h).catch(()=>null))?.helper&&keyOf(await rcInfo(h).catch(()=>null))===key));return hosts.find((_,i)=>same[i]);};
  return {
    learn(c,info){const key=keyOf(info);if(c?.kind==='usb'&&key)known={serial:c.serial,key,name:text(info.deviceName)||text(info.networkName)};},
    // Called as the browser says a Control Hub left: which one, it doesn't say.
    async left(){
      const at=drive.current(),hub=known;if(at?.host!=='usb'||hub?.serial!==at.serial)return;
      const me=++turn,since=Date.now(),ran=drive.busy();let link=null;
      // Still the same Driver Station waiting for its cable: not closed, not another robot, and this hub isn't back.
      const waiting=async()=>{const there=(await devices().catch(()=>[])).some(h=>h.serial===at.serial);return !there&&me===turn&&drive.current()?.id===at.id;};
      const say=said=>{if(page()!=='drive')toast(said);};
      try{
        if(!await waiting())return;
        drive.waiting(LOOKING);say(LOOKING);
        const {own,all}=saved(at.serial),hosts=[...new Set([...own,HUB,...all])];
        while(Date.now()-since<LOOK){
          const host=await find(hosts,hub.key);
          if(host)await sleep(Math.max(0,since+QUIET-Date.now()));
          if(!await waiting())return;
          if(host&&!drive.linked())try{
            // The helper refuses while the cable's relay on the hub is still ending: asked again.
            const c=await carrier(host);link=await c.robocol();
            // Drive's station joins this same link (web/link.js), so it can't fail to open once this one is up.
            if(!await waiting()||drive.linked())return;
            const said=ON+(ran?ENDED:'');
            if((await open(c,{host,name:hub.name},said))?.opened)say(said);
            return;
          }catch{}
          await sleep(500);
        }
      }finally{if(me===turn)drive.waiting('');await link?.close().catch(()=>{});}
    }
  };
}
