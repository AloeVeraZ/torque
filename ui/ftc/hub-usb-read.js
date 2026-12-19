'use strict';
// What is plugged into a Control Hub's own USB ports, read with the hub's shell and nothing installed on the hub. It only reads: usb-kinds.js says what each
// device is. See research_notes/Control Hub USB devices/usb-rules.md. A Limelight has never been plugged in while this ran, so its parts are
// tested against stand-ins only. The desktop (src/hub-usb.cjs) asks through adb and the website (web/hub-usb.js) through its USB cable: each reader takes
// sh(cmd,{timeout}) -> a Promise of the command's output, so both send the same commands.
(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.DeckHubUsbRead=value;})(typeof globalThis==='object'?globalThis:this,()=>{
  const FIELDS='idVendor idProduct bDeviceClass bcdDevice speed busnum devnum manufacturer product serial bMaxPower bmAttributes maxchild';
  // One line a device. On the hub printf is a program of its own, and starting it about a hundred times took three seconds, so this uses only the shell's
  // builtins and answers in under 200 ms, adb included. Same output as READ_PLAIN, plus the network interfaces after each driver.
  const READ=`{ cd /sys/bus/usb/devices;g(){ v=;[ -r "$1" ]&&IFS= read -r v <"$1";};for d in *;do case "$d" in *:*) continue;;esac;l=$d;for f in ${FIELDS};do g $d/$f;l="$l|$v";done;l="$l|";for i in $d/$d:*;do [ -d "$i" ]||continue;g $i/bInterfaceClass;l="$l$v/";g $i/bInterfaceSubClass;l="$l$v/";g $i/bInterfaceProtocol;l="$l$v/";[ -e $i/driver ]&&cd -P $i/driver&&{ l="$l\${PWD##*/}";cd /sys/bus/usb/devices;};for n in $i/net/*;do [ -e "$n" ]&&l="$l/\${n##*/}";done;l="$l,";done;print -r -- "$l";done; } 2>/dev/null`;
  // The same in plain sh, for a hub whose shell has no print.
  const READ_PLAIN=`cd /sys/bus/usb/devices; for d in *; do case "$d" in *:*) continue;; esac; printf '%s' "$d"; for f in ${FIELDS}; do printf '|%s' "$(cat $d/$f 2>/dev/null)"; done; printf '|'; for i in $d/$d:*; do [ -d "$i" ] && printf '%s/%s/%s/%s,' "$(cat $i/bInterfaceClass)" "$(cat $i/bInterfaceSubClass)" "$(cat $i/bInterfaceProtocol)" "$(basename "$(readlink $i/driver)" 2>/dev/null)"; done; echo; done`;

  // "03/00/00/usbhid/eth0" -> an interface. A driver's name can have spaces; none of these has a slash.
  function parseInterface(text){const [cls,sub,proto,driver='',...net]=text.split('/');return {class:cls.toLowerCase(),sub:sub?.toLowerCase()||'',proto:proto?.toLowerCase()||'',driver,net:net.filter(Boolean)};}
  const hexByte=v=>parseInt(v||'0',16)||0,num=v=>{const n=parseFloat(v);return Number.isFinite(n)?n:0;};
  // One line of the read, or null for a device that left part way through it. A strange maker's string can hold the separator: the fields at each end are fixed.
  function parseUsbLine(line){const p=String(line).replace(/\r$/,'').split('|');if(p.length<15||!/^[0-9a-f]{4}$/i.test(p[1]))return null;
    const end=p.length-1,middle=p.slice(8,end-3),[maker='',product='',...rest]=middle,serial=rest.length?rest.pop():'',interfaces=p[end].split(',').filter(Boolean).map(parseInterface);
    return {path:p[0],vid:p[1].toLowerCase(),pid:p[2].toLowerCase(),class:p[3].toLowerCase(),bcd:p[4].toLowerCase(),speed:num(p[5]),bus:num(p[6]),dev:num(p[7]),maker,product:[product,...rest].join('|'),serial,maxPower:num(p[end-3]),attributes:hexByte(p[end-2]),maxChild:num(p[end-1]),interfaces,net:interfaces.flatMap(i=>i.net)};}
  // A USB 3 splitter shows up twice, once on each half of the blue socket, as 1-1 and 2-1 (and the same one level down). They are one thing: it keeps the
  // name on the USB 2 half, which is where a slower device behind it is named from, and takes the rest from the USB 3 half. Nothing else can be on both halves of a socket.
  function mergeUsb3(devices){const byPath=new Map(devices.map(d=>[d.path,d])),out=[];
    for(const d of devices){const m=/^([12])-(.+)$/.exec(d.path),twin=m&&d.class==='09'?byPath.get(`${m[1]==='1'?2:1}-${m[2]}`):null;
      if(!twin||twin.class!=='09'){out.push(d);continue;}
      if(m[1]==='1')out.push({...d,...twin,path:d.path,paths:[d.path,twin.path],speed:Math.max(d.speed,twin.speed)});}
    return out;}
  const parseUsb=text=>mergeUsb3(String(text).split(/\r?\n/).map(parseUsbLine).filter(Boolean));
  // Every device on the hub, its own Wi-Fi and root hubs too: usb-kinds marks those hidden. The hub always has root hubs, so an empty answer means the fast read failed.
  async function readHubUsb(sh){const found=parseUsb(await sh(READ));return found.length?found:parseUsb(await sh(READ_PLAIN));}

  // ---- a webcam's raw descriptors, for usb-kinds' parseUvc. Reading them does not touch the camera.
  // The path goes into a shell command and can come from a page: only a USB device's own name passes.
  const PATH=/^\d+-\d+(\.\d+)*$/,isCamera=d=>(d.interfaces||[]).some(i=>i.class==='0e');
  // The website's shell mixes in what the command says on stderr: a camera that leaves part way through would answer xxd's complaint.
  async function readDescriptors(sh,path){if(!PATH.test(path))throw Error('That is not a USB device on the hub.');
    const hex=String(await sh(`xxd -p /sys/bus/usb/devices/${path}/descriptors 2>/dev/null`)).replace(/\s+/g,'');
    if(!/^[0-9a-f]+$/i.test(hex))throw Error('That device has left the hub.');return hex;}
  // Each camera in a list from readHubUsb: {path: hex}. A camera that has just left is left out.
  async function readCameraDescriptors(sh,devices){const out={};for(const d of devices.filter(isCamera)){try{out[d.path]=await readDescriptors(sh,d.path);}catch{}}return out;}

  // ---- a Limelight on the hub's USB: a network interface called eth*, an address from it, and its REST port. None of this has met a real one.
  // "4: eth0    inet 172.29.0.23/24 brd ..." -> {iface, address, prefix}.
  const parseIpAddr=text=>String(text).split(/\r?\n/).map(l=>/^\d+:\s+(\S+)\s+inet\s+([\d.]+)(?:\/(\d+))?/.exec(l.trim())).filter(Boolean).map(m=>({iface:m[1],address:m[2],prefix:m[3]?+m[3]:null}));
  // Once, for a page that asks with nothing following that hub.
  async function readHubUsbList(sh,serial){const [devices,ip]=await Promise.all([readHubUsb(sh),sh('ip -o -4 addr').catch(()=>'')]);return {serial,devices,addresses:parseIpAddr(ip).filter(a=>/^eth/.test(a.iface)),at:Date.now()};}
  // hubAddress is what the Limelight gave the hub, which the Scan key holds. address is the Limelight's own: by default the same with the last number set to 1.
  function limelightFrom(addresses){const a=addresses.find(x=>/^eth/.test(x.iface)&&x.address.startsWith('172.29.'));return a?{iface:a.iface,hubAddress:a.address,address:a.address.replace(/\.\d+$/,'.1'),scanKey:`EthernetOverUsb:${a.iface}:${a.address}`}:null;}
  const limelightAddress=async sh=>limelightFrom(parseIpAddr(await sh('ip -o -4 addr')));
  // "HTTP/1.1 200 OK\r\n...\r\n\r\n{...}" -> {ok, status, body, json}.
  function parseHttp(text){const s=String(text),at=s.search(/\r?\n\r?\n/),status=+/^HTTP\/\d(?:\.\d)?\s+(\d+)/.exec(s)?.[1]||0;if(!status)return {ok:false,status:0,body:'',json:null,error:'No answer on that port.'};
    const body=at<0?'':s.slice(at).replace(/^\s+/,'');let json=null;try{json=JSON.parse(body);}catch{}return {ok:status===200,status,body,json};}
  // The hub's shell asks: adb's own port forwarding reaches only the hub's localhost, not the Limelight behind it. Never rejects: no Limelight is an ordinary answer.
  // The path and host go into a shell command and can come from a page, so both are checked first.
  async function limelightGet(sh,path,{host='172.29.0.1',timeout=6000}={}){if(!/^\/[\w\-./?=&%]*$/.test(path)||!/^[\d.]+$/.test(host))throw Error('That is not a Limelight address.');
    try{return parseHttp(await sh(`printf 'GET ${path} HTTP/1.0\\r\\n\\r\\n' | toybox nc -w 2 -q 3 ${host} 5807`,{timeout}));}catch(e){return {ok:false,status:0,body:'',json:null,error:e.message};}}
  // What classify's limelight wants: where it is and what /status said, with status null when nothing answered as a Limelight.
  async function readLimelight(sh){const at=await limelightAddress(sh);if(!at)return {status:null};const r=await limelightGet(sh,'/status',{host:at.address});return {...at,status:r.ok&&r.json&&typeof r.json==='object'?r.json:null};}

  // ---- drops since the hub started, from its kernel log: which device fell off USB or would not start, and when (seconds since boot). wifi: the hub's own Wi-Fi fell off, the mark of a static shock.
  function parseDrops(text){const out=[];for(const line of String(text).split(/\r?\n/)){const m=/^(?:<\d+>)?\[\s*([\d.]+)\]\s+usb (\d+-[\d.]+): (.*)$/.exec(line.trim());if(!m)continue;
      const [,at,path,what]=m,gone=/^USB disconnect(?:, device number (\d+))?/.exec(what),kind=gone?'disconnect':/not accepting address/.test(what)?'address':/error -71/.test(what)?'error':null;
      if(kind)out.push({at:+at,path,kind,...(gone?.[1]?{device:+gone[1]}:{}),wifi:path==='3-1.1',text:what});}
    return out;}
  // grep says "failed" when it finds nothing, and adb passes that on: nothing is an answer here.
  const recentDrops=async sh=>parseDrops(await sh(`dmesg|grep -E 'usb [0-9]+-[0-9.]+: .*(USB disconnect|error -71|not accepting address)';true`,{timeout:15000}));

  return {FIELDS,READ,READ_PLAIN,parseInterface,parseUsbLine,mergeUsb3,parseUsb,PATH,isCamera,readHubUsb,readDescriptors,readCameraDescriptors,readHubUsbList,parseIpAddr,limelightFrom,limelightAddress,parseHttp,limelightGet,readLimelight,parseDrops,recentDrops};
});
