'use strict';
// The robot bar over Setup, Calibrate, Simulate and Export: which robot, New robot, Open file, Save file. One bar, moved to the
// tab that is open (barTo in ui/simulation.js). It is drawn once: ui/simulation.js fills the list, the name and the saved line.
(root=>{
  const {h,show,Icon}=root.DeckKit;
  const Action=({id,icon,title,children})=>h('button',{id,type:'button',title},h(Icon,{name:icon}),children);
  const RobotBar=()=>[
    h('h1',{key:'title',id:'workspace-title',className:'sr-only'},'Simulate'),
    h('span',{key:'label',className:'sim-setup-label',id:'sim-setup-label'},'Robot'),
    h('div',{key:'picker',className:'sim-setup-picker'},
      h('button',{id:'sim-setup',type:'button',className:'sim-setup-current','aria-haspopup':'listbox','aria-expanded':'false','aria-controls':'sim-setup-list','aria-labelledby':'sim-setup-label sim-setup'},
        h('span',{className:'sim-setup-text'},h('strong'),h('small')),h(Icon,{name:'caret-down'})),
      h('div',{id:'sim-setup-list',className:'sim-setup-list',role:'listbox','aria-labelledby':'sim-setup-label',hidden:true})),
    h('div',{key:'actions',className:'sim-setup-actions',role:'group','aria-label':'Robot actions'},
      h(Action,{id:'sim-setup-new',icon:'plus',title:'Start a new robot. To clone, rename or delete a robot, right-click it in the robot list.'},'New robot'),
      h(Action,{id:'sim-open',icon:'folder-open',title:'Open a robot saved as a file, with its CAD, mechanisms, calibration and paths'},'Open file…'),
      h(Action,{id:'sim-save',icon:'floppy-disk',title:'Save this robot as one file, with its CAD, mechanisms, calibration and paths'},'Save file…')),
    h('span',{key:'saved',className:'hint',id:'sim-saved',role:'status'},'Saves automatically on this computer'),
    h('div',{key:'menu',id:'sim-setup-menu',className:'sim-setup-menu',role:'menu','aria-label':'Setup actions',hidden:true},
      [['open','Open'],['clone','Clone'],['rename','Rename'],['delete','Delete']].map(([act,name])=>
        h('button',{key:act,type:'button',role:'menuitem','data-setup-act':act,className:act==='delete'?'danger':undefined},name)))];
  // Render once before the workspace attaches handlers. Live status and focus stay on the same buttons.
  const pages={
    setup:[['connect','Connect'],['robot','Robot'],['mechanisms','Mechanisms'],['controller','Chassis'],['setup','Hubs'],['configure','Configure']],
    calibrate:[['imucal','Robot'],['fieldcam','Field']],
    simulation:[['field','Field'],['plan','Path planning'],['run','Run & review'],['video','Video editor']]
  };
  function steps(box,page){
    const buttons=pages[page].map(([key,label],i)=>{
      const props={type:'button',key};
      if(page==='setup'){
        props['data-flow']=key;
        if(i<4)props.id='sim-setup-step-'+key;
        props.hidden=key==='controller';
      }else if(page==='calibrate'){
        Object.assign(props,{role:'tab',id:'cal-tab-'+key,className:'flow-'+key+' flow-tool','data-flow':key,
          'data-cal-top':key,'aria-controls':'cal-panel-'+key});
      }else{
        Object.assign(props,{role:'tab',id:'sim-tab-'+key,'data-tab':key,'aria-controls':'sim-panel-'+key});
        if(key==='video')props.title='Edit the run into a video';
      }
      return h('button',props,h('span',{className:'flow-num','aria-hidden':'true'},i+1),label);
    });
    show(box,buttons);
  }
  function routes(box,items,active,full){
    const locked=items.find(item=>item.id===active)?.demo;
    const actions=[['new','+ New route',full],['clone','Clone',full],['rename','Rename',locked],['delete','Delete',items.length<2||locked]];
    show(box,[
      ...items.map(({id,name,facts,demo})=>h('button',{key:'route-'+id,type:'button',className:'sim-setup-option',
        'data-path-id':id,role:'option','aria-selected':id===active},h('strong',null,name||'Path'),
        h('span',{className:'hint sim-path-facts'},facts+(demo?' · the demo’s own route':'')))),
      h('div',{key:'actions',className:'sim-setup-list-actions'},actions.map(([key,label,disabled])=>
        h('button',{key,type:'button',className:'secondary','data-path-act':key,disabled},label)))
    ]);
  }
  root.DeckRobotBar={mount:box=>show(box,h(RobotBar)),steps,routes};
})(globalThis);
