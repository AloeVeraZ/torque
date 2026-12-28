'use strict';
// Export's page: 1 Autonomous, 2 TeleOp, and in each one "send it" or "save it to a file". It is drawn once. ui/simulation.js
// opens its steps and panes and runs the file formats; ui/sim-auto-tab.js and ui/sim-teleop-tab.js draw inside the empty boxes.
(root=>{
  const {h,show}=root.DeckKit;
  const Step=({id,n,children})=>h('button',{type:'button',id:'export-tab-'+id,'data-flow':'export-'+id,role:'tab','data-export-tab':id,'aria-controls':'export-panel-'+id},
    h('span',{className:'flow-num','aria-hidden':'true'},n),children);
  // Send it or save it: the pair of buttons over the page.
  const Subs=({tab,label,subs})=>h('div',{className:'segmented export-subtabs',role:'tablist','aria-label':label},subs.map(([k,name],i)=>
    h('button',{key:k,type:'button',role:'tab',id:`export-${tab}-tab-${k}`,'aria-controls':`export-${tab}-pane-${k}`,'data-export-sub':`${tab}:${k}`,'aria-selected':String(i===0),tabIndex:i?-1:0},name)));
  const Pane=({tab,k,hidden,children})=>h('div',{id:`export-${tab}-pane-${k}`,className:'export-pane',role:'tabpanel','aria-labelledby':`export-${tab}-tab-${k}`,'data-export-pane':`${tab}:${k}`,hidden},children);
  const FORMATS=[['onbot','OnBot Java','.java · the autonomous and its check TeleOp'],['motionmodule','Other','autonomous.py'],['timed','Timed commands','.json · powers, seconds and pauses'],
    ['teamcode','TeamCode folder','Android Studio files'],['pedro','Pedro Pathing 3','For a Pedro Quickstart'],['java','Route Java','The route as one class'],['pp','Path file','.pp · Pedro visualizer'],
    ['config','Robot configuration','.xml · every device on its port','The robot’s configuration from Setup, with every device on its port']];
  const Formats=()=>h('details',{id:'sim-export-formats',className:'sim-fold'},h('summary',null,'More formats and file options'),h('div',{id:'export-auto-files'}),h('p',{id:'sim-execution-note',className:'hint'}),
    h('div',{className:'sim-format-grid sim-export-buttons'},FORMATS.map(([id,name,what,title])=>h('button',{key:id,id:'sim-export-'+id,className:'sim-format',type:'button',title},h('strong',null,name),h('small',null,what)))),
    h('div',{id:'sim-export-options',className:'sim-file-options'},
      h('label',{className:'check'},h('input',{id:'sim-export-keep',type:'checkbox'}),' Keep the saved file updated as the route changes'),
      h('div',{className:'start-xy'},[['package','Java package'],['class','Class name']].map(([id,name])=>
        h('div',{key:id},h('label',{htmlFor:'sim-export-'+id},name),h('input',{id:'sim-export-'+id,type:'text',spellCheck:false}))))));
  const Checklist=()=>h('details',{id:'sim-export-ready',className:'sim-fold'},h('summary',null,'On-robot checklist'),h('div',{id:'export-auto-guidance'}),
    h('p',{id:'sim-export-names-note',className:'hint'}),h('ul',{id:'sim-export-checklist',className:'sim-checklist'}));
  const ExportPage=()=>[
    h('nav',{key:'steps',className:'flow-steps export-flow','aria-label':'Export steps'},h('div',{className:'flow-group'},
      h(Step,{id:'auto',n:1},'Autonomous'),h(Step,{id:'teleop',n:2},'TeleOp'))),
    h('div',{key:'auto-bar',className:'export-bar','data-export-panel':'auto'},
      h(Subs,{tab:'auto',label:'Autonomous',subs:[['send','Send to robot'],['files','Save to a file']]}),
      h('div',{className:'cal-field at-pick',hidden:true},h('label',{htmlFor:'at-route-pick'},'Route'),h('select',{id:'at-route-pick'}))),
    h('div',{key:'teleop-bar',className:'export-bar','data-export-panel':'teleop',hidden:true},
      h(Subs,{tab:'teleop',label:'TeleOp',subs:[['controls','Controls and sending'],['files','Save to a file']]})),
    h('div',{key:'link',id:'export-link',className:'notice export-link',role:'status'},h('p')),
    h('div',{key:'auto',id:'export-panel-auto',className:'export-split',role:'tabpanel','aria-labelledby':'export-tab-auto','data-export-panel':'auto'},
      h('div',{className:'export-choices'},
        h(Pane,{tab:'auto',k:'send'},h('div',{id:'export-auto',className:'rt at'})),
        h(Pane,{tab:'auto',k:'files',hidden:true},h('section',{className:'cal-card export-card',id:'sim-export-files','aria-label':'Save the autonomous to a file'},
          h('div',{id:'export-auto-receipt'}),h(Formats),h(Checklist),h('p',{id:'sim-export-status',className:'hint',role:'status'})))),
      h('section',{id:'export-auto-code',className:'export-code','aria-label':'The autonomous code'})),
    h('div',{key:'teleop',id:'export-panel-teleop',role:'tabpanel','aria-labelledby':'export-tab-teleop','data-export-panel':'teleop',hidden:true},
      h(Pane,{tab:'teleop',k:'controls'},h('div',{id:'export-teleop',className:'rt'})),
      h(Pane,{tab:'teleop',k:'files',hidden:true},h('div',{className:'export-split'},
        h('section',{className:'cal-card export-card export-choices',id:'export-teleop-files','aria-label':'Save the TeleOp to a file'}),
        h('section',{id:'export-teleop-code',className:'export-code','aria-label':'The TeleOp code'}))))];
  // The code beside the choices: what the green button sends or saves, always in view. why: said when there is none yet.
  const Code=({name,source,why,...rest})=>[h('div',{key:'head',className:'export-code-head'},h('h2',null,'The code'),source?h('span',{className:'hint'},name):null),
    source?h('pre',{key:'code',tabIndex:0,...rest},source):h('p',{key:'why',className:'hint'},why)];
  root.DeckExportView={Code,mount(view){const page=document.createElement('div');page.className='cal-page';view.append(page);show(page,h(ExportPage));}};
})(globalThis);
