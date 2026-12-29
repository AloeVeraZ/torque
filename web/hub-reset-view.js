import {identifyHub,resetHub} from './hub-reset.js';

const PROMPT='Power the Control Hub and plug it into this computer with USB-C. Keep the battery connected throughout the reset.';
const LOST='USB disconnected. Plug the same Hub back in and choose it again.';
const SENT='Torque sent the reset request. Keep the Hub powered while it restarts. Reconnect over USB-C afterward to check the Hub and reinstall Robot Controller if needed.';
const UNKNOWN='Torque could not verify whether the reset started. Keep the Hub powered and check it after it restarts. The request will not be repeated.';

export function setupHubReset({usb,withHub}){
  const menu=document.getElementById('web-hub-reset');
  if(!menu)return;
  document.body.insertAdjacentHTML('beforeend',`
    <dialog id="hub-reset" aria-labelledby="hub-reset-title" aria-describedby="hub-reset-warning">
      <h2 id="hub-reset-title">Control Hub factory reset</h2>
      <p id="hub-reset-warning" class="notice warn">This permanently erases the Hub’s programs, configurations, saved Wi-Fi, installed apps and other user data. You may need to reinstall Robot Controller. The installed OS and firmware versions stay the same.</p>
      <p id="hub-reset-backup">Use REV Hardware Client to back up Hub files first. Torque projects on this computer stay intact.</p>
      <p id="hub-reset-device" hidden></p>
      <p id="hub-reset-status" role="status" aria-live="polite"></p>
      <label class="check-row" hidden><input id="hub-reset-confirm" type="checkbox" autocomplete="off"><span>I understand that erasing this Control Hub cannot be undone.</span></label>
      <div class="button-row">
        <button id="hub-reset-cancel" type="button" class="secondary" autofocus>Cancel</button>
        <button id="hub-reset-choose" type="button" class="primary">Choose Control Hub</button>
        <button id="hub-reset-start" type="button" class="primary danger" hidden disabled>Start 10-second countdown</button>
      </div>
    </dialog>`);
  const panel=document.getElementById('hub-reset'),get=id=>document.getElementById('hub-reset-'+id);
  const status=get('status'),choose=get('choose'),start=get('start'),cancel=get('cancel'),ack=get('confirm'),device=get('device');
  let session=null;
  function prompt(message=PROMPT){
    choose.hidden=!usb.supported;cancel.disabled=false;cancel.textContent='Cancel';
    ack.checked=false;ack.disabled=true;ack.parentElement.hidden=start.hidden=start.disabled=true;
    get('backup').hidden=false;device.textContent='';device.hidden=true;
    status.textContent=usb.supported?message:'Open Torque in Chrome or Edge on a computer with USB-C.';
  }
  function leave(message){
    if(session?.sent)return;
    const old=session;session=null;old?.abort();
    if(message)prompt(message);else panel.close();
  }
  menu.onclick=()=>{if(panel.open||session)return;prompt();panel.showModal();};
  cancel.onclick=()=>leave();
  panel.oncancel=e=>{e.preventDefault();leave();};
  panel.onclose=()=>{if(!panel.open&&session&&!session.sent)leave();};
  ack.onchange=()=>{start.disabled=!ack.checked;};
  // A countdown never follows a user to another tab or survives a replug.
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&session?.selected)leave('Reset canceled because you left this tab. Choose the Hub again.');
  });
  window.addEventListener('pagehide',()=>{if(session)leave();});
  usb.onChange?.(({why})=>{
    if(session?.selected&&(why==='unplugged'||why==='dropped'))leave(LOST);
  });
  function countdown(turn){
    return new Promise(resolve=>{
      let timer;
      const end=()=>{clearTimeout(timer);start.onclick=null;resolve();};
      turn.signal.addEventListener('abort',end,{once:true});
      start.onclick=()=>{
        if(!ack.checked||start.disabled||turn!==session)return;
        start.disabled=start.hidden=ack.disabled=ack.parentElement.hidden=true;
        cancel.focus();
        const until=performance.now()+10000;
        function tick(){
          const left=Math.ceil((until-performance.now())/1000);
          if(left<=0){end();return;}
          status.textContent='Reset starts in '+left+(left===1?' second.':' seconds.');
          timer=setTimeout(tick,Math.min(1000,Math.max(1,until-performance.now())));
        }
        tick();
      };
    });
  }
  choose.onclick=async()=>{
    if(session||!panel.open)return;
    const turn=session=new AbortController();
    choose.hidden=true;status.textContent='Select the Control Hub in the USB device list.';
    try{
      const serial=await usb.choose();
      if(turn!==session)return;
      if(!serial){prompt();return;}
      turn.selected=true;
      status.textContent='Checking the selected Control Hub…';
      await withHub(serial,async(c,stopped)=>{
        try{
          const guard=()=>{
            if(turn!==session||!panel.open||document.hidden||usb.current()!==c||c.serial!==serial)throw Error(LOST);
          };
          guard();
          const hub=await identifyHub(c,serial);
          guard();
          device.textContent=hub.model+' · Serial '+serial+' · OS '+hub.os;device.hidden=false;
          status.textContent='You can cancel during the 10-second countdown.';
          ack.parentElement.hidden=ack.disabled=start.hidden=false;
          start.disabled=true;ack.checked=false;ack.focus();
          await countdown(turn);
          guard();
          status.textContent='Checking that the robot is stopped and opening Android Settings…';
          await resetHub(c,hub,{guard,stopped,committing:()=>{
            turn.sent=true;cancel.disabled=true;status.textContent='Requesting the reset. Keep the Hub powered.';
          }});
        }finally{turn.selected=false;}
      });
      if(session===turn)status.textContent=SENT;
    }catch(e){
      if(session===turn){
        if(turn.sent)status.textContent=UNKNOWN;
        else prompt(e.name==='NotFoundError'?PROMPT:e.message||LOST);
      }
    }finally{
      if(session===turn){
        if(turn.sent){get('backup').hidden=true;cancel.disabled=false;cancel.textContent='Close';cancel.focus();}
        session=null;
      }
    }
  };
}
