'use strict';
const fs=require('node:fs');const path=require('node:path');
const {RobotAddresses,normalizeUrl,cleanSsid}=require('./robot-addresses.cjs');
class Library extends RobotAddresses {
  constructor(file){
    super();this.file=file;
    if(fs.existsSync(file)){
      const old=JSON.parse(fs.readFileSync(file,'utf8'));
      if(old.version===2&&Array.isArray(old.robots)){this.data=old;for(const robot of this.data.robots)robot.controllerCount=robot.controllerCount===2?2:1;}
      else if(old.addresses||old.custom){
        const defaults={pushbot:['PushBot','Pushbot'], '3dbu':['3DBU / Big Zippy','3DBU-Robot'],motionmodule:['MotionModule','MotionModule'],'3tsahur':['3TSahur','3TSahur-Swarm'],omnibot:['OmniBot','OmniBot']};
        // A short old address loads as it always did (normalizeUrl refuses one typed today); one that is no address can't keep the others from loading.
        const add=p=>{try{const at=String(p.url).trim();this.upsert({...p,url:new URL(at.includes('://')?at:`http://${at}`).href});}catch{}};
        for(const [id,addresses] of Object.entries(old.addresses||{})){if(defaults[id]&&addresses[0])add({name:defaults[id][0],ssid:defaults[id][1],url:addresses[0]});}
        for(const p of old.custom||[]){if(p.addresses?.[0])add({name:p.name,ssid:p.ssid,url:p.addresses[0]});}
        this.save();
      }
    }
  }
  save(){fs.mkdirSync(path.dirname(this.file),{recursive:true});fs.writeFileSync(this.file+'.tmp',JSON.stringify(this.data,null,2),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file);}
}
module.exports={Library,normalizeUrl,cleanSsid};
