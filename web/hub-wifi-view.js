// Settings → Connect a robot to Wi-Fi: the screen over web/hub-wifi.js. The website only, so its markup goes in here, not in ui/index.html.
// A robot is changed only on a press; opening the section tests the cable and reads. Wi-Fi names and the robot's own words reach the page
// as text, never as markup, and the password goes from its field into joinWifi and nowhere else.
import {checkForm,cableTest,readWifi,joinWifi,againWifi,forgetWifi} from './hub-wifi.js';
import {idle,whyNot} from './wifi-link.js';

const SECTION='robot-wifi',ROBOTS='hub-wifi-robots';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const BUILD='Join the robot’s Wi-Fi, open Program & Manage from the Driver Station’s menu in Drive, then OnBot Java, and press Build';
const IN_USE='Another Driver Station is connected to this robot. Turn it off, or close the robot in Drive, then try again.';
const OP_MODE='An op mode is running. Stop it, then try again.';
const STEPS={
  ready:()=>'Getting the robot ready.',
  helper:()=>'Putting Torque’s Wi-Fi helper on the robot. This takes about a minute, the first time only.',
  build:()=>'Building it with the robot’s OnBot Java.',
  restart:()=>'Restarting the Robot Controller app.',
  leave:()=>'Leaving the robot’s own Wi-Fi.',
  look:n=>`Looking for ${n}.`,
  join:n=>`Joining ${n}.`,
  address:()=>'Getting an address.',
  back:()=>'Going back to the robot’s own Wi-Fi.',
  remove:()=>'Taking Torque’s Wi-Fi helper off the robot.'
};
// Why the cable test failed (cableTest's why). The rest say it in their own words.
const TEST={
  echo:'What came back over the cable is not what Torque sent. Try another USB-C cable or another port on this computer, then test again.',
  app:'The Robot Controller app on this robot isn’t answering. It takes about a minute to start after the robot is switched on. Wait a moment, then test again.',
  'op-mode':'An op mode is running. Stop it, then test again.',
  'in-use':'Another Driver Station is connected to this robot. Turn it off, or close the robot in Drive, then test again.'
};
// Why a robot stopped short, by the codes of the helper (src/onbot/TorqueWifi.java) and of web/hub-wifi.js.
const PROBLEM={
  'name-empty':()=>'Type the name of the Wi-Fi.',
  'name-long':()=>'That Wi-Fi name is too long. A Wi-Fi name has at most 32 letters.',
  'password-length':()=>'A Wi-Fi password is 8 to 63 characters.',
  'bad-password':()=>'A Wi-Fi password is 8 to 63 characters.',
  password:n=>`${n} did not accept that password. Check it and try again.`,
  'needs-password':n=>`${n} needs a password.`,
  'not-found':n=>`The robot can’t see a Wi-Fi called ${n}. Check the name (capitals count) and that the robot is in range.`,
  'no-join':n=>`The robot found ${n} but could not join it. Move the robot closer and try again.`,
  'no-address':n=>`The robot joined ${n}, but the network gave it no address. Restart the router or the phone’s hotspot, then try again.`,
  'sign-in':n=>`${n} asks for a personal sign-in. A Control Hub can’t join that kind of Wi-Fi. Use a home network or a phone’s hotspot.`,
  security:n=>`${n} uses security a Control Hub can’t join (WPA3 only, or WEP). Set the router to WPA2, or to WPA2/WPA3.`,
  hotspot:n=>`The robot’s own Wi-Fi came back on by itself, so it could not stay on ${n}.`,
  lost:n=>`${n} went away, so the robot went back to its own Wi-Fi. It tries ${n} again the next time it starts.`,
  'in-use':()=>'A Driver Station was connected, or an op mode was running, when the robot started, so it stayed on its own Wi-Fi.',
  unfinished:n=>`The robot stopped twice while it was joining ${n}, so it stays on its own Wi-Fi until you press Join ${n} now.`,
  forgotten:n=>`The robot no longer has the password of ${n}. Press Use another Wi-Fi and type the name and password again.`,
  store:n=>`The robot could not save ${n}. Switch the robot off and on, then try again.`,
  save:n=>`The robot joined ${n} but could not remember it, so it did not stay there. Free some space on the robot, then try again.`,
  kept:()=>'The robot would not let go of the Wi-Fi it had saved before. Press Go back to the robot’s own Wi-Fi, then try again.',
  switch:()=>'The robot could not switch away from its own Wi-Fi. Switch the robot off and on, then try again.',
  app:()=>'The Robot Controller app on this robot doesn’t let Torque change its Wi-Fi.',
  stuck:()=>'The robot’s own Wi-Fi has not come back yet. The robot keeps trying. If it still has no Wi-Fi after a minute, switch the robot off and on.',
  rebooting:()=>'The robot’s own Wi-Fi has not come back, so Torque is restarting the robot. If it still has no Wi-Fi after a minute, switch the robot off and on.',
  'op-mode':()=>OP_MODE,
  unbuilt:()=>`This robot has code in OnBot Java that isn’t built yet, so Torque didn’t add its Wi-Fi helper. ${BUILD}, then try again.`,
  'team-fails':()=>`OnBot Java on this robot doesn’t build. ${BUILD} so your op modes are on the robot, then try again.`,
  theirs:()=>'This robot’s OnBot Java has a file of yours called TorqueWifi.java, so Torque didn’t add its Wi-Fi helper. Rename that file and the class inside it in OnBot Java, then try again.',
  build:()=>'Torque couldn’t put its Wi-Fi helper in this robot’s OnBot Java, so it put the robot’s code back as it was. Your op modes are as they were.',
  rebuild:()=>`Torque couldn’t finish putting its Wi-Fi helper on this robot. ${BUILD} so your op modes are on the robot.`,
  busy:()=>'OnBot Java on this robot is busy with a build. Wait for it to finish, then try again.',
  moving:()=>'The robot was already changing its Wi-Fi. Wait a moment, then try again.',
  'not-saved':()=>'This robot has no Wi-Fi saved. Type the name and password.',
  cable:()=>'The cable came out, or stopped answering. Plug the Control Hub back in with USB-C to see where the robot is now.',
  'no-answer':()=>'The robot stopped answering. Switch it off and on, wait a minute, then try again.'
};
// These the robot's own log explains better than a sentence can, so they come with it, as any code not known here does.
const DETAILED=new Set(['store','save','kept','switch','app','error']);
const MOVES=new Set(['leave','look','join','address','back','on']);

