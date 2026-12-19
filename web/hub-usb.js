// What is plugged into the Control Hub's own USB ports, read over the website's USB cable: the desktop's actions hub-usb, hub-usb-camera,
// hub-usb-drops and limelight (src/main.cjs) with the same answers, from the same commands (ui/ftc/hub-usb-read.js). It only reads. The cable has
// no long-lived shell to watch the hub's folders as the desktop does, so while a hub is followed the list is read again every few seconds.
import R from '../ui/ftc/hub-usb-read.js';

const NO_CABLE='Plug in the Control Hub with USB-C to see what is on its USB ports.';
const ACTIONS=new Set(['hub-usb','hub-usb-camera','hub-usb-drops','limelight']);
// The cable's shell has no timeout of its own: a hub that stops answering would hold the read, and the hub with it, for ever. The
// timeout only stops the wait: the shell itself can't be stopped, so busy counts the shells still running and the follower waits them out.
function shellOf(c,busy){if(typeof c?.shell!=='function')throw Error(NO_CABLE);
  return (cmd,{timeout=10000}={})=>{let timer;const run=c.shell(cmd),done=()=>{busy.n--;};busy.n++;run.then(done,done);
    return Promise.race([run,new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('The Control Hub did not answer.')),timeout);})]).finally(()=>clearTimeout(timer));};}

export function hubUsbActions({carrier,open,hold,emit,every=2500}){
  // gen counts follows: a read that lands after follow() changed counts for nothing.
  let serial=null,list=null,timer=null,gen=0;const busy={n:0};
  // One read at a time: the next is timed from when this one finished, and none starts while a shell that timed out still runs on the
  // hub. It uses only the hub already open, never opening one itself.
  async function poll(){timer=null;const g=gen,c=open();
    if(!globalThis.document?.hidden&&!busy.n&&c?.serial===serial&&typeof c.shell==='function'){
      try{const got=await hold(()=>R.readHubUsbList(shellOf(c,busy),serial));
        if(g===gen){const was=list;list=got;if(JSON.stringify([was?.devices,was?.addresses])!==JSON.stringify([got.devices,got.addresses])){try{emit(got);}catch{}}}}
      catch{} // A failed read says nothing: the next tick tries again.
    }
    if(g===gen&&serial)timer=setTimeout(poll,every);}
  return {
    handles:action=>ACTIONS.has(action),
    run:(action,data)=>hold(async()=>{const c=await carrier(data?.serial),sh=shellOf(c,busy);
      if(action==='hub-usb')return serial&&c.serial===serial&&list?list:R.readHubUsbList(sh,c.serial);
      if(action==='hub-usb-camera')return {hex:await R.readDescriptors(sh,String(data?.path||''))};
      if(action==='hub-usb-drops')return R.recentDrops(sh);
      if(!data?.path)return R.readLimelight(sh);
      const at=await R.limelightAddress(sh);return R.limelightGet(sh,String(data.path),{host:at?.address});}),
    follow(next){next=next||null;if(next===serial)return;gen++;clearTimeout(timer);timer=null;list=null;serial=next;if(next)timer=setTimeout(poll,0);},
    latest:()=>list,
  };
}
