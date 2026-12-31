'use strict';
// FTC Driver Station screen. Talks Robocol through `ftcHost`, a datagram bridge to the one robot
// chosen in Settings (Electron preload, or the browser preview).
(()=>{
const $=s=>document.querySelector(s),R=window.Robocol,STOP=R.STOP_OP_MODE,AUTO_SECONDS=30;
const host=window.ftcHost;
// Torque itself stopped the op mode (Drive left, the page going away): no TeleOp is INITed after it until the student presses INIT or START.
let torqueStopped=false;
let session=null,info={name:'FTC Robot',host:'',ssid:''},robotNetwork='',linkNote='',aboutQuiet=false,game=null,shown=true,selected=null,timerOn=false,timerEnd=0,countdown=null,inputsOn=true,cameraUrl=null,renderQueued=false,lastTelemetry=-1,lastState={},rumbleTokens={1:0,2:0},minVolts=null,dsBattery=null;
const users={1:null,2:null},padKeys={1:'',2:''},padStamps={1:0,2:0};
// Driver Station settings (the menu's Settings), kept on this computer.
const prefs={gamepadType:'auto',showRcBattery:true,autoTimer:true};
try{Object.assign(prefs,JSON.parse((window.TorquePreferenceStorage||localStorage).getItem('deck-ds-settings')||'{}'));}catch{}
function savePrefs(){try{(window.TorquePreferenceStorage||localStorage).setItem('deck-ds-settings',JSON.stringify(prefs));}catch{}queueRender();}

function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function toast(message,ms=3500){const t=$('#ds-toast');t.textContent=message;t.hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>{t.hidden=true;},Math.max(1500,ms));}
// A question still open in the same box (confirmDialog) is answered Cancel, or its button would close this message and mean yes.
function showDialog(title,text){const d=$('#ds-dialog'),cancel=$('#dialog-cancel');if(!cancel.hidden)cancel.onclick();$('#dialog-title').textContent=title;$('#dialog-text').textContent=text;if(!d.open)d.showModal();}
function opMode(name){return listed().find(m=>m.name===name)||null;}
// Torque's own op modes (ui/ftc/torque-own.js, by exact name): not in the lists, and while one runs the status line says what is using the robot instead.
const torqueOwn=name=>DeckTorqueOwn.kind(name);
const listed=()=>DeckTorqueOwn.listed(session?.state.opModes);
function flavorOf(m){return m?.flavor==='AUTONOMOUS'?'auto':m?.flavor==='TELEOP'?'teleop':'';}
// The Driver Station takes its name from the robot's network: 9999-C-RC pairs with 9999-C-DS.
function dsName(){const m=/^(.*?)[-_ ]?RC$/i.exec(robotNetwork||info.ssid||'');return m&&m[1]?`${m[1]}-DS`:'Driver Station';}
const overUsb=()=>info.host==='usb';
const OWN_WORDS={debug:'Torque Debug, the live readings Torque uses in Setup, Calibrate and Simulate, is running on the robot. If it does not stop in a few seconds, press STOP, then pick your op mode.',servo:'Servo Test is using the robot. Stop it there to drive.',turn:'An old IMU turn test from Torque is running. Press STOP, then pick your own op mode.',tune:'An old IMU tuning from Torque is running. Press STOP, then pick your own op mode.'};

// ---- Rendering ---------------------------------------------------------------------------
function queueRender(){if(renderQueued)return;renderQueued=true;setTimeout(()=>{renderQueued=false;render();},0);}
function render(){
  const s=session.state,connected=s.connection==='connected',busy=s.opModeState!=='stopped';
  const own=s.activeOpMode!==STOP?torqueOwn(s.activeOpMode):'';
  if(own)selected=null;else if(s.activeOpMode!==STOP&&selected?.name!==s.activeOpMode){selected=opMode(s.activeOpMode)||{name:s.activeOpMode};}
  if(selected&&s.opModes.length&&!busy&&!opMode(selected.name))selected=null;
  const bad=['rejected','incompatible'].includes(s.connection);
  // Presentation only: distinguish stopped, initialized, running and lost-link states.
  document.body.dataset.robotState=s.robotState==='EMERGENCY_STOP'?'emergency':connected?s.opModeState:'disconnected';
  $('#link-banner').className='banner '+(connected?'connected':bad?'bad':'searching');
  $('#link-text').textContent=connected?'Robot Connected':s.connection==='rejected'?'Another DS Connected':s.connection==='incompatible'?'Robot Not Supported':'Searching for Robot';
  $('#network').textContent=(overUsb()?robotNetwork||'USB':robotNetwork||info.ssid||info.host)||'—';$('#network').title=overUsb()?'Connected over the USB cable':'';
  $('#ping').textContent=connected&&s.ping!==null?`${s.ping} ms`:'No Heartbeat';
  const sig=$('#signal');sig.classList.toggle('on',connected);sig.classList.toggle('fair',connected&&s.ping>=40&&s.ping<100);sig.classList.toggle('poor',connected&&s.ping>=100);
  const v=s.battery?.volts,tile=$('#volts-tile'),known=Number.isFinite(v);
  if(known)minVolts=minVolts===null?v:Math.min(minVolts,v);
  tile.className='tile volts'+(known?v>=12?'':v>=11?' caution':' danger':' none');tile.title=known&&v<11?'Charge or swap the robot battery':'';
  $('#volts').textContent=known?`${v.toFixed(2)} V`:connected&&s.battery?'No sensor':'—';$('#volts-min').textContent=minVolts!==null?`Low ${minVolts.toFixed(2)} V`:'';
  const rc=s.rcBattery,rcKnown=!!rc&&Number.isFinite(rc.percent);$('.rc-batt').hidden=!prefs.showRcBattery;$('.rc-batt').classList.toggle('none',!rcKnown);$('#rc-battery').textContent=rcKnown?`${Math.round(rc.percent)}%`:'—';
  const m=selected?opMode(selected.name)||selected:null;
  // The robot has none of the kind that was asked for: said here, in place, until it has one (a list that opens empty says nothing).
  if(noneOf&&(m||listed().some(x=>x.flavor===noneOf)))noneOf='';
  const kindWord=noneOf==='AUTONOMOUS'?'autonomous':'TeleOp';
  $('#opmode-label').textContent=m?m.name:noneOf?`No ${kindWord} on this robot`:'Select Op Mode';$('#opmode-hint').textContent=noneOf?(noneOf==='AUTONOMOUS'?'Send one from Export → Autonomous':'Send one from Export → TeleOp'):'From Auto or TeleOp';$('#opmode-hint').hidden=!!m;$('#opmode-name').classList.toggle('chosen',!!m);$('#opmode-name').classList.toggle('none',!m&&!!noneOf);
  for(const id of ['#auto-list','#teleop-list','#opmode-name'])$(id).disabled=!connected||busy;
  // Said where a greyed op mode control is pointed at (ui/pointer.js); '' leaves pointer.js its own reason.
  // Over the cable the website can take the robot back itself (web/takeover.js).
  const takeBack=s.connection==='rejected'&&info.platform==='web'&&overUsb()?'Another Driver Station is connected to this robot. Turn off the Driver Hub, or press Take the robot back in Setup → Hubs.':'';
  const unlinked=connected?'':takeBack?takeBack:s.connection==='rejected'?'Another Driver Station is connected to this robot. Disconnect it, then try again.'
    :s.connection==='incompatible'?'This robot runs an FTC SDK older than Torque supports. Update the Robot Controller app, then try again.'
    :'The robot is not connected. Wait for Robot Connected, then try again.';
  for(const id of ['#auto-list','#teleop-list','#opmode-name','#main-action'])$(id).dataset.disabledReason=unlinked;
  const go=$('#main-action'),state=s.opModeState,kind=state==='running'?'stop':state==='init'?'start':'init';
  go.className=`go ${kind}${s.pendingAction?' waiting':''}`;$('#main-label').textContent='INIT';go.setAttribute('aria-label',kind.toUpperCase());
  go.disabled=!connected||(kind==='init'&&!m);
  // Resting after an op mode ended (mainAction): greyed, but not disabled, since it has to hear the presses that lengthen the rest.
  const resting=!go.disabled&&kind!=='stop'&&performance.now()<restUntil;go.setAttribute('aria-disabled',String(resting));if(resting)go.dataset.disabledReason=`Wait two seconds, then press ${kind.toUpperCase()}.`;
  $('#abort').hidden=state!=='init'||!connected;for(const b of boxStops)b.hidden=!connected||!busy;
  const counting=countdown!==null,timer=$('#timer');timer.className='stopwatch'+(counting?' counting':timerOn?'':' off');
  $('#timer-text').textContent=counting?String(Math.max(0,Math.ceil((timerEnd-performance.now())/1000))):'';
  $('#timer-switch').checked=timerOn;$('#timer-switch').disabled=state==='running';
  $('#config').textContent=s.activeConfig?.name?`${s.activeConfig.name}${s.activeConfig.dirty?' *':''}`:'<No Config Set>';
  const name=s.activeOpMode===STOP?'':s.activeOpMode;
  const statusText=!connected?(s.connection==='rejected'?takeBack||'Another Driver Station is connected to this robot':linkNote||(overUsb()?'Waiting for the Control Hub on the USB cable':`Looking for robot at ${info.host||'its address'}`))
    :s.robotState==='EMERGENCY_STOP'?'EMERGENCY STOP':own&&state!=='stopped'?OWN_WORDS[own]:state==='running'?`Running ${name}`:state==='init'?`Initialized ${name}`:info.carried||'Robot is stopped';
  // Live regions announce changes, not every heartbeat/telemetry packet.
  if($('#status-line').textContent!==statusText)$('#status-line').textContent=statusText;
  $('#carried-note').hidden=!info.ended;if($('#carried-text').textContent!==(info.ended||''))$('#carried-text').textContent=info.ended||'';
  const sys=$('#system-message'),message=s.systemError||s.systemWarning||'';sys.hidden=!message;if($('#system-text').textContent!==message)$('#system-text').textContent=message;sys.className='system notice '+(s.systemError?'error bad':'warning warn');
  // An out-of-date Robot Controller is fixed from here: one button installs the current app over the cable.
  const act=$('#system-action'),rcOld=/Robot Controller (app )?is obsolete|apps are obsolete|update the Robot Controller/i.test(message)&&!!host.updateRobotController;act.hidden=!rcOld;if(rcOld&&!act.disabled)act.textContent='Update Robot Controller';
  renderGame(connected);
  if(s.telemetry.updated!==lastTelemetry)renderTelemetry(s.telemetry);
  // Connected and nothing sent yet: the pane says what fills it, instead of standing empty.
  const quiet=connected&&!s.telemetry.lines.length&&$('#camera').hidden,quietText=!quiet?'':state==='stopped'?'Telemetry from the robot shows here while an op mode runs. Pick one from Auto or TeleOp, then press INIT.':'This op mode hasn’t sent any telemetry yet.';
  const te=$('#telemetry-empty');te.hidden=!quiet;if(te.textContent!==quietText)te.textContent=quietText;
  renderPractice();watchTransitions(s);fitLooksLabel();
}
// "Wi-Fi Direct: 9999-C-RC", "Access point: FTC-zWL4" and the like: the name a team knows its robot by.
function networkName(a){const t=String(a?.networkConnectionInfo||'');const m=/\b(\d{1,5}(?:-[A-Za-z])?-RC|FTC-[A-Za-z0-9]{2,})\b/.exec(t);return m?m[1]:'';}
// While no robot answers, the telemetry area holds a game; it is gone the moment the robot is back, and it stops whenever
// this screen is not the one in front, so it never costs Setup, Simulate or the robot link anything.
function renderGame(connected){
  const box=$('#waiting-game'),want=!connected&&shown&&!!window.DeckTripRun&&$('#camera').hidden&&!window.DeckDsPages?.open();
  if(want){if(!game)game=window.DeckTripRun.create(box,{maxHeight:320});box.hidden=false;game.show();}
  else if(game){if(connected){game.destroy();game=null;}else game.hide();box.hidden=true;}
}
// One button, as the REV Hardware Client's: FIRST's current Robot Controller, installed over the cable. A hub whose app cannot be
// updated in place (built in Android Studio) is asked about first, since replacing it removes the code built into it.
let updating=false;
async function updateRobotController(){
  if(!host.updateRobotController||updating)return;updating=true;const act=$('#system-action'),bar=$('#progress');act.disabled=true;act.textContent='Updating…';
  const show=text=>{bar.hidden=false;$('#progress-text').textContent=text;const p=/(\d+)%/.exec(text);if(p){$('#progress-bar').max=100;$('#progress-bar').value=Number(p[1]);}else $('#progress-bar').removeAttribute('value');};
  // It may come back with a question: to remove an app that can't be updated in place, or (the website, web/rc-update.js) for the downloaded file.
  try{let options={},r;show('Checking the Robot Controller app…');
    while((r=await host.updateRobotController(options,show))?.needsReplace||r?.needsFile){bar.hidden=true;
      if(r.needsReplace){if(!await confirmDialog(`Update to Robot Controller ${r.to}?`,r.message,'Remove and update'))return;options={...options,replace:true,serial:r.serial};}
      else{const file=await rcDialog(r);if(!file)return;options={...options,file,serial:r.serial};}
      show('Starting the update…');}
    // note: up to date, but only as far as Torque could check (the website).
    if(r?.upToDate&&r.note)void rcDialog({note:r.note});
    else if(r?.upToDate)toast(`The Robot Controller app is up to date (${r.versionName}).`,4000);
    else if(r?.installed)toast(`Robot Controller ${r.versionName} is installed. ${r.wifi?'The robot may stay on its own Wi-Fi. Press Join now in Settings → Control Hub Wi-Fi.':'The robot reconnects by itself.'}`,r.wifi?10000:6000);}
  catch(e){void rcDialog({problem:e.message});}
  finally{updating=false;bar.hidden=true;act.disabled=false;queueRender();}
}
// The update's own dialog. With needsFile it asks for the downloaded app and answers with the file, or null; else it only says the problem.
function rcDialog({needsFile,to,message,url,note,problem}){const d=$('#rc-dialog'),said=$('#rc-notice'),input=$('#rc-input'),ok=$('#rc-ok');
  $('#rc-title').textContent=needsFile?`Update to Robot Controller ${to}`:'Update Robot Controller';
  said.hidden=!(problem||note);said.className='notice '+(problem?'bad':'warn');said.textContent=problem||note||'';
  $('#rc-file').hidden=!needsFile;$('#rc-cancel').hidden=!needsFile;ok.textContent=needsFile?'Choose the downloaded file':'OK';
  if(needsFile){$('#rc-text').textContent=message;$('#rc-link').href=url;}
  // Answered only from the close event: Chrome sends it a frame late, so one left unanswered would cancel the dialog opened next.
  return new Promise(done=>{let file=null;input.value='';input.onchange=()=>{file=input.files[0]||null;if(file)d.close();};
    ok.onclick=()=>needsFile?input.click():d.close();$('#rc-cancel').onclick=()=>d.close();d.onclose=()=>done(file);if(!d.open)d.showModal();});}
function confirmDialog(title,text,ok){const d=$('#ds-dialog'),cancel=$('#dialog-cancel'),okb=$('#dialog-ok');$('#dialog-title').textContent=title;$('#dialog-text').textContent=text;okb.textContent=ok;cancel.hidden=false;
  return new Promise(done=>{const end=v=>{cancel.hidden=true;okb.textContent='OK';okb.onclick=()=>d.close();cancel.onclick=null;d.onclose=null;if(d.open)d.close();done(v);};okb.onclick=()=>end(true);cancel.onclick=()=>end(false);d.onclose=()=>end(false);d.showModal();});}
function renderBattery(){
  const text=$('#ds-battery-text'),fill=$('#ds-battery-fill');
  if(!dsBattery){text.textContent='—';fill.style.width='0';return;}
  text.textContent=`${Math.round(dsBattery.level*100)}%`;fill.style.width=`${Math.round(dsBattery.level*100)}%`;
}
function renderTelemetry(t){
  lastTelemetry=t.updated;const box=$('#telemetry');box.className='lines'+(t.format==='MONOSPACE'?' monospace':'');
  if(!t.lines.length){box.replaceChildren();return;}
  box.replaceChildren(...t.lines.map(line=>{const row=el('div');if(t.format==='HTML')row.append(...safeHtml(line));else row.textContent=line;return row;}));
}
// HTML telemetry: rebuild an allow-listed subset as DOM nodes; no attributes but a validated color.
const TAGS=new Set(['B','I','U','EM','STRONG','BR','BIG','SMALL','TT','SUP','SUB','S','STRIKE','DEL','P','DIV','SPAN','FONT','H1','H2','H3','H4','H5','H6','UL','OL','LI','BLOCKQUOTE','PRE','CODE']);
function safeHtml(html){
  const doc=new DOMParser().parseFromString(`<body>${html}</body>`,'text/html');
  const copy=node=>{
    if(node.nodeType===Node.TEXT_NODE)return [document.createTextNode(node.nodeValue)];
    if(node.nodeType!==Node.ELEMENT_NODE)return [];const kids=[...node.childNodes].flatMap(copy);
    if(!TAGS.has(node.tagName))return kids;const out=document.createElement(node.tagName==='FONT'?'span':node.tagName.toLowerCase());
    const color=node.getAttribute('color')||'';if(/^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i.test(color))out.style.color=color;out.append(...kids);return [out];
  };
  return [...doc.body.childNodes].flatMap(copy);
}
function watchTransitions(s){
  if(s.opModeState==='running'&&lastState.opModeState!=='running'&&timerOn&&flavorOf(opMode(s.activeOpMode))==='auto')startCountdown();
  if(s.opModeState!=='running')stopCountdown();
  if(s.connection!==lastState.connection&&s.connection==='connected'&&performance.now()>=stopLost)toast(`Connected to ${info.name}`,2000);
  lastState={opModeState:s.opModeState,connection:s.connection};
}
function startCountdown(){stopCountdown();timerEnd=performance.now()+AUTO_SECONDS*1000;countdown=setInterval(()=>{if(performance.now()>=timerEnd){stopCountdown();session.stopOpMode();toast('Autonomous period ended');}queueRender();},200);}
function stopCountdown(){if(countdown!==null){clearInterval(countdown);countdown=null;}}

// ---- Practice timer: a match clock independent of op modes (30 s Auto, 8 s transition, 2:00 TeleOp) ----
let practice=null;
const fmt=sec=>{sec=Math.max(0,Math.ceil(sec));return `${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')}`;};
const PRACTICE_STARTS=[['auto','Autonomous','A 3-second countdown, then the whole match'],['transition','Transition to TeleOp','8 seconds to pick up the controllers, then TeleOp'],['teleop','TeleOp','The 2-minute driver-controlled period'],['endgame','Endgame','The last 30 seconds of TeleOp']];
function startPractice(from){
  stopPractice(false);const [phase,seconds]={auto:['lead',3],transition:['transition',8],teleop:['teleop',120],endgame:['teleop',30]}[from];
  practice={phase,end:performance.now()+seconds*1000};
  practice.ticker=setInterval(tickPractice,100);tickPractice();
}
function tickPractice(){
  const p=practice;if(!p)return;const left=(p.end-performance.now())/1000;
  if(left<=0){
    const next={lead:['auto',30],auto:['transition',8],transition:['teleop',120]}[p.phase];
    if(next)Object.assign(p,{phase:next[0],end:performance.now()+next[1]*1000});else{stopPractice(false);toast('Practice match over');}
  }
  renderPractice();
}
function stopPractice(show=true){if(practice)clearInterval(practice.ticker);practice=null;if(show)renderPractice();}
function renderPractice(){
  const p=practice;let time=150,label='30 s Auto, 8 s, 2:00 TeleOp';
  if(p){const left=Math.max(0,(p.end-performance.now())/1000);
    if(p.phase==='lead')label=`Starting in ${Math.ceil(left)}`;else if(p.phase==='auto'){time=left+120;label='Autonomous';}
    else if(p.phase==='transition'){time=120;label=`Pick up controllers: ${Math.ceil(left)}`;}else{time=left;label=left<=30?'Endgame':'TeleOp';}}
  $('#practice-time').textContent=fmt(time);$('#practice-phase').textContent=label;$('#practice-icon').className=p?'stop':'play';
  $('.practice').classList.toggle('running',!!p);$('#practice-play').setAttribute('aria-label',p?'Stop practice timer':'Start practice timer');
}
function choosePractice(){
  const items=PRACTICE_STARTS.map(([id,title,detail])=>{const b=el('button');b.append(el('span','',title),el('small','',detail));b.onclick=()=>{closePicker();startPractice(id);};return b;});
  $('#picker-title').textContent='Start practice timer at';$('#picker-list').replaceChildren(...items);$('#picker').hidden=false;menusChanged();$('#picker-list button')?.focus();
}

// ---- Op mode selection and control ---------------------------------------------------------
let noneOf='';
function openPicker(flavor){
  const list=listed().filter(m=>m.flavor===flavor),groups=new Map();
  // None of this kind: no list to open. It says so where the op mode's name goes, and asks the robot again, since one just sent to it shows up as soon as the robot lists it.
  if(!list.length){closePicker();noneOf=flavor;try{session.command('CMD_REQUEST_OP_MODE_LIST');}catch{}toast(`This robot has no ${flavor==='AUTONOMOUS'?'autonomous':'TeleOp'} op modes yet. Send one from Export → ${flavor==='AUTONOMOUS'?'Autonomous':'TeleOp'}, then pick it here.`,6000);return queueRender();}
  noneOf='';
  for(const m of [...list].sort((a,b)=>a.name.localeCompare(b.name))){const g=!m.group||m.group==='$$$$$$$'?'':m.group;if(!groups.has(g))groups.set(g,[]);groups.get(g).push(m);}
  // What Torque sent comes first (its group, "Torque"), so a TeleOp just sent is at the top of a long list; then the ungrouped ones, then each group.
  const rank=g=>g==='Torque'?0:g===''?1:2,names=[...groups.keys()].sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b)),items=[];
  for(const g of names){if(g)items.push(el('h3','',g));for(const m of groups.get(g)){const b=el('button',selected?.name===m.name?'selected':'');b.setAttribute('role','option');b.append(el('span','',m.name));if(m.source==='BLOCKLY'||m.source==='ONBOTJAVA')b.append(el('small','',m.source==='BLOCKLY'?'Blocks':'OnBot Java'));b.onclick=()=>{choose(m);closePicker();queueRender();};items.push(b);}}
  if(!items.length)items.push(el('p','none',`No ${flavor==='AUTONOMOUS'?'autonomous':'TeleOp'} op modes are registered on this robot.`));
  $('#picker-title').textContent=flavor==='AUTONOMOUS'?'Autonomous':'TeleOp';$('#picker-list').replaceChildren(...items);$('#picker').hidden=false;menusChanged();$('#picker-list button')?.focus();
}
function closePicker(){$('#picker').hidden=true;menusChanged();}
// How an op mode gets picked: an autonomous has its 30 s stop on, whoever picked it. Its INIT is never held back.
function choose(m){selected=m;timerOn=m.flavor==='AUTONOMOUS'&&prefs.autoTimer;restUntil=0;}
// INIT, START and STOP are one button, so after an op mode ends, INIT and START wait for two full seconds without a press on it: until
// then a press is taken as one more STOP, starts nothing and begins those seconds again. Never a STOP: that is always sent.
let restUntil=0,restTimer=0,wasOp='stopped';
// The button hears no presses while the link is down, so a rest that is on then lasts until the robot is back and begins again there.
function restGo(){restUntil=session.state.connection==='connected'?performance.now()+2000:Infinity;clearTimeout(restTimer);restTimer=setTimeout(queueRender,2010);}
function noteEnd(s){const now=s.opModeState;if(wasOp==='running'&&now!=='running'||wasOp==='init'&&now==='stopped')restGo();wasOp=now;}
function mainAction(){
  const s=session.state;
  if(s.opModeState==='running')stop();
  else if(performance.now()<restUntil)restGo();
  else if(s.opModeState==='init'){torqueStopped=false;session.startOpMode(s.activeOpMode);}else if(selected){torqueStopped=false;session.initOpMode(selected.name);}
  queueRender();
}
function stop(){stopCountdown();stopLost=0;session.stopOpMode();queueRender();}
// An op mode in init or running, or a command for one on its way: what Space and STOP end.
const opActive=()=>!!session&&(session.state.opModeState!=='stopped'||!!session.state.pendingAction||!!session.state.asked);
// The robot never took a STOP: said, and for as long as it shows, the link's own toasts do not take its place (stopLost), nor does
// a restart it never took either (stopSaid).
let stopLost=0,stopSaid=0;
// The op mode was on, or on its way, as the link went, and the robot may still run it: it gets a STOP when it is back (owedStop, once sent).
let stopOwed=false,owedStop=null;
function stopFailed(c){
  const s=session.state,up=s.connection==='connected',owed=c===owedStop;if(up&&s.opModeState==='stopped'&&!owed)return;
  stopSaid=performance.now()+10000;if(!up)stopLost=stopSaid;
  toast(up&&owed?'The robot did not confirm STOP. If it is still moving, switch it off.':up?'The robot did not confirm STOP. Press STOP again. If it is still moving, switch it off.':'The robot did not confirm STOP. It stops by itself about 2 seconds after it loses the connection. If it is still moving, switch it off.',10000);
}
// An open box covers the round STOP button, so each box has a STOP of its own. Last in the box, so it never takes the focus first,
// and at its far left, so nothing moves under a second press.
const boxStops=['#ds-dialog','#rc-dialog','#page-ask'].map(id=>{const b=el('button','primary danger','STOP');b.type='button';b.hidden=true;b.style.order='-1';b.style.marginRight='auto';b.onclick=stop;$(id+' .dialog-actions').append(b);
  $(id).addEventListener('click',e=>{const q=$(id).getBoundingClientRect();if(e.target===$(id)&&!(e.clientX>=q.left&&e.clientX<=q.right&&e.clientY>=q.top&&e.clientY<=q.bottom))stopBehind(e);});return b;});
