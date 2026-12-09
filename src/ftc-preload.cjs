'use strict';
// Narrow bridge for the bundled FTC Driver Station page: datagrams to the one robot chosen in Settings.
const {contextBridge,ipcRenderer}=require('electron');
const listen=(name,fn)=>{const cb=(_e,value)=>fn(value);ipcRenderer.on(name,cb);return()=>ipcRenderer.removeListener(name,cb);};
contextBridge.exposeInMainWorld('ftcHost',{
  info:()=>ipcRenderer.invoke('ftc-info'),
  connected:()=>ipcRenderer.send('ftc-connected'),
  controllerCapture:slot=>ipcRenderer.invoke('ftc-controller-capture',slot),
  send:bytes=>ipcRenderer.send('ftc-send',bytes),
  onPacket:fn=>listen('ftc-packet',bytes=>fn(new Uint8Array(bytes))),
  onActive:fn=>listen('ftc-active',active=>fn(!!active)),
  onTheme:fn=>listen('ftc-theme',fn),
  onLook:fn=>listen('ftc-look',fn),pickTheme:id=>ipcRenderer.invoke('ftc-station-theme',id),
  onFullscreen:fn=>listen('ftc-fullscreen',on=>fn(!!on)),
  // {hidden}: true while the window is minimised or hidden, or the station's view is put away (DEV's ground rests then).
  onWindowState:fn=>listen('ftc-window-state',state=>fn({hidden:!!state?.hidden})),
  closeRobot:()=>ipcRenderer.invoke('ftc-close'),
  fullscreen:()=>ipcRenderer.invoke('ftc-fullscreen'),
  menuOpen:open=>ipcRenderer.send('ftc-menu',!!open),
  programAndManage:()=>ipcRenderer.invoke('ftc-manage'),
  openSettings:()=>ipcRenderer.invoke('ftc-settings'),
  devicePhoto:tag=>ipcRenderer.invoke('ftc-device-photo',tag),
  devicePhotos:()=>ipcRenderer.invoke('ftc-device-photos'),
  saveFile:file=>ipcRenderer.invoke('ftc-save-file',file),
  wiringNotes:request=>ipcRenderer.invoke('ftc-wiring-notes',request),
  rcHubs:()=>ipcRenderer.invoke('ftc-rc-hubs'),
  rcInfo:()=>ipcRenderer.invoke('ftc-rc-info'),
  rcNetwork:values=>ipcRenderer.invoke('ftc-rc-network',values),
  onOpen:fn=>listen('ftc-open',fn),
  updateRobotController:(options,progress)=>{const off=progress?listen('ftc-rc-progress',progress):()=>{};return ipcRenderer.invoke('ftc-rc-update',options).finally(off);},
  onRobotName:fn=>listen('ftc-robot-name',fn),
  onLinkNote:fn=>listen('ftc-link-note',fn),
  useConfiguration:config=>ipcRenderer.send('ftc-use-configuration',config),
  inspectDriverHub:()=>ipcRenderer.invoke('ftc-inspect-driver-hub')
});
