// The web editor treats hardware.py as data. It never executes Python or
// communicates with the MotionModule.
import {parse, edit, renamed, DEPLOY} from '../src/motionmodule-hardware.cjs';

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
  const hardwareText = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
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

window.TorqueMotionModule = {localOnly:true,openHardware,editHardware};
