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
  root.DeckRobotBar={mount:box=>show(box,h(RobotBar))};
})(globalThis);
