const $=selector=>document.querySelector(selector);
const hub=window.TorqueHub;
const readyText='Ready offline';
let registration;
function offlineStatus(text){$('#web-offline').textContent=text;}
export const offline={
  async start(){
    if(!('serviceWorker' in navigator))return offlineStatus('Offline storage is disabled in this browser.');
    offlineStatus('Saving Torque for offline use…');
    try{
      registration=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
      const installed=()=>{
        if(registration.waiting)return offlineStatus('Update ready. Close all Torque tabs and reopen Torque.');
        if(registration.active?.state==='activated')return offlineStatus(readyText);
        if(registration.active||registration.installing)return;
        offlineStatus('Offline setup failed. Reconnect and reload Torque.');
      };
      const watch=()=>registration.installing?.addEventListener('statechange',installed);
      registration.addEventListener('updatefound',watch);watch();installed();
      navigator.serviceWorker.ready.then(reg=>{reg.active?.addEventListener('statechange',installed);installed();});
    }catch{offlineStatus('Offline setup failed. Check site storage and reload Torque.');}
  },
  async check(){
    if(!registration)return {message:'Offline storage is unavailable.'};
    try{await registration.update();}catch{return {message:'Reconnect to the internet to check for updates.'};}
    if(registration.waiting)return {message:'Update ready. Close all Torque tabs and reopen Torque.'};
    if(registration.installing)return {message:'Saving the new version for offline use…'};
    return {status:'current',message:'Torque is up to date.'};
  }
};

