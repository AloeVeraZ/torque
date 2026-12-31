(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.DeckAutoTab=value;})(typeof globalThis==='object'?globalThis:this,()=>{
  'use strict';
  // Export → Autonomous: what Simulate planned and ran, sent to the real robot as its autonomous. The route, its
  // actions and the mechanisms' moves all come from Simulate (Run & review is where it is tried first); this step shows
  // what would be sent, opens Run & review to change it, and sends it. Send to robot asks for the name it shows under on
  // the Driver Station, in a pop-up, and remembers it with the route. The same code saved as a file or copied is drawn in
  // filesBox (Export → Autonomous → Save to a file), and the code itself in codeBox, beside both.
  //   o: {box, filesBox, codeBox, route() -> {name, paths, actions, seconds|null, problem ('' when it can be sent), report: {title, level}|null},
  //       supported() -> '' or why no autonomous is written for this robot, sendBlock() -> '' or why only Send waits, name: {get() -> text ('' = not named), set(text)},
  //       code() -> Promise<{files (the autonomous and its check TeleOp), name (the file), source, opMode (as the Driver Station shows it),
  //         checkOpMode (the check TeleOp's)}>,
  //       send(out) -> Promise<text>, sent: {get() -> text, set(text)}, connected(), busy() -> why not now or '', visible(),
  //       names() -> '' or which device names the connected robot's active configuration lacks (said above Send to robot),
  //       toRun() (opens Simulate → Run & review), saveFile(name, text) -> Promise<path|null>, copy(text),
  //       taken(name) -> '' or what else on this robot has that name,
  //       fieldCamera: {get() -> bool, set(bool)} (Make this a Field camera run: Calibrate → Field camera compares this route's
  //       run with its plan; it changes nothing that is sent)}
  const sig=t=>{let h=5381;for(let i=0;i<t.length;i++)h=(h*33^t.charCodeAt(i))>>>0;return h.toString(36)+':'+t.length;};
  // A name the Driver Station can show: one line, no quotes or backslashes, 60 characters at most.
  const cleanName=t=>String(t??'').replace(/[\r\n\t"\\]+/g,' ').replace(/\s+/g,' ').trim().slice(0,60);
  const defaultName=route=>cleanName(`${route?.name||'Planned route'} (Torque)`);
  const nameOf=(o,route)=>cleanName(o.name.get())||defaultName(route);
  // What the route is, in a line.
  function facts(r){const n=(k,one,many)=>`${k} ${k===1?one:many}`,out=[n(r.paths,'path','paths')];if(r.actions)out.push(n(r.actions,'action','actions'));if(Number.isFinite(r.seconds))out.push(`about ${r.seconds.toFixed(1)} s`);return out.join(' · ');}
  function create(o){const {box,routePick}=o;const {h,show,Html,Check,off}=globalThis.DeckKit,{Code}=globalThis.DeckExportView;let sending=false,picking=false,said='',noteFor=null,savedNote='',routesDrawn='',code=null,codeKey='',codeErr='';
    const sendLabel=()=>o.motionModule?.()?'Send to Other':'Send to robot';
    const station=()=>o.motionModule?.()?'the controller’s Driver Station':'the Driver Station';
    const lastSent=()=>{try{return JSON.parse(o.sent.get()||'null')||{};}catch{return {};}};
    // The code as it would be sent, made again whenever the route or its name changes.
    const sourceKey=(route,name)=>JSON.stringify([route.name,route.paths,route.actions,route.stamp,name,!!o.motionModule?.(),o.calibrationKey?.()]);
    function make(route,name){const key=sourceKey(route,name);
      if(key===codeKey)return;if(codeKey){said='';savedNote='';}codeKey=key;code=null;codeErr='';
      Promise.resolve().then(()=>o.code()).then(out=>{if(codeKey===key)code=out;},e=>{if(codeKey===key)codeErr=String(e?.message||e);}).finally(()=>{if(codeKey===key)render();});}
    const status=(route,name)=>{const last=lastSent();if(sending)return 'Sending it to the robot and building it there…';if(said)return said;
      if(code&&o.connected()&&last.target===o.connected()&&last.sig===sig(code.source))return `On the robot as “${last.name||name}”${last.at?`, sent ${last.at}`:''}. Pick it on ${station()} under Autonomous.`;
      // With no robot, the line at the top of Export says so and why Send to robot is off.
      // A robot in use is said in the block above Send to robot.
      if(!o.connected()||o.busy())return '';
      return last.sig&&last.target===o.connected()?'The route has changed since you last sent it.':'Not on the robot yet.';};
    function render(){// What a send said is about the robot it was for.
      if(o.connected()&&o.connected()!==noteFor)said='';const route=o.route(),why=o.supported(),name=nameOf(o,route),ok=!why&&!route.problem;if(ok)make(route,name);
      const sim=!o.connected(),names=!sim&&o.names?.()||'',run=route.report?`Run & review: ${route.report.title}`:'Not run in Run & review yet. Run it there first to check that it finishes before the real robot tries it.';
      if(routePick){const routes=o.routes(),key=JSON.stringify(routes.map(r=>[r.id,r.name]));
        if(key!==routesDrawn){routesDrawn=key;show(routePick,routes.map(r=>h('option',{key:r.id,value:r.id},r.name||'Route')));}if(!picking)routePick.value=o.activeRoute();routePick.disabled=picking||sending;routePick.parentElement.hidden=!routes.length;}
      const problem=route.problem||why||codeErr,planButton=route.problem&&o.toPlan?h('button',{type:'button',className:'secondary','data-at':'plan'},'Open Path planning'):null;
      const unavailable=problem||(sending?'Wait for the current upload to finish.':picking?'Wait for the selected route to load.':!code?'Wait for Torque to generate the autonomous.':'');
      // Renaming needs only the route: a robot Torque writes no autonomous for yet (supported()) can still be named.
      const renameWhy=route.problem||(sending?'Wait for the current upload to finish.':picking?'Wait for the selected route to load.':'');
      // block: why only Send waits; the code is still written, saved and copied.
      const block=o.sendBlock?.()||'',sendReason=unavailable||block||(sim?(o.motionModule?.()?'Connect the controller first.':'Connect the Control Hub by USB or Wi-Fi first.'):o.busy());
      // Why Send to robot is off, in the full-size block above it: not a problem already said in red. With no robot,
      // Export's own block says that, and what else is missing (block) is a line in the card: one block at a time.
      const sendWhy=o.web||sending?'':unavailable?(unavailable===problem?'':unavailable):sim?'':block||o.busy();
      const feedback=o.motionModule?.()||code?.feedback==='gyro'?'Only heading is measured. Timed travel cannot correct a sideways push.':
        code?.feedback==='encoders'?'Drive encoders and the IMU correct measured errors. Wheel slip can hide a push.':
        code?.feedback?`The robot uses ${({fused:'Pinpoint',optical:'OTOS'})[code.feedback]||'odometry pods and the IMU'} to correct its position and heading.`:'';
      const Note=(text,bad)=>h('p',{className:'cal-sense-note'+(bad?' bad':'')},text);
      const calibrationNote=o.calibrationNote?.();
      const guidance=ok&&code?[calibrationNote?h('p',{key:'defaults',className:'hint'},calibrationNote):null,code.armActions?.length?h('p',{key:'arm',className:'cal-sense-note'},`Place ${code.armActions.join(', ')} at their home positions and check clearance before INIT. During INIT, press and release both bumpers on gamepad 1. Wait for confirmation before START.`):null,
        code.omittedActions?h('p',{key:'left',className:'cal-sense-note'},code.omittedActions):null,feedback?h('p',{key:'sense',className:'hint'},feedback):null,
        code.pendingActions?.length?h('p',{key:'todo',className:'cal-sense-note'},`Add code in RobotActions for ${code.pendingActions.join(', ')}. These actions will be skipped until then.`):null]:null;
      const rules=o.competition?.()||'',competition=rules?h(Html,{className:'export-rules',html:rules}):null;
      // Why Send is off is the full-size block above the card, never inside it (one level of boxes).
      const Send=()=>[sendWhy?h('div',{key:'why',className:'notice warn cal-wait'},h('p',null,sendWhy)):null,
        h('section',{key:'card',className:'cal-card rt-card at-card'},
          h('div',{className:'at-route'},h('div',{className:'at-facts'},h('b',null,route.name||'Route'),h('span',null,route.paths?facts(route):'No paths yet'),
            route.paths?h('span',{className:'at-run'+(route.report?.level?' '+route.report.level:'')},run):null),
            h('div',{className:'button-row'},planButton||h('button',{type:'button',className:'secondary','data-at':'run'},'Open Run & review'))),
          guidance,
          h('p',{className:'hint'},(o.web?'Review the route before saving your code. ':'')+'The first time you run it, put the robot on a stand so its wheels are off the ground.'),
          problem?Note(problem,true):names?h('p',{className:'cal-sense-note bad','data-at-names':''},names):null,sim&&block&&!o.web?Note(block):null,
          h('div',{className:'button-row rt-send'},o.web?h('button',{type:'button',className:'primary','data-at':'files'},'Save to a file'):[
            h('button',{key:'send',type:'button',className:'primary','data-at':'send',...off(sendReason),'aria-busy':sending||undefined},sending?'Sending…':sendLabel()),
            sim&&o.toFiles?h('button',{key:'files',type:'button',className:'secondary','data-at':'files'},'Save to a file'):null]),
          h('p',{className:'hint at-named'},`Shows on ${station()} as “${name}”. `,h('button',{type:'button',className:'text-button','data-at':'rename',...off(renameWhy)},'Rename…')),
          h('p',{className:'hint',role:'status','data-at-status':''},ok?status(route,name):''),
          o.fieldCamera?h('label',{className:'check-row at-fieldcam'},h(Check,{'data-at-fieldcam':'',checked:!!o.fieldCamera.get()}),h('span',null,h('b',null,'Make this a Field camera run'),'Open Watch in Calibrate → Field to compare this route’s real run with the plan from Simulate.')):null,
          competition),
        h('dialog',{key:'name',className:'at-name','aria-labelledby':'at-name-title'},h('form',{method:'dialog'},h('h2',{id:'at-name-title'},'Name the autonomous'),
          h('p',{className:'hint'},`This is the name ${station()} shows in its Autonomous list.`),
          h('div',{className:'cal-field'},h('label',{htmlFor:'at-name-input'},'Name'),h('input',{id:'at-name-input',type:'text',maxLength:60,autoComplete:'off',spellCheck:false})),
          h('div',{className:'button-row'},h('button',{type:'submit',value:'go',className:'primary','data-at-go':''},sendLabel()),h('button',{type:'submit',value:'no',formNoValidate:true,className:'secondary'},'Cancel'))))];
      // An open pop-up is left alone.
      if(!box.querySelector?.('dialog[open]'))show(box,Send());
      // Save to a file: this autonomous as the code Send to robot puts on the robot, or why there is none yet (the formats under
      // it can also include companion files).
      if(o.guidanceBox)show(o.guidanceBox,[guidance,competition]);
      const receipt=o.temporary?'Temporary session. Choose storage to save files.':savedNote;
      if(o.fileStatus)show(o.fileStatus,receipt||problem?h('p',{className:'hint',role:'status','data-at-saved':''},problem||receipt):null);
      if(o.filesBox)show(o.filesBox,[problem&&!o.fileStatus?h('p',{key:'problem',className:'cal-sense-note bad'},problem):null,
        h('div',{key:'save',className:'button-row'},planButton,h('button',{type:'button',className:'primary','data-at':'save',...off(o.temporary?'Choose storage to save files.':saving?'Saving…':unavailable)},o.folder?'Save a copy':'Save source file…'),
          h('button',{type:'button',className:'secondary','data-at':'copy',...off(unavailable)},'Copy code'),!o.fileStatus&&h('span',{className:'hint',role:'status','data-at-saved':''},receipt))]);
      if(o.codeBox)show(o.codeBox,h(Code,{name:code&&ok?code.name:'',source:code&&ok?code.source:'','data-at-code':'',why:problem?'The code shows here once the route is ready.':'Torque is writing the code…'}));}
    // The pop-up: the name, then what to do with it (send it, or only keep it).
    let saving=false;
    async function saveCurrent(){
      const route=o.route(),expected=sourceKey(route,nameOf(o,route));
      if(saving||picking||sending||route.problem||o.supported()||o.temporary)return;
      const current=()=>{const live=o.route();return !live.problem&&expected===sourceKey(live,nameOf(o,live));};
      saving=true;savedNote='Saving…';render();
      try{
        const out=expected===codeKey&&code?code:await o.code();
        if(!current()||o.supported())throw Error('The robot or route changed. Save again.');
        const path=await o.saveFile(out.name,out.source,out.files);
        if(current())savedNote=path?`Saved to ${path}`:'';
      }catch(e){if(current())savedNote=`It was not saved: ${e?.message||e}`;}
      finally{saving=false;render();}
    }
    function ask(sendAfter){const d=box.querySelector('dialog.at-name');if(!d)return;const target=o.connected(),route=o.route(),original=sourceKey(route,nameOf(o,route)),input=d.querySelector('input'),go=d.querySelector('[data-at-go]');input.value=nameOf(o,route);go.textContent=sendAfter?sendLabel():'Save the name';d.returnValue='';
      // A name something else on this robot has keeps the pop-up open, with the browser's own message at the box.
      const taken=()=>input.setCustomValidity?.(o.taken?.(cleanName(input.value)||defaultName(route))||'');input.oninput=()=>input.setCustomValidity?.('');input.oninput();go.onclick=taken;
      d.onclose=()=>{if(d.returnValue!=='go')return render();
        const live=o.route();if(original!==sourceKey(live,nameOf(o,live))||live.problem||sendAfter&&(o.supported()||o.sendBlock?.()||o.busy()||target!==o.connected())){
          said=o.busy()||'The route or robot changed. Review it and try again.';noteFor=o.connected();render();return;
        }
        const next=cleanName(input.value);o.name.set(next===defaultName(route)?'':next);said='';codeKey='';code=null;
        if(!sendAfter)return render();sending=true;render();
        const expected=sourceKey(o.route(),nameOf(o,o.route()));
        Promise.resolve().then(()=>o.code()).then(out=>{
          const now=o.route();
          if(expected!==sourceKey(now,nameOf(o,now))||now.problem||o.supported()||o.sendBlock?.()||o.busy()||target!==o.connected())throw Error('The route or robot changed. Review it and send again.');
          code=out;return Promise.resolve(o.send(out,target)).then(t=>{
            const current=o.route();
            if(expected!==sourceKey(current,nameOf(o,current))||target!==o.connected())return;
            o.sent.set(JSON.stringify({sig:sig(out.source),target,name:nameOf(o,current),at:new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}));said=t||'';noteFor=target;
          });})
          .catch(e=>{said=e?.written?.length?e.message:`It was not sent: ${e?.message||e}`;noteFor=target;}).finally(()=>{sending=false;render();});};
      if(typeof d.showModal==='function')d.showModal();else d.setAttribute('open','');input.focus();input.select?.();}
    box.addEventListener('change',e=>{const f=e.target.closest?.('[data-at-fieldcam]');if(f){o.fieldCamera?.set(!!f.checked);render();}});
    if(routePick)routePick.onchange=async()=>{if(routePick.value===o.activeRoute())return;picking=true;said='';savedNote='';render();
      try{await o.pickRoute(routePick.value);}catch(e){said=savedNote=`Could not open the route: ${e.message}`;noteFor=o.connected();}finally{picking=false;render();}};
    const click=e=>{const a=e.target.closest?.('[data-at]')?.dataset.at;if(!a)return;const note=t=>{savedNote=t;render();};
      if(a==='run')return void o.toRun?.();
      if(a==='plan')return void o.toPlan?.();if(a==='files')return void o.toFiles?.();
      if(a==='send')return o.connected()?ask(true):render();if(a==='rename')return ask(false);const route=o.route();if(!code||route.problem||o.supported()||sourceKey(route,nameOf(o,route))!==codeKey)return render();
      if(a==='save')return void saveCurrent();
      if(a==='copy')return void Promise.resolve(o.copy(code.source)).then(()=>note('Copied.'),()=>note('It could not be copied. Select the code on this page and copy it.'));};
    box.addEventListener('click',click);o.filesBox?.addEventListener?.('click',click);
    return {refresh:render,saveCurrent,name:()=>nameOf(o,o.route())};}
  return {create,cleanName,defaultName,facts};});
