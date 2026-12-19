import {capability,setupCapabilities} from './capabilities.js';
import {permissionSteps,permissionDialog} from './device-permissions.js';
import {setupArchive} from './archive.js';
import {setupPackages} from './updates.js';
import {TorqueUsb} from './usb.js';
const $=selector=>document.querySelector(selector);
export const offline=window.TorqueOffline;
let askAgain;
// The software versions Connect USB shows: read only.
const VERSIONS='getprop ro.product.model; getprop ro.controlhub.os.version; getprop ro.build.version.release; dumpsys package com.qualcomm.ftcrobotcontroller | grep versionName';
function showUSB(device,message,code){
  const dialog=$('#web-hub'), list=dialog.querySelector('dl');
  list.replaceChildren();
  if(device)for(const [k,v] of [['Device',device.model||device.name],['Serial number',device.serial],['Hub OS',device.os],['Android',device.android],['Robot Controller',device.rc]]){
    if(!v)continue;
    const title=document.createElement('dt'),value=document.createElement('dd');
    title.textContent=k;value.textContent=v;list.append(title,value);
  }
  dialog.querySelector('p').textContent=message;
  const help=$('#web-usb-permission');
  askAgain=code==='blocked';
  // Chrome's settings are the cause only when it blocked USB: a hub that didn't answer or went away needs the cable, not settings.
  help.hidden=!askAgain;
  const canAsk=!help.hidden&&permissionSteps(help,'usb');
  $('#web-release').hidden=code!=='busy';
  $('#web-retry').hidden=!canAsk&&!['busy','tab','usb','missing','rc','disconnected','unanswered','leaving'].includes(code);
  $('#web-choose').hidden=!device&&!code||code==='blocked'&&!canAsk;
  if(!dialog.open)dialog.showModal();
}
let inspecting=false;
// Connect USB (Drive and the bar's connection button): the browser's picker the first time, then the hub stays open for Setup and Calibrate.
export async function inspectUSB(reuse=true){
  if(inspecting)return;
  if(!capability('usb').available){
    showUSB(null,'USB permissions are unavailable in this window.','blocked');
    return;
  }
  inspecting=true;
  const modal=$('#web-hub');
  for(const id of ['#web-choose','#web-retry'])$(id).disabled=true;
  if(modal.open)modal.querySelector('p').textContent='Connecting…';
  try{
    // Try again keeps the hub already open, or the only one plugged in; with several, the person picks.
    const hubs=reuse&&!TorqueUsb.current()?await TorqueUsb.devices():[];
    const serial=reuse&&(TorqueUsb.current()?.serial||hubs.length===1&&hubs[0].serial)||await TorqueUsb.choose();
    if(!serial){if(modal.open)modal.close();return;}
    const carrier=await TorqueUsb.open(serial);
    const [model,os,android,...pkg]=(await carrier.shell(VERSIONS)).replace(/\r/g,'').split('\n').map(s=>s.trim());
    showUSB({serial,model,os,android,rc:/^versionName=(\S+)/m.exec(pkg.join('\n'))?.[1]||''},'Connected. Setup and Calibrate use this Control Hub over USB now.');
  }catch(e){
    const blocked=['SecurityError','NotAllowedError'].includes(e.name);
    // A read that failed after the hub let go of this browser is a disconnect, not a permission problem.
    const gone=!blocked&&!e.code&&!TorqueUsb.current();
    showUSB(null,blocked?'Torque could not use USB. Check USB permissions for this site.':gone?'The Control Hub disconnected. Plug it back in with USB-C, then press Try again.':e.message,blocked?'blocked':gone?'disconnected':e.code||'usb');
  }finally{
    inspecting=false;
    for(const id of ['#web-choose','#web-retry'])$(id).disabled=false;
  }
}
function setupRobotTools(){
  const page=$('[data-setup-page="mechanisms"]');
  page.querySelector('.sim-mech-toolbar').before($('#mech-rail'));

  // Keep the existing buttons and their handlers in the Setup navigation.
  const tools=$('#setup-tools');
  $('#sim-saved').insertAdjacentHTML('afterend',`<button type="button" id="setup-tools-toggle" class="text-button" aria-controls="setup-tools">
    Robot tools<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#glyph-caret-down"/></svg></button>`);
  const toggle=$('#setup-tools-toggle');
  tools.removeAttribute('aria-label');
  tools.setAttribute('aria-labelledby',toggle.id);
  function expand(open){
    tools.hidden=!open;
    toggle.setAttribute('aria-expanded',String(open));
  }
  const selected=()=>tools.querySelector('[data-here]');
  expand(!!selected());
  toggle.onclick=()=>expand(tools.hidden);
  toggle.onkeydown=event=>{
    if(event.key!=='ArrowDown')return;
    event.preventDefault();
    expand(true);
    (selected()||tools.querySelector('button:not([disabled])'))?.focus();
  };
  tools.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    event.preventDefault();
    expand(false);
    toggle.focus();
  });
  // A shortcut or restored session can open a tool without using this button.
  new MutationObserver(()=>{if(selected())expand(true);})
    .observe(tools,{subtree:true,attributes:true,attributeFilter:['data-here']});
}

