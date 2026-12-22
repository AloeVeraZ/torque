'use strict';
// A REV Driver Hub's own inspection report, read with its shell over USB: the keys of the FTC app's InspectionState (ui/ftc/inspection.js), plus
// the networks it remembers. It only reads. The desktop (src/robot-link.cjs) asks through adb and the website (web/driver-hub.js) through its USB
// cable: each gives sh(cmd) -> a Promise of the command's output. A sh that rejects fails the read: the website's rejects a command cut off part way,
// so a cable pulled then never shows as marks.
(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.DeckDriverHubRead=value;})(typeof globalThis==='object'?globalThis:this,()=>{
  // The DS app's build month is not readable over ADB, so it comes from its version: 12.0 was built 2026-09, 11.2 in 2026-07, 11.1 in 2025-12 (FIRST's release jars).
  const DS_PACKAGE='com.qualcomm.ftcdriverstation',DS_BUILT={'12.0':'2026-09','11.2':'2026-07','11.1':'2025-12','11.0':'2025-09','10.3':'2025-06','10.2':'2025-02','10.1':'2024-09'};
  const READ={mfr:'getprop ro.product.manufacturer',mdl:'getprop ro.product.model',os:'getprop ro.build.version.release',sdk:'getprop ro.build.version.sdk',dhOs:'getprop ro.driverhub.os.version',dhOsNum:'getprop ro.driverhub.os.versionnum',
    am:'settings get global airplane_mode_on',bt:'settings get global bluetooth_on',loc:'settings get secure location_mode',p2p:'settings get global wifi_p2p_device_name',
    // The whole Wi-Fi dump is megabytes of log: only its state, its connection and its saved networks leave the Driver Hub.
    wifi:"dumpsys wifi 2>/dev/null | sed -n -e '/Wi-Fi is /p' -e '/mWifiInfo /p' -e '/Configured networks Begin/,/Configured networks End/p'",
    groups:"dumpsys wifip2p 2>/dev/null | sed -n '/network: DIRECT-/p'",battery:'dumpsys battery',pkg:'dumpsys package '+DS_PACKAGE,rc:'pm list packages com.qualcomm.ftcrobotcontroller'};
  // The names of every saved Wi-Fi network and Wi-Fi Direct group (rule R711.D), or null when the Driver Hub did not list its networks or one can't be read. The format is Android 10's
  // (WifiConfigManager.dump, WifiConfiguration.toString, WifiP2pGroup.toString), read from its source: it has not met a real Driver Hub.
  function rememberedNetworks(wifi,groups=''){
    const list=/Configured networks Begin[^\n]*\n([\s\S]*?)[^\n]*Configured networks End/.exec(wifi)?.[1];if(list===undefined)return null;
    // One network starts at each "ID:" line. Any block without a name means a format not known here: that is not an empty list.
    const blocks=list.split(/^(?=(?:\* |- DSBLE )?ID: \d+ SSID: )/m).filter(n=>n.trim()).map(text=>({text,name:/^\D*ID: \d+ SSID: (.*?) PROVIDER-NAME:/.exec(text)?.[1]}));
    if(blocks.some(b=>b.name===undefined))return null;
    // An ephemeral network is gone by itself, and was never saved.
    const saved=blocks.filter(b=>!/\n.*\bephemeral\b/.test(b.text)).map(b=>b.name.replace(/^"(.*)"$/,'$1')).filter(n=>n&&n!=='null');
    return [...new Set([...saved,...[...groups.matchAll(/network: (DIRECT-[^\r\n]*)/g)].map(m=>m[1].trim())])];}
  async function readDriverHub(sh){
    const r=Object.fromEntries(await Promise.all(Object.entries(READ).map(async([k,cmd])=>[k,String(await sh(cmd)).trim()]))),{mfr,mdl,os,dhOs,p2p,wifi}=r;
    const level=+(/level:\s*(\d+)/.exec(r.battery)||[])[1],scale=+(/scale:\s*(\d+)/.exec(r.battery)||[])[1]||100,ver=(/versionName=(\d+)\.(\d+)(?:\.(\d+))?/.exec(r.pkg)||[]),ssid=(/mWifiInfo SSID: "?([^",]*)"?,[^\n]*Supplicant state: COMPLETED/.exec(wifi)||[])[1]||'';
    return {mfr,mdl,os,sdk:+r.sdk||0,dhOs,dhOsNum:+r.dhOsNum||0,am:r.am==='1',bt:r.bt==='1',loc:r.loc!==''&&r.loc!=='0',wfEn:/Wi-Fi is enabled/.test(wifi),wfConn:!!ssid,connectedToName:ssid,networks:rememberedNetworks(wifi,r.groups),
      bat:Number.isFinite(level)?level/scale:undefined,name:p2p&&p2p!=='null'?p2p:'',dsIn:!!ver[1],rcIn:/package:com\.qualcomm\.ftcrobotcontroller\b/.test(r.rc),
      aVmj:ver[1]?+ver[1]:undefined,aVmn:ver[2]?+ver[2]:undefined,aVpt:ver[3]?+ver[3]:0,bldTs:ver[1]?DS_BUILT[`${ver[1]}.${ver[2]}`]||'':''};}
  return {READ,rememberedNetworks,readDriverHub};
});
