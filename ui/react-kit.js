'use strict';
// How Torque's screens use React (ui/vendor/react.js): plain scripts and createElement, with no compile step.
//   h            createElement
//   show(box,el) draws el in box at once, so the code after it can look the elements up by id
//   Icon         one of ui/icons.js's glyphs
//   Html         a box whose inside is a string (a picture, a sentence with links). It is filled once per string, so code that
//                moves parts of a picture is left alone.
//   Select, Check, Num  fields whose value the screen's own script reads and keeps: the browser holds what is typed, and each
//                drawing puts the kept value back. A number box being typed in is left alone.
//   off(why)     the props of a button that can't be pressed, and why (ui/pointer.js says it)
(root=>{
  const kit=()=>root.DeckReact,roots=new WeakMap(),h=(...a)=>kit().createElement(...a);
  function show(box,el){let r=roots.get(box);if(!r)roots.set(box,r=kit().createRoot(box));kit().flushSync(()=>r.render(el));}
  const Icon=({name})=>h('svg',{className:'ui-icon',viewBox:'0 0 24 24','aria-hidden':'true'},h('use',{href:'#glyph-'+name}));
  const Html=({html,as='div',...rest})=>h(as,{...rest,dangerouslySetInnerHTML:kit().useMemo(()=>({__html:html}),[html])});
  function useKept(put){const ref=kit().useRef(null);kit().useLayoutEffect(()=>{put(ref.current);});return ref;}
  // options: [[value, label], ...]
  const Select=({value,options,...rest})=>h('select',{...rest,defaultValue:value,ref:useKept(el=>{el.value=value;})},options.map(([v,name])=>h('option',{key:v,value:v},name)));
  const Check=({checked,...rest})=>h('input',{type:'checkbox',...rest,defaultChecked:checked,ref:useKept(el=>{el.checked=checked;})});
  // ui/number-slider.js adds its bar inside .num-field, beside the box.
  const Num=({value,...rest})=>h('span',{className:'num-field'},h('input',{type:'number',...rest,defaultValue:value,
    ref:useKept(el=>{if(el!==document.activeElement){el.value=value;el.setCustomValidity('');}})}));
  const off=why=>why?{disabled:true,'data-disabled-reason':why}:{};
  root.DeckKit={h,show,Icon,Html,Select,Check,Num,off};
})(globalThis);
