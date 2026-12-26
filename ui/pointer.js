'use strict';
// A finger leaves :hover on whatever it last touched, so a tapped button would keep its hover look until the next tap
// somewhere else. While the last pointer was a finger the page is marked data-touch and the stylesheets' hover looks
// stand down (each :hover carries :not(:where([data-touch] *))); the next mouse or trackpad move brings them back. The
// Steam Deck's trackpads count as a mouse, so a media query on the primary pointer cannot tell the two apart.
(()=>{
  const root=document.documentElement;
  const touch=on=>{if(on)root.dataset.touch='';else if('touch' in root.dataset)delete root.dataset.touch;};
  addEventListener('pointerdown',e=>touch(e.pointerType==='touch'),{capture:true,passive:true});
  addEventListener('pointermove',e=>{if(e.pointerType!=='touch')touch(false);},{capture:true,passive:true});
})();

// Disabled native buttons do not fire click events. Pointer events still reach
// the document, including when a button is drawn again inside a modal dialog.
(()=>{
  const selector='button:disabled,button[aria-disabled="true"]';
  let target,tip,observer;
  function reason(b){
    const d=b.dataset;
    if(d.disabledReason)return d.disabledReason;
    if(b.hasAttribute('data-view-only'))return 'Connect the robot by USB-C or Wi-Fi to use this.';
    if(b.matches('[aria-busy=true]'))return 'Wait for this operation to finish.';
    if(d.assignSide)return 'Select a face on the CAD model first.';
    if(d.zoom)return d.zoom==='in'?'The field is at maximum zoom.':'The whole field already fits.';
    if(d.move)return +d.move<0?'This is the first path.':'This is the last path.';
    if(d.setupAct)return d.setupAct==='clone'?'Remove a robot first. You can keep 20 robots.':'Keep at least one robot. Built-in robots cannot be changed.';
    if(b.id==='sim-add-path'||d.duplicate!=null)return 'A route can have up to 32 paths.';
    if(['sim-pause','sim-play'].includes(b.id))return 'Start a run before playing or pausing it.';
    if(b.id==='sim-field-next')return document.querySelector('#sim-tab-plan')?.title||'Check the field dimensions first.';
    if(b.id==='rs-scan'||b.id==='rs-new')return 'Connect and read the Control Hub first.';
    if(b.matches('.sim-pin-pages button'))return b.textContent==='Previous'?'This is the first page.':'This is the last page.';
    if(b.textContent.trim()==='Live')return 'Drag the timeline back to review an earlier point first.';
    const described=(b.getAttribute('aria-describedby')||'').split(/\s+/).map(id=>id&&document.getElementById(id)?.textContent.trim()).filter(Boolean).join(' ');
    if(described)return described;
    if(b.title&&b.title!==b.textContent.trim())return b.title;
    const panel=b.closest('section, [role=tabpanel], dialog');
    const issue=panel?.querySelector('[role=alert]:not(:empty):not([hidden]),.notice.bad:not(:empty):not([hidden]),.notice.warn:not(:empty):not([hidden]),.cal-sense-note.bad,[role=status]:not(:empty)');
    if(issue?.innerText?.trim())return issue.innerText.trim();
    return 'Complete the current step to use this control.';
  }
  function hide(){
    observer?.disconnect();
    if(target&&tip){
      const rest=(target.getAttribute('aria-describedby')||'').split(/\s+/).filter(id=>id&&id!==tip.id);
      if(rest.length)target.setAttribute('aria-describedby',rest.join(' '));else target.removeAttribute('aria-describedby');
    }
    tip?.remove();target=null;
  }
  function show(e){
    const b=e.target.closest?.(selector);
    if(!b||b===target)return;
    hide();target=b;
    tip??=Object.assign(document.createElement('div'),{id:'disabled-reason',role:'tooltip',popover:'manual'});
    tip.textContent=reason(b);
    (b.closest('dialog[open]')||document.body).append(tip);
    b.setAttribute('aria-describedby',((b.getAttribute('aria-describedby')||'')+' '+tip.id).trim());
    tip.showPopover();
    const r=b.getBoundingClientRect(),w=tip.offsetWidth,h=tip.offsetHeight;
    tip.style.left=Math.max(6,Math.min(innerWidth-w-6,r.left+(r.width-w)/2))+'px';
    tip.style.top=Math.max(6,r.bottom+h+12<=innerHeight?r.bottom+6:r.top-h-6)+'px';
    observer??=new MutationObserver(()=>{if(target&&(!target.isConnected||!target.matches(selector)||!target.getClientRects().length))hide();});
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','aria-disabled','hidden','open']});
  }
  addEventListener('pointerover',e=>{if(e.pointerType!=='touch')show(e);},true);
  addEventListener('pointerdown',e=>{if(e.pointerType==='touch'){hide();show(e);}},true);
  addEventListener('pointerout',e=>{if(e.pointerType!=='touch'&&target&&!target.contains(e.relatedTarget))hide();},true);
  addEventListener('focusin',show,true);
  addEventListener('focusout',hide,true);
  addEventListener('keydown',e=>{if(e.key==='Escape')hide();},true);
  for(const event of ['blur','scroll','resize'])addEventListener(event,hide,{capture:true,passive:true});

  // Pressing something blocked flashes the button that unblocks it. It only points: it never presses anything.
  const shown=el=>!!el&&el.getClientRects().length>0&&!el.closest('[inert]'),usable=el=>shown(el)&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';
  const all=(sel,ok=usable)=>[...document.querySelectorAll(sel)].filter(ok);
  const words=el=>(el.getAttribute('aria-label')||el.textContent).replace(/\s+/g,' ').trim();
  // Places held still as a whole (inert), or a demo's field: what lets you change them, the nearest first.
  const PLACES=[
    ['#sim-stage,#sim-panel-plan,#sim-panel-run,[data-field-page],.sim-toolbar',()=>document.querySelector('[data-demo] #sim-demo-note'),['#sim-demo-new-route','#sim-tab-plan[aria-selected=false]','#sim-active-path button']],
    ['[data-setup-page]',()=>true,['[data-preset-customize]']],
    ['.axon-tab,.swyft-tab',()=>true,['.axon-top .primary','.swyft-tab .primary','.axon-tab .primary']],
    ['#drive-view,#connect-view',()=>true,['#drive-held button']],
  ];
  const first=list=>{for(const sel of list){const found=all(sel);if(found.length)return found.slice(0,1);}return [];};
  function heldPlace(e){
    const at=e.target,x=e.clientX,y=e.clientY;
    const held=[...document.querySelectorAll('[inert],.sim-demo-locked')].find(el=>at.contains(el)&&[...el.getClientRects()].some(r=>x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom));
    // The demo's field takes a press but changes nothing; Run & review's field is for watching.
    const field=!held&&!at.closest('button,a,input,select,summary,label')&&document.querySelector('#simulation-view[data-tab=plan][data-demo]')&&at.closest('#sim-stage');
    return held||field||null;
  }
  function unlocks(b,why){
    if(['sim-pause','sim-play'].includes(b.id))return first(['#sim-run']);
    if(/^(This is the (first|last)|Wait|The (whole )?field)/.test(why))return [];
    // Reasons name the button to press, exactly as it reads on screen.
    const named=all('button,summary,[role=tab]').filter(el=>el!==b&&words(el).length>3&&why.includes(words(el))).sort((a,c)=>words(c).length-words(a).length);
    if(named.length)return named.slice(0,1);
    if(/\bred\b|valid|\bvalue\b/i.test(why)){const wrong=all('[aria-invalid=true],input.bad,.bad input');if(wrong.length)return wrong.slice(0,1);}
    if(/connect|control hub|robot by usb/i.test(why)){const links=all('main button,dialog[open] button').filter(el=>/^(Re)?connect( |$)/i.test(words(el)));return links.length?links.slice(0,2):first(['.network-chip']);}
    if(/route/i.test(why)&&/fix/i.test(why))return first(['#sim-tab-plan']);
    // "in Setup → Robot": the step if it is on screen, or its tab.
    const place=/(Setup|Calibrate|Simulate|Export|Drive)(?: → ([A-Z][a-z]+))?/.exec(why);
    if(place)return (place[2]&&all('.flow-group button').filter(el=>words(el).replace(/^\d+ ?/,'')===place[2]).slice(0,1)||[]).concat(all('header .tab').filter(el=>words(el)===place[1])).slice(0,1);
    return [];
  }
  const flashing=new WeakMap();
  function flash(el){
    flashing.get(el)?.cancel();el.scrollIntoView({block:'nearest',inline:'nearest'});
    const on={outline:'3px solid var(--accent)',outlineOffset:'3px',boxShadow:'0 0 0 8px color-mix(in srgb, var(--accent) 35%, transparent)'},off={outline:'3px solid transparent',outlineOffset:'3px',boxShadow:'0 0 0 0 transparent'};
    // Reduce motion: the ring shows, still, for as long as the flashes would take.
    const still=document.documentElement.hasAttribute('data-reduce-motion');
    flashing.set(el,el.animate(still?[on,on]:[off,on,off],still?{duration:1500}:{duration:500,iterations:3,easing:'ease-in-out'}));
    el.dataset.flashed=String(+(el.dataset.flashed||0)+1);
  }
  addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button>0||!e.target.closest)return;
    const b=e.target.closest(selector)||e.target.closest('input:disabled,select:disabled,textarea:disabled')||e.target.closest('label')?.querySelector(':disabled');
    if(b){for(const el of unlocks(b,reason(b)))flash(el);return;}
    const place=heldPlace(e);if(!place)return;
    const rule=PLACES.find(([where,when])=>place.closest(where)&&when());
    if(rule)for(const el of first(rule[2]))flash(el);
  },true);
})();