// A full page covers the round STOP too, so its bar has one as well.
{const b=el('button','primary danger page-stop','STOP');b.type='button';b.hidden=true;b.onclick=stop;$('#page-actions').after(b);boxStops.push(b);}
// A press where the round STOP button shows through behind a box or the practice timer's list is a STOP too.
function stopBehind(e){const r=$('#main-action').getBoundingClientRect();if(session?.state.opModeState==='running'&&e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom)stop();}

// ---- Gamepads: shared driver-station controller slots ---------------------------------
const dead=v=>{v=Math.max(-1,Math.min(1,Number(v)||0));return Math.abs(v)<0.05?0:v;};
function gamepadType(id){if(R.GamepadType[prefs.gamepadType]!==undefined)return R.GamepadType[prefs.gamepadType];return /054c|sony|dualshock|dualsense|\bps4\b/i.test(id)?R.GamepadType.SONY_PS4:/046d|logitech|f310/i.test(id)?R.GamepadType.LOGITECH_F310:R.GamepadType.XBOX_360;}
function ftcPad(p,rest){
  const base={id:p.index+1,gamepadType:gamepadType(p.id)};if(rest||p.mapping!=='standard')return base;
  const on=i=>!!p.buttons[i]?.pressed,val=i=>Math.max(0,Math.min(1,p.buttons[i]?.value||0));
  return {...base,left_stick_x:dead(p.axes[0]),left_stick_y:dead(p.axes[1]),right_stick_x:dead(p.axes[2]),right_stick_y:dead(p.axes[3]),left_trigger:val(6),right_trigger:val(7),
    a:on(0),b:on(1),x:on(2),y:on(3),left_bumper:on(4),right_bumper:on(5),back:on(8),start:on(9),left_stick_button:on(10),right_stick_button:on(11),dpad_up:on(12),dpad_down:on(13),dpad_left:on(14),dpad_right:on(15),guide:on(16),touchpad:on(17)};
}
function inputsLive(){return inputsOn&&!document.hidden&&document.hasFocus();}
function pollGamepads(){
  if(!session)return;const pads=Array.from(navigator.getGamepads?.()||[]),count=window.__deckControllerInput?.state().count||info.controllerCount||1;
  $('#pad-2').hidden=false;$('#pad-2').classList.toggle('standby',count<2);
  for(const u of [1,2]){
    const p=u<=count?pads[u-1]:null,button=$('#pad-'+u),previous=users[u];users[u]=p?.connected?u-1:null;
    button.classList.toggle('assigned',users[u]!==null);
    if(users[u]===null){if(previous!==null)session.setGamepad(u,null);button.classList.remove('active');continue;}
    const pad=ftcPad(p,!inputsLive()),key=JSON.stringify(pad);if(key!==padKeys[u]){padKeys[u]=key;padStamps[u]=Date.now();}
    session.setGamepad(u,{...pad,timestamp:padStamps[u]});button.classList.toggle('active',!R.atRest(pad));button.title='Assign controller '+u+' · '+(window.DeckKeyboard?.isKeyboard(p)?'Keyboard':p.id);
  }
  $('#assign-hint').hidden=!(session.state.connection==='connected'&&users[1]===null);
}

