'use strict';
(() => {
  const byId=name=>document.getElementById('join-'+name);
  const title=byId('title'),status=byId('status'),form=byId('form'),code=byId('code');
  const submit=byId('submit'),open=byId('open'),leave=byId('leave'),retry=byId('retry');
  const number=byId('number');
  const slow='Too many requests. Wait a moment before trying again.';
  const offline='Couldn’t reach the host. Check your connection and try again.';
  let timer,checking,joined=false;

  function show(state,message){
    clearTimeout(timer);
    const active=state==='active',waiting=state==='waiting';
    if(!waiting)number.textContent='';
    number.hidden=!number.textContent;
    title.textContent=active?'Access approved':waiting?'Waiting for approval':'Join a robot session';
    if(status.textContent!==message)status.textContent=message;
    form.hidden=state!=='invite';
    byId('actions').hidden=!form.hidden;
    open.hidden=!active;
    retry.hidden=state!=='error';
    leave.hidden=!joined;
    leave.textContent=waiting?'Cancel request':'Leave session';
    if(active||waiting)timer=setTimeout(check,1500);
  }

  function waitForApproval(value){
    if(/^\d{6}$/.test(value)&&number.textContent!==value)number.textContent=value;
    show('waiting',number.textContent?'Tell the operator this number so they can approve you.':'Waiting for a request number…');
  }

  async function request(path,data,signal){
    const options={mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'error',signal};
    if(data)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    return fetch('/_torque/'+path,options);
  }

  async function check(){
    clearTimeout(timer);
    retry.disabled=true;
    const controller=new AbortController();
    checking=controller;
    const timeout=setTimeout(()=>controller.abort(),10000);
    try{
      const response=await request('status',null,controller.signal);
      const data=response.status===200?await response.json():{};
      const state=response.status===401?'expired':data.state;
      // Leaving during a poll takes precedence over its result.
      if(checking!==controller)return;
      if(state==='waiting'||state==='active'){
        joined=true;
        if(state==='waiting')waitForApproval(data.number);
        else show('active','The operator approved your request. Open the controls when you’re ready.');
      }else if(state==='expired'){
        const ended=joined;
        joined=false;
        show('invite',ended?'Your session ended. Ask the operator for a new code.':'Ask the operator beside the robot for a code.');
      }else show('error',response.status===429?slow:offline);
    }catch{
      if(checking===controller)show('error',offline);
    }finally{
      clearTimeout(timeout);
      retry.disabled=false;
    }
  }

  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled||form.hidden)return;
    const value=code.value.replace(/[\s-]/g,'').toLowerCase();
    if(!/^[0-9a-f]{32}$/.test(value)){
      status.textContent='Check the code. It needs 32 characters from 0–9 and A–F.';
      code.setAttribute('aria-invalid','true');
      code.focus();
      return;
    }
    code.disabled=submit.disabled=true;
    status.textContent='Requesting access…';
    try{
      const response=await request('join',{code:value},AbortSignal.timeout(10000));
      if(response.status===202){
        code.value='';
        joined=true;
        const data=await response.json().catch(()=>null);
        waitForApproval(data?.number);
      }else if(response.status===401){
        status.textContent='That code is incorrect or expired. Ask the operator for a new code.';
        code.setAttribute('aria-invalid','true');
      }else if(response.status===409)status.textContent='The host is busy. Ask the operator when you can join.';
      else if(response.status===429)status.textContent=slow;
      else show('error',offline);
    }catch{show('error',offline);}
    finally{code.disabled=submit.disabled=false;}
  };
  code.oninput=()=>code.removeAttribute('aria-invalid');
  leave.onclick=async()=>{
    clearTimeout(timer);
    checking?.abort();
    checking=null;
    leave.disabled=open.disabled=retry.disabled=true;
    status.textContent='Leaving the session…';
    try{
      const response=await request('leave',{},AbortSignal.timeout(10000));
      if(response.status===200||response.status===401){
        joined=false;
        show('invite','You left the session. Ask the operator for a new code to rejoin.');
      }else show('error',response.status===429?slow:offline);
    }catch{show('error','Couldn’t confirm that you left. Try again or ask the operator to stop sharing.');}
    finally{leave.disabled=open.disabled=retry.disabled=false;}
  };
  retry.onclick=check;
  open.onclick=()=>location.assign('/');
  // A student may use Back from the robot after the operator ended access.
  window.addEventListener('pageshow',event=>{
    if(event.persisted)location.reload();
  });
  check();
})();
