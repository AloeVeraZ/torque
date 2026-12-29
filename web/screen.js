import {capability,setupCapabilities,iosRobot} from './capabilities.js';
import {permissionSteps,permissionDialog} from './device-permissions.js';
import {setupArchive} from './archive.js';
import {setupPackages} from './updates.js';
import {TorqueUsb} from './usb.js';
const $=selector=>document.querySelector(selector);
export const offline=window.TorqueOffline;
let askAgain;
// The software versions Connect USB shows: read only.
const VERSIONS='getprop ro.product.model; getprop ro.controlhub.os.version; getprop ro.build.version.release; dumpsys package com.qualcomm.ftcrobotcontroller | grep versionName';
const CONNECTED='Connected. Press Done to open the Driver Station in Drive.';
const DROPPED='The Control Hub disconnected. Plug it back in with USB-C and press Connect USB.';
const UNANSWERED='The Control Hub is plugged in but didn\'t answer over USB. Unplug the USB-C cable from the Control Hub and plug it back in. Torque connects again by itself.';
// Errors that aren't Torque's own (a raw browser or library error) get this, never their own words.
const FAILED='Torque couldn’t talk to the Control Hub over USB. Unplug the USB-C cable from the Control Hub, plug it back in, then try again.';
const NO_USB='This browser can\'t use USB devices. Open Torque in Chrome, Edge or Opera on a computer, or in Chrome on Android. Safari and Firefox can\'t connect over USB.';
// robot: Drive's Driver Station (web/runtime.js). pending: the hub the dialog shows connected, opened in Drive when it closes.
// self: the dialog opened without a press.
let robot=null,pending=null,self=false,again=false,tries=0,timer;
// pressed: the student pressed Done (or Esc) in the dialog, so the hub opens in Drive whatever else is open.
const show=(carrier,pressed)=>void Promise.resolve(robot?.show?.(carrier,{pressed})).catch(e=>window.toast?.(e.message));
function showUSB(device,message,code){
  const dialog=$('#web-hub'), list=dialog.querySelector('dl');
  pending=null;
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
  $('#web-choose').hidden=!device&&!code||code==='blocked'&&!canAsk||code==='unsupported';
  if(!dialog.open)dialog.showModal();
}
let inspecting=false;
// Connect USB (Drive and the bar's connection button): the browser's picker the first time, then the hub stays open for Drive, Setup and Calibrate.
// Without a press (watchUSB) it never opens the picker, and opens the dialog only when the student has to do something.
export async function inspectUSB(reuse=true,{pressed=true,driveNow=false}={}){
  const modal=$('#web-hub');
  // A press while a connect without one runs: the dialog shows it now, and that connect reports into it.
  if(inspecting){if(pressed){self=false;showUSB(null,'Connecting…');for(const id of ['#web-choose','#web-retry'])$(id).disabled=true;}return null;}
  const usb=capability('usb');
  if(!usb.available){
    if(pressed)iosRobot(navigator)?showUSB(null,iosRobot(navigator),'unsupported'):usb.status==='missing'?showUSB(null,NO_USB,'unsupported'):showUSB(null,'USB permissions are unavailable in this window.','blocked');
    return null;
  }
  inspecting=true;const before=pending;pending=null;
  for(const id of ['#web-choose','#web-retry'])$(id).disabled=true;
  if(modal.open)modal.querySelector('p').textContent='Connecting…';
  try{
    // Try again keeps the hub already open, or the only one plugged in; with several, the person picks.
    const hubs=reuse&&!TorqueUsb.current()?await TorqueUsb.devices():[];
    const serial=reuse&&(TorqueUsb.current()?.serial||hubs.length===1&&hubs[0].serial)||pressed&&await TorqueUsb.choose();
    // Cancel in the picker after Choose another Hub: the hub shown stays, still waiting for Done.
    if(!serial){if(pressed&&modal.open){if(before&&before.serial===TorqueUsb.current()?.serial){pending=before;modal.querySelector('p').textContent=CONNECTED;}else modal.close();}else if(modal.open)showUSB(null,'Torque can’t see the Control Hub. Plug it in with USB-C, then try again.','missing');return null;}
    let carrier=await TorqueUsb.open(serial,pressed),said;
    // The first read can meet a link that dropped as it opened: open and read once more before saying anything.
    try{said=await carrier.shell(VERSIONS);}
    catch(e){if(e.code!=='disconnected')throw e;carrier=await TorqueUsb.open(serial,pressed);said=await carrier.shell(VERSIONS);}
    const [model,os,android,...pkg]=said.replace(/\r/g,'').split('\n').map(s=>s.trim());
    tries=0;
    if(driveNow&&!modal.open){show(carrier,true);return carrier;}
    if(pressed||modal.open&&!self){
      showUSB({serial,model,os,android,rc:/^versionName=(\S+)/m.exec(pkg.join('\n'))?.[1]||''},CONNECTED);
      pending=carrier;
    }else{
      if(modal.open)modal.close();
      window.toast?.('Control Hub connected over USB.');show(carrier,false);
    }
    return carrier;
  }catch(e){
    const blocked=['SecurityError','NotAllowedError'].includes(e.name);
    // A read that failed after the hub let go of this browser is a disconnect, not a permission problem.
    // A DOMException has a numeric code of its own: only Torque's word codes are Torque's errors.
    const own=typeof e.code==='string',gone=!blocked&&!own&&!TorqueUsb.current();
    const code=blocked?'blocked':gone?'disconnected':own?e.code:'usb',said=blocked?'Torque could not use USB. Check USB permissions for this site.':gone?DROPPED:own?e.message:FAILED;
    // An open dialog always shows what went wrong, with its buttons.
    if(pressed||modal.open)showUSB(null,!pressed&&code==='unanswered'?UNANSWERED:said,code);
    else if(['unanswered','busy'].includes(code)){self=true;showUSB(null,code==='unanswered'?UNANSWERED:said,code);}
    else if(tries<3){tries++;clearTimeout(timer);timer=setTimeout(()=>void autoUSB(),2000);}
    return null;
  }finally{
    inspecting=false;
    for(const id of ['#web-choose','#web-retry'])$(id).disabled=false;
    if(again){again=false;void autoUSB();}
  }
}
// Connect by itself to the one Control Hub this site may use, unless a hub is open or Drive's Driver Station is open (robot.auto):
// a hub plugged in while Drive is on Wi-Fi is left alone, and a station on the cable reconnects by itself.
let unseen=false;
async function autoUSB(){
  if(inspecting){again=true;return;}
  // A tab in the background never takes the hub: it tries once it shows again.
  if(document.hidden){unseen=true;return;}
  if(!TorqueUsb.supported||TorqueUsb.current()||!robot?.auto?.())return;
  const hubs=await TorqueUsb.devices().catch(()=>[]);
  if(hubs.length===1&&!TorqueUsb.current()&&robot?.auto?.())await inspectUSB(true,{pressed:false});
}
// The runtime asks: a connect running, or a connected hub waiting for Done, still wants the hub.
export const usbPending=()=>inspecting||!!pending;
export const connectUSB=autoUSB;
// The website disables automatic Drive connections. Keep the dialog in sync on disconnect.
export function watchUSB(r){
  robot=r||null;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&unseen){unseen=false;void autoUSB();}});
  $('#web-hub').addEventListener('close',()=>{self=false;const carrier=pending;pending=null;if(carrier)show(carrier,true);});
  TorqueUsb.onChange?.(({why})=>{
    if(why==='plugged'){tries=0;clearTimeout(timer);void autoUSB();return;}
    if(why!=='dropped'&&why!=='unplugged')return;
    if(pending&&$('#web-hub').open)showUSB(null,DROPPED,'disconnected');
  });
  void autoUSB();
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