async function rumble(effect){
  const user=effect.user===2?2:1,token=++rumbleTokens[user],index=users[user],actuator=index===null?null:navigator.getGamepads?.()[index]?.vibrationActuator;if(!actuator?.playEffect)return;
  // Chrome refuses an effect longer than 5 seconds.
  for(const step of effect.steps)for(let left=step.duration<0?10000:Math.min(step.duration,10000);left>0;left-=5000){if(token!==rumbleTokens[user])return;const duration=Math.min(left,5000);
    await actuator.playEffect('dual-rumble',{startDelay:0,duration,strongMagnitude:(step.large||0)/255,weakMagnitude:(step.small||0)/255}).catch(()=>{});}
}

// ---- Robot messages, menu, and camera -----------------------------------------------------------
function showFrame(bytes){const url=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}));$('#camera-image').src=url;if(cameraUrl)URL.revokeObjectURL(cameraUrl);cameraUrl=url;}
function openCamera(){if(!session.state.streamAvailable){toast('No camera stream is available. Initialize an op mode that streams a camera, then try again.',4500);return;}$('#camera').hidden=false;$('#telemetry').hidden=true;$('#camera-close').hidden=false;session.requestFrame();queueRender();}
function closeCamera(){$('#camera').hidden=true;$('#telemetry').hidden=false;$('#camera-close').hidden=true;queueRender();}
function setMenu(open){if(open)setLooks(false,false);$('#ds-menu').hidden=!open;$('#ds-more').setAttribute('aria-expanded',String(open));menusChanged();}
function menu(action){setMenu(false);action();}
$('#ds-more').onclick=()=>setMenu($('#ds-menu').hidden);
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#ds-menu')&&!e.target.closest('#ds-more'))setMenu(false);});
// The looks menu, beside Network: the Driver Station's theme and colour, the same choice as Torque's Settings keeps.
// It shows when Torque sends the lists (look.themes, look.colours, look.current: the built-in ones first, then the
// user's own), Theme and Colour side by side, each list scrolling on its own; where two columns do not fit, Theme
// stands above Colour. A pick goes back to Torque, and the new look arrives through onLook.
let look=null;
const LOOKS_TWO_COLUMNS=528;// below this width Theme stands above Colour
const LOOKS_MIN_ROOM=160,LOOKS_EDGE=4;// the least room below the bar worth opening into; the menu's margin from the window's edge
function lookLists(){const l=look,list=v=>Array.isArray(v)?v.filter(x=>x&&typeof x.id==='string'&&x.id):[];return {themes:list(l?.themes),colours:list(l?.colours),current:l?.current||{}};}
function lightMode(){const t=document.documentElement.dataset.theme;return t?t==='light':matchMedia('(prefers-color-scheme: light)').matches;}
function lookItem(kind,item,picked){
  const b=el('button','looks-item'),name=String(item.name||item.id);b.type='button';b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(picked));b.dataset.kind=kind;b.dataset.id=item.id;b.title=name;b.tabIndex=-1;
  // A colour's dot is its primary, the colour picked on the wheel in Settings; without one, its accent in this mode.
  if(kind==='colour'){const dot=el('i','colour-dot'),hex=v=>typeof v==='string'&&/^#[0-9a-f]{3,8}$/i.test(v)?v:null,sw=Array.isArray(item.swatch)?item.swatch:[],fill=hex(item.primary)||hex(lightMode()?sw[3]:sw[1]);dot.setAttribute('aria-hidden','true');if(fill)dot.style.setProperty('--dot',fill);b.append(dot);}
  b.append(el('span','looks-name',name));
  const mark=document.createElementNS('http://www.w3.org/2000/svg','svg');mark.setAttribute('viewBox','0 0 24 24');mark.setAttribute('class','ui-icon looks-mark');mark.setAttribute('aria-hidden','true');
  const glyph=document.createElementNS('http://www.w3.org/2000/svg','use');glyph.setAttribute('href','#glyph-check');mark.append(glyph);b.append(mark);
  b.onclick=()=>pickLook(kind,item.id);return b;
}
// One row in each list takes Tab (the picked one to begin with, then the last one reached), so Tab goes from Theme to Colour.
function rove(item){for(const b of item.closest('.looks-list').querySelectorAll('.looks-item'))b.tabIndex=b===item?0:-1;}
function renderLooks(){
  const {themes,colours,current}=lookLists(),usable=!!host?.pickTheme&&(themes.length>0||colours.length>0),menu=$('#looks-menu');
  $('#ds-looks').hidden=!usable;if(!usable){setLooks(false,false);return;}fitLooksLabel(true);
  const focused=document.activeElement?.closest?.('#looks-menu')?{kind:document.activeElement.dataset.kind,id:document.activeElement.dataset.id}:null;
  const groups=[];
  for(const [kind,title,items] of [['theme','Theme',themes],['colour','Colour',colours]]){if(!items.length)continue;
    const g=el('div','looks-group'),h=el('h3','looks-title',title),list=el('div','looks-list');h.id=`looks-${kind}-title`;g.dataset.kind=kind;list.setAttribute('role','group');list.setAttribute('aria-labelledby',h.id);
    const now=current[kind]||'same',rows=items.map(i=>lookItem(kind,i,i.id===now));list.append(...rows);(rows.find(r=>r.getAttribute('aria-checked')==='true')||rows[0]).tabIndex=0;
    g.append(h,list);groups.push(g);}
  menu.replaceChildren(...groups);
  if(focused){const again=menu.querySelector(`.looks-item[data-kind="${focused.kind}"][data-id="${CSS.escape(focused.id)}"]`);if(again){rove(again);again.focus();}}
  if(looksOpen())placeLooks();
}
const looksOpen=()=>!$('#looks-menu').hidden;
// The button says Theme and colour where the bar has room for the words, and shows the palette alone where it has not, so
// the link's numbers beside it are never cut short (a narrow window always shows the palette alone, ds.css). It comes back
// only when there is room to spare, so a ping that grows and shrinks does not make it come and go.
const narrowBar=matchMedia('(max-width: 1100px)');let labelRoom=0,labelKey='';
function fitLooksLabel(force=false){
  const looks=$('#ds-looks'),button=$('#looks-button'),key=[innerWidth,$('#network').textContent,$('#ping').textContent,$('#link-text').textContent,$('#ds-name').textContent,document.documentElement.dataset.font,document.documentElement.dataset.look,'themeLogo' in document.documentElement.dataset].join('\n');
  if(looks.hidden||narrowBar.matches||!force&&key===labelKey)return;labelKey=key;
  // The room to spare is the space the button's own margin takes up, between the station's name and the button; none left
  // means the link's numbers are being squeezed.
  const short=button.classList.contains('short'),gap=parseFloat(getComputedStyle($('.bar')).columnGap)||0,spare=looks.getBoundingClientRect().left-$('.brand').getBoundingClientRect().right-gap;
  if(!short){labelRoom=button.offsetWidth-parseFloat(getComputedStyle(button).minWidth||0);if(spare<1)button.classList.add('short');}
  else if(spare>=labelRoom+16)button.classList.remove('short');
}
addEventListener('resize',()=>fitLooksLabel());document.fonts?.addEventListener?.('loadingdone',()=>fitLooksLabel(true));
// Under the button, below the bar, inside the window; two columns where they fit, and no taller than the room below the bar.
// A window too short for that has the menu come up over the bar, only as far as it needs, so every row can be reached.
function placeLooks(){
  const menu=$('#looks-menu'),bar=$('.bar').getBoundingClientRect();
  menu.classList.toggle('stacked',innerWidth<LOOKS_TWO_COLUMNS||menu.querySelectorAll('.looks-group').length<2);
  for(const list of menu.querySelectorAll('.looks-list'))list.style.maxHeight='';
  const below=bar.bottom+5,room=Math.floor(innerHeight-below-8),roomy=room>=LOOKS_MIN_ROOM;menu.style.top='';
  menu.style.maxHeight=(roomy?room:Math.max(0,innerHeight-2*LOOKS_EDGE))+'px';peekLooks(menu);
  if(!roomy){const top=Math.max(LOOKS_EDGE,Math.min(below,innerHeight-LOOKS_EDGE-menu.offsetHeight));menu.style.top=Math.round(top-bar.top)+'px';}
  const b=$('#looks-button').getBoundingClientRect();
  menu.style.left=Math.round(Math.max(4,Math.min(b.left-bar.left,bar.width-menu.offsetWidth-4)))+'px';
  looksEdges();
}
// A list longer than its room ends halfway through a row, never neatly at a row's edge, so the cut row says there is more.
// While there is more above or below, that edge fades into the menu (ds.css); the fade goes as the list reaches its end.
const LOOKS_FADE=24;// px of list left to scroll at which an edge's fade is whole
const looksScrollers=menu=>menu.classList.contains('stacked')?[menu]:[...menu.querySelectorAll('.looks-list')];
function peekLooks(menu){
  for(const box of looksScrollers(menu)){
    const view=box.clientHeight;if(box.scrollHeight<=view+1)continue;
    const top=box.getBoundingClientRect().top+box.clientTop-box.scrollTop;let cut=0;
    for(const row of box.querySelectorAll('.looks-item')){const r=row.getBoundingClientRect(),middle=r.top-top+r.height/2;if(middle>view)break;cut=middle;}
    if(cut>0)box.style.maxHeight=Math.floor(cut+box.offsetHeight-view)+'px';
  }
}
function looksEdges(){
  const menu=$('#looks-menu'),scrollers=looksScrollers(menu);
  for(const box of [menu,...menu.querySelectorAll('.looks-list')]){
    const scrolls=scrollers.includes(box),above=scrolls?box.scrollTop:0,below=scrolls?box.scrollHeight-box.clientHeight-box.scrollTop:0;
    box.classList.toggle('more-above',above>1);box.classList.toggle('more-below',below>1);
    for(const [name,left] of [['--looks-above',above],['--looks-below',below]]){const v=String(Math.round(Math.min(1,Math.max(0,left)/LOOKS_FADE)*100)/100);if(box.style.getPropertyValue(name)!==v)box.style.setProperty(name,v);}
  }
}
$('#looks-menu').addEventListener('scroll',looksEdges,{capture:true,passive:true});
function setLooks(open,focusButton=true){
  const menu=$('#looks-menu'),button=$('#looks-button'),was=looksOpen();if(open&&$('#ds-looks').hidden)return;
  if(open){setMenu(false);renderLooks();menu.hidden=false;placeLooks();button.setAttribute('aria-expanded','true');
    // Each list shows its pick; stacked, the menu starts at Theme.
    if(menu.classList.contains('stacked'))menu.scrollTop=0;else for(const r of menu.querySelectorAll('.looks-item[aria-checked=true]'))r.scrollIntoView({block:'nearest'});
    (menu.querySelector('.looks-item[tabindex="0"]'))?.focus();looksEdges();}
  else{menu.hidden=true;button.setAttribute('aria-expanded','false');if(was&&focusButton)button.focus();}
  menusChanged();
}
function pickLook(kind,id){setLooks(false);Promise.resolve(host.pickTheme({kind,id})).catch(e=>toast(e.message));}
$('#looks-button').onclick=()=>setLooks(!looksOpen());
$('#looks-button').onkeydown=e=>{if((e.key==='ArrowDown'||e.key==='ArrowUp')&&!looksOpen()){e.preventDefault();setLooks(true);}};
// Keys: Up and Down move within a list (in the stacked menu, on into the next list), Home and End go to its ends, Left
// and Right or Tab go across to the other list, Escape closes. Shift+Tab from Theme goes back to the button. A list moves
// only as far as the row needs, which leaves it clear of the fade (ds.css), rather than jumping to put it in the middle.
$('#looks-menu').onkeydown=e=>{
  const menu=$('#looks-menu'),item=document.activeElement?.closest?.('.looks-item');
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setLooks(false);return;}
  if(!item)return;
  const lists=[...menu.querySelectorAll('.looks-list')],list=item.closest('.looks-list'),li=lists.indexOf(list),rows=[...list.querySelectorAll('.looks-item')],at=rows.indexOf(item);
  const stacked=menu.classList.contains('stacked'),go=b=>{if(!b)return;e.preventDefault();rove(b);b.focus({preventScroll:true});b.scrollIntoView({block:'nearest'});};
  const rowsOf=i=>[...(lists[i]?.querySelectorAll('.looks-item')||[])];
  const across=dir=>{const other=lists[li+dir];if(!other)return null;const r=rowsOf(li+dir);return r.find(b=>b.tabIndex===0)||r[Math.min(at,r.length-1)];};
  if(e.key==='ArrowDown')go(at<rows.length-1?rows[at+1]:stacked&&lists[li+1]?rowsOf(li+1)[0]:rows[0]);
  else if(e.key==='ArrowUp')go(at>0?rows[at-1]:stacked&&lists[li-1]?rowsOf(li-1).at(-1):rows.at(-1));
  else if(e.key==='Home')go(rows[0]);
  else if(e.key==='End')go(rows.at(-1));
  else if(e.key==='ArrowRight'&&!stacked)go(lists[li+1]?rowsOf(li+1)[Math.min(at,rowsOf(li+1).length-1)]:null);
  else if(e.key==='ArrowLeft'&&!stacked)go(lists[li-1]?rowsOf(li-1)[Math.min(at,rowsOf(li-1).length-1)]:null);
  else if(e.key==='Tab'&&!e.shiftKey&&lists[li+1])go(across(1));
  else if(e.key==='Tab'&&e.shiftKey){if(lists[li-1])go(across(-1));else{e.preventDefault();setLooks(false);}}
};
$('#looks-menu').addEventListener('focusin',e=>{const b=e.target.closest?.('.looks-item');if(b)rove(b);});
// Tabbing out of the menu closes it; a tap or click anywhere else does too.
$('#looks-menu').addEventListener('focusout',e=>{if(looksOpen()&&e.relatedTarget&&!e.relatedTarget.closest('#looks-menu, #looks-button'))setLooks(false,false);});
document.addEventListener('pointerdown',e=>{if(looksOpen()&&!e.target.closest('#looks-menu, #looks-button'))setLooks(false,false);});
addEventListener('resize',()=>{if(looksOpen())placeLooks();});
// While a menu, a dialog or one of the menu's pages is open, Escape only closes it: Torque is told, so the same key does
// not also leave fullscreen. Each is watched, so Torque hears however one opens or closes (the robot closes its own dialogs).
let menusWere=false;
const stationOpen=()=>looksOpen()||!$('#ds-menu').hidden||!$('#picker').hidden||$('#ds-dialog').open||$('#rc-dialog').open||$('#page-ask').open||!$('#ds-page').hidden;
function menusChanged(){const open=stationOpen();if(open!==menusWere){menusWere=open;try{host?.menuOpen?.(open);}catch{}}}
{const watch=new MutationObserver(menusChanged);for(const id of ['#ds-menu','#looks-menu','#picker','#ds-dialog','#rc-dialog','#page-ask','#ds-page'])watch.observe($(id),{attributes:true,attributeFilter:['hidden','open']});}
// The Driver Hub's menu: Settings, Restart Robot, Program & Manage, Self Inspect and About. Configure Robot opens from Setup (host.onOpen).
// A robot that is not connected cannot be asked: the command would be dropped, so it is not said to be restarting.
function restartRobot(){stopCountdown();if(session.state.connection!=='connected'){toast('The robot is not connected, so it cannot restart yet. Wait for Robot Connected, then choose Restart Robot again.',5000);return;}
  // Torque ends the op mode here, not the autonomous itself, so no TeleOp is INITed after it. Configure Robot's restart is this one too.
  torqueStopped=true;info.ended='';const sent=session.restartRobot();window.DeckDsPages.restarted?.(sent);toast('Restarting Robot');}
