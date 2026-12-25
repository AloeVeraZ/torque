'use strict';
// Keybind profiles: which key presses each control when the keyboard is a controller. Kept in one file in the app's
// data folder (keybinds.json), which updates leave alone, with the profile each controller uses. Default is the keys
// Torque starts with; it is never changed, so a change made while it is picked is saved as a new profile.
const K=require('../ui/keyboard-layout.js');
const MAX_PROFILES=50;

class KeybindStore{
  constructor({file=null,storage=null}={}){this.file=file;this.storage=storage;this.profiles=new Map();this.active={1:K.DEFAULT_NAME,2:K.DEFAULT_NAME};}
  load(){
    if(!this.file&&!this.storage)return this;let data;try{data=this.storage?this.storage.read():JSON.parse(require('node:fs').readFileSync(this.file,'utf8'));}catch{return this;}
    // A second load is a true reread: a profile deleted since the first one goes.
    if(!data)return this;this.profiles.clear();this.active={1:K.DEFAULT_NAME,2:K.DEFAULT_NAME};
    for(const [name,keys] of Object.entries(data?.profiles||{}).slice(0,MAX_PROFILES)){
      try{const checked=K.readFile(JSON.stringify(K.fileOf(name,keys)));this.profiles.set(checked.name,checked.keys);}catch{}
    }
    for(const slot of [1,2]){const name=data?.active?.[slot];if(this.profiles.has(name))this.active[slot]=name;}
    return this;
  }
  save(){if(!this.file&&!this.storage)return;const data={version:1,profiles:Object.fromEntries(this.profiles),active:this.active};
    if(this.storage)return this.storage.write(data);
    const fs=require('node:fs');fs.writeFileSync(this.file+'.tmp',JSON.stringify(data,null,1),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file);}
  slot(slot){if(![1,2].includes(slot))throw Error('Choose controller 1 or controller 2.');return slot;}
  keys(slot){const name=this.active[this.slot(slot)];return {...(this.profiles.get(name)||K.DEFAULT_KEYS)};}
  state(){return {names:[K.DEFAULT_NAME,...[...this.profiles.keys()].sort((a,b)=>a.localeCompare(b))],active:{...this.active},keys:{1:this.keys(1),2:this.keys(2)}};}
  free(base){if(!this.taken(base))return base;for(let i=2;;i++){const name=`${base.slice(0,36)} ${i}`;if(!this.taken(name))return name;}}
  taken(name){return name.toLowerCase()===K.DEFAULT_NAME.toLowerCase()||[...this.profiles.keys()].some(n=>n.toLowerCase()===name.toLowerCase());}
  room(){if(this.profiles.size>=MAX_PROFILES)throw Error(`Torque keeps up to ${MAX_PROFILES} keybind profiles. Delete one first.`);}
  use(slot,name){this.slot(slot);if(name!==K.DEFAULT_NAME&&!this.profiles.has(name))throw Error('That keybind profile is no longer saved.');this.active[slot]=name;this.save();return {};}
  // Put a key on a control in this controller's profile. On Default, the change becomes a new profile first.
  set(slot,id,code){
    this.slot(slot);if(code){const why=K.refused(code);if(why)throw Error(why);}
    let created='';if(this.active[slot]===K.DEFAULT_NAME){this.room();created=this.free('My keybinds');this.profiles.set(created,{...K.DEFAULT_KEYS});this.active[slot]=created;}
    const {keys,moved}=K.assign(this.keys(slot),id,code);this.profiles.set(this.active[slot],keys);this.save();
    return {created,moved:moved?.id||''};
  }
  defaults(slot){this.slot(slot);const name=this.active[slot];if(name===K.DEFAULT_NAME)return {};this.profiles.set(name,{...K.DEFAULT_KEYS});this.save();return {};}
  saveAs(slot,value){this.slot(slot);const name=K.profileName(value);if(this.taken(name))throw Error(`There is already a profile called ${name}. Pick another name.`);this.room();
    this.profiles.set(name,this.keys(slot));this.active[slot]=name;this.save();return {name};}
  remove(slot){this.slot(slot);const name=this.active[slot];if(name===K.DEFAULT_NAME)throw Error('Default cannot be deleted.');this.profiles.delete(name);
    for(const s of [1,2])if(this.active[s]===name)this.active[s]=K.DEFAULT_NAME;this.save();return {name};}
  exported(slot){const name=this.active[this.slot(slot)];return {name,text:JSON.stringify(K.fileOf(name,this.keys(slot)),null,2)+'\n'};}
  // A checked file joins the profiles under its own name, or a numbered one if that name is taken, and is picked.
  imported(slot,text){this.slot(slot);const {name,keys}=K.readFile(text);this.room();const saved=this.free(name);this.profiles.set(saved,keys);this.active[slot]=saved;this.save();return {name:saved,renamed:saved!==name};}
}
module.exports={KeybindStore};
