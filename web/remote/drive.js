'use strict';
(() => {
  const el=name=>document.getElementById('drive-'+name);
  const connect=el('connect'),init=el('init'),start=el('start'),stop=el('stop'),leave=el('leave');
  const phases={stopped:'Stopped',init:'Initialized',running:'Running'};
  let live=false,last,previousSend,timer,queued,armed,starting=false,stopping,request;
  function text(name,value){
    const node=el(name);
    if(node.textContent!==value)node.textContent=value;
  }

  async function post(path,body,options){
    const response=await fetch('/_torque/'+path,{
      method:'POST',credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body),...options
    });
    if(path==='leave'&&response.status===401)return;
    const result=await response.json().catch(()=>null);
    if(response.status!==200)throw Error(result?.message||'The host ended access.');
    return result;
  }

  function end(reason){
    if(!live)return stopping;
    live=false;
    clearTimeout(timer);
    request?.abort();
    connect.disabled=init.disabled=start.disabled=stop.disabled=true;
    text('phase','Session ended');
    text('status',reason);
    // Never reuse a ticket or try to reconnect, even if STOP is unconfirmed.
    stopping=post('drive',{action:'stop'},{keepalive:true,signal:AbortSignal.timeout(2000)})
      .catch(()=>text('status',reason+' Ask the operator to confirm the robot has stopped.'));
    return stopping;
  }

  function gamepads(){
    const selected=Array.from(navigator.getGamepads?.()||[])
      .filter(p=>p&&p.connected!==false&&p.mapping==='standard').slice(0,2);
    const ids=selected.map(p=>[p.index,p.id]);
    if(armed&&JSON.stringify(ids)!==armed)throw Error('Gamepad selection changed. Session ended.');
    const pads=[0,1].map(i=>{
      const p=selected[i];
      text('pad'+(i+1),p?p.id||'Connected':'Not connected');
      if(!p)return null;
      const axes=Array.from(p.axes).slice(0,4);
      // The host takes 17: a pad with no Guide button reports 16.
      const buttons=Array.from({length:17},(_,i)=>p.buttons[i]?p.buttons[i].value:0);
      if(axes.length!==4||
         axes.some(n=>!Number.isFinite(n)||Math.abs(n)>1)||
         buttons.some(n=>!Number.isFinite(n)||n<0||n>1))throw Error('Invalid gamepad input. Session ended.');
      return {axes,buttons};
    });
    return {pads,ids:JSON.stringify(ids)};
  }
  // Match the host's stick and trigger dead zones before arming either pad.
  const neutral=p=>!p||p.axes.every(n=>Math.abs(n)<.1)&&p.buttons.every(n=>n<.05);

  function display(state,pads){
    const ready=state.connected&&state.ready;
    const centered=pads[0]&&pads.every(neutral);
    init.disabled=!ready||!centered||!!armed||!!queued||state.phase!=='stopped';
    start.disabled=!ready||!centered||!armed||starting||!!queued||state.phase!=='init';
    text('mode',state.mode);
    text('phase',state.connected?phases[state.phase]:'Connecting…');
    text('battery',state.battery||'—');
    text('telemetry',state.telemetry.join('\n')||'No readings yet.');
    text('warning',state.warning||'');
    el('warning').hidden=!state.warning;
    text('status',!state.connected?'Waiting for the robot…':
      state.phase==='running'?'Driving. Press STOP to end the session.':
      !ready||queued||starting||armed&&state.phase==='stopped'?'Waiting for the robot to confirm…':
      !pads[0]?'Connect a standard gamepad and press a button to wake it.':
      !centered?'Center the sticks and release all gamepad buttons.':
      state.phase==='init'?'Press START when the operator gives the all clear.':
      'Confirm the area is clear before pressing INIT.');
  }

  async function next(){
    if(!live)return;
    try{
      if(document.hidden||!document.hasFocus())return end('The drive page lost focus.');
      const now=performance.now();
      if(last&&now-previousSend>=450)return end('Driver input timed out.');
      previousSend=now;
      let body={action:'connect'};
      if(last){
        const {pads,ids}=gamepads();
        // Recheck at transmission time. Never hold a command until a pad
        // returns to neutral after the student pressed the button.
        const action=queued&&pads[0]&&pads.every(neutral)&&last.ready?queued:'input';
        if(action==='init')armed=ids;
        if(action==='start')starting=true;
        queued=null;
        body={action,pads,ticket:last.ticket};
      }
      request=new AbortController();
      const deadline=setTimeout(()=>end('The host took too long to respond.'),400);
      let state;
      try{state=await post('drive',body,{signal:request.signal});}
      finally{clearTimeout(deadline);}
      if(!live)return;
      if(typeof state?.ticket!=='string'||!state.ticket||state.ticket===last?.ticket||
          typeof state.connected!=='boolean'||typeof state.ready!=='boolean'||
          !Object.hasOwn(phases,state.phase)||!Array.isArray(state.telemetry)||
          state.phase==='running'&&!starting||state.phase==='init'&&!armed)
        return end('The host returned an invalid driver update.');
      if(last?.connected&&!state.connected)return end('The robot disconnected.');
      if(last?.phase==='running'&&state.phase!=='running'||last?.phase==='init'&&state.phase==='stopped')
        return end('The robot stopped.');
      last=state;
      display(state,gamepads().pads);
      timer=setTimeout(next,Math.max(0,50-(performance.now()-now)));
    }catch(error){end(error.message||'The connection failed.');}
  }

  connect.onclick=()=>{
    if(live||connect.disabled)return;
    connect.disabled=true;
    stop.disabled=false;
    live=true;
    text('status','Connecting…');
    next();
  };
  function queue(action){
    if(!live||el(action).disabled)return;
    init.disabled=start.disabled=true;
    queued=action;
  }
  init.onclick=()=>queue('init');
  start.onclick=()=>queue('start');
  stop.onclick=()=>end('You ended the drive session.');
  window.addEventListener('blur',()=>end('The drive page lost focus.'));
  window.addEventListener('pagehide',()=>end('You left the drive page.'));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)end('The drive page was hidden.');});
  window.addEventListener('gamepaddisconnected',()=>{
    if(armed||queued==='init')end('A gamepad disconnected.');
  });
  leave.onclick=async()=>{
    leave.disabled=connect.disabled=true;
    await end('You ended the drive session.');
    try{
      await post('leave',{},{signal:AbortSignal.timeout(5000)});
      location.assign('/_torque/');
    }catch{
      text('status','Couldn’t confirm that you left. Ask the operator to stop sharing.');
      leave.disabled=false;
    }
  };
})();
