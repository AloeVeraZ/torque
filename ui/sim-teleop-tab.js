(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.DeckTeleopTab=value;})(typeof globalThis==='object'?globalThis:this,()=>{
  'use strict';
  // Export → TeleOp: everything about driving the real robot. A list on the left, one thing at a time on the right,
  // as Mechanisms and Camera are laid out.
  //   Driving       the controller, live (the keyboard too, when it is Controller 1: W A S D moves the left stick), beside
  //                 a picture of the chassis doing what the TeleOp will do with that input: a swerve's pods turning the
  //                 shortest way (or staying put and running their motors backwards), a mecanum's wheels strafing. It is
  //                 the same arithmetic the robot runs (ui/sim-chassis-teleop.js: command, swerveDrive, wheelPowers).
  //                 Each job is picked from a list or bound by moving the stick or pressing the button it should be on.
  //   A mechanism   each one Setup has: what it does, on which button, trigger or stick, with a meter showing what the
  //                 controller is telling it right now (mechStep, the same steps as its Java).
  //   Send to robot the TeleOp, sent whenever it changes while a robot is connected.
  //   Calibration   everything Calibrate measured (chassis, mechanisms, cameras) as one class that builds in OnBot Java.
  // That list is Export → TeleOp → Controls and sending. Its files are in filesBox (Export → TeleOp → Save to a file), when
  // there is one: the TeleOp and the calibration class saved or copied, and the robot configuration (o.config). codeBox shows the TeleOp beside them.
  //   o: {box, filesBox, codeBox, config: {can() -> bool, save() -> Promise<file name|null>}, T (DeckChassisTeleop), art (DeckControllerArt), chassis() -> teleopOf's input or null, map(), setMap(k, v),
  //       swerve(), mechs() -> [{id, label, device, kind, type, template, states, reversed, posA, posB}],
  //       store: {get() -> {pad, mechs}, set(v)}, sent: {get() -> text, set(text)} (what was last sent, kept apart),
  //       send(t,target) -> Promise, connected() -> connection key or null, busy() -> why it cannot be sent now or '', visible(),
  //       onInput(fn) (the app's controller state as it changes), inputNow() -> Promise<state>, openController(),
  //       saveFile(name, text) -> Promise<path|null>, copy(text), values() -> {java, json, jsonName} or null,
  //       sendValues(java,target) -> Promise<text>, toSetup(), taken(name) -> '' or which route has that name}
  const sig=t=>{let h=5381;for(let i=0;i<t.length;i++)h=(h*33^t.charCodeAt(i))>>>0;return h.toString(36)+':'+t.length;};
  const KIND={motor:'Motor',crservo:'Continuous servo',servo:'Servo'},GLYPH={motor:'arrows-clockwise',crservo:'arrows-clockwise',servo:'sliders-horizontal'};
  // The standard gamepad's buttons, by their FTC names, in the Gamepad API's order.
  const ORDER=['a','b','x','y','left_bumper','right_bumper','left_trigger','right_trigger','back','start','left_stick_button','right_stick_button','dpad_up','dpad_down','dpad_left','dpad_right'];
  const clamp1=v=>Number.isFinite(+v)?Math.max(-1,Math.min(1,+v)):0;
  // A controller reading as the drive arithmetic takes it: sticks (with a small dead zone), triggers, each button by name.
  function padOf(reading){const ax=i=>{const v=clamp1(reading?.axes?.[i]);return Math.abs(v)<.08?0:v;},bv=i=>{const b=reading?.buttons?.[i];return Math.max(0,clamp1(typeof b==='object'&&b?b.value:b));};
    const p={lx:ax(0),ly:ax(1),rx:ax(2),ry:ax(3),lt:bv(6),rt:bv(7)};ORDER.forEach((n,i)=>{p[n]=bv(i)>.5;});return p;}
  // Whether a control (a button, a trigger, a stick's axis, both triggers) is in use on a reading.
  const active=(pad,c)=>!c||c==='none'?false:c==='triggers'?pad.lt>.3||pad.rt>.3:c==='left_trigger'?pad.lt>.3:c==='right_trigger'?pad.rt>.3:c==='left_stick_x'?Math.abs(pad.lx)>.3:c==='left_stick_y'?Math.abs(pad.ly)>.3:c==='right_stick_x'?Math.abs(pad.rx)>.3:c==='right_stick_y'?Math.abs(pad.ry)>.3:!!pad[c];
  // The choices as kept: only what the lists allow.
  // The name the TeleOp shows under in Drive: one line, no quotes or backslashes, 60 characters at most ('' is Torque's own).
  const cleanName=t=>String(t??'').replace(/[\r\n\t"\\]+/g,' ').replace(/\s+/g,' ').trim().slice(0,60);
  function clean(raw,T){const r=raw&&typeof raw==='object'?raw:{},mechs={};for(const [id,m] of Object.entries(r.mechs&&typeof r.mechs==='object'?r.mechs:{})){if(!m||typeof m!=='object')continue;const out={};
      if(['gamepad1','gamepad2'].includes(m.pad))out.pad=m.pad;
      if(Object.hasOwn(T.MODES,m.mode))out.mode=m.mode;for(const k of ['a','b','c'])if(m[k]==='none'||Object.hasOwn(T.BUTTONS,m[k])||k==='a'&&Object.hasOwn(T.AXES,m[k]))out[k]=m[k];for(const k of ['power','posA','posB','posC'])if(Number.isFinite(+m[k])&&m[k]!==''&&m[k]!==null)out[k]=+m[k];mechs[id]=out;}
    const name=cleanName(r.name);return {pad:r.pad==='gamepad2'?'gamepad2':'gamepad1',mechs,...(name?{name}:{})};}
  // The whole TeleOp from the choices: {tele: {file, opMode, source} | {error}, list (each mechanism with its choices), clashes, state}.
  function build(o){const T=o.T,kept=o.store.get(),state=clean(kept,T),chassis=o.chassis(),map=o.map(),swerve=!!o.swerve(),mechs=o.mechs()||[];
    // Until the team picks a controller for the mechanisms, they share the driving's while they all fit on it; when they do
    // not, they start on a second one (a driver and an operator, as most teams with that much on the robot run it).
    if(kept?.pad!=='gamepad1'&&kept?.pad!=='gamepad2'&&Object.values(T.mechMap(mechs,state.mechs,{pad:'gamepad1',map,swerve})).some(x=>x.full))state.pad='gamepad2';
    // Only controls on the same gamepad compete. Keep the original device order in the Java.
    const padFor=m=>state.mechs[m.id]?.pad||state.pad;
    const picked={},clashes=[];
    for(const pad of ['gamepad1','gamepad2']){
      const group=mechs.filter(m=>padFor(m)===pad),options={pad,map,swerve};
      const choices=T.mechMap(group,state.mechs,options);
      for(const m of group)picked[m.id]={...m,...choices[m.id],pad};
      clashes.push(...T.clashes(group.map(m=>picked[m.id]),options));
    }
    const list=mechs.map(m=>picked[m.id]);
    const tele=chassis?T.teleopOf({...chassis,map,className:T.FULL_NAME,opMode:state.name||T.FULL_OP_MODE,mechanisms:list,pad:state.pad}):{error:'This robot has no chassis that Torque can write a TeleOp for yet.'};
    return {tele,list,clashes,state,map,swerve,chassis};}
  // A bind button's key: 'map:<job>' for the chassis, 'mech:<id>:<a|b|c>' for a mechanism (its id has colons of its own).
  const keyOf=key=>{const j=key.lastIndexOf(':');return key.startsWith('map:')?['map',key.slice(4),'']:['mech',key.slice(5,j),key.slice(j+1)];};
  // What a mechanism does, in a line: for its tile in the list.
  function says(T,x){if(x.mode==='off')return x.full?'No control left for it':'Not in this TeleOp';const n=c=>T.BUTTONS[c]||T.AXES[c]||c,u=T.usesOf(x.mode,x.states),low=t=>String(t||'').toLowerCase();
    return {hold:`Hold ${n(x.a)}${x.b&&x.b!=='none'?' · reverse with '+n(x.b):''}`,toggle:`${n(x.a)} switches it on and off`,updown:`${u[0]}: ${n(x.a)} · ${low(u[1])}: ${n(x.b)}`,axis:`Follows ${low(n(x.a))}`,positions:`${n(x.a)}, ${n(x.b)}${x.c&&x.c!=='none'?`, ${n(x.c)}`:''}: one position each`,flip:`${n(x.a)} flips it`,momentary:`${String(u[0]||'Over while held').replace(/ while held$/,'')} while ${n(x.a)} is held`,follow:`Follows ${low(n(x.a))}`}[x.mode]||'';}
  // ---- the chassis, from above: forward is up ----------------------------------------------------------------------------
  // Its wheels where they are on the robot. A swerve's pods turn (data-rt-pod) and every wheel has an arrow for its motor
  // (data-rt-arrow): the live loop moves them.
  const arrow=i=>`<g data-rt-arrow="${i}"><line x1="0" y1="0" x2="0" y2="0"/><path d=""/></g>`;
  // A differential module's two motors sit on the chassis beside it, each with its own power: data-rt-arrow="m<module>.<0|1>".
  const motorArrows=i=>[-1,1].map((side,j)=>`<g transform="translate(${side*16} 0) scale(.55)"><circle class="rt-wheel" r="5"/><g data-rt-arrow="m${i}.${j}"><line x1="0" y1="0" x2="0" y2="0"/><path d=""/></g></g>`).join('');
  function chassisArt(c){if(!c)return '';const W=220,pt=(x,y,k)=>[+(-y*k).toFixed(1),+(-x*k).toFixed(1)],open=label=>`<svg class="rt-chassis-art" viewBox="${-W/2} ${-W/2} ${W} ${W}" role="img" aria-label="${label}">`,front=`<path class="rt-front" d="M-7 ${-W/2+16}L0 ${-W/2+5}L7 ${-W/2+16}Z"/><text class="rt-front-t" x="0" y="${-W/2+27}">front</text>`,go='<g data-rt-go><line x1="0" y1="0" x2="0" y2="0"/><circle r="3"/></g></svg>';
    if(c.kind==='swerve'){const pods=c.pods||[],diff=pods.some(p=>p.second),far=Math.max(1,...pods.map(p=>Math.hypot(p.x,p.y))),k=62/far,pts=pods.map(p=>pt(p.x,p.y,k)),hull=[...pts].sort((a,b)=>Math.atan2(a[1],a[0])-Math.atan2(b[1],b[0]));
      return `${open(diff?'The chassis from above: each module, which way its wheel rolls, and the power on its two motors':'The chassis from above: each pod and which way its motor runs')}<polygon class="rt-body" points="${hull.map(p=>p.join(',')).join(' ')}"/>${front}
        ${pods.map((p,i)=>`<g transform="translate(${pts[i][0]} ${pts[i][1]})"><g data-rt-pod="${i}"><rect class="rt-wheel" x="-7" y="-15" width="14" height="30" rx="4"/><path class="rt-nose" d="M-4 -11L0 -16L4 -11"/>${arrow(i)}</g>${p.second?motorArrows(i):''}</g>`).join('')}${go}`;}
    const ms=c.motors||[],side=key=>/right/i.test(key)?1:-1,row=key=>/front/i.test(key)?-1:/back/i.test(key)?1:0,wheel='<rect class="rt-wheel" x="-9" y="-19" width="18" height="38" rx="4"/>';
    // A kiwi's three wheels sit across their corners: each arrow runs round the robot, counterclockwise for positive power.
    if(c.kind==='kiwi'){const at=key=>/front/i.test(key)&&!/left|right/i.test(key)?0:/left/i.test(key)?120:240;
      return `${open('The chassis from above: each wheel and which way its motor runs')}<polygon class="rt-body" points="${[0,120,240].map(a=>pt(Math.cos(a*Math.PI/180),Math.sin(a*Math.PI/180),50).join(',')).join(' ')}"/>${front}
        ${ms.map((m,i)=>{const a=at(m.key),[x,y]=pt(Math.cos(a*Math.PI/180),Math.sin(a*Math.PI/180),58);return `<g transform="translate(${x} ${y}) rotate(${-90-a})">${wheel}${arrow(i)}</g>`;}).join('')}${go}`;}
    const tank=c.kind==='tank',x45=c.kind==='xdrive';
    return `${open('The chassis from above: each wheel and which way its motor runs')}<rect class="rt-body" x="-42" y="-58" width="84" height="116" rx="8"/>${front}
      ${ms.map((m,i)=>{const x=side(m.key)*54,y=row(m.key)*42,lean=side(m.key)*row(m.key)<0?1:-1;return `<g transform="translate(${x} ${y})${x45?` rotate(${-45*lean})`:''}">${wheel}${tank||x45?'':`<path class="rt-roller" d="M-6 ${lean*-10}L6 ${lean*-2}M-6 ${lean*-2}L6 ${lean*6}M-6 ${lean*6}L6 ${lean*14}"/>`}${arrow(i)}</g>`;}).join('')}${go}`;}
  // A motor's arrow: up the wheel for forwards, down for backwards, as long as the power.
  function setArrow(g,power){if(!g)return;const len=Math.round(Math.max(-1,Math.min(1,power))*34),line=g.firstElementChild,head=g.lastElementChild,on=Math.abs(len)>2,s=Math.sign(len)||1;
    line.setAttribute('y2',String(-len));head.setAttribute('d',on?`M-5 ${-len}L5 ${-len}L0 ${-len-s*8}Z`:'');g.setAttribute('class',on?(len>0?'rt-fwd':'rt-rev'):'rt-idle');}
  const HOW={swerve:'Each pod turns the shortest way to face where the stick points. If that is more than a quarter turn away, the pod stays put and its motor runs backwards instead.',
    diffSwerve:'Each module turns the shortest way to face where the stick points: its two motors run the same way to turn it and against each other to roll its wheel. If that is more than a quarter turn away, the module stays put and its wheel rolls backwards instead.',
    mecanum:'Push the drive stick forward or back to drive, left or right to strafe, or anywhere between to go diagonally. The robot can turn at the same time.',xdrive:'Its four wheels sit at 45°, so like a mecanum it can drive in any direction while it turns.',
    kiwi:'Its three omni wheels sit across its corners. Together they can push it in any direction and turn it.',tank:'Forward and back drive both sides. To turn, one side runs against the other. It cannot drive sideways.'};
  function create(o){const {h,show,Icon,Html,Select,Check,Num,off}=globalThis.DeckKit,{Code}=globalThis.DeckExportView,box=o.box,T=o.T,dom=typeof box.querySelectorAll==='function'&&typeof requestAnimationFrame==='function';
    let sending=false,said='',savedNote='',valuesNote='',noteFor=null,valuesSaved='',configNote='',valuesSending=false,timer=null,info=null,raf=0,lastT=0,binding=null,sim={key:'',angles:[],targets:[]},live=null,view='drive',mechSt={id:'',st:{}};
    // A setup can come from a file. Only a click for this connection may enable automatic uploads.
    let autoTarget=null;
    const automatic=()=>!!autoTarget&&autoTarget===o.connected();
    const lastSent=()=>{try{const last=JSON.parse(o.sent.get()||'null');return last?.target===o.connected()?last||{}:{};}catch{return {};}};
    let saving=false,savedFor='';
    const fileId=b=>JSON.stringify([o.setupId?.(),b.tele.file,sig(b.tele.source||'')]);
    async function saveCurrent(){
      const b=build(o);
      if(saving||fileReason(b)||o.temporary)return;
      saving=true;savedFor=fileId(b);savedNote='Saving…';render();
      try{const path=await o.saveFile(b.tele.file,b.tele.source);savedNote=path?`Saved to ${path}`:'';}
      catch(e){savedNote=`It was not saved: ${e?.message||e}`;}
      finally{saving=false;render();}
    }
    const fileReason=b=>b.tele.error||(!b.tele.source?'Wait for Torque to generate the TeleOp.':'');
    const filesButton=()=>h('button',{type:'button',className:'primary','data-rt':'files'},'Save to a file');
    const connectionReason=()=>o.web?'Save the code to a file for upload.':!o.connected()?'Connect the Control Hub by USB or Wi-Fi first.':'';
    const busy=()=>sending||valuesSending?'Wait for the current upload to finish.':connectionReason()||o.busy();
    const sendReason=b=>fileReason(b)||busy();
    // Why a send is off, in the full-size block above its card (never inside it: one level of boxes): not an error already said in red, nor no robot (Export's own line says that).
    const wait=why=>why?h('div',{className:'notice warn cal-wait'},h('p',null,why)):null;
    const robotWhy=()=>o.web||!o.connected()?'':o.busy()||'';
    // What is kept has a controller for the mechanisms only once the team picked one.
    const keep=fn=>{const raw=o.store.get(),s=clean(raw,T);if(raw?.pad!=='gamepad1'&&raw?.pad!=='gamepad2')delete s.pad;fn(s);o.store.set(s);};
    const status=b=>{const last=lastSent(),same=b.tele.source&&last.sig===sig(b.tele.source);
      if(sending)return 'Sending it to the robot and building it there…';if(said)return said;if(b.tele.error)return '';
      if(same)return `On the robot as “${b.tele.opMode||T.FULL_OP_MODE}”${last.at?`, sent ${last.at}`:''}. Pick it in Drive.`;
      // With no robot, the line at the top of Export says so: only what it does not say is said here.
      if(!o.connected())return '';
      if(o.busy())return `It is sent once the robot is free${automatic()?'':' and you press Send to robot'}.`;
      return last.sig?'Changed since it was last sent.':'Not on the robot yet.';};
    const sentShort=b=>{const last=lastSent();return sending?'Sending…':b.tele.error?'Not ready':b.tele.source&&last.sig===sig(b.tele.source)?'On the robot':!o.connected()?'No robot connected':last.sig?'Changed since it was sent':'Not sent yet';};
    // What a job on the chassis is bound by, said in the bind button's prompt.
    const ASK={drive:'Move the stick that should drive it…',turn:'Move the stick, or squeeze a trigger or press a bumper, that should turn it…',spin:'Press a bumper, squeeze a trigger or press D-pad left or right…',lock:'Press the button that should lock the wheels…',slow:'Press the button that should slow it…',reset:'Press the button that should set the heading to 0…'};
    function render(){if(!automatic())autoTarget=null;
      // What a send said is about the robot it was for: it stays when that one is unplugged, and goes when another is connected.
      if(o.connected()&&o.connected()!==noteFor)said=valuesNote='';const b=build(o),m=b.map;
      const button=(rt,className,text,why)=>h('button',{type:'button',className,'data-rt':rt,...off(why)},text),hint=text=>h('p',{className:'hint'},text),bad=text=>h('p',{className:'cal-sense-note bad'},text);
      const bind=key=>h('button',{type:'button',className:'secondary rt-bind','data-rt-bind':key,'aria-pressed':binding?.key===key,title:'Set it by using that control on the controller'},binding?.key===key?'Cancel':'Bind');
      if(view.startsWith('mech:')&&!b.list.some(x=>'mech:'+x.id===view))view='drive';
      const pick=(k,label,canBind=true)=>h('div',{key:k,className:'cal-field rt-row'},h('label',{htmlFor:'rt-map-'+k},label),h('div',{className:'rt-pick'},
        h(Select,{id:'rt-map-'+k,'data-rt-map':k,value:m[k],options:Object.entries(T.MAP[k])}),canBind?bind('map:'+k):null));
      const selectedPad=b.list.find(x=>'mech:'+x.id===view)?.pad||b.state.pad,onPad1=selectedPad==='gamepad1',chassisHas=onPad1?T.chassisParts(m,b.swerve):[],owner=new Map();
      for(const x of b.list)if(x.pad===selectedPad&&x.mode!=='off')for(const k of ['a','b','c'])for(const part of T.partsOf(x[k]))owner.set(part,x);
      const padSvg=o.art?.render?o.art.render().replace(/id="/g,'id="rt-'):'',padBox=h('div',{className:'rt-pad'},h(Html,{className:'rt-pad-art',html:padSvg}),h('p',{className:'hint','data-rt-padname':''}),
        h('div',{className:'button-row'},button('controller','secondary','Set up the controller…')));
      const bindNote=h('p',{className:'cal-note rt-binding','data-rt-binding':'',role:'status',hidden:!binding},binding?.ask||'');
      const clashNote=b.clashes.length?bad(`${b.clashes.map(c=>`${c.name} does two things (${c.uses.join(', ')})`).join('; ')}. Pick another control for one of them.`):null;
      const rules=o.competition?.()||'',competition=rules?h(Html,{className:'export-rules',html:rules}):null;
      // ---- the list ----
      const tile=(key,glyph,title,sub,more)=>h('button',{key,type:'button',className:'sim-tile cal-elec-tile','data-rt-view':key,'aria-pressed':view===key,...more},
        h('span',{className:'cal-elec-badge','aria-hidden':'true'},h(Icon,{name:glyph})),h('span',{className:'sim-tile-text'},h('b',null,title),h('small',null,sub)));
      const group=(name,...tiles)=>[h('h3',{key:name},name),h('div',{key:name+' list',className:'sim-garage-rail'},tiles)];
      const diffKind=b.chassis?.kind==='swerve'&&(b.chassis.pods||[]).some(p=>p.second),kindName=b.chassis?diffKind?'Differential swerve':{swerve:'Swerve',mecanum:'Mecanum',xdrive:'X-drive',kiwi:'Kiwi',tank:'Tank'}[b.chassis.kind]||'Chassis':'Chassis';
      const onlyChassis=globalThis.DeckMechanismTypes?.CHASSIS_ONLY,used=(x,k)=>x.mode==='off'?'':x[k];
      const rail=[group('Drive',tile('drive','game-controller','Driving',`${kindName} · ${T.MAP.drive[m.drive].toLowerCase()} drives`)),
        group('Mechanisms',...(b.list.length?b.list.map(x=>tile('mech:'+x.id,GLYPH[x.kind]||'cube',x.label,says(T,x),{'data-rt-tile':'','data-pad':x.pad,'data-a':used(x,'a'),'data-b':used(x,'b'),'data-c':used(x,'c')})):[onlyChassis?tile('nomech','plus','None','Chassis only for now'):tile('nomech','plus','None in Setup yet','Add them in Setup → Mechanisms')])),
        group('Robot',o.web?tile('send','file-text','TeleOp code',b.tele.opMode||T.FULL_OP_MODE):tile('send','upload-simple','Send to robot',sentShort(b)),tile('code','file-text','Calibration code','TorqueCalibration.java'))];
      // ---- the pane: one thing at a time ----
      let pane=null;const src=b.tele.source||'',kind=b.chassis?.kind,card=(...inside)=>h('section',{className:'cal-card rt-card'},...inside),picture=(...inside)=>h('div',{className:'rt-live'},padBox,...inside);
      const layouts=[
        ['left','Two sticks','Move with the left stick and turn with the right.'],
        ['right','Swap sticks','Move with the right stick and turn with the left.'],
        ['triggers','Trigger steering','Move with the left stick and squeeze either trigger to turn.']
      ];
      const control=(id,label,attrs,value,options)=>h('div',{className:'cal-field'},h('label',{htmlFor:id},label),h(Select,{id,...attrs,value,options}));
      const crew=[['gamepad1','Driver · 1'],['gamepad2','Operator · 2']];
      if(view==='drive')pane=card(h('h2',null,'Driving'),
        h('div',{className:'rt-layouts'},layouts.map(([id,title,description])=>h('button',{type:'button',key:id,className:'secondary','data-rt-layout':id,
          'aria-pressed':m.drive===(id==='right'?'right':'left')&&m.turn===(id==='triggers'?id:id==='left'?'right':'left')},
          h('b',null,title),h('small',null,description)))),
        h('div',{className:'rt-heading'},h('h3',null,'Mechanisms'),button('setup','secondary','Add in Setup')),
        b.list.length?h('div',{className:'rt-assignments'},
          control('rt-pad','Assign all mechanisms',{'data-rt-pad':''},b.list.some(x=>x.pad!==b.state.pad)?'mixed':b.state.pad,
            [...(b.list.some(x=>x.pad!==b.state.pad)?[['mixed','Custom split']]:[]),['gamepad1','One driver · controller 1'],['gamepad2','Driver and operator · controller 2']]),
          b.list.map(x=>h('div',{key:x.id,className:'rt-assignment'},
            h('button',{type:'button',className:'text-button','data-rt-edit':x.id},x.label),
            h('span',{className:x.full||!x.device?'cal-sense-note bad':'hint'},!x.device?'Assign a port in Setup':x.kind==='servo'&&x.posA===x.posB&&x.mode!=='off'?'Set servo positions':says(T,x)),
            h(Select,{'aria-label':x.label+' controller','data-rt-owner':x.id,value:x.pad,options:crew}))))
          :hint('Add an intake, lift or claw in Setup. Torque assigns free controls to each part.'),
        h('h3',{className:'cal-group-title'},'What the controller does'),
        hint(`${kindName} · ${T.MAP.drive[m.drive]} to move · ${T.MAP.turn[m.turn]} to turn${m.slow==='none'?'':' · Hold '+T.MAP.slow[m.slow].toLowerCase()+' for precision'}`),
        h('details',{className:'sim-fold rt-custom'},h('summary',null,'Customize drive controls'),bindNote,
          h('div',{className:'cal-fields rt-jobs'},pick('drive','Drive with'),pick('turn','Turn with'),pick('spin','Spin on the spot'),b.swerve?pick('lock','Lock the wheels'):null,pick('slow','Slow button'),pick('reset','Set heading to 0'),kind==='tank'?null:pick('field','Forward means',false))),
        hint(HOW[diffKind?'diffSwerve':kind]||''),
        picture(h('div',{className:'rt-chassis'},h(Html,{className:'rt-chassis-host',html:chassisArt(b.chassis)}),h('p',{className:'hint rt-readout','data-rt-readout':''}),
          m.field==='yes'&&kind!=='tank'?hint('The picture shows the robot facing away from you. On the field, forward stays away from the driver whichever way the robot faces.'):null)),
        b.tele.error?bad(b.tele.error):null,clashNote);
      else if(view==='nomech')pane=card(h('h2',null,'Mechanisms'),hint(`This robot has no mechanisms yet, so the TeleOp only drives the chassis. ${onlyChassis?'Torque sets up the chassis only for now. Once mechanisms can be added in Setup → Mechanisms (an intake, a claw, a lift…), each one shows up here,':'Add them in Setup → Mechanisms (an intake, a claw, a lift…) and each one shows up here,'} on the buttons, triggers or stick that kind of mechanism usually uses.`),
        h('div',{className:'button-row'},button('setup','secondary','Open Setup → Mechanisms')));
      else if(view.startsWith('mech:')){const x=b.list.find(q=>'mech:'+q.id===view),modes=T.modesFor(x.kind),uses=T.usesOf(x.mode,x.states),servo=x.kind==='servo',analog=x.mode==='axis'||x.mode==='follow',unset=servo&&x.mode!=='off'&&x.posA===x.posB;
        const taken=c=>{if(T.partsOf(c).some(p=>chassisHas.includes(p)))return 'chassis';const other=T.partsOf(c).map(p=>owner.get(p)).find(q=>q&&q.id!==x.id);return other||null;};
        const ctl=(k,label,from)=>h('div',{key:k,className:'cal-field rt-row'},h('label',{htmlFor:'rt-'+k},label),h('div',{className:'rt-pick'},h(Select,{id:'rt-'+k,'data-rt-btn':x.id,'data-k':k,value:x[k],
          options:[...(k!=='a'&&!(k==='b'&&['updown','positions'].includes(x.mode))?[['none','No button']]:[]),...Object.entries(from).filter(([v])=>taken(v)!=='chassis').map(([v,t])=>{const other=taken(v);return [v,t+(other&&x[k]!==v?` (${other.label} uses it)`:'')];})]}),bind(`mech:${x.id}:${k}`)));
        const num=(k,label,min,max,step)=>h('div',{key:k,className:'cal-field'},h('label',{htmlFor:'rt-'+k},label),h(Num,{id:'rt-'+k,min,max,step,value:x[k],'data-rt-num':x.id,'data-k':k}));
        const st=(x.states||[]).map(t=>t?t[0].toUpperCase()+t.slice(1):t),three=x.mode==='positions'&&uses[2]!==null,posName=i=>st[i]?`${st[i]} (0 to 1)`:['First position (0 to 1)','Second position (0 to 1)','Third position (0 to 1)'][i];
        const fields=x.mode==='off'?null:analog?[ctl('a','Follows',T.AXES),...(servo?[num('posA',x.mode==='follow'?'At rest (0 to 1)':posName(0),0,1,.01),num('posB',x.mode==='follow'?'All the way (0 to 1)':posName(1),0,1,.01)]:[num('power','Power at full (0 to 1)',.05,1,.05)])]
          :[ctl('a',uses[0],T.BUTTONS),uses[1]!==null?ctl('b',uses[1],T.BUTTONS):null,three?ctl('c',uses[2],T.BUTTONS):null,
            ...(servo?[num('posA',x.mode==='momentary'?'When let go (0 to 1)':posName(0),0,1,.01),num('posB',x.mode==='momentary'?'While held (0 to 1)':posName(1),0,1,.01),three?num('posC',posName(2),0,1,.01):null]:[num('power','Power (0 to 1)',.05,1,.05)])];
        // The live loop moves the mark and writes the words under it.
        const meter=x.mode==='off'?hint('It is not in this TeleOp.'):h('div',{className:'rt-meter'+(servo?' rt-meter-servo':''),'data-rt-meter':''},h('div',{className:'rt-track'+(servo?'':' rt-track-mid')},h('i',{[servo?'data-rt-dot':'data-rt-bar']:''})),h('p',{className:'hint','data-rt-meter-say':''},servo?'Not moved yet':'Stopped'));
        pane=card(h('h2',null,x.label),hint(`${x.device?`In the robot configuration, this is the ${String(KIND[x.kind]||x.kind).toLowerCase()} “${x.device}”. `:''}Use its control on the controller, and the meter shows what the TeleOp tells it to do.`),
          picture(h('div',{className:'rt-chassis rt-mech-live'},h('h3',{className:'cal-group-title'},'Right now'),h('div',{key:x.mode+x.kind},meter),onPad1?null:hint('Its controls are on Controller 2. Until a second controller is connected, Controller 1 stands in for it on this page.'))),bindNote,
          h('div',{className:'cal-fields'},h('div',{className:'cal-field'},h('label',{htmlFor:'rt-mode'},'What it does'),h(Select,{id:'rt-mode','data-rt-mode':x.id,value:x.mode,options:modes.map(v=>[v,T.MODES[v]])})),fields,
            control('rt-owner','Controller',{'data-rt-owner':x.id},x.pad,crew)),
          x.full?bad('There is no control left for it on this controller. Free one up on another mechanism, or put the mechanisms on Controller 2.'):!x.device?bad('It is not on a port in the robot configuration yet. In Setup → Configure, pick it under Robot uses it as on the port it is plugged into.'):unset?h('p',{className:'cal-note'},'Its positions are the same, so it will not move. Type where it should go, from 0 to 1, starting near the middle and working outwards.'):null,clashNote);}
      else if(view==='send')pane=[o.web||sending||b.tele.error?null:wait(!b.tele.source?'Wait for Torque to generate the TeleOp.':valuesSending?'Wait for the current upload to finish.':robotWhy()),
        card(h('h2',null,o.web?'TeleOp code':'Send to robot'),hint(o.web?'Choose the name drivers will see, then save the code for upload.':'Torque writes this TeleOp from your Setup and what Calibrate measured, and puts it on the robot. Pick it in Drive under the name you give it.'),
          b.tele.error?bad(b.tele.error):null,clashNote,
          h('div',{className:'button-row rt-send'},o.web?filesButton():[h('button',{key:'send',type:'button',className:'primary','data-rt':'send',...off(sendReason(b)),'aria-busy':sending||undefined},sending?'Sending…':'Send to robot'),
            h('label',{key:'auto',className:'rt-auto'},h(Check,{'data-rt-auto':'',...off(connectionReason()),checked:automatic()}),' Send changes automatically until disconnected')]),
          h('p',{className:'hint at-named'},`Shows in Drive as “${b.tele.opMode||b.state.name||T.FULL_OP_MODE}”. `,button('rename','text-button','Rename…',fileReason(b))),
          h('p',{className:'hint',role:'status','data-rt-status':''},status(b)),competition),
        h('dialog',{className:'at-name','aria-labelledby':'rt-name-title'},h('form',{method:'dialog'},h('h2',{id:'rt-name-title'},'Name the TeleOp'),hint('This is the name Drive shows in its TeleOp list.'),
          h('div',{className:'cal-field'},h('label',{htmlFor:'rt-name-input'},'Name'),h('input',{id:'rt-name-input',type:'text',maxLength:60,autoComplete:'off',spellCheck:false})),
          h('div',{className:'button-row'},h('button',{type:'submit',value:'go',className:'primary','data-rt-go':''},'Send to robot'),h('button',{type:'submit',value:'no',formNoValidate:true,className:'secondary'},'Cancel'))))];
      else{const values=o.values?.()||null;pane=[values&&!o.web&&!valuesSending?wait(sending?'Wait for the current upload to finish.':robotWhy()):null,
        card(h('h2',null,'Calibration code'),hint(`TorqueCalibration is one Java class with everything Calibrate measured on this robot: the chassis, the mechanisms and the cameras. Use it in your team’s own code. ${o.web?'It builds in OnBot Java.':'It builds in OnBot Java as it is, so you can put it on the robot from here. An op mode with no package line can read that copy. An op mode with a package line reads the copy that Export → Autonomous → Send to robot puts beside the route, so send that again after you calibrate.'} To save it as Java or as JSON, open Save to a file.`),
          ...(values?[h('div',{className:'button-row'},o.web?filesButton():h('button',{type:'button',className:'primary','data-rt':'values-send',...off(busy()),'aria-busy':valuesSending||undefined},valuesSending?'Sending…':'Put it on the robot (OnBot Java)')),
            h('p',{className:'hint',role:'status','data-rt-values':''},valuesNote),h('pre',{className:'export-pre','data-rt-values-code':'',tabIndex:0,'aria-label':'TorqueCalibration.java'},values.java)]
            :[hint('Nothing is measured yet. Measure the robot in Calibrate → Mechanisms and Calibrate → Camera first.')]),competition)];}
      // An open pop-up is left alone. Each thing in the list has a pane of its own, so nothing typed in one shows in another.
      if(!box.querySelector?.('dialog[open]')){live=null;
        show(box,h('div',{className:'cal-elec2 rt2'},h('aside',{className:'sim-garage cal-elec-list','aria-label':'TeleOp controls and code'},...rail),h('div',{key:view,className:'rt-pane'},...[pane].flat())));}
      files(b,src);auto(b);if(dom)kick();}
    // Save to a file: the TeleOp, the calibration class and the robot configuration, each saved or copied for the team's own code.
    function files(b,src){if(!o.filesBox)return;const values=o.values?.()||null,config=!!o.config?.can?.(),why=fileReason(b),rules=o.competition?.()||'';
      const button=(rt,className,text,why)=>h('button',{type:'button',className,'data-rt':rt,...off(why)},text),said=(attr,text)=>h('span',{className:'hint',role:'status',[attr]:''},text),row=(...inside)=>h('div',{className:'button-row'},...inside),group=text=>h('h3',{className:'cal-group-title'},text),hint=text=>h('p',{className:'hint'},text);
      show(o.filesBox,h(globalThis.DeckReact.Fragment,null,h('h2',null,'Save TeleOp code'),hint(`Save “${b.tele.opMode||b.state.name||T.FULL_OP_MODE}” to use in your team’s own code.`),
        b.tele.error?h('p',{className:'cal-sense-note bad'},b.tele.error):null,
        row(button('save','primary',o.folder?'Save a copy':'Save source file…',o.temporary?'Choose storage to save files.':saving?'Saving…':why),button('copy','secondary','Copy code',why),said('data-rt-saved',o.temporary?'Temporary session. Choose storage to save files.':savedFor===fileId(b)?savedNote:'')),
        h('details',{className:'sim-fold rt-file-options'},h('summary',null,config?'Calibration and robot configuration':'Calibration files'),
          group('Calibration code'),values?hint('TorqueCalibration.java holds everything Calibrate measured on this robot. Save the Java class, or save the raw numbers as JSON.'):hint('Nothing is measured yet. Measure the robot in Calibrate → Mechanisms and Calibrate → Camera first.'),
          values?row(button('values-java','secondary','Save the Java class…'),button('values-json','secondary','Save as JSON…'),button('values-copy','secondary','Copy'),said('data-rt-values-saved',valuesSaved)):null,
          config?group('Robot configuration'):null,config?hint('The robot’s configuration from Setup, with every device on its port, as an .xml file.'):null,
          config?row(button('config','secondary','Save configuration…'),said('data-rt-config-saved',configNote)):null),
        rules?h(Html,{className:'export-rules',html:rules}):null));
      if(o.codeBox)show(o.codeBox,h(Code,{name:src?b.tele.file:'',source:src,'data-rt-code':'',why:b.tele.error||'Torque is writing the code…'}));}
    // Sent by itself: when the tab is showing, a robot is connected, nothing else is using it, and what is on the robot
    // is not what is written now. It waits a moment, so a run of changes goes as one.
    const canAuto=b=>automatic()&&o.visible()&&!box.querySelector?.('dialog[open]')&&!sendReason(b)&&!b.clashes.length&&lastSent().sig!==sig(b.tele.source);
    function auto(b){clearTimeout(timer);if(!canAuto(b))return;
      timer=setTimeout(()=>{const now=build(o);if(canAuto(now)&&now.tele.source===b.tele.source)void send(now,autoTarget,true);},1500);}
    // Send to robot asks for the name first, in a pop-up, as Autonomous does; Rename only keeps it. Sent by itself, it goes under the name it has.
    function ask(sendAfter){const d=box.querySelector('dialog.at-name');if(!d)return;clearTimeout(timer);const target=o.connected(),b=build(o),input=d.querySelector('input'),go=d.querySelector('[data-rt-go]');input.value=b.state.name||T.FULL_OP_MODE;go.textContent=sendAfter?'Send to robot':'Save the name';d.returnValue='';
      // A name one of the routes has keeps the pop-up open, with the browser's own message at the box.
      const taken=()=>input.setCustomValidity?.(o.taken?.(cleanName(input.value)||T.FULL_OP_MODE)||'');input.oninput=()=>input.setCustomValidity?.('');input.oninput();go.onclick=taken;
      d.onclose=()=>{if(d.returnValue!=='go')return render();
        const now=build(o);
        if(target!==o.connected()||now.tele.source!==b.tele.source||sendAfter&&sendReason(now)){
          autoTarget=null;said='The robot or TeleOp changed or is busy. Review it and try again.';noteFor=o.connected();return render();}
        const next=cleanName(input.value);keep(st=>{if(next&&next!==T.FULL_OP_MODE)st.name=next;else delete st.name;});said='';if(!sendAfter)return render();void send(build(o),target);};
      if(typeof d.showModal==='function')d.showModal();else d.setAttribute('open','');input.focus();input.select?.();}
    // An error with written left the new code on the robot, and says so itself. by: true when it is sent by itself.
    const notSent=e=>e?.written?.length?e.message:`It was not sent: ${e?.message||e}`;
    function send(b,target,by=false){if(!target||target!==o.connected()||sendReason(b))return Promise.resolve();sending=true;said='';render();const t=b.tele;
      return Promise.resolve().then(()=>o.send(t,target,by)).then(()=>{if(target!==o.connected())return;o.sent.set(JSON.stringify({target,sig:sig(t.source),at:new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}));said='';},e=>{autoTarget=null;said=notSent(e);noteFor=target;}).finally(()=>{sending=false;render();});}
    // ---- picking: from a list, or by using the control -------------------------------------------------------------------
    // A job on the stick that drives moves the driving to the other stick.
    function pickMap(k,v){const m=o.map();if(k==='turn'&&(v==='left'||v==='right')&&m.drive===v)o.setMap('drive',v==='left'?'right':'left');if(k==='drive'&&m.turn===v)o.setMap('turn',v==='left'?'right':'left');o.setMap(k,v);}
    // A control another mechanism has: two plain buttons swap; anything else, the other one takes what is left.
    function pickBtn(id,k,v){const b=build(o),me=b.list.find(x=>x.id===id);if(!me)return;const mine=me[k],parts=T.partsOf(v),plain=c=>Object.hasOwn(T.BUTTONS,c);
      keep(s=>{for(const x of b.list)if(x.mode!=='off')s.mechs[x.id]={...s.mechs[x.id],mode:x.mode,a:x.a,b:x.b,c:x.c};s.mechs[id]={...s.mechs[id],[k]:v};
        for(const ok of ['a','b','c'])if(ok!==k&&v!=='none'&&T.partsOf(s.mechs[id][ok]).some(p=>parts.includes(p)))s.mechs[id][ok]=plain(mine)&&plain(v)&&ok!=='a'?mine:'none';
        for(const x of b.list){if(x.pad!==me.pad||x.id===id||x.mode==='off')continue;for(const k2 of ['a','b','c'])if(T.partsOf(x[k2]).some(p=>parts.includes(p))){if(plain(v)&&plain(mine)&&x[k2]===v)s.mechs[x.id][k2]=mine;else delete s.mechs[x.id][k2];}}});}
    // Bound by using it: the first stick moved or button pressed that was not already held when Bind was pressed.
    function bindStep(pad,slot=0){const bd=binding;if(!bd)return;const was=bd.base[slot],far=(x,y)=>Math.hypot(x,y)>.6,fresh=n=>pad[n]&&!was[n],trig=n=>pad[n]>.6&&!(was[n]>.6);
      if(performance.now()-bd.at>10000){binding=null;return render();}
      let got=null;const [kind,a1,a2]=keyOf(bd.key);
      if(kind==='map'){const k=a1,L=far(pad.lx,pad.ly)&&!far(was.lx,was.ly),R=far(pad.rx,pad.ry)&&!far(was.rx,was.ry),bump=fresh('left_bumper')||fresh('right_bumper'),trg=trig('lt')||trig('rt'),dp=fresh('dpad_left')||fresh('dpad_right');
        if(k==='drive')got=L?'left':R?'right':null;
        else if(k==='turn')got=L?'left':R?'right':trg?'triggers':bump?'bumpers':null;
        else if(k==='spin')got=bump?'bumpers':trg?'triggers':dp?'dpad':null;
        else got=Object.keys(T.MAP[k]).find(v=>v!=='none'&&(/_trigger$/.test(v)?trig(v==='left_trigger'?'lt':'rt'):fresh(v)))||null;
        if(got){binding=null;pickMap(k,got);return render();}return;}
      const me=build(o).list.find(x=>x.id===a1),chassisHas=me?.pad==='gamepad1'?T.chassisParts(o.map(),!!o.swerve()):[],free=c=>!T.partsOf(c).some(p=>chassisHas.includes(p)),analog=me&&(me.mode==='axis'||me.mode==='follow')&&a2==='a';
      if(analog){const big=(v,w)=>Math.abs(v)>.6&&Math.abs(v)>=Math.abs(w),moved=(v,o2)=>Math.abs(v)>.6&&!(Math.abs(o2)>.6);
        got=[['left_stick_y',moved(pad.ly,was.ly)&&big(pad.ly,pad.lx)],['left_stick_x',moved(pad.lx,was.lx)&&big(pad.lx,pad.ly)],['right_stick_y',moved(pad.ry,was.ry)&&big(pad.ry,pad.rx)],['right_stick_x',moved(pad.rx,was.rx)&&big(pad.rx,pad.ry)],['right_trigger',trig('rt')],['left_trigger',trig('lt')]].find(([c,on])=>on&&free(c))?.[0]||null;}
      else got=Object.keys(T.BUTTONS).find(v=>free(v)&&(/_trigger$/.test(v)?trig(v==='left_trigger'?'lt':'rt'):fresh(v)))||null;
      if(got){binding=null;pickBtn(a1,a2,got);return render();}}
    // ---- the live picture ----------------------------------------------------------------------------------------------
    function kick(){if(!raf&&dom&&o.visible())raf=requestAnimationFrame(frame);}
    function frame(t){raf=0;if(!o.visible())return;const dt=Math.max(.001,Math.min(.05,(t-lastT)/1000||.016));lastT=t;try{paint(dt);}catch{}raf=requestAnimationFrame(frame);}
    function paint(dt){const q=s=>box.querySelector(s);
      if(!live){const svg=q('.rt-pad-art svg');live={svg,travel:+(svg?.dataset.stickTravel||8),trigH:+(svg?.dataset.triggerHeight||34),trigB:+(svg?.dataset.triggerBottom||40),pods:[...box.querySelectorAll('[data-rt-pod]')],arrows:[...box.querySelectorAll('[data-rt-arrow]')].filter(a=>!/^m/.test(a.dataset.rtArrow)),motors:Object.fromEntries([...box.querySelectorAll('[data-rt-arrow^="m"]')].map(a=>[a.dataset.rtArrow,a])),go:q('[data-rt-go]'),readout:q('[data-rt-readout]'),name:q('[data-rt-padname]'),tiles:[...box.querySelectorAll('[data-rt-tile]')],keys:[...box.querySelectorAll('.rt-pad-art [data-pad-button]')],bar:q('[data-rt-bar]'),dot:q('[data-rt-dot]'),meterSay:q('[data-rt-meter-say]'),c:build(o)};}
      const L=live,c=L.c,driver=padOf(info?.readings?.[0]||null),pad2=padOf(info?.readings?.[1]||null),
        operator=info?.slots?.[1]?pad2:driver,mpad=c.list.find(m=>'mech:'+m.id===view)?.pad==='gamepad2'?operator:driver,
        pad=mpad,keyboard=pad===driver&&info?.source1==='keyboard',has=!!info?.slots?.[0];
      if(L.name){const KB=window.DeckKeyboard,k=info?.keybinds?.keys?.[1]||KB?.DEFAULT_KEYS||{},keyList=ids=>ids.map(id=>k[id]?KB.label(k[id]):'–').join(' '),t=pad===pad2?'Controller 2 · '+(info.slots[1].id||'Operator'):keyboard?`Controller 1 is the keyboard: ${keyList(['ls-up','ls-left','ls-down','ls-right'])} is the left stick and ${keyList(['rs-up','rs-left','rs-down','rs-right'])} is the right stick.`:has?`Controller 1: ${info.slots[0].id||'a gamepad'}.`:'No controller found. Press a button on one, or set the keyboard as Controller 1.';if(L.name.textContent!==t)L.name.textContent=t;}
      if(L.svg){q('#rt-stick-left-dot')?.setAttribute('transform',`translate(${pad.lx*L.travel} ${pad.ly*L.travel})`);q('#rt-stick-right-dot')?.setAttribute('transform',`translate(${pad.rx*L.travel} ${pad.ry*L.travel})`);
        for(const [side,v] of [['left',pad.lt],['right',pad.rt]]){const f=q(`#rt-trigger-${side}-fill`);if(f){const h=v*L.trigH;f.setAttribute('y',String(L.trigB-h));f.setAttribute('height',String(h));}}
        for(const node of L.keys){const n=ORDER[+node.dataset.padButton];node.classList.toggle('pressed',/_trigger$/.test(n||'')?pad[n==='left_trigger'?'lt':'rt']>.2:!!pad[n]);}}
      if(binding)bindStep(binding.key.startsWith('map:')?pad:mpad,binding.key.startsWith('map:')?0:mpad===pad2?1:0);
      // The mechanism a control works lights up in the list.
      for(const el of L.tiles)el.classList.toggle('rt-on',['a','b','c'].some(k=>active(el.dataset.pad==='gamepad2'?operator:driver,el.dataset[k])));
      if(view.startsWith('mech:')){const x=c.list.find(m=>'mech:'+m.id===view);if(!x||x.mode==='off')return;const key=[x.id,x.pad,x.mode,x.a,x.b,x.c].join('|');/* A button still held from binding it is not a press. */if(mechSt.id!==key)mechSt={id:key,st:{was:true}};const r=T.mechStep(x,mechSt.st,mpad);
        if(x.kind==='servo'){const pos=r.position,names=(x.states||[]).map(t=>t?t[0].toUpperCase()+t.slice(1):t);if(L.dot){L.dot.style.left=`${(pos??x.posA)*100}%`;L.dot.classList.toggle('rt-unset',pos===null);}
          const t=pos===null?'Not moved yet. It stays where it is until you use its control.':`At ${pos.toFixed(2)}${r.at!==null&&names[r.at]?` · ${names[r.at].toLowerCase()}`:''}`;if(L.meterSay&&L.meterSay.textContent!==t)L.meterSay.textContent=t;}
        else{const p=r.power;if(L.bar){L.bar.style.left=p<0?`${50+p*50}%`:'50%';L.bar.style.width=`${Math.abs(p)*50}%`;L.bar.className=p<0?'rt-rev':'rt-fwd';}
          const t=Math.abs(p)<.005?'Stopped':`Running ${p>0?'forwards':'backwards'} at ${Math.round(Math.abs(p)*100)}%`;if(L.meterSay&&L.meterSay.textContent!==t)L.meterSay.textContent=t;}return;}
      if(view!=='drive'||!c.chassis)return;const cmd=T.command({...c.map,field:'no'},pad,{swerve:c.swerve});
      if(c.chassis.kind==='swerve'){const pods=c.chassis.pods||[],key=pods.map(p=>p.x+','+p.y).join(';');if(sim.key!==key)sim={key,angles:pods.map(()=>0),targets:pods.map(()=>0)};
        const r=T.swerveDrive(pods,sim.angles,sim.targets,cmd);r.forEach((x,i)=>{const rate=Math.max(90,+pods[i].top||+pods[i].speed||400);sim.angles[i]+=Math.sign(x.error)*Math.min(Math.abs(x.error),rate*dt);L.pods[i]?.setAttribute('transform',`rotate(${(-sim.angles[i]).toFixed(1)})`);setArrow(L.arrows[i],x.power);if(pods[i].second)for(const j of [0,1])setArrow(L.motors[`m${i}.${j}`],x.motors?.[j]??0);});}
      else{const p=T.wheelPowers(c.chassis.motors||[],cmd,c.chassis.kind);p.forEach((v,i)=>setArrow(L.arrows[i],v));}
      if(L.go){const line=L.go.firstElementChild;line.setAttribute('x2',String(-cmd.left*38));line.setAttribute('y2',String(-cmd.forward*38));L.go.setAttribute('class',Math.hypot(cmd.forward,cmd.left)>.05||Math.abs(cmd.turn)>.05?'rt-go on':'rt-go');}
      if(L.readout){const way=Math.abs(cmd.turn)>.05?(cmd.turn>0?' · turning left':' · turning right'):'',t=`Forward ${cmd.forward.toFixed(2)} · left ${cmd.left.toFixed(2)}${way}${cmd.slow?' · slow':''}${cmd.lock?' · wheels locked':''}`;if(L.readout.textContent!==t)L.readout.textContent=t;}}
    o.onInput?.(next=>{info=next;});if(dom)Promise.resolve(o.inputNow?.()).then(v=>{if(v&&!info)info=v;},()=>{});
    box.addEventListener('change',e=>{const t=e.target,d=t.dataset;said='';
      if(d.rtMap){pickMap(d.rtMap,t.value);return render();}
      if(d.rtOwner){keep(s=>{s.pad=build(o).state.pad;s.mechs[d.rtOwner]={...s.mechs[d.rtOwner],pad:t.value};});return render();}
      if('rtPad' in d&&t.value!=='mixed'){keep(s=>{s.pad=t.value;for(const item of Object.values(s.mechs))delete item.pad;});return render();}
      if('rtAuto' in d){autoTarget=t.checked?o.connected():null;return render();}
      if(d.rtMode){keep(s=>{s.mechs[d.rtMode]={...s.mechs[d.rtMode],mode:t.value};for(const k of ['a','b','c'])delete s.mechs[d.rtMode][k];});return render();}
      if(d.rtBtn){pickBtn(d.rtBtn,d.k,t.value);return render();}
      if(d.rtNum){const lo=d.k==='power'?.05:0,typed=String(t.value).trim(),v=typed?Math.max(lo,Math.min(1,+typed)):NaN;t.setCustomValidity?.('');
        // Empty (or no number): what was kept stays, and the box says so. It is never taken for 0.
        if(!Number.isFinite(v)){const was=build(o).list.find(x=>x.id===d.rtNum)?.[d.k];t.value=String(was);t.setCustomValidity?.(`Type a number from ${lo} to 1. Until then it stays at ${was}.`);t.reportValidity?.();return;}
        t.value=String(v);keep(s=>{s.mechs[d.rtNum]={...s.mechs[d.rtNum],[d.k]:v};});return render();}});
    const click=e=>{
      const layout=e.target.closest?.('[data-rt-layout]')?.dataset.rtLayout;
      if(layout){
        binding=null;said='';
        pickMap('drive',layout==='right'?'right':'left');
        pickMap('turn',layout==='triggers'?layout:layout==='right'?'left':'right');
        return render();
      }
      const edit=e.target.closest?.('[data-rt-edit]')?.dataset.rtEdit;
      if(edit){binding=null;view='mech:'+edit;return render();}
      const to=e.target.closest?.('[data-rt-view]')?.dataset.rtView;if(to){view=to;binding=null;return render();}
      const bindKey=e.target.closest?.('[data-rt-bind]')?.dataset.rtBind;
      if(bindKey){if(binding?.key===bindKey)binding=null;else{const [kind,a1,a2]=keyOf(bindKey),me=kind==='mech'?build(o).list.find(x=>x.id===a1):null,analog=me&&(me.mode==='axis'||me.mode==='follow')&&a2==='a';binding={key:bindKey,at:typeof performance==='object'?performance.now():0,base:[padOf(info?.readings?.[0]),padOf(info?.readings?.[1])],ask:kind==='map'?ASK[a1]:analog?'Move the stick, or squeeze the trigger, it should follow…':'Press the button for it on the controller…'};}return render();}
      const a=e.target.closest?.('[data-rt]')?.dataset.rt;if(!a)return;const b=build(o),say=set=>t=>{set(t);render();};
      const note=say(t=>{savedFor=fileId(b);savedNote=t;}),vnote=say(t=>{valuesSaved=t;}),cnote=say(t=>{configNote=t;});
      const saved=say=>f=>say(f?`Saved to ${f}`:''),failed=say=>x=>say(`It was not saved: ${x?.message||x}`);
      if(a==='files')return void o.toFiles?.();
      if(a==='setup')return void o.toSetup?.();if(a==='controller')return void o.openController?.();
      if(a==='send'&&sendReason(b))return render();if(a==='send'||a==='rename')return ask(a==='send');
      if(a==='save')return void saveCurrent();
      if(a==='copy'&&b.tele.source)return void Promise.resolve(o.copy(b.tele.source)).then(()=>note('Copied.'),()=>note('It could not be copied. Select the code on this page and copy it.'));
      if(a==='config')return void Promise.resolve().then(()=>o.config?.save()).then(f=>cnote(f?`Saved ${f}.`:''),x=>cnote(`It was not saved: ${x?.message||x}`));
      const v=o.values?.();if(!v)return;
      if(a==='values-send'){if(busy())return;const target=o.connected();valuesSending=true;valuesNote='';render();return void Promise.resolve().then(()=>o.sendValues(v.java,target)).then(t=>{valuesNote=t||'On the robot.';},x=>{valuesNote=notSent(x);}).finally(()=>{noteFor=target;valuesSending=false;render();});}
      if(a==='values-java')return void Promise.resolve(o.saveFile('TorqueCalibration.java',v.java)).then(saved(vnote),failed(vnote));
      if(a==='values-json')return void Promise.resolve(o.saveFile(v.jsonName||'torque-calibration.json',v.json)).then(saved(vnote),failed(vnote));
      if(a==='values-copy')return void Promise.resolve(o.copy(v.java)).then(()=>vnote('Copied.'),()=>vnote('It could not be copied.'));};
    box.addEventListener('click',click);o.filesBox?.addEventListener?.('click',click);
    return {refresh:render,saveCurrent,build:()=>build(o),show:v=>{view=v;render();}};}
  return {create,build,clean,padOf,chassisArt,says};});