export function setupBrowserUI({app}){
  setupRobotTools();
  $('#welcome').insertAdjacentHTML('beforeend','<p class="hint" id="web-offline" role="status"></p>');
  document.body.insertAdjacentHTML('beforeend',`<dialog id="web-hub" class="web-utility" aria-labelledby="web-hub-title"><h2 id="web-hub-title">USB details</h2><dl></dl><p role="status"></p>
    <section id="web-usb-permission" hidden></section>
    <details id="web-release" hidden><summary>Release the Hub from ADB</summary>
      <p>On a computer with ADB installed, run <code>adb devices -l</code> in a terminal. Find the Control Hub’s transport ID. With a libusb backend, use <code>adb -t ID detach</code>, replacing ID with that number. Then select Try again.</p>
      <p>To return it to ADB later, use <code>adb -t ID attach</code>. On a managed computer, ask the administrator to check USB permissions.</p>
    </details>
    <form method="dialog" class="button-row"><button type="button" id="web-choose" class="secondary">Choose another Hub</button>
    <button type="button" id="web-retry" class="primary">Try again</button><button id="web-done" class="secondary">Done</button></form></dialog>`);
  $('#web-retry').onclick=()=>void inspectUSB(!askAgain);
  $('#web-choose').onclick=()=>void inspectUSB(false);
  $('#other-connection').insertAdjacentHTML('afterend',`
    <details id="web-maintenance">
      <summary>Hub updates and backups</summary>
      <div class="button-row">
        <button id="web-backup" type="button" class="secondary">Back up team files</button>
        <button id="web-packages" type="button" class="secondary">Prepare update</button>
      </div>
      <p class="hint">Before switching to the Hub’s Wi-Fi, download the file for the update you need. Follow FIRST’s instructions for the
        <a rel="noopener noreferrer" target="_blank" href="https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/controlhub_os/Updating-the-Control-Hub-OS.html">Hub OS</a>,
        <a rel="noopener noreferrer" target="_blank" href="https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/hub_firmware/Updating-Hub-Firmware.html">Hub firmware</a> or
        <a rel="noopener noreferrer" target="_blank" href="https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/rc_app/Updating-the-RC-App.html">Robot Controller app</a>.</p>
      <p class="hint">On the Hub’s Wi-Fi, open Program &amp; Manage and select Manage. The Hub handles the update.</p>
      <p class="hint">Full Hub backup and recovery require REV’s tools.</p>
    </details>`);
  $('#library-panel .settings-group-body').insertAdjacentHTML('beforeend',`
    <div id="web-library-tools" class="button-row">
      <button type="button" class="secondary" id="web-folder-settings">Robot folder</button>
      <button type="button" class="secondary" id="web-device-settings">Device support</button>
    </div>`);
  if(!window.showDirectoryPicker)$('#web-folder-settings').textContent='Robot storage';
  $('#web-folder-settings').onclick=()=>$('#web-folder-info').showModal();
  for(const [id,title,show] of [
    ['web-backup','Local backup',setupArchive],
    ['web-packages','Prepare update',setupPackages],
    ['web-device-settings','Device support',setupCapabilities]
  ]){
    const dialog=document.createElement('dialog');
    dialog.id=id+'-dialog';dialog.className='web-utility';
    dialog.setAttribute('aria-labelledby',id+'-title');
    dialog.innerHTML=`<h2 id="${id}-title">${title}</h2><section></section>
      <form method="dialog" class="button-row"><button type="submit" class="secondary">Done</button></form>`;
    document.body.append(dialog);
    let initialized=false;
    $('#'+id).onclick=()=>{
      if(!initialized){show(dialog.querySelector('section'));initialized=true;}
      dialog.showModal();
    };
  }
  $('#colour-station-title + p').textContent='Preview Driver Station colours and themes here. They only apply to Torque’s built-in Driver Station in the desktop app.';
  $('#theme-station-title + p').hidden=true;
  $('label[for=keep-awake] b').textContent='Keep the screen awake while this tab is visible';
  $('#robot-name').placeholder='Uses the Wi-Fi name or robot address';
  $('#open-wifi').lastChild.textContent='Program & Manage';
  $('#open-wifi').title='Open the Robot Controller Console in a new tab';
  $('#open-usb').lastChild.textContent='Connect USB';
  $('#open-usb').title='Choose your Control Hub so Setup and Calibrate can use it over USB';
  if(!TorqueUsb.supported&&capability('usb').status!=='blocked')$('#open-usb').hidden=true;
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
  $('#theme-cycle').insertAdjacentHTML('afterend','<button id="web-update" type="button" class="more" aria-label="Up to date" title="Up to date"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.4" y="3.4" width="17.2" height="17.2" rx="1.6"/><path d="M6.24 .8v1.7M6.24 21.5v1.7M.8 6.24h1.7M21.5 6.24h1.7M10.08 .8v1.7M10.08 21.5v1.7M.8 10.08h1.7M21.5 10.08h1.7M13.92 .8v1.7M13.92 21.5v1.7M.8 13.92h1.7M21.5 13.92h1.7M17.76 .8v1.7M17.76 21.5v1.7M.8 17.76h1.7M21.5 17.76h1.7"/><path d="M12 6.7a5.3 5.3 0 1 1-3.75 1.55M6.2 7.2h3.4v3.4"/></svg></button>');
  for(const s of ['#refresh-wifi','#system-wifi','#wifi-list','#update-channel-label','.update-channels','#update-ready'])$(s).hidden=true;
  $('#menu-updates').closest('.menu-group').setAttribute('aria-label','Help');
  $('#menu-updates').remove();
  if(!document.fullscreenEnabled)$('#menu-fullscreen').parentElement.hidden=true;
  $('#update-dialog > p:last-child').hidden=true;
  $('#bug-form .hint').textContent='Save a copy with your notes and pictures to share later. Leave out names and passwords.';
  $('#bug-send').textContent='Save report';
  $('#menu-version').textContent='Torque '+app.version+' · Web';
  const build=document.body.dataset.torqueBuild;
  $('#about-version').textContent='Torque '+app.version+' · Web'+(build?' · Build '+build.slice(0,8):'');
  // Only show the download when this server actually has the portable ZIP.
  // Local installations and older static builds can omit it.
  const zip=new URL('Torque-Local.zip',location.href);
  void fetch(zip,{method:'HEAD',redirect:'error'}).then(response=>{
    if(!response.ok||!response.headers.get('content-type')?.includes('zip'))return;
    $('#about-version').parentElement.insertAdjacentHTML('beforeend',`
      <h3>Run Torque on localhost</h3>
      <p class="hint">For optional driver hosting, extract the ZIP and run <code>node start.cjs</code> in its folder with Node.js 24 or newer. The website works without a download.</p>
      <div class="button-row"><button type="button" id="web-local-download" class="secondary">Download Torque Local</button></div>`);
    $('#web-local-download').onclick=()=>{
      const link=document.createElement('a');link.href=zip.href;link.download='Torque-Local.zip';link.click();
    };
  }).catch(()=>{});
  offline.render();
}

export function programmerButton(box,kind,notice){
  const axon=kind==='axon';
  box.querySelector(axon?'#axon-level':'.swyft-level').hidden=true;
  const button=document.createElement('button'),transport=window.TorqueServos;
  button.type='button';button.className='secondary';button.dataset.webConnect=kind;
  const paint=()=>button.textContent=transport.connected(kind)?'Disconnect':'Connect programmer';
  button.onclick=async()=>{
    button.disabled=true;
    const connect=!transport.connected(kind),key=axon?'hid':'serial';
    try{await transport[kind](connect?'connect':'disconnect');}
    catch(e){
      if(connect){
        permissionDialog(key,()=>{
          if(button.isConnected&&button.getClientRects().length&&!transport.connected(kind))button.click();
        },!capability(key).available||['SecurityError','NotAllowedError'].includes(e.cause?.name)?'':e.message);
      }else notice(e.message);
    }
    finally{button.disabled=false;paint();}
  };
  transport[axon?'onAxon':'onSwyft'](paint);
  paint();box.querySelector('.axon-top').append(button);
}