// The robot never took the restart its configuration needs: that is said, and kept over the link's own toasts as a lost STOP is.
function restartFailed(c){const text=window.DeckDsPages.notRestarted?.(c,shown);if(!text)return;if(!shown)host.say?.(text);
  if(performance.now()<stopSaid)return;if(session.state.connection!=='connected')stopLost=performance.now()+8000;toast(text,8000);}
$('#menu-settings').onclick=()=>menu(()=>window.DeckDsPages.settings());
$('#menu-restart').onclick=()=>menu(restartRobot);
$('#menu-inspect').onclick=()=>menu(()=>window.DeckDsPages.inspect());
$('#menu-manage').onclick=()=>menu(()=>{Promise.resolve(host.programAndManage?.()).catch(e=>toast(e.message));});
$('#menu-camera').onclick=()=>menu(openCamera);
$('#system-action').onclick=()=>void updateRobotController();
// Only over the USB cable: the app is installed with ADB (shown once boot knows the link).
$('#menu-update-rc').hidden=true;$('#menu-update-rc').onclick=()=>menu(()=>void updateRobotController());
// About: what the Robot Controller's web server says of itself (host.rcInfo), which answers over the cable or Wi-Fi with no Driver
// Station link; where it does not answer, the Driver Station's own question (CMD_REQUEST_ABOUT_INFO) fills the dialog in.
$('#menu-about').onclick=()=>menu(()=>void about());
async function about(){
  showDialog('About',`Robot: ${info.name}\nAddress: ${info.host}\n\nAsking the robot for its details…`);
  const r=await Promise.resolve(host.rcInfo?.()).catch(()=>null);if(!$('#ds-dialog').open||$('#dialog-title').textContent!=='About')return;
  if(!r){aboutQuiet=false;session.requestAbout();const s=session.state.robot;showDialog('About',`Robot: ${info.name}\nAddress: ${info.host}\nRobocol: ${session.identity.version}${s?.sdk?`\nRobot Controller SDK: ${s.sdk}`:''}\n\n${session.state.connection==='connected'?'Waiting for the Robot Controller’s details…':'The robot is not answering. Its details show here once it is connected.'}`);return;}
  const hubs=(r.revHubNamesAndVersions||[]).map(h=>`${h.name||'Hub'} (address ${h.moduleAddress}): firmware ${h.firmwareVersion||'—'}${h.imuType&&h.imuType!=='NONE'?`, ${h.imuType} IMU`:''}`);
  showDialog('About',[`Robot: ${r.deviceName||info.name}`,`Connected by: ${r.usb?'USB cable':`Wi-Fi, at ${info.host}`}`,`Robot Controller app: ${r.rcVersion||'—'} (SDK ${r.sdkVersion||'—'})`,
    ...(r.isREVControlHub?[`Control Hub OS: ${r.chOsVersion||'—'}`]:[]),`Serial number: ${r.serialNumber||'—'}`,`Wi-Fi: ${r.networkName||r.deviceName||'—'}${r.currentChannel?.displayName?`, channel ${r.currentChannel.displayName}`:''}`,
    `Active configuration: ${r.activeConfigName||'none'}`,...(hubs.length?['',...hubs]:[]),'',`Robocol: ${session.identity.version}`].join('\n'));
}
// Gamepad assignment starts User 1's, as clicking User 1 in the bar does: the next button pressed picks its gamepad.
$('#menu-gamepads').onclick=()=>menu(()=>Promise.resolve(host.controllerCapture?.(1)).then(()=>toast('Press any button on the gamepad for User 1. For User 2, click User 2 in the bar and press a button on its gamepad.',6000),e=>toast(e.message)));
$('#ds-close').hidden=!host?.closeRobot;$('#ds-fullscreen').hidden=!host?.fullscreen;
$('#ds-close').onclick=()=>Promise.resolve(host.closeRobot()).catch(e=>toast(e.message));$('#ds-fullscreen').onclick=()=>Promise.resolve(host.fullscreen()).catch(e=>toast(e.message));
// Fullscreen keeps the bar: the same button, where it was, takes the station out again. A page from the menu covers the
// bar, so its head has the way out too, at the same end.
function showFullscreen(on){document.body.classList.toggle('fullscreen',on);const b=$('#ds-fullscreen'),label=on?'Leave fullscreen':'Fullscreen robot view';b.title=label;b.setAttribute('aria-label',label);
  const out=$('#page-fullscreen'),had=document.activeElement===out;out.hidden=!on||!host?.fullscreen;if(had&&out.hidden)$('#page-back').focus();}
