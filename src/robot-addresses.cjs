'use strict';
// Storage is provided by the desktop or browser library.
function normalizeUrl(value){
  if(typeof value!=='string'||!value.trim()||value.length>2048)throw Error('Enter the robot IP address or URL.');
  const raw=value.trim(),wrong=()=>Error('Enter the robot address, such as 192.168.43.1.');let u;
  try{u=new URL(raw.includes('://')?raw:`http://${raw}`);}catch{throw wrong();}
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('Use an HTTP or HTTPS address. Enter passwords in the sign-in prompt.');
  // URL turns 192.168.1 into 192.168.0.1 and reads 043 as octal: an IP address that is not what was typed is a slip.
  if(/^\d+(\.\d+){3}$/.test(u.hostname)&&raw.replace(/^.*?:\/\//,'').split(/[/\\?#:]/)[0]!==u.hostname)throw wrong();
  if(u.href.length>2048)throw Error('Enter the robot IP address or URL.');// a robot folder refuses a longer one, and then every save
  return u.href;
}
function cleanSsid(value){const s=String(value||'').trim();if(new TextEncoder().encode(s).length>32||/[\r\n\0]/.test(s))throw Error('Wi-Fi names must be at most 32 bytes.');return s;}
class RobotAddresses {
  constructor(){this.data={version:2,robots:[],lastId:null};}
  list(ssid=''){return [...this.data.robots].sort((a,b)=>Number(b.ssid===ssid&&!!ssid)-Number(a.ssid===ssid&&!!ssid)||(b.lastOpened||0)-(a.lastOpened||0)||a.name.localeCompare(b.name));}
  find(id){return this.data.robots.find(p=>p.id===id);}
  get(id){const p=this.find(id);if(!p)throw Error('Saved robot was not found.');return p;}
  upsert(input,{opened=false,connected=false,title=''}={}){
    const url=normalizeUrl(input.url),ssid=cleanSsid(input.ssid);
    const old=input.id?this.get(input.id):this.data.robots.find(p=>p.url===url&&p.ssid===ssid);
    // An address typed again with no name keeps the name the student gave it; only an edit of that robot clears it.
    const typed=String(input.name||'').trim().slice(0,90)||((!input.id||input.name===undefined)&&old?.autoName===false?old.name:'');
    // A typed name always wins over the website title; echoing back an automatic name keeps it automatic.
    const explicit=!!typed&&!(old?.autoName&&typed===old.name),kind=['web','ftc'].includes(input.kind)?input.kind:input.kind==='auto'?undefined:old?.url===url?old.kind:undefined;
    const controllerCount=input.controllerCount===undefined?old?.controllerCount||1:Number(input.controllerCount);if(![1,2].includes(controllerCount))throw Error('Choose one or two controllers.');
    // A name that is only the old address follows a new one. Any other stays: the Wi-Fi name passed here is often just the network of the day.
    const moved=old&&old.autoName!==false&&old.url!==url&&old.name===new URL(old.url).hostname,kept=old&&!moved&&(old.autoName!==false||input.name===undefined)?old.name:'';
    const p={id:old?.id||globalThis.crypto.randomUUID(),name:(explicit?typed:title||(moved?'':kept||ssid)||new URL(url).hostname).slice(0,90),url,ssid,controllerCount,autoName:!explicit,createdAt:old?.createdAt||Date.now(),lastOpened:opened?Date.now():old?.lastOpened||0};
    if(connected)p.lastConnectedAt=Date.now();
    else if(old?.lastConnectedAt)p.lastConnectedAt=old.lastConnectedAt;
    if(kind)p.kind=kind;
    this.data.robots=this.data.robots.filter(p2=>p2.id!==p.id);this.data.robots.push(p);if(opened)this.data.lastId=p.id;this.save();return p;
  }
  updateTitle(id,title){const p=this.get(id);if(p.autoName&&title&&title!=='about:blank'){p.name=String(title).slice(0,90);this.save();}return p;}
  remove(id){this.get(id);this.data.robots=this.data.robots.filter(p=>p.id!==id);if(this.data.lastId===id)this.data.lastId=null;this.save();}
}
module.exports={RobotAddresses,normalizeUrl,cleanSsid};
