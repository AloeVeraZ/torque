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
  //       issues(code) -> advisory findings for the selected route, importFile(text),
  //       toRun() (opens Simulate → Run & review), saveFile(name, text) -> Promise<path|null>, copy(text),
  //       taken(name) -> '' or what else on this robot has that name, checkConnection() -> fresh controller read}
  const sig=t=>{let h=5381;for(let i=0;i<t.length;i++)h=(h*33^t.charCodeAt(i))>>>0;return h.toString(36)+':'+t.length;};
  // A name the Driver Station can show: one line, no quotes or backslashes, 60 characters at most.
  const cleanName=t=>String(t??'').replace(/[\r\n\t"\\]+/g,' ').replace(/\s+/g,' ').trim().slice(0,60);
  const defaultName=route=>cleanName(`${route?.name||'Planned route'} (Torque)`);
  const nameOf=(o,route)=>cleanName(o.name.get())||defaultName(route);
  // What the route is, in a line.
  function facts(r){const n=(k,one,many)=>`${k} ${k===1?one:many}`,out=[n(r.paths,'path','paths')];if(r.actions)out.push(n(r.actions,'action','actions'));if(Number.isFinite(r.seconds))out.push(`about ${r.seconds.toFixed(1)} s`);return out.join(' · ');}
  // Compare the generated program's dependencies with real robot evidence only.
  // A configuration can show a missing entry, never physical absence.
  function exportIssues({hardware={},rows={},devices,evidence={},names='',defaults='',code={},report,warning,unverified=false,actions=0}){
    const issues=[],add=(title,text,fix)=>issues.push({title,text,fix});
    if(warning)add('Path clearance',warning,'run');
    const loc=hardware.localization||code.feedback;
    const sensor={fused:'Pinpoint',optical:'OTOS',odometry:'Tracking wheels and IMU',odometry3:'Tracking wheels and IMU'}[loc];
    const line=rows['test:odometry-line']?.run?.tests?.find(t=>t.id==='odometry-line')?.readings;
    const external=hardware.pinpointImu?'Pinpoint':sensor;
    const required=hardware.pinpoint?[[hardware.pinpoint,'pinpoint']]:hardware.otos?[[hardware.otos,'otos']]:
      (hardware.pods||[]).map(p=>[p.name,'motor']);
    const missing=devices?required.filter(([name,kind])=>!devices.some(d=>d.name===name&&d.kind===kind)):[];
    if(missing.length||external==='Pinpoint'&&!devices&&evidence.noPinpoint){
      const list=missing.map(([n])=>n).join(', ')||'Pinpoint';
      const observed=line?.localizer&&sensor&&line.localizer!==sensor?` Calibrate used ${line.localizer}.`:'';
      add('Odometry configuration mismatch',`Setup expects ${external}.${observed} The Hub configuration does not list ${list} with the expected type. Check the name and port in Setup → Configure. If it is not installed, remove it in Setup and select drive encoders and IMU.`,'setup');
    }else if(external==='Pinpoint'&&evidence.fused===false&&!evidence.noPinpoint){
      add('Pinpoint did not respond','Check its cable, I²C bus and name in Setup → Configure. Run the sensor check again or remove Pinpoint if it is not installed.','setup');
    }else if(sensor&&line?.localizer&&line.localizer!==sensor){
      add('Odometry source changed',`Setup uses ${sensor}. Calibrate used ${line.localizer}. Verify the hardware in Setup, then repeat the odometry check. If the sensor is absent, remove it from Setup.`,'setup');
    }else if(sensor&&line?.localizer!==sensor&&rows.odometry?.state!=='done'){
      add('Odometry not verified',`Setup uses ${sensor}. Calibrate has no matching odometry result. Check the installed sensor and run the odometry test.`,'calibrate');
    }
    if(unverified)add('Hardware not verified','The Hub answered, but Torque could not confirm its active configuration. Check the selected configuration in Setup.','setup');
    if(actions&&!code.armActions?.length&&!code.pendingActions?.length&&!code.omittedActions)
      add('Route actions',`Check the timing and hardware for ${actions===1?'the route action':`all ${actions} route actions`} in Run & review.`,'run');
    if(names)add('Check device names',names+' Match the names and device types in Setup → Configure.','setup');
    if(loc==='encoders'&&evidence.encoders===false)add('Drive encoder did not count','Check the encoder cables and motor ports, then repeat Motor and encoder response.','calibrate');
    const failed=Object.entries(rows).filter(([id,r])=>id!=='results'&&['failed','incomplete','stopped','blocked'].includes(r?.state));
    if(failed.length){
      const labels={checks:'IMU at rest',wheels:'Motor and encoder response',corners:'Wheel mapping',hub:'IMU orientation',moves:'Drive directions',xy:'Drive speed',turn:'Turn tuning',devices:'Sensor readings',odometry:'Odometry'};
      const titles=failed.map(([id])=>labels[id]||id.replace(/^test:/,'').replaceAll('-',' '));
      add('Unfinished calibration',titles.join(', ')+'. '+(failed[0][1].issue||'Review these checks in Calibrate and rerun them after correcting the setup.'),'calibrate');
    }
    if(line?.fallback&&line.localizer===(sensor||'Drive encoders and IMU')&&loc!=='gyro'&&line.control?.power>0)
      add('Straight-line fallback',`Calibrate kept the successful ${Math.round(line.control.power*100)}% reading. Check wheel slip and repeat the straight-line test if needed.`,'calibrate');
    if(defaults)add('Default turn settings',defaults,'calibrate');
    if(code.omittedActions)add('Actions left out',code.omittedActions,'setup');
    if(code.pendingActions?.length)add('Actions need code',`Add ${code.pendingActions.join(', ')} in RobotActions or these actions will be skipped.`);
    if(code.armActions?.length)add('Before INIT',`Home ${code.armActions.join(', ')} and check clearance. During INIT, press and release both bumpers on gamepad 1. Wait for confirmation before START.`);
    if(['bad','warn'].includes(report?.level))add('Run & review',report.title,'run');
    return issues;
  }
  function create(o){const {box,routePick}=o;const {h,show,off}=globalThis.DeckKit,{Code}=globalThis.DeckExportView;let sending=false,picking=false,said='',noteFor=null,savedNote='',routesDrawn='',code=null,codeKey='',codeErr='';
    const sendLabel=()=>o.motionModule?.()?'Send to Other':'Send to robot';
    const station=()=>o.motionModule?.()?'the controller’s Driver Station':'the Driver Station';
    // The code as it would be sent, made again whenever the route or its name changes.
    const sourceKey=(route,name)=>JSON.stringify([route.name,route.paths,route.actions,route.stamp,name,!!o.motionModule?.(),o.calibrationKey?.()]);
    function make(route,name){const key=sourceKey(route,name);
      if(key===codeKey)return;if(codeKey){said='';savedNote='';}codeKey=key;code=null;codeErr='';
      building=Promise.resolve().then(()=>o.code()).then(out=>{if(codeKey===key)code=out;},e=>{if(codeKey===key)codeErr=String(e?.message||e);}).finally(()=>{if(codeKey===key)render();});}
    let checking=false,reviewing=false,building;
    async function beginSend(){
      const route=o.route(),key=sourceKey(route,nameOf(o,route)),target=o.connected();
      if(target&&!code&&!checking&&!sending&&!picking){render();await building;}
      if(!target||(o.visible&&!o.visible())||checking||reviewing||picking||sending||!code||target!==o.connected()||key!==codeKey||route.problem||o.supported()||o.sendBlock?.()||o.busy())return render();
      checking=true;said='';noteFor=target;render();
      const current=()=>{
        const live=o.route();
        return target===o.connected()&&key===codeKey&&key===sourceKey(live,nameOf(o,live))&&
          !live.problem&&!o.supported()&&!o.sendBlock?.()&&!o.busy()&&(!o.visible||o.visible());
      };
      const changed=()=>{noteFor=o.connected();said='The robot or route changed. Review it and try again.';render();};
      return Promise.resolve().then(()=>o.checkConnection()).then(read=>{
        checking=false;render();
        if(!current())return changed();
        const issues=o.issues(code,read);
        if(!issues.length)return ask(true);
        review(issues,route,()=>{
          if(!current()||JSON.stringify(issues)!==JSON.stringify(o.issues(code,read)))return changed();
          ask(true);
        },current);
      }).catch(e=>{
        checking=false;noteFor=target;said=`It was not sent: ${e?.message||e}`;render();
      });
    }
    function review(issues,route,proceed,current){
      const dialog=document.createElement('dialog');
      dialog.className='at-review';dialog.setAttribute('aria-labelledby','at-review-title');

      const button=(value,text,primary=false)=>h('button',{type:'submit',value,className:primary?'primary':'secondary'},text);
      show(dialog,h('form',{method:'dialog'},h('h2',{id:'at-review-title'},'Review before sending'),
        h('p',{className:'hint'},route.name),
        h('ul',null,issues.map(({title,text,fix},i)=>h('li',{key:i},h('strong',null,title),h('p',{'data-at-names':title==='Check device names'?'':undefined},text)))),
        h('div',{className:'button-row'},o.importFile&&!o.motionModule?.()&&h('button',{type:'button',className:'secondary','data-open-cal':''},'Open file…'),
          issues.some(x=>x.fix==='run')&&button('run','Open Run & review')),
        h('input',{type:'file',hidden:true,accept:'.torquecal','data-cal-file':''}),
        h('p',{role:'alert','data-file-error':''}),
        h('div',{className:'button-row'},button('cancel','Cancel'),button('continue','Continue to send',true))));
      document.body.append(dialog);reviewing=true;
      const picker=dialog.querySelector('[data-cal-file]'),open=dialog.querySelector('[data-open-cal]');
      if(open)open.onclick=()=>picker.click();
      picker.onchange=async()=>{
        const file=picker.files[0];picker.value='';
        if(!file)return;
        const buttons=dialog.querySelectorAll('button');
        buttons.forEach(b=>b.disabled=true);
        try{
          if(!/\.torquecal$/i.test(file.name)||file.size>2000000)throw Error('Choose a .torquecal file under 2 MB.');
          const text=await file.text();
          if(!dialog.open)return;
          if(!current())throw Error('The robot or route changed. Cancel and try again.');
          o.importFile(text);
          dialog.close('reload');
        }catch(e){
          dialog.querySelector('[data-file-error]').textContent=e instanceof SyntaxError?'This calibration file is damaged.':e.message;
          buttons.forEach(b=>b.disabled=false);
        }
      };
      dialog.onclose=()=>{
        const choice=dialog.returnValue;reviewing=false;show(dialog,null);dialog.remove();
        if(choice==='reload'){render();return beginSend();}
        if(choice==='run')return o.toRun();
        if(choice!=='continue')return;
        proceed();
      };
      dialog.showModal();
    }
    function render(){// What a send said is about the robot it was for.
      if(o.connected()&&o.connected()!==noteFor)said='';const route=o.route(),why=o.supported(),name=nameOf(o,route),ok=!why&&!route.problem;if(ok)make(route,name);
      const sim=!o.connected(),run=route.report?`Run & review: ${route.report.title}`:'Not run in Run & review yet.';
      if(routePick){const routes=o.routes(),key=JSON.stringify(routes.map(r=>[r.id,r.name]));
        if(key!==routesDrawn){routesDrawn=key;show(routePick,routes.map(r=>h('option',{key:r.id,value:r.id},r.name||'Route')));}if(!picking)routePick.value=o.activeRoute();routePick.disabled=picking||sending;routePick.parentElement.hidden=!routes.length;}
      const problem=route.problem||why||codeErr,planButton=route.problem&&o.toPlan?h('button',{type:'button',className:'secondary','data-at':'plan'},'Open Path planning'):null;
      const unavailable=problem||(sending?'Wait for the current upload to finish.':picking?'Wait for the selected route to load.':!code?'Wait for Torque to generate the autonomous.':'');
      // Renaming needs only the route: a robot Torque writes no autonomous for yet (supported()) can still be named.
      const renameWhy=route.problem||(sending?'Wait for the current upload to finish.':picking?'Wait for the selected route to load.':'');
      // block: why only Send waits; the code is still written, saved and copied.
      const block=o.sendBlock?.()||'',sendReason=checking?'Checking the connection…':unavailable||block||(sim?(o.motionModule?.()?'Connect the controller first.':'Connect the Control Hub by USB or Wi-Fi first.'):o.busy());
      if(o.sendButton&&!o.web){
        o.sendButton.textContent=checking?'Checking…':sending?'Sending…':sendLabel();
        o.sendButton.title=sendReason||'';
        o.sendButton.setAttribute('data-send-disabled',String(!!sendReason));
        o.sendButton.setAttribute('aria-busy',String(checking||sending));
      }
      // Why Send to robot is off, in the full-size block above it: not a problem already said in red. With no robot,
      // Export's own block says that, and what else is missing (block) is a line in the card: one block at a time.
      const sendWhy=o.web||sending?'':unavailable?(unavailable===problem?'':unavailable):sim?'':block||o.busy();
      const Note=(text,bad)=>h('p',{className:'cal-sense-note'+(bad?' bad':'')},text);
      // Why Send is off is the full-size block above the card, never inside it (one level of boxes).
      const Send=()=>[sendWhy?h('div',{key:'why',className:'notice warn cal-wait'},h('p',null,sendWhy)):null,
        h('section',{key:'card',className:'cal-card rt-card at-card'},
          h('div',{className:'at-route'},h('div',{className:'at-facts'},
            h('div',{className:'at-named'},h('b',null,o.name.get()||route.name||'Route'),
              h('button',{type:'button',className:'text-button','data-at':'rename',...off(renameWhy)},'Rename…')),
            h('span',null,route.paths?facts(route):'No paths yet'),
            route.paths?h('span',{className:'at-run'+(route.report?.level?' '+route.report.level:'')},run):null),
            h('div',{className:'button-row'},planButton||h('button',{type:'button',className:'secondary','data-at':'run'},'Open Run & review'))),
          problem?Note(problem,true):sim&&block&&!o.web?Note(block):null,
          sending||said?h('p',{className:'hint',role:'status','data-at-status':''},sending?'Sending it to the robot and building it there…':said):null),
        h('dialog',{key:'name',className:'at-name','aria-labelledby':'at-name-title'},h('form',{method:'dialog'},h('h2',{id:'at-name-title'},'Name the autonomous'),
          h('p',{className:'hint'},`This is the name ${station()} shows in its Autonomous list.`),
          h('div',{className:'cal-field'},h('label',{htmlFor:'at-name-input'},'Name'),h('input',{id:'at-name-input',type:'text',maxLength:60,autoComplete:'off',spellCheck:false})),
          h('div',{className:'button-row'},h('button',{type:'submit',value:'go',className:'primary','data-at-go':''},sendLabel()),h('button',{type:'submit',value:'no',formNoValidate:true,className:'secondary'},'Cancel'))))];
      // An open pop-up is left alone.
      if(!box.querySelector?.('dialog[open]'))show(box,Send());
      // Save to a file: this autonomous as the code Send to robot puts on the robot, or why there is none yet (the formats under
      // it can also include companion files).
      const receipt=savedNote;
      if(o.fileStatus)show(o.fileStatus,receipt||problem?h('p',{className:'hint',role:'status','data-at-saved':''},problem||receipt):null);
      if(o.filesBox)show(o.filesBox,[problem&&!o.fileStatus?h('p',{key:'problem',className:'cal-sense-note bad'},problem):null,
        h('div',{key:'save',className:'button-row'},planButton,h('button',{type:'button',className:'primary','data-at':'save',...off(saving?'Saving…':unavailable)},o.folder?'Save a copy':'Save source file…'),
          h('button',{type:'button',className:'secondary','data-at':'copy',...off(unavailable)},'Copy code'),!o.fileStatus&&h('span',{className:'hint',role:'status','data-at-saved':''},receipt))]);
      if(o.codeBox)show(o.codeBox,h(Code,{name:code&&ok?code.name:'',source:code&&ok?code.source:'','data-at-code':'',why:problem?'The code shows here once the route is ready.':'Torque is writing the code…'}));}
    // The pop-up: the name, then what to do with it (send it, or only keep it).
    let saving=false;
    async function saveCurrent(){
      const route=o.route(),expected=sourceKey(route,nameOf(o,route));
      if(saving||picking||sending||route.problem||o.supported())return;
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
            o.sent.set(JSON.stringify({sig:sig(out.source),target,name:nameOf(o,current),at:new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}));const receipt=said=t||'Sent to robot.';noteFor=target;setTimeout(()=>{if(said===receipt&&noteFor===target){said='';render();}},6000);
          });})
          .catch(e=>{said=e?.written?.length?e.message:`It was not sent: ${e?.message||e}`;noteFor=target;}).finally(()=>{sending=false;render();});};
      if(typeof d.showModal==='function')d.showModal();else d.setAttribute('open','');input.focus();input.select?.();}
    if(routePick)routePick.onchange=async()=>{if(routePick.value===o.activeRoute())return;picking=true;said='';savedNote='';render();
      try{await o.pickRoute(routePick.value);}catch(e){said=savedNote=`Could not open the route: ${e.message}`;noteFor=o.connected();}finally{picking=false;render();}};
    const click=e=>{const a=e.target.closest?.('[data-at]')?.dataset.at;if(!a)return;const note=t=>{savedNote=t;render();};
      if(a==='run')return void o.toRun?.();
      if(a==='plan')return void o.toPlan?.();if(a==='files')return void o.toFiles?.();
      if(a==='send')return beginSend();if(a==='rename')return ask(false);const route=o.route();if(!code||route.problem||o.supported()||sourceKey(route,nameOf(o,route))!==codeKey)return render();
      if(a==='save')return void saveCurrent();
      if(a==='copy'){
        const source=code.source;
        return Promise.resolve(o.copy(source)).then(()=>note('Copied.'),()=>note('It could not be copied. Select the code on this page and copy it.'));
      }};
    box.addEventListener('click',click);o.filesBox?.addEventListener?.('click',click);
    return {refresh:render,send:beginSend,saveCurrent,name:()=>nameOf(o,o.route())};}
  return {create,exportIssues,cleanName,defaultName,facts};});