$('#page-fullscreen').onclick=()=>Promise.resolve(host.fullscreen()).catch(e=>toast(e.message));
$('#camera-image').onclick=()=>session.requestFrame();$('#camera-close').onclick=closeCamera;
$('#auto-list').onclick=()=>openPicker('AUTONOMOUS');$('#teleop-list').onclick=()=>openPicker('TELEOP');
$('#opmode-name').onclick=()=>openPicker(selected?.flavor==='AUTONOMOUS'?'AUTONOMOUS':'TELEOP');
$('#picker-close').onclick=closePicker;$('#picker').onclick=e=>{if(e.target.id==='picker'){stopBehind(e);closePicker();}};
$('#main-action').onclick=mainAction;$('#abort').onclick=stop;
// Not while an op mode runs, as the switch beside it: the countdown starts only with the op mode.
$('#timer').onclick=()=>{if(countdown===null&&session?.state.opModeState!=='running'){timerOn=!timerOn;queueRender();}};
$('#timer-switch').onchange=()=>{timerOn=$('#timer-switch').checked;queueRender();};
$('#practice-play').onclick=()=>practice?stopPractice():choosePractice();
$('#dialog-ok').onclick=()=>$('#ds-dialog').close();
for(const slot of [1,2])$('#pad-'+slot).onclick=()=>Promise.resolve(host.controllerCapture?.(slot)).catch(e=>toast(e.message));
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){if(looksOpen()){setLooks(false);return;}if(window.DeckDsPages?.open()&&$('#ds-menu').hidden&&!$('#ds-dialog').open)(window.DeckDsPages.escape||window.DeckDsPages.back)();closePicker();setMenu(false);}
  // Space stops an initialized or running op mode, like an emergency stop key, whatever box or menu is open; not while typing a name.
  // It only ever stops: it never presses INIT or START, and one held after its STOP presses nothing else either.
  if(e.code==='Space'&&!e.target.closest?.('textarea,input:not([type=checkbox],[type=radio],[type=range],[type=file])')){
    if(!e.repeat)spaceStop=false;
    if(opActive()){spaceStop=true;e.preventDefault();stop();}else if(spaceStop||e.target.closest?.('#main-action'))e.preventDefault();
  }
  // Enter held down (on a box's button that has just closed, or on INIT itself) does not go on to press INIT or START.
  if(e.key==='Enter'&&e.repeat&&e.target.closest?.('#main-action')&&session?.state.opModeState!=='running')e.preventDefault();
});
let spaceStop=false;
// Firefox presses a button as Space comes up, whatever its key-down was told.
document.addEventListener('keyup',e=>{if(e.code==='Space'&&e.target.closest?.('#main-action'))e.preventDefault();});
// Focus given back to this page (Torque's bar was used, or a box closed) does not leave the next Enter on INIT or START.
addEventListener('focus',()=>{if(document.activeElement===$('#main-action')&&session?.state.opModeState!=='running')$('#main-action').blur();});

