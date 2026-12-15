import {capability} from './capabilities.js';

const categories={usb:'USB devices',hid:'HID devices',serial:'Serial ports',camera:'Camera'};
const labels={usb:'Control Hub',hid:'Axon programmer',serial:'SWYFT programmer',camera:'camera'};

// A denied chooser, policy block and missing browser API need different advice.
// Calling this function never requests access or enumerates devices.
export function permissionSteps(parent,key){
  parent.replaceChildren();
  const line=text=>{
    const p=document.createElement('p');p.textContent=text;parent.append(p);
  };
  const support=capability(key);
  if(!support.available){
    line(support.message);
    if(support.status==='blocked')line('If this setting is managed by your school, ask your administrator for help.');
    return false;
  }
  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1;
  const android=/Android/.test(navigator.userAgent);
  if(ios&&key==='camera'){
    line('Allow Camera for this website in your browser’s site settings. Check that your browser can use the camera in Settings, then try again.');
  }else if(android){
    line('Check Site settings in Chrome and allow the request for this site. If Android asks, allow Chrome to access the '+labels[key]+'.');
  }else{
    const section=key==='camera'?'':'Additional permissions → ';
    line('In Chrome, go to Settings → Privacy and security → Site settings → '+section+categories[key]+'.');
    if(key==='camera'){
      line('Find '+location.host+' and allow camera access. Check that your computer also lets your browser use the camera.');
    }else{
      line('Let sites ask to connect. Check that '+location.host+' isn’t blocked. Return here and choose your '+labels[key]+'.');
      line('If the device is missing, use a USB data cable and close other apps or tabs using it.');
    }
  }
  line('If your school manages this setting, ask your administrator for help.');
  return true;
}

// Only the original permission or connection flow can be requested again.
// Closing the dialog or returning to this tab must never retry an operation.
export function permissionDialog(key,retry,problem=''){
  if(document.hidden||document.querySelector('#web-device-access[open]'))return;
  const dialog=document.createElement('dialog');
  dialog.id='web-device-access';dialog.className='web-utility';
  dialog.setAttribute('aria-labelledby','web-device-access-title');
  dialog.innerHTML=`<h2 id="web-device-access-title"></h2><section></section>
    <form method="dialog" class="button-row"><button class="secondary" autofocus>Done</button>
    <button type="button" class="primary">Try again</button></form>`;
  dialog.querySelector('h2').textContent='Allow access to your '+labels[key];
  const button=dialog.querySelector('button.primary');
  const available=permissionSteps(dialog.querySelector('section'),key);
  button.hidden=!available||!retry;
  if(!available)dialog.querySelector('h2').textContent=capability(key).label;
  if(problem){
    dialog.querySelector('h2').textContent=labels[key]+' connection problem';
    const detail=document.createElement('p');
    detail.textContent=problem;
    dialog.querySelector('section').prepend(detail);
  }
  button.onclick=()=>{
    dialog.close();
    if(!document.hidden)retry?.();
  };
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);dialog.showModal();
}
