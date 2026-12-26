// The web editor treats hardware.py as data. It never executes Python or
// sends anything to the MotionModule: find() only asks whether something answers, for Drive → Connect a MotionModule.
import {parse, edit, renamed, DEPLOY} from '../src/motionmodule-hardware.cjs';
import {addressSpace} from './address-space.js';
import {TorqueWifi} from './wifi.js';

function pick() {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.py';
    input.onchange = () => resolve(input.files[0] || null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

async function openHardware() {
  const file = await pick();
  if (!file) return null;
  if (file.size > DEPLOY.fileBytes) throw Error('Choose a hardware.py file up to 2 MiB.');
  const bytes = await file.arrayBuffer();
  let hardwareText;
  try { hardwareText = new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
  catch { throw Error('Choose a plain text hardware.py file saved as UTF-8.'); }
  if (hardwareText.includes('\0')) throw Error('Choose a plain text hardware.py file.');
  const hardware = parse(hardwareText);
  return {fileName:file.name,hardwareText,hardware};
}

function editHardware(original, edits) {
  const hardwareText = edit(original, edits);
  if (new TextEncoder().encode(hardwareText).length > DEPLOY.fileBytes)
    throw Error('The edited hardware.py file is larger than 2 MiB.');
  return {hardwareText,hardware:parse(hardwareText),renamed:renamed(original,hardwareText)};
}

// The typed address, else motionmodule.local then its hotspot's 10.42.0.1, each asked once. The page can't read another
// origin's answer (no-cors), so anything that answers counts. Short, so Drive's new tab still opens from the click.
async function find({address=''}={}) {
  for (const host of address ? [address] : ['motionmodule.local','10.42.0.1']) {
    try {
      await fetch('http://'+host+'/healthz',{targetAddressSpace:addressSpace(host),cache:'no-store',mode:'no-cors',signal:AbortSignal.timeout(1500)});
      return {address:host,name:'MotionModule'};
    } catch {}
  }
  // A browser that refuses the local network looks like nothing answered: say that instead of blaming the Wi-Fi.
  const why = await TorqueWifi.blocked();
  if (why) throw Error(why);
  // Still 'prompt': the browser's question was on screen while the short wait above ran out.
  if (await TorqueWifi.permission().then(p => p.state === 'prompt', () => false))
    throw Error('If your browser asks about devices on your network, choose Allow and press Connect again. Otherwise, ' + (address ?
      'check the address and that this computer is on the MotionModule’s Wi-Fi.' :
      'turn the MotionModule on and give it a minute, join its Wi-Fi or its MotionModule hotspot (password motionrobot) in your computer’s Wi-Fi settings and press Connect again, or choose Manual and type its IP address.'));
  return null;
}

// localOnly: Setup and Export still never talk to a MotionModule from the website.
window.TorqueMotionModule = {localOnly:true,find,openHardware,editHardware};