async function boot(){
  if(!host){$('#link-text').textContent='Driver Station Unavailable';$('#link-banner').className='banner bad';$('#status-line').textContent='Open this robot from Torque’s Drive page.';return;}
  try{info={...info,...await host.info()};}catch{}if(overUsb()&&info.ssid)robotNetwork=info.ssid;$('#menu-update-rc').hidden=!host.updateRobotController||!overUsb()&&info.platform!=='web';
  const applyTheme=t=>{if(t==='light'||t==='dark')document.documentElement.dataset.theme=t;else delete document.documentElement.dataset.theme;};
  applyTheme(info.theme);host.onTheme?.(t=>{applyTheme(t);if(looksOpen())renderLooks();});
  // The theme Torque picked for this robot (docs/THEMES.md): colours, and a theme's picture and logo if it has them.
  // DEV's moving ground rests while this station cannot be seen: the window minimised or hidden, or its view put away.
  let unseen=!!info.hidden;const rest=()=>{try{window.DeckAscii?.pause?.(document,unseen);}catch{}};host.onWindowState?.(s=>{unseen=!!s?.hidden;rest();});
  const applyLook=l=>{look=l||null;if(typeof l?.reduceMotion==='boolean')window.DeckMotion?.set(l.reduceMotion);try{window.DeckThemes?.apply(document,l?.theme||null,{font:l?.font});}catch{}rest();renderLooks();};applyLook(info.look);host.onLook?.(applyLook);showFullscreen(!!info.fullscreen);host.onFullscreen?.(showFullscreen);
  window.deckControllerAssignments=()=>Array.from(navigator.getGamepads?.()||[]).slice(0,2).map(p=>p?{id:p.id,index:p.index,mapping:p.mapping,connected:true}:null);
  $('#pad-1').title='Click, then press a button to assign controller 1';
  $('#ds-name').textContent=dsName();document.title=`${info.name||'FTC Robot'} · ${dsName()}`;
  try{const b=await navigator.getBattery?.();if(b){dsBattery=b;for(const e of ['levelchange','chargingchange'])b.addEventListener(e,renderBattery);}}catch{}renderBattery();
  session=new R.DriverStation({send:bytes=>host.send(bytes)});host.onPacket(bytes=>session.receive(bytes));
  host.onRobotName?.(n=>{robotNetwork=String(n||'');$('#ds-name').textContent=dsName();queueRender();});host.onLinkNote?.(n=>{linkNote=String(n||'');queueRender();});
  host.onActive?.(on=>{if(shown&&!on)window.DeckDsPages.left?.();inputsOn=on;shown=on;pollGamepads();if(!on)game?.pause();renderGame(session.state.connection==='connected');});
  // At once, not with the next drawing: a press can come in before it.
  // Unrelated state packets must never refresh an old voltage.
  let lastBattery;
  session.on('state',()=>{
    const {connection,battery}=session.state;
    if(connection!=='connected'){if(lastBattery)host.battery?.(null);lastBattery=null;}
    else if(lastBattery!==battery){lastBattery=battery;host.battery?.(battery?.volts);}
  });
  session.on('state',noteEnd);session.on('state',queueRender);
  // Drive went on over Wi-Fi by itself (web/unplug.js): the status line and the notice say so until an op mode is next initialized,
  // or this connection drops. The notice has its own Close too.
  let carriedUp=false;
  session.on('state',s=>{const up=s.connection==='connected';if(s.activeOpMode!==STOP&&!torqueOwn(s.activeOpMode)||carriedUp&&!up)info.carried=info.ended='';carriedUp||=up;});
  $('#carried-close').onclick=()=>{info.ended='';queueRender();};
  window.DeckDsPages.init({session,host,toast,prefs,savePrefs,dsName,restart:restartRobot,owed:info.owed});
  // Setup's Configure Robot button opens the same page as this Driver Hub's three-dot menu.
  host.onOpen?.(page=>{if(page==='configure')window.DeckDsPages.configure();});if(info.open==='configure')window.DeckDsPages.configure();
  // The autonomous the simulator's Send to robot just built is selected once the robot lists it, unless one is chosen first.
  let sent=info.select||null;
  session.on('state',s=>{if(!sent)return;if(selected||s.opModeState!=='stopped'){sent=null;return;}const m=opMode(sent);if(m){choose(m);sent=null;toast(`Torque just sent ${m.name} to the robot, so it is selected.`);queueRender();}});
  session.on('op-mode-ended',m=>{if(torqueStopped)return;const next=m.autoTransition&&opMode(m.autoTransition);if(next&&next.flavor==='TELEOP'){selected=next;timerOn=false;session.initOpMode(next.name);toast(`Initializing ${next.name}`);}});
  session.on('late',what=>{torqueStopped=true;if(performance.now()>=stopSaid)toast(`The robot took ${what} too late, so Torque stopped the op mode. Press INIT to run it again.`,6000);});
  session.on('toast',t=>toast(t.message,t.duration?3500:2000));
  session.on('dialog',d=>{$('#ds-dialog').dataset.id=d.id;showDialog(d.title||'Robot Controller',d.message);});
  session.on('dismiss-dialog',id=>{const d=$('#ds-dialog');if(d.open&&(id==='*'||d.dataset.id===id))d.close();});
  session.on('stacktrace',text=>{$('#ds-dialog').dataset.id='';showDialog('Op mode stopped by an error',text);});
  session.on('progress',p=>{$('#progress').hidden=!p;if(p){$('#progress-text').textContent=p.message;$('#progress-bar').max=p.max||100;$('#progress-bar').value=p.cur||0;}});
  session.on('rumble',e=>void rumble(e));
  session.on('speech',s=>{try{const u=new SpeechSynthesisUtterance(s.text);if(s.languageCode)u.lang=s.languageCode+(s.countryCode?'-'+s.countryCode:'');speechSynthesis.speak(u);}catch{}});
  session.on('frame',showFrame);
  session.on('about',a=>{const n=networkName(a);if(n&&n!==robotNetwork){robotNetwork=n;$('#ds-name').textContent=dsName();queueRender();}if(aboutQuiet||!$('#ds-dialog').open||$('#dialog-title').textContent!=='About'){aboutQuiet=false;return;}showDialog('About',`Robot: ${info.name}\nAddress: ${info.host}\nRobot Controller app: ${a.appVersion||'—'}\nSDK library: ${a.libVersion||'—'}\nRobocol: ${a.networkProtocolVersion||session.identity.version}\nBuilt: ${a.buildTime||'—'}\nOperating system: ${a.osVersion||'—'}\nNetwork: ${a.networkConnectionInfo||'—'}`);});
  // After this turn: the link (web/link.js) can name the op mode still on right after the robot's first answer.
  session.on('connected',()=>{if(stopOwed){stopOwed=false;queueMicrotask(()=>{if(session.state.activeOpMode===STOP)owedStop=session.stopOpMode();});}if(restUntil===Infinity)restGo();host.connected?.();aboutQuiet=true;session.requestAbout();});
  session.on('command-failed',c=>{if(c.name==='CMD_INIT_OP_MODE'&&c.extra===STOP)stopFailed(c);else restartFailed(c);});
  session.on('disconnected',on=>{if(on&&!torqueOwn(on))stopOwed=true;if(!updating)$('#progress').hidden=true;if(performance.now()<restUntil)restGo();stopCountdown();if(performance.now()>=stopLost)toast('Robot connection lost. Searching…');});
  // Space pressed in Torque's page around this one (web/station.js) is this same STOP.
  window.deckStop=stop;
  window.deckShutdown=()=>{torqueStopped=true;session.shutdown();return true;};window.addEventListener('pagehide',()=>{torqueStopped=true;session.shutdown();});
  // An op mode in init or running on a connected robot: the app moves this robot to the USB cable only when it is not.
  window.deckBusy=()=>session.state.connection==='connected'&&opActive();
  // Ordinary heartbeat traffic is idle. Pending commands (including STOP)
  // and a configuration in progress must finish before another tab can drive.
  window.deckWifiIdle=()=>session.state.connection==='connected'&&!opActive()&&!updating&&
    !session.pending.some(c=>!c.acknowledged)&&window.deckConfigBusy?.()===false;
  window.addEventListener('blur',pollGamepads);window.addEventListener('focus',pollGamepads);
  session.start();render();setInterval(pollGamepads,20);
}
void boot();
})();
