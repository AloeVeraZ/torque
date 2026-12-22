// Browsers block a site from the home folder, Documents, Desktop or Downloads themselves (and system folders)
// with their own dialog; the page only ever sees a cancel, so say it before and after.
export const folderHint='Your browser won’t let a website use your home folder or your Documents, Desktop or Downloads folder itself, so choose or make a folder inside one, such as Documents → Torque.';
// Chrome's own words ("Failed to execute 'createWritable' on 'FileSystemFileHandle': …") never reach a student: Torque's own
// errors keep their sentence, a browser error gets a plain one by its name, and anything else the caller's fallback.
const plain={
  NoModificationAllowedError:'Another program, such as OneDrive or antivirus, is holding the file. Close that program or wait a moment, then try again.',
  NotAllowedError:'Allow Torque to use the folder when the browser asks, then try again.',
  SecurityError:'Allow Torque to use the folder when the browser asks, then try again.',
  NotFoundError:'A file Torque needs is missing. Reconnect the drive or choose the folder again.',
  NotReadableError:'Torque couldn’t read the file. Close other programs using it, then try again.',
  QuotaExceededError:'There isn’t enough space. Free some space on this device, then try again.',
  TypeMismatchError:'A file or folder with the same name is in the way. Rename or move it, then try again.'
};
plain.InvalidModificationError=plain.NoModificationAllowedError;
export function plainError(e,fallback){
  return plain[e?.name]||(['Error','TorqueFolderChanged'].includes(e?.name)&&e.message)||fallback;
}
// Keep the user's next click inside the permission request. Never retry an
// export or an external file write automatically after a permission change.
const denied=new Set(['SecurityError','NotAllowedError']);
const io=new Set(['NotReadableError','NoModificationAllowedError','NotFoundError','QuotaExceededError','UnknownError','InvalidStateError','AbortError']);
export function accessHelp(error,{retry,folder=false,popup=false}={}){
  const permission=denied.has(error?.name);
  if(!popup&&!permission&&(!io.has(error?.name)||error.name==='AbortError'))return;
  if(document.querySelector('#web-file-access[open]'))return;
  const dialog=document.createElement('dialog');
  dialog.id='web-file-access';
  dialog.className='web-utility';
  dialog.setAttribute('aria-labelledby','web-file-access-title');
  dialog.innerHTML=`<h2 id="web-file-access-title"></h2><p></p><p class="hint"></p>
    <form method="dialog" class="button-row">
      <button class="secondary" autofocus>Done</button>
      <button type="button" class="primary">Try again</button>
    </form>`;
  const kind=folder?'folder':'file';
  let heading='Torque couldn’t access the '+kind;
  let step='Check that the '+kind+' is still on this device. Reconnect the drive and close other apps using it.';
  let extra='Keep this tab open until you have saved a copy.';
  if(popup){
    heading='Allow Torque to open a new tab';
    step='Select the blocked pop-up icon in the address bar and allow pop-ups for this site.';
    extra='If your school manages this setting, ask your administrator for help.';
  }else if(permission){
    heading='Allow '+kind+' access';
    step='Choose the '+kind+' again and approve the browser’s request. If it stays blocked, open the site controls beside the address bar and check permissions for this site.';
    extra='Check that your system lets this browser use the '+kind+'. On a school device, ask your administrator if access is restricted.';
  }else if(error.name==='QuotaExceededError'){
    heading='There isn’t enough storage space';
    step='Free some space on this device or download a copy to a different drive. Clearing site data can erase robots saved in the browser.';
  }
  dialog.querySelector('h2').textContent=heading;
  dialog.querySelector('p').textContent=step;
  dialog.querySelector('.hint').textContent=extra;
  const button=dialog.querySelector('button.primary');
  button.hidden=!retry;
  button.onclick=()=>{dialog.close();retry();};
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