async function usbLabel(){
  if(!hub.supported)return;
  const devices=await hub.devices().catch(()=>[]);
  $('#open-usb').lastChild.textContent=devices.length===1?'Check connected Hub':'Check USB';
}
function showUSB(device,message,code){
  const dialog=$('#web-hub'), list=dialog.querySelector('dl');
  list.replaceChildren();
  const hex=value=>value.toString(16).padStart(4,'0');
  if(device)for(const [k,v] of [
    ['Device',device.model||device.name],['USB ID',hex(device.vendorId)+':'+hex(device.productId)],
    ['Hub OS',device.os],['Android',device.android],['Robot Controller',device.rc]
  ]){
    if(!v)continue;
    const title=document.createElement('dt'),value=document.createElement('dd');
    title.textContent=k;value.textContent=v;list.append(title,value);
  }
  dialog.querySelector('p').textContent=message;
  $('#web-release').hidden=code!=='busy';
  $('#web-retry').hidden=!['busy','open','configure','read','claim','protocol','timeout','active','disconnected'].includes(code);
  $('#web-choose').hidden=!device;
  if(!dialog.open)dialog.showModal();
}
let inspecting=false;
export async function inspectUSB(reuse=true){
  if(inspecting)return;
  inspecting=true;
  const modal=$('#web-hub');
  for(const id of ['#web-choose','#web-retry','#rs-read'])$(id).disabled=true;
  if(modal.open)modal.querySelector('p').textContent='Checking USB…';
  try{
    const d=await hub.choose({reuse});
    showUSB(d,d.rc?'Version check complete. Torque released the USB connection.':'No Robot Controller version was reported.');
  }catch(e){
    if(e.code!=='cancelled')showUSB(e.device,e.message,e.code);
    else if(modal.open)modal.close();
  }finally{
    inspecting=false;
    for(const id of ['#web-choose','#web-retry','#rs-read'])$(id).disabled=false;
    void usbLabel();
  }
}
export function setupBrowserUI({app}){
  $('#welcome').insertAdjacentHTML('beforeend','<p class="hint" id="web-offline" role="status"></p>');
  document.body.insertAdjacentHTML('beforeend',`<dialog id="web-hub" aria-labelledby="web-hub-title"><h2 id="web-hub-title">USB details</h2><dl></dl><p role="status"></p>
    <details id="web-release" hidden><summary>Release the Hub from ADB</summary>
      <p>On a computer with ADB installed, run <code>adb devices -l</code> in a terminal. Find the Control Hub’s transport ID. With a libusb backend, use <code>adb -t ID detach</code>, replacing ID with that number. Then select Try again.</p>
      <p>To return it to ADB later, use <code>adb -t ID attach</code>. On a managed computer, ask the administrator to check USB permissions.</p>
    </details>
    <form method="dialog" class="button-row"><button type="button" id="web-choose" class="secondary">Choose another Hub</button>
    <button type="button" id="web-retry" class="primary">Try again</button><button id="web-done" class="secondary">Done</button></form></dialog>`);
  $('#web-retry').onclick=()=>void inspectUSB();
  $('#web-choose').onclick=()=>void inspectUSB(false);
  $('#other-connection').insertAdjacentHTML('afterend',`
    <details id="web-maintenance">
      <summary>Hub updates and backups</summary>
      <p class="hint">Before switching to the Hub’s Wi-Fi, download the file for the update you need. Follow FIRST’s instructions for the
        <a rel="noopener noreferrer" target="_blank" href="https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/controlhub_os/Updating-the-Control-Hub-OS.html">Hub OS</a>,
        <a rel="noopener noreferrer" target="_blank" href="https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/hub_firmware/Updating-Hub-Firmware.html">Hub firmware</a> or
        <a rel="noopener noreferrer" target="_blank" href="https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/rc_app/Updating-the-RC-App.html">Robot Controller app</a>.</p>
      <p class="hint">On the Hub’s Wi-Fi, open Program &amp; Manage and select Manage. The Hub handles the update.</p>
      <p class="hint">Save file in Setup saves your Torque project. It does not back up the Hub’s code. Full Hub backup, restore and recovery are unavailable here.</p>
    </details>`);
  $('#open-wifi').lastChild.textContent='Program & Manage';
  $('#open-wifi').title='Open the Robot Controller Console in a new tab';
  $('#open-usb').lastChild.textContent='Check USB';
  $('#open-usb').title='Choose your Control Hub to read USB details and software versions';
  $('#rs-read').textContent='Check USB';
  $('#rs-read').onclick=()=>$('#open-usb').click();
  $('#rs-scan').hidden=true;
  // Chrome reserves Ctrl/Cmd + digit for selecting tabs. Keep the two shortcuts
  // in sync with both help surfaces and let Chrome handle the robot tab itself.
  for(const list of [$('#menu-shortcuts-list'),$('#shortcuts-dialog')]){
    const [global,robot]=list.querySelectorAll('.shortcut-group');
    global.querySelector('dt').innerHTML='<kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>1</kbd> / <kbd>2</kbd>';
    robot.remove();
  }
  window.addEventListener('keydown',e=>{
    if(!e.altKey||!e.shiftKey||e.metaKey||e.ctrlKey||e.repeat||e.defaultPrevented||$('dialog[open]'))return;
    if(e.code==='Digit1'||e.code==='Digit2'){
      e.preventDefault();$(e.code==='Digit1'?'#drive-tab':'#menu-settings').click();
    }
  });
  $('#drive-practice').textContent='Live FTC driving needs a Driver Station. Use Simulate to practice with a controller.';
  $('#recent-empty').textContent='Robot pages you open will appear here.';
  $('#robot-discovery').hidden=true;
  for(const s of ['#refresh-wifi','#system-wifi','#wifi-list','#update-channel-label','.update-channels','#menu-quit','#update-ready'])$(s).hidden=true;
  $('#menu-quit').parentElement.hidden=true;
  $('#update-dialog > p:last-child').hidden=true;
  $('#bug-form .hint').textContent='Save a copy with your notes and pictures to share later. Leave out names and passwords.';
  $('#bug-send').textContent='Save report';
  $('#menu-version').textContent='Torque '+app.version+' · Web';
  $('#about-version').textContent='Torque '+app.version+' · Web';
  hub.watch(()=>void usbLabel());void usbLabel();
  void offline.start();
}

export function programmerButton(box,kind,notice){
  const axon=kind==='axon';
  box.querySelector(axon?'#axon-level':'.swyft-level').hidden=true;
  const button=document.createElement('button'),transport=window.TorqueServos;
  button.type='button';button.className='secondary';button.dataset.webConnect=kind;
  const paint=()=>button.textContent=transport.connected(kind)?'Disconnect':'Connect programmer';
  button.onclick=async()=>{
    button.disabled=true;
    try{await transport[kind](transport.connected(kind)?'disconnect':'connect');}
    catch(e){notice(e.message);}
    finally{button.disabled=false;paint();}
  };
  transport[axon?'onAxon':'onSwyft'](paint);
  paint();box.querySelector('.axon-top').append(button);
}