// env, from web/runtime.js: usb and wifi (its carriers' modules), cable(task,serial,press) runs a short task on the hub on the cable,
// alone(task,serial) one that nothing else on the robot may run beside; overWifi() is whether Drive has a robot open over Wi-Fi; robots, open, read, write, render and resume are the page's own; keep(serial,name,text) keeps a copy.
export function setupHubWifi(env){
  const after=document.querySelector('[data-settings-section=robots]');if(!after)return; // a page without Settings (tests/web-runtime-link.test.cjs)
  after.insertAdjacentHTML('afterend',`<button type="button" data-settings-section="${SECTION}" aria-pressed="false">Connect a robot to Wi-Fi</button>`);
  document.getElementById('library-panel').insertAdjacentHTML('afterend',`
    <section id="hub-wifi" class="settings-group" data-settings-panel="${SECTION}" aria-labelledby="hub-wifi-title" hidden>
      <div class="settings-group-head"><h2 id="hub-wifi-title">Connect a robot to Wi-Fi</h2></div>
      <div class="settings-group-body">
        <div id="hub-wifi-notice" class="notice" role="alert" hidden><div>
          <p id="hub-wifi-said"></p>
          <div id="hub-wifi-seen" hidden><p>The robot sees these. Press one to use its name.</p><div class="button-row"></div></div>
          <details id="hub-wifi-details" hidden><summary>Show details</summary><pre></pre></details>
          <button type="button" id="hub-wifi-test" class="secondary" hidden>Test again</button>
        </div></div>
        <div id="hub-wifi-plug" hidden>
          <p></p>
          <p id="hub-wifi-only">This works on a Control Hub only, not on a Driver Hub or a phone.</p>
          <button type="button" id="hub-wifi-choose" class="primary">Choose the Control Hub</button>
        </div>
        <p id="hub-wifi-cable" class="hub-wifi-row" role="status" hidden><b>USB cable test</b><span></span></p>
        <ol id="hub-wifi-steps" aria-live="polite" hidden></ol>
        <div id="hub-wifi-on" hidden>
          <p></p><output class="reading"></output><p id="hub-wifi-reach" role="status"></p>
          <div class="button-row"><button type="button" id="hub-wifi-drive" class="primary">Drive</button><button type="button" id="hub-wifi-copy" class="secondary">Copy address</button></div>
        </div>
        <div id="hub-wifi-saved" hidden><p></p>
          <div class="button-row"><button type="button" id="hub-wifi-again" class="primary"></button><button type="button" id="hub-wifi-other" class="secondary">Use another Wi-Fi</button></div>
        </div>
        <form id="hub-wifi-form" autocomplete="off" hidden>
          <label for="hub-wifi-name">Wi-Fi name</label><input id="hub-wifi-name" autocomplete="off" autocapitalize="none" spellcheck="false">
          <label for="hub-wifi-password">Password</label><input id="hub-wifi-password" type="password" autocomplete="off">
          <div class="button-row"><button class="primary">Connect the robot</button></div>
        </form>
        <div id="hub-wifi-back" hidden><button type="button" class="secondary">Go back to the robot’s own Wi-Fi</button><p></p></div>
        <div id="hub-wifi-know"><h3>Good to know</h3><ul>
          <li>For practice only. At an event the robot must use its own Wi-Fi (FTC rules R704 and E301), so go back to the robot’s own Wi-Fi before you leave for one.</li>
          <li>While the robot is on another Wi-Fi a Driver Hub can’t connect to it. Drive from Torque, or go back to the robot’s own Wi-Fi.</li>
          <li>Anyone on that Wi-Fi can reach the robot.</li>
          <li>Each time it starts, the robot comes up on its own Wi-Fi, waits about 15 seconds for a Driver Station, then joins the Wi-Fi. If the Wi-Fi isn’t there, it stays on its own.</li>
          <li>The network can give the robot a new address. If Torque can’t find it, plug the cable in and open this page.</li>
        </ul></div>
      </div>
    </section>`);
  const find=id=>document.getElementById('hub-wifi-'+id),panel=document.getElementById('hub-wifi'),view=document.getElementById('settings-view');
  const name=find('name'),password=find('password'),steps=find('steps');
  // found: a hub is on the cable. tested: null while the test runs, then whether it passed. status: the helper's last word, null without one.
  let found=false,tested=null,status=null,serial=null,typing=false,working=false,busy=false,again=false,shown=false,robot=null,reaching=0;

  function say(kind,text='',{seen=[],log=[],test=false}={}){
    const box=find('notice');box.className='notice '+kind;box.hidden=!text;find('said').textContent=text;
    find('seen').hidden=!seen.length;
    find('seen').lastElementChild.replaceChildren(...seen.map(n=>{const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=n;
      b.onclick=()=>{typing=true;name.value=n;paint();password.focus();};return b;}));
    find('details').hidden=!log.length;find('details').open=false;find('details').lastElementChild.textContent=log.join('\n');
    find('test').hidden=!test;
    if(text&&shown)box.scrollIntoView({block:'nearest'});
  }
  function step(key,n){
    const text=STEPS[key]?.(n);if(!text||steps.lastElementChild?.textContent===text)return;
    steps.lastElementChild?.removeAttribute('aria-busy');
    const li=document.createElement('li');li.className='busy-line';li.setAttribute('aria-busy','true');li.textContent=text;steps.append(li);
  }
  function paint(){
    const on=status?.state==='on'&&!!status.address,saved=status?.name,ready=found&&tested&&!working,form=ready&&(!saved||typing);
    // The robot is unplugged to drive it: its address stays on the page.
    find('on').hidden=working||typing||!on;
    find('plug').firstElementChild.textContent=env.overWifi()?'Plug the Control Hub in with USB-C to change its Wi-Fi.':'Plug the Control Hub into this computer with a USB-C cable.';
    find('plug').hidden=found||on;find('cable').hidden=!found;
    find('cable').lastElementChild.textContent=tested===null?'Sending to the robot and reading back.':tested?'Passed. Torque can send to this robot and read from it.':'Did not pass.';
    steps.hidden=!working;
    if(on){find('on').firstElementChild.textContent=`The robot is on ${saved}.`;find('on').querySelector('output').textContent=status.address;}
    find('saved').hidden=!ready||!(saved||status?.trying);
    find('saved').firstElementChild.textContent=saved?`This robot joins ${saved} each time it starts.${on?'':' It is on its own Wi-Fi now.'}`:'A Wi-Fi from an earlier try is still saved on the robot.';
    find('saved').lastElementChild.hidden=!saved||typing;
    find('again').hidden=on;find('again').textContent=`Join ${saved} now`;
    find('form').hidden=!form;find('back').hidden=!ready;
    find('back').lastElementChild.textContent=`The robot forgets ${saved||'any Wi-Fi saved here'} and only hosts its own Wi-Fi again, as it came. Do this before an event.`;
  }
  // One saved robot for each Control Hub, whatever address the network gives it: kept by the hub's serial number.
  function keep(){
    const url=`http://${status.address}:8080/`,ssid=status.name;robot={url,name:ssid,ssid,kind:'ftc'};
    try{
      const ids=env.read(ROBOTS,{}),all=env.robots.list(),host=r=>{try{return new URL(r.url).hostname;}catch{return '';}};
      const old=all.find(r=>r.id===ids[serial])||all.find(r=>r.kind==='ftc'&&host(r)===status.address);
      let kept=old;
      if(old?.url!==url||old.ssid!==ssid){
        kept=env.robots.upsert({...old,name:old?.autoName===false?old.name:'',url,ssid,kind:'ftc'});
        env.robots.updateTitle(kept.id,ssid);env.render();
      }
      robot={id:kept.id};
      if(ids[serial]!==kept.id)env.write(ROBOTS,{...ids,[serial]:kept.id});
    }catch(e){window.toast?.(e.message);}
  }
  async function reach(){
    const mine=++reaching,at=status.address,on=status.name,line=find('reach');line.textContent='Checking that this computer reaches the robot.';
    let p;for(let i=0;i<3&&!p?.robot;i++){if(i)await sleep(1000);p=await env.wifi.ping(at,1500);if(mine!==reaching)return;}
    line.textContent=p.robot?'This computer reaches the robot over Wi-Fi.':'';
    if(!p.robot)say('warn',`This computer can’t reach the robot at ${at}. Put this computer on ${on} too. Some networks, such as a school’s guest Wi-Fi, keep devices apart; then use the robot’s own Wi-Fi.`);
    // Drive needs Torque's other file on the robot, which Setup puts there over the cable (web/wifi-link.js).
    else if(!p.helper)say('warn','Torque’s Wi-Fi link isn’t on this robot yet, so Drive can’t connect over Wi-Fi. Keep the cable in and open Setup once, and Torque puts it on.');
  }
  const arrived=()=>{if(status?.state==='on'&&status.address){keep();void reach();}};
  const problem=(code,n,s,used={})=>{
    const text=used[code]||PROBLEM[code]?.(n)||`The robot could not change its Wi-Fi (${code}).`;
    return {text,seen:code==='not-found'?s?.seen||[]:[],log:!PROBLEM[code]||DETAILED.has(code)?s?.log||[]:[]};};

  // Finds the hub on the cable, tests the cable, and reads where the robot is. press: Choose the Control Hub, which may open Chrome's list.
  async function look(press=false){
    if(busy){again=true;return;}
    // A tab in the background never takes the hub.
    if(document.hidden)return;
    busy=true;again=false;reaching++;status=null;tested=null;typing=false;
    try{
      if(!press&&!env.usb.current()&&(await env.usb.devices().catch(()=>[])).length!==1){found=false;say('');return;}
      if(!press)found=true;
      say('');paint();
      await env.cable(async c=>{
        serial=c.serial;found=true;paint();
        const t=await cableTest(c);tested=t.ok;
        if(!t.ok)return say('bad',TEST[t.why]||t.detail,{test:true});
        paint();status=(await readWifi(c)).status;
        // Still on its way, from its start or from before a reload: followed to its end.
        if(status?.state==='moving'){
          steps.replaceChildren();working=true;
          for(let i=0;status?.state==='moving'&&i<180;i++){step(status.step,status.name||status.trying||'the Wi-Fi');paint();await sleep(1000);status=(await readWifi(c)).status;}
        }
        const why=status?.state==='own'&&status.name&&(status.problem||status.gaveUp);
        if(why){
          // At a later start the robot's own Wi-Fi is back, and the robot stays on it.
          const {text,log}=problem(why,status.name,status,status.hotspot?{stuck:`The robot’s own Wi-Fi did not come back by itself the last time, so the robot stays on it until you press Join ${status.name} now.`}:{});
          say(status.hotspot?'warn':'bad',text,{log});
        }
        arrived();
      },undefined,press);
    }catch(e){
      // Closing Chrome's list without a hub is not a problem to report; the hub's own errors have a word for a code.
      if(press&&typeof e.code!=='string')found=false;
      else{found=true;tested=false;say('bad',e.message,{test:true});}
    }finally{await settled();}
  }
  // The hub may have gone, or come back, while it was busy.
  async function settled(){
    working=busy=false;
    if(!env.usb.current()&&!(await env.usb.devices().catch(()=>[])).length)found=false;
    paint();if(again&&shown)void look();
  }
  // CHANGES THE ROBOT'S WI-FI: one press, from its first step to its end. work(c,onStep) answers as web/hub-wifi.js does.
  async function change(n,work,done){
    if(busy)return;
    busy=working=true;again=false;reaching++;say('');steps.replaceChildren();step('ready');paint();steps.scrollIntoView({block:'nearest'});
    let moved=false;
    try{
      // Drive closes for this, which stops an op mode it runs: never under someone driving. A robot that can't say is not being driven.
      const used=await env.cable(idle,serial).then(free=>free?'':'op-mode',e=>whyNot(e)==='in-use'?'in-use':'');
      const r=used?{ok:false,problem:used}:await env.alone(c=>work(c,(key,s)=>{moved||=MOVES.has(key);step(key,s?.name||n);}),serial);
      if(r.status||moved)status=r.status||null;
      if(r.ok){typing=false;done(r);}
      else{
        const {text,seen,log}=problem(r.problem,n,r.status,{'in-use':IN_USE});
        say('bad',moved&&r.status?.hotspot?`${text} The robot is back on its own Wi-Fi.`:text,{seen,log});
      }
    }catch(e){say('bad',e.message);}
    finally{await settled();}
  }

  find('form').onsubmit=e=>{
    e.preventDefault();if(busy)return;
    const n=name.value,bad=checkForm(n,password.value);
    if(bad){say('bad',PROBLEM[bad]());(bad.startsWith('name')?name:password).focus();return;}
    let secret=password.value;password.value='';
    void change(n,(c,onStep)=>{const p=secret;secret='';return joinWifi(c,n,p,{onStep,backup:(file,text)=>env.keep(c.serial,file,text)});},()=>{name.value='';arrived();});
  };
  find('again').onclick=()=>void change(status.name,(c,onStep)=>againWifi(c,{onStep}),arrived);
  find('other').onclick=()=>{typing=true;paint();name.focus();};
  find('back').firstElementChild.onclick=()=>void change(status?.name||status?.trying||'the Wi-Fi',(c,onStep)=>forgetWifi(c,{onStep}),r=>{
    status=null;
    const left=r.left?' If a Wi-Fi was saved, it stays inside the hub until Torque’s Wi-Fi helper can remove it, but the robot doesn’t join it.':'';
    const build=['broken','rebuild'].includes(r.build)?` OnBot Java on this robot still has to be built. ${BUILD} so your op modes are on the robot.`:'';
    say(build?'warn':'','The robot is back on its own Wi-Fi only.'+left+build);
  });
  find('choose').onclick=()=>void look(true);find('test').onclick=()=>void look();
  find('copy').onclick=()=>void navigator.clipboard.writeText(status.address).then(()=>window.toast?.('Address copied.'),()=>window.toast?.('Torque could not copy the address. Select it and copy it yourself.'));
  find('drive').onclick=()=>void env.open(robot).catch(e=>say('bad',e.message));
  // A closed cable is not a pulled one: the page lets go of the hub by itself between reads.
  env.usb.onChange?.(({why})=>{
    if(why==='plugged'){if(shown)void look();}
    else if(why==='unplugged'&&!busy){found=typing=false;tested=null;if(!find('test').hidden)say('');paint();}
  });
  const seen=()=>{
    const now=!view.hidden&&!panel.hidden;if(now===shown)return;shown=now;
    if(!now)password.value='';else if(!busy)void look();
  };
  const watch=new MutationObserver(seen);for(const el of [view,panel])watch.observe(el,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&shown&&!found&&!busy)void look();});
  if(!env.usb.supported){find('only').textContent='This browser can’t use a USB cable. Open Torque in Chrome on a computer to change a robot’s Wi-Fi.';find('choose').hidden=true;}
  paint();
  // The place Torque was closed at (ui/app.js looked for it before this section was on the page).
  if(env.resume.read().settingsSection===SECTION)document.querySelector(`[data-settings-section=${SECTION}]`).click();
}
