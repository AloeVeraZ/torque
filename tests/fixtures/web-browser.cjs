'use strict';
// Install before opening Torque in any browser profile used by the web tests.
async function isolate(ctx,url,{guest=false}={}){
  const site=new URL(url);
  if(guest){
    if(!/^https:\/\/127\.0\.0\.1:\d+$/.test(site.origin)||site.pathname!=='/')
      throw Error('Guest tests require an isolated loopback TLS server.');
  }else if(!(/^http:\/\/127\.0\.0\.1:\d+$/.test(site.origin)||site.origin==='https://aloeveraz.github.io')||site.pathname!=='/torque/')
    throw Error('Web tests require the Torque test server or its Pages site.');
  await ctx.addInitScript(()=>{
    // Tests can install simulated inputs and an OPFS picker over these defaults.
    const fake=(object,key,value)=>Object.defineProperty(object,key,{value,writable:true,configurable:true});
    const usb=new EventTarget();
    usb.getDevices=async()=>[];
    usb.requestDevice=async()=>{throw new DOMException('Denied','SecurityError');};
    fake(navigator,'usb',usb);
    for(const key of ['hid','serial','bluetooth','mediaDevices','getUserMedia','webkitGetUserMedia','requestMIDIAccess'])
      fake(navigator,key,undefined);
    fake(navigator,'getGamepads',()=>[]);
    for(const name of ['gamepadconnected','gamepaddisconnected','gamepadrawinputchange'])
      window.addEventListener(name,e=>{if(e.isTrusted)e.stopImmediatePropagation();},true);
    let clipboard='';
    fake(navigator,'clipboard',{async writeText(text){clipboard=String(text);},async readText(){return clipboard;}});
    for(const key of ['showSaveFilePicker','showOpenFilePicker','showDirectoryPicker','WebSocket','WebTransport','RTCPeerConnection','webkitRTCPeerConnection'])
      fake(window,key,undefined);
    // Record robot tab destinations without opening another origin or touching a Hub.
    window.open=()=>({location:{replace:url=>{window.lastRobotTab=url;}}});
    document.addEventListener('click',e=>{
      if(e.target.closest?.('a[target="_blank"]'))e.preventDefault();
    },true);
  });
  await ctx.route('**/*',r=>{
    const request=r.request(), target=new URL(request.url());
    return target.origin===site.origin&&target.pathname.startsWith(site.pathname)&&(guest?['GET','HEAD','POST']:['GET','HEAD']).includes(request.method())?
      r.continue():r.abort();
  });
}
module.exports={isolate};
