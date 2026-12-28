import {capability} from './capabilities.js';
import {ControllerHub} from '../src/controller-hub.cjs';
import {controllerOutput} from '../src/controller-output.cjs';
import {KeyboardInput} from '../src/keyboard-input.cjs';
import {KeybindStore} from '../src/keybinds.cjs';
import {deadzone} from '../ui/controller-calibration.js';

// robot(): true while Drive shows an open robot. Only then can its Driver Station (station below) get live gamepads.
// preview(): true while Export → TeleOp → Controls shows, whose picture the keyboard moves too.
export function controllers({read,write,download,practice,robot=()=>false,preview=()=>false}) {
  const keys=window.DeckKeyboard;
  const canPoll=capability('gamepad').available;
  const zones=Object.assign(Object.create(null),read('zones',{}));
  // Browser storage full or blocked: the choice still works until Torque closes, and that is said once.
  let unkept=false;
  const save=(key,value)=>{try{write(key,value);}catch{if(!unkept){unkept=true;window.toast?.('This browser has no room to save your controller settings. They work until you close Torque.');}}};
  const hub=new ControllerHub({preferred:read('preferred',[]),persist:p=>save('preferred',p),zoneFor:id=>zones[id]||0});
  const profiles=new KeybindStore({storage:{read:()=>read('profiles',null),write:data=>save('profiles',data)}}).load();
  // Another Torque tab may have saved profiles since this one read them: taken in before this tab writes, its own choice kept, or Default
  // where that profile is gone. After a failed write what is stored is the old choice, so it is not read again.
  function reread(){if(unkept)return;const chosen={...profiles.active};profiles.load();for(const n of [1,2])profiles.active[n]=profiles.profiles.has(chosen[n])?chosen[n]:keys.DEFAULT_NAME;}
  let slot=read('keyboard',1), listening=false, last='', lastPoll=0, lastInput='', input=null, wasRobot=false, wasPreview=false;
  const keyboard=new KeyboardInput({used:()=>keys.usedOf(profiles.keys(slot||1))});
  const handlers=new Set(), inputFns=new Set(), captureFns=new Set();
  const typing=()=>document.activeElement?.matches('input,textarea,select,[contenteditable=true]');
  const dialog=()=>document.querySelector('dialog[open],#menu:not([hidden]),#wifi-popover:not([hidden])');
  let driving=false;
  window.TorquePhysics.onSim(event=>{
    if(event.type==='frame')driving=event.playing&&event.practice?.phase==='teleop';
    if(event.type==='host-exit')driving=false;
  });
  function release(){keyboard.release();window.TorquePhysics.practiceInput(null);}
  window.addEventListener('blur',release);
  document.addEventListener('visibilitychange',release);
  document.addEventListener('focusin',()=>{if(typing()||dialog())release();});
  document.addEventListener('close',release,true);
  for(const type of ['keydown','keyup'])window.addEventListener(type,event=>{
    if(!slot||listening||event.isComposing)return;
    // macOS sends no key-up for a key let go while Cmd is down, so Cmd lets go of them all (web/station-host.js does the same in Drive).
    if(event.key==='Meta'&&type==='keydown'){keyboard.release();return;}
    if(type==='keydown'){
      const testing=event.target.closest('#controller-dialog[data-source="keyboard"]:not([data-editing])'),showing=!testing&&!dialog()&&preview();
      if(typing()||document.hidden||!document.hasFocus()||(!testing&&!showing&&(dialog()||slot!==1||!practice()||!driving)))return;
      // A bound Space or Enter must not also click Run. Leave Tab for focus navigation.
      if(event.key==='Tab')return;
      // Beside Export's picture they still press the button that has focus.
      if(showing&&(event.key===' '||event.key==='Enter')&&event.target.closest('button,a,summary'))return;
      if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&keyboard.used().has(keys.code(event)))event.preventDefault();
      // A key held while typing or before TeleOp started needs a fresh press.
      if(event.repeat)return;
    }
    keyboard.key({type:type==='keydown'?'keyDown':'keyUp',code:event.code,key:event.key,control:event.ctrlKey,
      meta:event.metaKey,alt:event.altKey,isAutoRepeat:event.repeat});
  });
  function state(){
    const pads=[];
    // A site policy can expose getGamepads but throw when it is called.
    // Ingest an empty list to release old input while keeping keyboard control.
    let gamepads;
    try { if(canPoll)gamepads=navigator.getGamepads(); } catch { gamepads=[]; }
    for(const p of gamepads||[]){
      if(!p||!p.connected||(slot&&p.index===keys.INDEX))continue;
      pads.push({id:p.id,index:p.index,mapping:p.mapping,connected:true,axes:p.axes,axesActive:p.axes.some(x=>Math.abs(x)>.2),
        buttons:p.buttons.map(b=>b.value),buttonPressed:p.buttons.map(b=>b.pressed),buttonTouched:p.buttons.map(b=>b.touched),pressed:p.buttons.some(b=>b.pressed)});
    }
    if(slot)pads.push(keys.pad(keyboard.down,profiles.keys(slot)));
    hub.ingest(pads,{pin:slot?keys.ID:null,pinSlot:slot||1});
    const value=hub.state();
    return {...value,source1:slot===1?'keyboard':'controller',keyboardSlot:slot,keybinds:profiles.state(),keybindListening:listening,
      deadzones:value.slots.map(p=>p?zones[p.id]||0:0),paused:!!dialog()||document.hidden||!document.hasFocus()||!!typing()};
  }
  // src/main.cjs's inputConfig for Drive's Driver Station: the two logical pads, at rest unless Drive shows a robot and the page and its frame
  // have the keys. at says when the page last polled: the frame reads an old one as no gamepads (web/station-host.js).
  function inputOf(info){
    const paused=info.paused||!robot();
    return {count:info.count,slots:info.slots,paused,keyboardKeys:slot&&!listening?[...keyboard.used()]:[],pads:controllerOutput({...info,paused}),at:Date.now()};
  }
  function poll(time){
    requestAnimationFrame(poll);
    if(time-lastPoll<30)return;
    lastPoll=time;
    // A key held while Drive's robot comes or goes needs a fresh press, so it cannot carry into a robot or out of one.
    const r=!!robot(),v=!!preview();if(r!==wasRobot||v!==wasPreview){wasRobot=r;wasPreview=v;keyboard.release();}
    const info=state(), stamp=JSON.stringify(info);
    if(stamp!==last){last=stamp;for(const fn of handlers)fn(info);}
    input=inputOf(info);const routing=JSON.stringify({...input,at:0});
    if(routing!==lastInput){lastInput=routing;for(const fn of inputFns)fn(input);}
    if(practice()){
      const pad=info.slots[0];
      // A synthetic centered pad would clear the simulator's re-centering requirement.
      const blocked=info.paused||info.capture||!pad||info.blocked.includes(pad.index+':'+pad.id);
      window.TorquePhysics.practiceInput(blocked?null:controllerOutput(info)[0]);
    }
  }
  requestAnimationFrame(poll);
  // As src/main.cjs's captureController, for Drive's User buttons and the dialog's Assign alike: the keyboard's own slot is already the
  // keyboard, and the page hears which slot so its controller dialog opens there and says to press a button.
  function capture(n){if(slot&&slot===n)hub.cancel();else hub.begin(n);const value=state();for(const fn of captureFns)fn({...value,monitorSlot:n});return value;}
  return {
    // For web/station.js: what Drive's Driver Station frame gets, as src/main.cjs gives robot pages. can MOVE THE ROBOT: these pads drive it.
    station:{
      input:()=>input||(input=inputOf(state())),
      onInput:fn=>{inputFns.add(fn);return()=>inputFns.delete(fn);},
      // A key pressed inside the frame, which this page's own key listeners never see. A key up can only let go, so it always counts.
      key({type,code,key,ctrl,meta,alt,repeat}={}){
        if(!slot||!['keydown','keyup'].includes(type)||type==='keydown'&&(listening||repeat||!robot()))return;
        keyboard.key({type:type==='keydown'?'keyDown':'keyUp',code:String(code||''),key:String(key||''),control:!!ctrl,meta:!!meta,alt:!!alt,isAutoRepeat:!!repeat});
      },
      release:()=>{keyboard.release();},
      // Drive moving to another connection (web/unplug.js): what is held now does nothing until let go, as blockHeldControllers in src/main.cjs.
      block(){keyboard.release();for(const p of state().slots)if(p)hub.blocked.add(p.index+':'+p.id);input=inputOf(state());},
      capture
    },
    controllerInfo:async()=>state(),
    onControllerState:fn=>{handlers.add(fn);return()=>handlers.delete(fn);},
    onControllerCapture:fn=>{captureFns.add(fn);return()=>captureFns.delete(fn);},
    controllerCapture:async n=>capture(n),
    controllerAutomatic:async()=>{hub.automatic();return state();},
    controllerCancel:async()=>{hub.cancel();return state();},
    controllerCalibration:async(n,zone)=>{
      const pad=state().slots[n-1];if(!pad||pad.mapping!=='standard')throw Error('Connect a mapped controller first.');
      Object.assign(zones,unkept?{}:read('zones',{}));zones[pad.id]=deadzone(zone);save('zones',zones);hub.blocked.add(pad.index+':'+pad.id);return state();
    },
    controllerSource:async(source,n=1)=>{
      const was=slot;reread();
      slot=source==='keyboard'?n:slot===n?0:slot;
      if(slot&&was&&slot!==was)profiles.use(slot,profiles.active[was]);
      save('keyboard',slot);keyboard.reset();state();if(was===1&&slot!==1)hub.promote();return state();
    },
    keybinds:async(action,data)=>{
      const {slot:n,name,id,code}=data;
      let result;
      if(action!=='listen')reread();
      switch(action){
        case 'listen':listening=data.on;keyboard.reset();return state();
        case 'use':result=profiles.use(n,name);break;
        case 'set':result=profiles.set(n,id,code);listening=false;break;
        case 'defaults':result=profiles.defaults(n);break;
        case 'save-as':result=profiles.saveAs(n,name);break;
        case 'delete':result=profiles.remove(n);break;
        case 'export':{
          const p=profiles.exported(n),file=p.name+'.torque-keybinds.json';
          const path=await download(file,p.text);return {file:path||file};
        }
        case 'import':{
          if(!window.showOpenFilePicker)throw Error('Allow local file access to import keybinds.');
          try{
            const [handle]=await showOpenFilePicker(),file=await handle.getFile();
            if(file.size>65536)throw Error('Choose a Torque keybinds file under 64 KB.');
            const text=await file.text();reread();result=profiles.imported(n,text);
          }catch(e){if(e.name==='AbortError')return null;throw e;}
          break;
        }
        default:throw Error('Unknown keybind action.');
      }
      keyboard.reset();return {...result,state:state()};
    }
  };
}
