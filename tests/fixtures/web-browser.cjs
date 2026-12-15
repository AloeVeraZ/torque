'use strict';
// Install before opening Torque in any browser profile used by the web tests.
async function isolate(ctx,url){
  await ctx.addInitScript(()=>{
    // Record robot tab destinations without opening another origin or touching a Hub.
    window.open=()=>({location:{replace:url=>{window.lastRobotTab=url;}}});
    // Prevent both existing grants and new USB, serial, HID or camera requests.
    const usb=new EventTarget();
    usb.getDevices=async()=>[];
    usb.requestDevice=async()=>{throw new DOMException('Denied','SecurityError');};
    for(const key of ['usb','hid','serial','mediaDevices'])Object.defineProperty(navigator,key,{value:key==='usb'?usb:undefined});
    for(const key of ['showSaveFilePicker','showOpenFilePicker','showDirectoryPicker'])Object.defineProperty(window,key,{value:undefined});
  });
  await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
}
module.exports={isolate};
