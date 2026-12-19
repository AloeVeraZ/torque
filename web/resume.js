// Navigation only. Never persist form fields, robot identities, commands or
// a running simulation here. Each folder has a separate place on this device.
const labels={settings:'Settings',setup:'Setup',calibrate:'Calibrate',simulation:'Simulate',export:'Export'};
export function createResume(id){
  const key='torque-web:resume:'+(id||'browser'),owner=crypto.randomUUID();
  let current='drive',button,view,timer,ready=false;
  function previous(){
    try{return JSON.parse(localStorage.getItem(key))||{};}catch{return {};}
  }
  const last=window.TorqueTemporary?{}:previous();
  let place=Object.hasOwn(labels,last.page)?last.page:null;
  const details={};
  for(const name of ['settingsSection','flowStep','tab','planningStep','calTop','calTab','robotSection','exportTab','exportSub']){
    if(typeof last[name]==='string'&&/^[a-z-]{1,32}$/.test(last[name]))details[name]=last[name];
  }
  function remember(open=true){
    if(!ready||window.TorqueTemporary)return;
    if(current!=='drive')Object.assign(details,view?.capture(current));
    try{
      localStorage.setItem(key,JSON.stringify({...details,page:place,owner,open:open&&current!=='drive'}));
    }catch{ /* A full browser profile should never prevent edits in the folder. */ }
  }
  function navigate(page){
    current=Object.hasOwn(labels,page)?page:'drive';
    if(current!=='drive')place=current;
    if(button){
      button.hidden=!place;
      if(place)button.textContent='Continue in '+labels[place];
    }
    remember();
  }
  function mount(go){
    button=document.createElement('button');
    button.id='web-continue-work';button.className='secondary';button.type='button';
    document.querySelector('#drive-practice').before(button);
    function reopen(automatic=false){
      const saved={...details},page=place;
      if(!page)return;
      // Mark an interrupted launch as handled first. If restoring a view fails,
      // the next launch has a way back to Drive.
      ready=false;
      try{
        go(page);
        view?.restore(page,saved);
      }catch{go('drive');}
      finally{ready=true;remember(!automatic);}
    }
    button.onclick=()=>reopen();
    navigate('drive');
    ready=true;
    // A second live tab isn't a crash. The browser releases this lock on
    // renderer death, including when pagehide never runs.
    let release;
    const lease=id=>'torque-navigation-'+id;
    function markOpen(){
      void navigator.locks?.request(lease(owner),()=>new Promise(resolve=>{release=resolve;})).catch(()=>{});
    }
    markOpen();
    if(place&&last.open===true&&typeof last.owner==='string'&&navigator.locks){
      void navigator.locks.request(lease(last.owner),{ifAvailable:true},lock=>{
        if(lock&&current==='drive'&&previous().owner===last.owner){
          remember(false);
          reopen(true);
        }
      }).catch(()=>{});
    }
    const capture=()=>{
      clearTimeout(timer);
      timer=setTimeout(()=>{if(current!=='drive')remember();},0);
    };
    for(const type of ['click','change','keyup'])document.addEventListener(type,capture,true);
    addEventListener('pagehide',()=>{
      clearTimeout(timer);
      release?.();
      if(previous().owner===owner)remember(false);
    });
    addEventListener('pageshow',e=>{if(e.persisted){markOpen();remember();}});
  }
  // The place, for the folder or library Torque reopens in (web/startup.js): a fresh owner no tab holds, so the reload
  // lands where the student was. A temporary session never saved one, so it is read from the view here.
  function carry(id){
    if(current!=='drive')Object.assign(details,view?.capture(current));
    localStorage.setItem('torque-web:resume:'+(id||'browser'),JSON.stringify({...details,page:place,owner:crypto.randomUUID(),open:current!=='drive'}));
  }
  return {read:()=>({...details}),write:part=>{Object.assign(details,part);remember();},carry,
    attach:controller=>{view=controller;},navigate,mount};
}