export function setupBrowserUI({app,robot}){
  setupRobotTools();
  $('#welcome').insertAdjacentHTML('beforeend','<p class="hint" id="web-offline" role="status"></p>');
  document.body.insertAdjacentHTML('beforeend',`<dialog id="web-hub" class="web-utility" aria-labelledby="web-hub-title"><h2 id="web-hub-title">USB details</h2><dl></dl><p role="status"></p>
    <section id="web-usb-permission" hidden></section>
    <details id="web-release" hidden><summary>Release the Hub from ADB</summary>
      <p>On a computer with ADB installed, run <code>adb devices -l</code> in a terminal. Find the Control Hub’s line and the number after <code>transport_id:</code>. Run <code>adb -t ID detach</code>, replacing ID with that number. Then select Try again.</p>
      <p>To return it to ADB later, use <code>adb -t ID attach</code>. On a managed computer, ask the administrator to check USB permissions.</p>
    </details>
    <form method="dialog" class="button-row"><button type="button" id="web-choose" class="secondary">Choose another Hub</button>
    <button type="button" id="web-retry" class="primary">Try again</button><button id="web-done" class="secondary">Done</button></form></dialog>`);
  $('#web-retry').onclick=()=>void inspectUSB(!askAgain);
  $('#web-choose').onclick=()=>void inspectUSB(false);
  watchUSB(robot);
  $('#menu-files').insertAdjacentHTML('beforeend',`
    <button role="menuitem" id="web-backup" aria-haspopup="dialog"><svg class="ui-icon" aria-hidden="true"><use href="#glyph-download-simple"/></svg>Back up team files</button>`);
  $('#menu-files').insertAdjacentHTML('beforeend',`
    <button role="menuitem" id="web-packages" aria-haspopup="dialog"><svg class="ui-icon" aria-hidden="true"><use href="#glyph-cpu"/></svg>Control Hub updates</button>`);
  $('#menu-files').insertAdjacentHTML('beforeend',`
    <button role="menuitem" id="web-wifi-setup" aria-haspopup="dialog"><svg class="ui-icon" aria-hidden="true"><use href="#glyph-wifi-high"/></svg>Set up Hub Wi-Fi</button>
    <button role="menuitem" id="web-hub-reset" aria-haspopup="dialog"><svg class="ui-icon" aria-hidden="true"><use href="#glyph-arrows-clockwise"/></svg>Control Hub factory reset</button>`);
  for(const host of document.querySelectorAll('.hub-extras')){
    host.insertAdjacentHTML('beforeend',`
      <div class="wifi-actions">
        <button type="button" class="secondary wifi-tool wifi-setup" aria-haspopup="dialog" aria-controls="hub-wifi">Set up Hub Wi-Fi</button>
        <button type="button" class="secondary wifi-tool wifi-disconnect" aria-haspopup="dialog" aria-controls="hub-wifi">Disconnect Hub from Wi-Fi</button>
      </div>`);
  }
  $('#web-wifi-setup').onclick=()=>{
    // Keep Chrome's user gesture through navigation so the same press opens WebUSB.
    $('#robot-setup-tab').click();
    $('#sim-setup-step-connect').click();
    $('.setup-connect .hardware-picker [data-device="hub"]').click();
    const tool=$('.setup-connect .wifi-setup');
    tool.focus();
    tool.click();
  };
  const actions=document.createElement('div');
  actions.className='robot-actions';
  $('#manage-robots').before(actions);
  actions.append($('#manage-robots'));
  actions.insertAdjacentHTML('beforeend',`
    <button type="button" id="drive-maintenance" class="secondary" aria-controls="hub-actions" aria-expanded="false">Hub updates and backups</button>
    <div id="hub-actions" class="button-row" hidden>
      <button type="button" class="secondary" id="drive-backup" aria-haspopup="dialog">Back up team files</button>
      <button type="button" class="secondary" id="drive-packages" aria-haspopup="dialog">Prepare update</button>
    </div>`);
  $('#drive-maintenance').onclick=()=>{
    const panel=$('#hub-actions');
    panel.hidden=!panel.hidden;
    $('#drive-maintenance').setAttribute('aria-expanded',String(!panel.hidden));
  };
  const maintenance=`
    <details id="web-maintenance">
      <summary>How to update your Hub</summary>
      <p class="hint">Before switching to the Hub’s Wi-Fi, download the file for the update you need. Follow FIRST’s instructions for the
        <a rel="noopener noreferrer" target="_blank" href="https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/controlhub_os/Updating-the-Control-Hub-OS.html">Hub OS</a>,
        <a rel="noopener noreferrer" target="_blank" href="https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/hub_firmware/Updating-Hub-Firmware.html">Hub firmware</a> or
        <a rel="noopener noreferrer" target="_blank" href="https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/rc_app/Updating-the-RC-App.html">Robot Controller app</a>.</p>
      <p class="hint">Torque can also install a new Robot Controller app over USB-C: with the robot open in Drive over the cable, open the Driver Station’s menu and press Update Robot Controller.</p>
      <p class="hint">For the Hub OS and firmware, join the Hub’s Wi-Fi and press Connect over Wi-Fi. In the Driver Station’s menu, open Program &amp; Manage and select Manage. The Hub handles the update.</p>
      <p class="hint">Full Hub backup and recovery require REV’s tools.</p>
    </details>`;
  $('#about-credits').insertAdjacentHTML('beforebegin','<button type="button" class="secondary" id="web-device-settings">Device support</button>');
  for(const [id,title,show] of [
    ['web-backup','Local backup',setupArchive],
    ['web-packages','Control Hub updates',setupPackages],
    ['web-device-settings','Device support',setupCapabilities]
  ]){
    const dialog=document.createElement('dialog');
    dialog.id=id+'-dialog';dialog.className='web-utility';
    dialog.setAttribute('aria-labelledby',id+'-title');
    dialog.innerHTML=`<h2 id="${id}-title">${title}</h2><section></section>
      <form method="dialog" class="button-row"><button type="submit" class="secondary">Done</button></form>`;
    if(id==='web-packages')dialog.querySelector('section').insertAdjacentHTML('beforebegin',maintenance);
    document.body.append(dialog);
    let initialized=false;
    const openDialog=()=>{
      if(!initialized){show(dialog.querySelector('section'));initialized=true;}
      dialog.showModal();
    };
    const trigger=$('#'+id);
    trigger.onclick=()=>{
      if($('#menu').contains(trigger)){
        $('#more').click();
        $('#more').focus();
      }
      openDialog();
    };
    const shortcut=$('#'+id.replace('web-','drive-'));
    if(shortcut)shortcut.onclick=openDialog;
  }
  $('#keep-awake').title='Keep the screen awake while this tab is visible';
  $('#robot-name').placeholder='Uses the Wi-Fi name or robot address';
  for(const b of document.querySelectorAll('#open-usb,#rs-conn-usb'))b.lastChild.textContent='Connect USB';
  $('#open-usb').title='Connect to the Control Hub plugged into this computer with USB-C';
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
  $('#robot-discovery').hidden=true;
  $('#theme-cycle').insertAdjacentHTML('afterend','<button id="web-update" type="button" class="more" aria-label="Up to date" title="Up to date"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.4" y="3.4" width="17.2" height="17.2" rx="1.6"/><path d="M6.24 .8v1.7M6.24 21.5v1.7M.8 6.24h1.7M21.5 6.24h1.7M10.08 .8v1.7M10.08 21.5v1.7M.8 10.08h1.7M21.5 10.08h1.7M13.92 .8v1.7M13.92 21.5v1.7M.8 13.92h1.7M21.5 13.92h1.7M17.76 .8v1.7M17.76 21.5v1.7M.8 17.76h1.7M21.5 17.76h1.7"/><path d="M12 6.7a5.3 5.3 0 1 1-3.75 1.55M6.2 7.2h3.4v3.4"/></svg></button>');
  for(const s of ['#refresh-wifi','#system-wifi','#wifi-list','#update-channel-label','.update-channels','#update-ready'])$(s).hidden=true;
  $('#menu-updates').closest('.menu-group').setAttribute('aria-label','Help');
  $('#menu-updates').remove();
  if(!document.fullscreenEnabled)$('#menu-fullscreen').hidden=true;
  $('#update-dialog > p:last-child').hidden=true;
  $('#bug-form .hint').textContent='This opens an issue on GitHub with your words, Torque’s version, your browser and system, and whether a robot is connected over USB or Wi-Fi. You need a free GitHub account, and anyone can read the issue, so leave out names and passwords. Opening it stops a test or tuning running on the robot.';
  $('#bug-form label span').textContent='Up to 3, 3 MB each. Choose, paste or drop them here. They do not go along to GitHub, so drag them into the issue on GitHub too.';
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
