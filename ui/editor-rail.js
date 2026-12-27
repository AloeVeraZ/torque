'use strict';
// Use the existing step buttons so their labels, readiness and actions stay in sync.
(()=>{
  const rails=document.querySelectorAll('#setup-steps,.cal-flow .flow-group,.sim-tabs,.export-flow .flow-group');
  const wide=matchMedia('(min-width: 861px) and (min-height: 440px) and (hover: hover)');
  const tooltip=document.createElement('div');
  tooltip.className='rail-tip';
  tooltip.setAttribute('aria-hidden','true');
  const credit=document.createElement('a');
  credit.className='rail-credit';
  credit.href='https://icons8.com/icons';
  credit.target='_blank';credit.rel='noopener noreferrer';credit.textContent='Icons8';
  document.body.append(tooltip,credit);
  let current;
  function hide(){
    current=null;tooltip.hidden=true;
  }
  function sync(){
    hide();
    for(const rail of rails){
      rail.classList.add('editor-rail');
      if(rail.querySelector('[role=tab]')){
        rail.setAttribute('role','tablist');
        rail.setAttribute('aria-orientation',wide.matches?'vertical':'horizontal');
      }
    }
  }
  sync();wide.addEventListener('change',sync);
  function show(b){
    if(!wide.matches||!b||current===b||!credit.offsetWidth)return;
    hide();current=b;
    tooltip.textContent=b.id==='web-save-folder-tab'?'Save to a folder':
      [...b.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>n.textContent).join('').trim();
    const box=b.getBoundingClientRect();
    tooltip.style.left=box.right+12+'px';
    tooltip.style.top=box.top+box.height/2+'px';
    tooltip.hidden=false;
  }
  const target=e=>e.target.closest?.('.editor-rail > button,#web-save-folder-tab');
  document.addEventListener('pointerover',e=>{if(e.pointerType!=='touch')show(target(e));});
  document.addEventListener('pointerout',e=>{if(current&&!current.contains(e.relatedTarget))hide();});
  document.addEventListener('focusin',e=>{if(e.target.matches(':focus-visible'))show(target(e));});
  document.addEventListener('focusout',hide);
  document.addEventListener('pointerdown',hide,true);
  document.addEventListener('click',hide,true);
  window.addEventListener('blur',hide);
  window.addEventListener('resize',hide);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape')hide();
    if(!wide.matches||!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
    const b=target(e);if(!b?.parentElement.matches('.editor-rail'))return;
    const items=[...b.parentElement.querySelectorAll('button:enabled:not([hidden])')];
    const i=items.indexOf(b);
    const next=items[e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length];
    if(next){e.preventDefault();next.click();next.focus();}
  });
})();
