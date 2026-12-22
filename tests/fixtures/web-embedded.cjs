'use strict';
// A blank, sandboxed Chromium host. No desktop Torque preload or robot bridge.
const {app,BrowserWindow,session}=require('electron');
const allowed=process.env.TORQUE_EMBEDDED_TEST_URL;
if(process.env.DECK_NO_ROBOT!=='1'||!/^http:\/\/127\.0\.0\.1:\d+\/torque\/$/.test(allowed))
  throw Error('The embedded browser fixture requires the isolated local test server.');
let host;
app.whenReady().then(()=>{
  const profile=session.defaultSession;
  profile.webRequest.onBeforeRequest(({url,method},done)=>{
    done({cancel:!url.startsWith(allowed)||!['GET','HEAD'].includes(method)});
  });
  profile.setPermissionRequestHandler((_wc,_permission,answer)=>answer(false));
  profile.setPermissionCheckHandler(()=>false);
  profile.setDevicePermissionHandler(()=>false);
  host=new BrowserWindow({width:1280,height:800,useContentSize:true,show:false,
    webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
  host.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  // The page asks before a temporary session is left. Electron shows no question and stays, so this says Leave.
  host.webContents.on('will-prevent-unload',event=>event.preventDefault());
  host.loadURL('about:blank');
});
