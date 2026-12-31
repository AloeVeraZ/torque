// Drive and Setup → Control Hub tools: the screen over web/hub-wifi.js. The website only, so its markup goes in here, not in ui/index.html.
// A robot is changed only on a press; opening the section tests the cable and reads. Wi-Fi names and the robot's own words reach the page
// as text, never as markup, and the password goes from its field into joinWifi and nowhere else.
import {HUB_WIFI_VERSION,checkForm,nearName,cableTest,readWifi,leftOnHub,starting,follow,joinWifi,againWifi,forgetWifi} from './hub-wifi.js';
import {idle,whyNot,linkRefused} from './wifi-link.js';

const ROBOTS='hub-wifi-robots';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const BUILD='Join the robot’s Wi-Fi, open Program & Manage from the Driver Station’s menu in Drive, then OnBot Java, and press Build';
const IN_USE='Another Driver Station is connected to this robot, so nothing was changed. Disconnect it first.';
const OP_MODE='An op mode is running on the robot, so nothing was changed. Stop it first. If you did not start it, switch the robot off and on with the cable in, then try again.';
const CABLE='The USB cable came out. Plug it in again.';
const DRIVE='Drive is connected to a robot over Wi-Fi. Press Close robot in Drive, then test again.';
const ON_ROBOT='Torque’s Wi-Fi helper is on the robot now, but its Wi-Fi was not changed.';
const KEPT=n=>`The Control Hub still holds ${n}, which something other than this Robot Controller app saved. Android will not let Torque take it out. The robot does not join it by itself.`;
// A move that changed nothing on a robot that is on a Wi-Fi: it is never said to be on its own.
const STILL={save:n=>`The Control Hub could not write the Wi-Fi down in its storage. The robot is still on ${n}. Free some space on the Control Hub, then try again.`,
  error:n=>`Something went wrong on the robot. The robot is still on ${n}. Try again. If it happens again, send a bug report from the three-dot menu.`};
const STEPS={
  ready:()=>'Getting the robot ready.',
  wait:()=>'The robot is not ready yet, so Torque is waiting for it.',
  link:()=>'Putting Torque’s Wi-Fi link on the robot, so Drive works over Wi-Fi.',
  helper:()=>'Putting Torque’s Wi-Fi helper on the robot. This takes about a minute.',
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
  cable:CABLE,'op-mode':OP_MODE,'in-use':IN_USE
};
// Why a robot stopped short, by the codes of the helper (src/onbot/TorqueWifi.java) and of web/hub-wifi.js. n is the Wi-Fi's name, s the
// robot's last status, begun whether its Wi-Fi was on the move.
// A helper from version 4 on looks for the saved Wi-Fi again by itself, and keeps its address.
const looks=s=>s?.version>=4;
const PROBLEM={
  'name-empty':()=>'Type the Wi-Fi’s name.',
  'name-long':()=>'A Wi-Fi name is at most 32 characters.',
  'needs-password':()=>'Type the Wi-Fi’s password. The robot is not put on a Wi-Fi without one: anyone near it could drive the robot.',
  'password-length':()=>'A Wi-Fi password is 8 to 63 characters.',
  'bad-password':()=>'This password has a character the Control Hub cannot use, such as an accented letter or an emoji. Change the Wi-Fi’s password to plain letters, numbers and symbols, or use another Wi-Fi.',
  password:n=>`${n} refused this password. Check it and try again. Another Wi-Fi with the same name and a different password gives the same result.`,
  handshake:n=>`The robot found ${n} and began to connect, but the last step did not finish. Check the password, or move the robot closer to the router, then try again.`,
  open:n=>`${n} has no password. The robot is not put on such a Wi-Fi: anyone near it could drive the robot. Use a Wi-Fi with a password.`,
  'sign-in':n=>`${n} asks each person to sign in with a user name. A Control Hub cannot do that. Use a home router or a phone’s hotspot.`,
  security:n=>`${n} uses a kind of security this Control Hub cannot join (WPA3 only, or WEP). Set the router to WPA2, or use another Wi-Fi.`,
  'not-found':(n,s)=>`The robot cannot see a Wi-Fi called ${n}. Check the spelling, capitals included, and that the robot is in range. A hidden Wi-Fi cannot be joined.`+
    (s?.seen?.length?` The robot sees: ${s.seen.join(', ')}.`:''),
  'no-join':n=>`The robot found ${n} but could not connect to it. Move the robot closer to the router and try again.`,
  'no-address':n=>`The robot joined ${n}, but the router gave it no address. Restart the router, then try again.`,
  store:()=>'The Control Hub would not save this Wi-Fi. Switch the robot off and on, then try again.',
  save:()=>'The Control Hub could not write the Wi-Fi down in its storage, so the robot stayed on its own Wi-Fi. Free some space on the Control Hub, then try again.',
  switch:()=>'The Control Hub’s Wi-Fi would not switch over. Switch the robot off and on, then try again.',
  hotspot:()=>'Something turned the robot’s own Wi-Fi on while the robot was joining, so it stayed there. Try again.',
  app:()=>'Torque’s Wi-Fi helper does not know this version of the Robot Controller app, so nothing was changed. Update the Robot Controller app, then try again.',
  taken:n=>`This Control Hub already holds a Wi-Fi called ${n} that something other than this Robot Controller app saved, and Android will not let Torque change it, so your password could not be put in. Use a Wi-Fi with another name.`,
  kept:()=>'The Control Hub would not let go of the Wi-Fi it had before, so the robot stayed on its own Wi-Fi. Switch the robot off and on, then try again.',
  forgotten:n=>`The Control Hub no longer has ${n}’s password. Type it again and press Connect the robot.`,
  lost:(n,s)=>`${n} was gone for half a minute, so the robot went back to its own Wi-Fi. It ${looks(s)?`looks for ${n} again by itself`:`tries ${n} again at its next start`}, or press Join now.`,
  error:()=>'Something went wrong on the robot, and it went back to its own Wi-Fi. Try again. If it happens again, send a bug report from the three-dot menu.',
  stuck:()=>'The robot’s own Wi-Fi has not come back yet. The robot keeps trying. Wait a minute. If it stays off, switch the robot off and on.',
  unfinished:n=>`The robot was switched off twice while it was joining ${n}, so it now stays on its own Wi-Fi. Press Join now to try again.`,
  'op-mode':()=>OP_MODE,
  'in-use':()=>IN_USE,
  moving:()=>'The robot is already changing its Wi-Fi. Wait for it to finish, then try again.',
  cable:(n,s,begun,phase)=>phase==='link'?'The USB cable came out while Torque was putting its Wi-Fi link on the robot. The robot’s Wi-Fi was not changed. Plug it in again and press Connect the robot.':phase?`The USB cable came out while Torque was ${phase==='rescue'?'bringing the robot’s own Wi-Fi back':'taking its Wi-Fi helper off the robot'}. Plug it in again and press Go back to the robot’s own Wi-Fi once more.`:begun?'The USB cable came out while the robot was changing its Wi-Fi. The robot carries on by itself. Plug the cable in again to see where it is.':CABLE,
  'no-answer':()=>'The robot stopped answering over the cable. Check the cable, wait a few seconds, then try again.',
  restarted:(n,s)=>s?.name?`The Robot Controller app restarted on the way. The robot tries ${s.name} by itself in a minute or two. Leave the cable in to see how it goes.`
    :'The Robot Controller app restarted on the way, and nothing is saved. Try again.',
  rebooting:()=>'Torque is restarting the Control Hub to bring its own Wi-Fi back. Wait until its light is green, then press Go back to the robot’s own Wi-Fi once more to finish.',
  'not-saved':()=>'No Wi-Fi is saved on this robot. Type its name and password below.',
  clock:()=>`Torque couldn’t verify the last OnBot Java build because the Hub’s file dates are unreliable. Wi-Fi setup paused. Retry and approve the build, or review and build your code in OnBot Java first.`,
  unbuilt:()=>`This robot has code in OnBot Java that isn’t built yet, so Torque didn’t add its Wi-Fi helper. ${BUILD}, then try again.`,
  'team-fails':()=>`OnBot Java on this robot doesn’t build. ${BUILD} so your op modes are on the robot, then try again.`,
  theirs:()=>'This robot’s OnBot Java has a file of yours called TorqueWifi.java, so Torque didn’t add its Wi-Fi helper. Rename that file and the class inside it in OnBot Java, then try again.',
  build:()=>'Torque couldn’t put its Wi-Fi helper in this robot’s OnBot Java, so it put the robot’s code back as it was. Your op modes are as they were.',
  rebuild:()=>`Torque couldn’t finish putting its Wi-Fi helper on this robot. ${BUILD} so your op modes are on the robot.`,
  busy:()=>'OnBot Java on this robot is busy with a build. Wait for it to finish, then try again.',
  backup:()=>'Torque could not keep a copy of the older Wi-Fi helper on this computer, so it changed nothing. Free some space for this browser, then try again.'
};
// These the robot's own log explains better than a sentence can, so they come with it, as any code not known here does.
const DETAILED=new Set(['store','save','kept','switch','app','error']);
const MOVES=new Set(['leave','look','join','address','back','on']);
const problem=(code,n,s,begun,phase)=>PROBLEM[code]?.(n,s,begun,phase)||`The robot could not change its Wi-Fi (${code}).`;
const logOf=(code,s)=>!PROBLEM[code]||DETAILED.has(code)?s?.log||[]:[];
// gaveUp: the robot stays on its own Wi-Fi at each start until someone asks again. These say it otherwise than the move that failed.
const refused=n=>`${n} turned the robot away twice in a row, so the robot now stays on its own Wi-Fi. Type the password again and press Connect the robot.`;
const GAVE_UP={password:refused,security:refused,'sign-in':refused,open:refused,
  stuck:n=>`The robot’s own Wi-Fi was slow to come back once, so the robot now stays on it at each start. Press Join now to put it on ${n} again.`};
// What a status says by itself, with nothing asked: {code, text} for a robot that is on its own Wi-Fi with a reason to tell. followed: a
// move under way was just watched to this end, so it is that move's end and not a start's. typed: the name last typed here.
function why(s,followed,typed){
  if(s?.state!=='own')return;
  // Only a saved Wi-Fi is given up on. With none, the helper can go on naming a 'stuck' long over.
  const n=s.name,code=n&&s.gaveUp||s.problem,say=text=>({code,text:s.kept?`${text} ${KEPT(s.kept)}`:text});
  if(!s.hotspot)return {code:'stuck',text:PROBLEM.stuck()};
  if(followed&&s.step==='start'&&!code)return {code:'restarted',text:PROBLEM.restarted(n,s)};
  // Nothing is saved: a hub that still holds a Wi-Fi says so, and a first join that failed says why, after a replug or a reload too.
  // A Go back in an app the helper does not know, read again.
  if(!n&&s.trying&&code==='app')return {code,text:BACK.app(s.trying)};
  if(!n&&s.trying&&['','kept','leftover','stuck'].includes(code))return {code:'leftover',text:`The robot is on its own Wi-Fi and joins no other. The hub still holds ${s.trying} from before. Press Go back to the robot’s own Wi-Fi to take it out.`};
  if(!code)return;
  if(!n){
    if(['kept','leftover','stuck'].includes(code))return;
    const text=(code==='in-use'?OP_MODE:problem(code,s.trying||typed||'that Wi-Fi',s)).replace('a Wi-Fi called that Wi-Fi','that Wi-Fi').replace(/^that /,'That ');
    return say(text.includes(', so nothing was changed')?`${text.replace(', so nothing was changed','')} ${ON_ROBOT}`:text);
  }
  if(code==='in-use')return say(followed?OP_MODE:`Someone was using the robot, so it stayed on its own Wi-Fi. Press Join now to put it on ${n}.`);
  // Its own Wi-Fi can also be turned on long after a join, so one only read now is not said to have been joining.
  if(code==='hotspot'&&!followed)return say(`Something turned the robot’s own Wi-Fi on, so the robot is on it again. Press Join now to put it on ${n}.`);
  return say(s.gaveUp&&GAVE_UP[code]?.(n)||problem(code,n,s));
}
// Going back, by what forgetWifi says is left: said done only when it is both ''. n is the Wi-Fi the robot was to forget.
const BACK={
  done:n=>`The robot is back on its own Wi-Fi only, and Torque’s Wi-Fi helper is off it. Switch the robot off and on once, then check that your Driver Station connects. If other people were on ${n}, change the robot’s own Wi-Fi password: in Drive, open the Driver Station’s menu, then Program & Manage, then Manage.`,
  android:n=>`The robot is back on its own Wi-Fi and will not join ${n} by itself. The hub still holds ${n} and its password: Android would not give it up. Press Go back to the robot’s own Wi-Fi once more. If it stays, something other than this Robot Controller app saved it, and Torque cannot take it out.`,
  app:n=>`The robot is back on its own Wi-Fi and will not join ${n} by itself. The hub still holds ${n} and its password: Torque’s Wi-Fi helper does not know this version of the Robot Controller app, so it left Android’s Wi-Fi alone. Update the Robot Controller app, then press Go back to the robot’s own Wi-Fi once more.`,
  unknown:()=>'The robot is back on its own Wi-Fi and will not join a Wi-Fi by itself. Torque’s Wi-Fi helper did not answer, so the hub may still hold the password of the Wi-Fi it was on. It is not joined. Switch the robot off and on once. To take it out, connect the robot to that Wi-Fi once more, then press Go back to the robot’s own Wi-Fi.',
  file:n=>`The robot is back on its own Wi-Fi, but its storage would not let Torque remove its note about ${n}. Free some space on the Control Hub, then press Go back to the robot’s own Wi-Fi again.`,
  left:()=>'Torque’s Wi-Fi helper file (TorqueWifi.java) is still in OnBot Java, because an op mode or a build was running or your code has changes that are not built yet. It does nothing by itself. Press Go back to the robot’s own Wi-Fi again later to remove it.',
  broken:()=>'OnBot Java does not build without Torque’s Wi-Fi helper file. Open OnBot Java and press Build to see the error. Your op modes may be missing until it builds.',
  rebuild:()=>'The build did not finish. Open OnBot Java and press Build. Your op modes may be missing until it does.'
};
// A join's Wi-Fi link whose build may have left the team's op modes off (joinWifi's link).
const LINK={
  rebuild:'Torque’s Wi-Fi link did not finish building. If your op modes are missing, open OnBot Java and press Build.',
  broken:'OnBot Java on this robot does not build, even without Torque’s Wi-Fi link. Your op modes may be missing. Open OnBot Java and press Build to see the error.'
};
// Why the link did not go on this visit (linkRefused). Setup tries again once OnBot Java builds, the others only after a reload.
const DOES_NOT_BUILD='The code in OnBot Java on this robot does not build. Fix it and press Build in OnBot Java, then open Setup and plug the cable in again.';
const REFUSED={
  theirs:'This robot’s OnBot Java has a file of yours called TorqueLink.java, so Torque didn’t add its Wi-Fi link. Rename that file and the class inside it in OnBot Java, then reload Torque and open Setup with the cable in.',
  undone:'Torque couldn’t put its Wi-Fi link in this robot’s OnBot Java, so it put the robot’s code back as it was. Your op modes are as they were. Drive the robot with the cable in. To try the link again, reload Torque and open Setup with the cable in.',
  broken:DOES_NOT_BUILD,'team-fails':DOES_NOT_BUILD
};

// env, from web/runtime.js: usb and wifi (its carriers' modules), cable(task,serial,press) runs a short task on the hub on the cable,
// alone(task,serial) one that nothing else on the robot may run beside; overWifi() is whether Drive has a robot open over Wi-Fi; robots, open, read, write, render and resume are the page's own; keep(serial,name,text) keeps a copy.
export function setupHubWifi(env){
  const triggers=document.querySelectorAll('.wifi-tool');if(!triggers.length)return;
  document.body.insertAdjacentHTML('beforeend',`
    <dialog id="hub-wifi" aria-labelledby="hub-wifi-title">
      <div class="hub-wifi-title">
        <h2 id="hub-wifi-title"></h2>
        <button type="button" id="hub-wifi-close" class="icon-button" aria-label="Close" title="Close"><svg class="ui-icon" aria-hidden="true"><use href="#glyph-x"/></svg></button>
      </div>
      <div class="settings-group-body">
        <div id="hub-wifi-notice" class="notice" role="alert" hidden><div>
          <p id="hub-wifi-said"></p>
          <details id="hub-wifi-details" hidden><summary>Show details</summary><pre></pre></details>
          <button type="button" id="hub-wifi-test" class="secondary" hidden>Test again</button>
        </div></div>
        <p id="hub-wifi-cable" class="hub-wifi-row" role="status" hidden><b>USB cable test</b><span></span></p>
        <ol id="hub-wifi-steps" aria-live="polite" hidden></ol>
        <form id="hub-wifi-form" autocomplete="off" hidden>
          <label for="hub-wifi-name">Wi-Fi name (SSID)</label><input id="hub-wifi-name" autocomplete="off" autocapitalize="none" spellcheck="false">
          <label for="hub-wifi-password">Password</label><input id="hub-wifi-password" type="password" autocomplete="new-password">
          <p class="notice warn">Anyone on this Wi-Fi can drive the robot, change its code and read the robot’s own Wi-Fi password. Use a Wi-Fi that only your team uses, such as a home router or a phone’s hotspot. Do not use a school’s, a public or an event’s Wi-Fi.</p>
          <div class="button-row"><button class="primary">Connect the robot</button></div>
          <p>The Wi-Fi must show its name and ask for a password. A Wi-Fi with a sign-in page, a hidden Wi-Fi or one without a password will not work. The first time, Torque adds its Wi-Fi helper and its Wi-Fi link to OnBot Java, builds your code and restarts the Robot Controller app.</p>
          <p id="hub-wifi-forgets"></p>
        </form>
        <div id="hub-wifi-on" hidden>
          <p></p><output class="reading"></output><p></p>
          <p></p>
          <p id="hub-wifi-ready" role="status">The robot is getting ready.</p><p id="hub-wifi-kept" class="notice warn"></p><p id="hub-wifi-reach" role="status"></p>
          <div class="button-row"><button type="button" id="hub-wifi-drive" class="primary">Drive</button><button type="button" id="hub-wifi-copy" class="secondary">Copy address</button></div>
        </div>
        <div id="hub-wifi-plug" hidden>
          <p id="hub-wifi-only" hidden>This browser can’t use a USB cable. Open Torque in Chrome on a computer to change a robot’s Wi-Fi.</p>
          <p id="hub-wifi-empty">Plug in the Control Hub, then reopen Set up Hub Wi-Fi to select it.</p>
        </div>
        <div id="hub-wifi-saved" hidden><p></p>
          <p>Before you leave for an event, press Go back to the robot’s own Wi-Fi here, switch the robot off and on, and check that your Driver Station connects to it. If your Driver Station joined <span></span> too, forget it there: at an event it may remember only the robot’s Wi-Fi (rule R711).</p>
          <div class="button-row"><button type="button" id="hub-wifi-again" class="primary">Join now</button><button type="button" id="hub-wifi-other" class="secondary">Use another Wi-Fi</button></div>
        </div>
        <p id="hub-wifi-none" role="status" hidden>This Control Hub has no saved Wi-Fi network to disconnect.</p>
        <div id="hub-wifi-back" hidden><p id="hub-wifi-effect"></p><button type="button" class="secondary" aria-describedby="hub-wifi-effect">Go back to the robot’s own Wi-Fi</button></div>
      </div>
    </dialog>`);
  const find=id=>document.getElementById('hub-wifi-'+id),panel=document.getElementById('hub-wifi');
  const name=find('name'),password=find('password'),steps=find('steps');
  // found: a hub is on the cable. tested: null while the test runs, then whether it passed. status: the helper's last word, null without one.
  let found=false,tested=null,status=null,serial=null,typing=false,working=false,busy=false,again=false,shown=false,robot=null,reaching=0;
  // file: a TorqueWifi.java is on the hub. silent: the helper's page gave no answer. dead: the cable test found the app not answering.
  let file=false,silent=false,dead=false;
  let disconnecting=false,selected=null;
  // asked: the name last typed, never the password. finishing: the hub was restarted for a Go back that is still to be pressed again.
  // cut: the serial of a hub whose Go back the cable cut short. Nothing left on it may show that, so it is kept here.
  // unseen: words written while the section was not on screen. owed: what a join still has to say about the link, with what else it says.
  // warned: what reach() last put in the notice.
  let asked='',finishing=false,following=false,cut='',unseen=false,owed='',warned='';
  const unfinished=()=>cut!==''&&cut===serial;
  const under=()=>status?.state==='moving'||starting(status);

  // read: the words came from reading the robot, so they go with its cable.
  function say(kind,text='',{log=[],test=false,read=false}={}){
    const box=find('notice');box.className='notice '+kind;box.hidden=!text;find('said').textContent=text;box.dataset.read=read?'1':'';
    find('details').hidden=!log.length;find('details').open=false;find('details').lastElementChild.textContent=log.join('\n');
    find('test').hidden=!test;
    unseen=!!text&&!shown;
    if(text&&shown)box.scrollIntoView({block:'nearest'});
    // Said wherever the person is, as a failed update is.
    else if(text&&kind==='bad')window.toast?.(text);
  }
  const warn=text=>say(owed?'bad':'warn',owed?`${text} ${owed}`:text);
  function step(key,n){
    const text=STEPS[key]?.(n);if(!text||steps.lastElementChild?.textContent===text)return;
    steps.lastElementChild?.removeAttribute('aria-busy');
    const li=document.createElement('li');li.className='busy-line';li.setAttribute('aria-busy','true');li.textContent=text;steps.append(li);
  }
  function paint(){
    const on=status?.state==='on'&&!!status.address,saved=status?.name,ready=found&&tested&&!working;
    const form=found&&selected&&!working&&tested!==false&&(!saved||typing);
    // The robot is unplugged to drive it: its address stays on the page, with the way to choose a hub this site has never used under it.
    find('on').hidden=disconnecting||working||!on;
    find('empty').textContent=disconnecting?'Plug in the Control Hub with USB-C, then reopen Disconnect Hub from Wi-Fi to select it.':'Plug in the Control Hub, then reopen Set up Hub Wi-Fi to select it.';
    find('plug').hidden=found;find('cable').hidden=!found||tested===null&&env.overWifi();
    find('cable').lastElementChild.textContent=tested===null?'Sending to the robot and reading back.':tested?'Passed. Torque can send to this robot and read from it.':'Did not pass.';
    steps.hidden=!working;
    if(on){
      const [said,,reaches,keeps]=find('on').children;said.textContent=`The robot is on ${saved}.`;find('on').querySelector('output').textContent=status.address;
      reaches.textContent=`Your Driver Hub cannot connect while the robot is on ${saved}: it looks for the robot’s own Wi-Fi. Drive from Torque, or go back to the robot’s own Wi-Fi.`;
      keeps.textContent=looks(status)?'The robot keeps this address unless another device takes it. To be sure of it, reserve it for the robot in your router’s settings.'
        :'The address can change when the router restarts. Plug the cable in and open this page to see the new one.';
      find('ready').hidden=status.ready!==false;
      // An older network the hub would not give up (the helper's kept).
      find('kept').hidden=!status.kept;find('kept').textContent=KEPT(status.kept);
    }
    find('saved').hidden=disconnecting||!ready||!saved;
    // A robot that gave up joins at no start, so that is not said of it.
    const [joins,event,buttons]=find('saved').children;joins.hidden=!!status?.gaveUp;
    joins.textContent=`This robot joins ${saved} each time it starts. Its own Wi-Fi shows for a moment while it starts. It goes back to its own Wi-Fi when ${saved} is not there${looks(status)&&status.problem!=='hotspot'?`, and looks for ${saved} again every few minutes while nobody is connected to it`:''}.`;
    event.querySelector('span').textContent=saved;buttons.hidden=!saved;
    const old=status?.version<HUB_WIFI_VERSION;
    find('again').hidden=on&&!old;find('again').textContent=on?'Update Wi-Fi helper':'Join now';find('other').textContent=typing?'Hide network form':'Use another Wi-Fi';
    find('form').hidden=disconnecting||!form;
    find('form').querySelector('button').disabled=!ready||busy;
    find('forgets').hidden=!saved;
    find('forgets').textContent=`Connecting to another Wi-Fi makes the robot forget ${saved} first, even if the new one does not work.`;
    // Offered where there may be something to undo, and never on a hub that had none of it. An app that stopped answering gets it too.
    const held=!!(saved||status?.trying)||file||silent||unfinished()||status?.state==='own'&&!status.hotspot;
    find('back').hidden=busy||working||!found||!(tested&&held||tested===false&&dead&&(file||unfinished()));
    find('none').hidden=busy||!disconnecting||!ready||held||!find('notice').hidden;
    find('effect').textContent=`The Control Hub will forget ${saved||status?.trying||'the network saved by Torque'} and return to its own Wi-Fi. Torque removes the auto-join helper and rebuilds OnBot Java. Keep USB-C connected until this finishes. The Hub may restart.`;
    find('back').querySelector('button').textContent=disconnecting?'Disconnect and forget network':'Go back to the robot’s own Wi-Fi';
  }
  // Gone back to its own Wi-Fi: the saved robot at the old Wi-Fi's address cannot answer. One the person named stays.
  function unkeep(){
    const {[serial]:id,...rest}=env.read(ROBOTS,{});if(!id)return;env.write(ROBOTS,rest);
    const old=env.robots.list().find(r=>r.id===id);
    if(old&&old.autoName!==false)void window.deck.remove(id).catch(e=>window.toast?.(e.message));
  }
  // One saved robot for each Control Hub, whatever address the network gives it: kept by the hub's serial number.
  function keep(){
    const url=`http://${status.address}:8080/`,ssid=status.name;robot={url,name:ssid,ssid,kind:'ftc'};
    try{
      const ids=env.read(ROBOTS,{}),all=env.robots.list(),host=r=>{try{return new URL(r.url).hostname;}catch{return '';}};
      let old=all.find(r=>r.id===ids[serial])||all.find(r=>(r.kind==='ftc'||r.kind!=='web'&&r.url===`http://${status.address}/`)&&host(r)===status.address);
      // Another hub's entry at an address the router has handed on: never rewritten or claimed for this one.
      if(old&&old.id!==ids[serial]&&Object.values(ids).includes(old.id)){if(old.url===url&&old.ssid===ssid){robot={id:old.id};return;}old=undefined;}
      let kept=old;
      if(old?.url!==url||old.ssid!==ssid){
        kept=env.robots.upsert({...old,name:old?.autoName===false?old.name:'',url,ssid,kind:'ftc'});
        env.robots.updateTitle(kept.id,ssid);env.render();
      }
      robot={id:kept.id};
      if(ids[serial]!==kept.id)env.write(ROBOTS,{...ids,[serial]:kept.id});
    }catch(e){window.toast?.(e.message);}
  }
  // again: with no hub on the cable, where another notice, such as why a join failed, stays.
  async function reach(again=false){
    const mine=++reaching,at=status.address,on=status.name,line=find('reach');line.textContent='Checking that this computer reaches the robot.';
    // Said once; asked again, only in the place of this check's own words.
    const own=()=>!!warned&&!find('notice').hidden&&find('said').textContent===warned,may=()=>!again||find('notice').hidden||own(),
      tell=text=>{const all=owed?`${text} ${owed}`:text;if(!own()||warned!==all)warn(text);warned=all;};
    let p;for(let i=0;i<3&&!p?.robot;i++){if(i)await sleep(1000);p=await env.wifi.ping(at,1500);if(mine!==reaching)return;}
    // Until it answers it is asked again, so the words go by themselves once this computer has changed its Wi-Fi or Chrome's question got its Allow.
    for(let first=true;!p.robot;first=false){
      const why=await env.wifi.blocked();if(mine!==reaching)return;line.textContent='';
      if(first?may():own())tell(why||`This computer can’t reach the robot at ${at}. Put this computer on ${on} too. Some networks, such as a school’s guest Wi-Fi, keep devices apart; then use the robot’s own Wi-Fi.`);
      do{await sleep(3000);if(mine!==reaching||status?.state!=='on')return;}while(!shown||document.hidden);
      p=await env.wifi.ping(at,1500);if(mine!==reaching)return;
    }
    line.textContent='This computer reaches the robot over Wi-Fi.';
    // Drive needs Torque's other file on the robot, which Setup puts there over the cable (web/wifi-link.js).
    const refused=REFUSED[linkRefused(serial)];
    if(!p.helper){if(may())tell(refused?`Drive can’t connect to this robot over Wi-Fi yet. ${refused}`:'Torque’s Wi-Fi link isn’t on this robot yet, so Drive can’t connect over Wi-Fi. Keep the cable in and open Setup once, and Torque puts it on. The Robot Controller app restarts then, so the robot may stay on its own Wi-Fi. Come back here and press Join now.');}
    else if(own())say(owed?'bad':'',owed);
  }
  // Its driving link can open a moment after it has joined: read again until it says it is ready.
  async function untilReady(){
    // reach() has just taken a new number: a later look, press or arrival ends this wait.
    const mine=reaching;
    for(let i=0;i<30&&mine===reaching&&status?.state==='on'&&status.ready===false&&shown&&found;i++){
      await sleep(2000);if(busy)return;
      const s=await env.cable(readWifi,serial).then(r=>r.status,()=>null);
      // One read that failed is no reason to stop asking.
      if(busy)return;if(s){status=s;paint();}
    }
    if(mine===reaching&&!busy&&shown&&found&&status?.state==='on'&&status.ready===false)warn('The robot is still not ready. Switch it off and on, then open this page again.');
  }
  const arrived=()=>{if(!disconnecting&&status?.state==='on'&&status.address){keep();void reach();void untilReady();}};
  // After an app start (also one on the way) the robot tries its saved Wi-Fi by itself, a while later: followed, one loop at a time.
  async function restarting(){
    if(following)return;following=true;
    try{
      for(let i=0;i<80&&under()&&shown&&found;i++){
        await sleep(3000);if(busy)return;
        const s=await env.cable(readWifi,serial).then(r=>r.status,()=>null);
        if(busy)return;if(s){status=s;paint();}
      }
      if(under())return;
      const reason=why(status,false,asked);say(reason?'bad':'',reason?.text,{log:reason?logOf(reason.code,status):[],read:true});arrived();
    }finally{following=false;}
  }
  // Opens the form on a Wi-Fi whose password has to be typed again.
  const retype=n=>{typing=true;name.value=n;};

  // No hub on the cable: what was read or tested over it is over, unless it is yet to be seen (keep). The address stays.
  function gone(keep){password.value='';found=typing=false;tested=null;if(!keep&&(!find('test').hidden||find('notice').dataset.read))say('');paint();}
  // The only way to select a Hub is through Chrome's picker. Replugging
  // or retrying in the dialog must never switch to another paired device.
  function showTool(trigger,picked){
    selected=picked;disconnecting=trigger.classList.contains('wifi-disconnect');
    find('title').textContent=trigger.textContent;
    name.value=password.value='';
    found=!!picked;shown=true;
    paint();panel.showModal();panel.scrollTop=0;
    if(!find('form').hidden)name.focus();
  }
  function dismiss(){
    shown=false;password.value='';reaching++;
    panel.close();
  }
  find('close').onclick=dismiss;
  panel.oncancel=e=>{e.preventDefault();dismiss();};
  let reading;
  function look(press=false,trigger=null,picked=null){
    if(busy){again=true;return;}
    reading=readHub(press,trigger,picked);
  }
  async function readHub(press,trigger,picked){
    // A tab in the background never takes the hub.
    if(document.hidden)return;
    busy=true;again=false;
    // Words nobody has seen stay for this visit, unless this look has its own.
    const held=unseen;unseen=false;
    // What the page knows of the last hub goes only once there is another to read: Chrome's list can be closed with none picked.
    function fresh(){
      reaching++;status=null;tested=null;typing=false;file=silent=dead=false;
      if(!held){owed='';say('');}
    }
    try{
      if(trigger){
        fresh();showTool(trigger,picked);
      }else{
        if(env.overWifi()){say('bad',DRIVE,{test:true});return;}
        if(!selected||!(await env.usb.devices().catch(()=>[])).some(h=>h.serial===selected)){
          gone(held);
          if(!disconnecting&&status?.state==='on'&&status.address)void reach(true);
          return;
        }
        fresh();found=true;paint();
      }
      if(env.overWifi()){found=false;say('bad',DRIVE,{test:true});return;}
      await env.cable(async c=>{
        serial=c.serial;
        const t=await cableTest(c);tested=t.ok;
        if(!t.ok){
          dead=t.why==='app';if(dead)file=await leftOnHub(c);
          return say('bad',TEST[t.why]||t.detail,{test:true});
        }
        paint();const first=await readWifi(c);status=first.status;silent=first.helper==='no-answer';file=await leftOnHub(c);
        // Still on its way, from its start or from before a reload: followed to its end.
        const followed=status?.state==='moving';
        if(followed){
          steps.replaceChildren();working=true;
          const to=(key,now)=>{status=now;step(key,now.name||now.trying||asked||'the Wi-Fi');paint();};
          to(status.step,status);
          const r=await follow(c,to,status.step);status=r.status||status;silent=!r.done;
        }
        // A fresh setup press always offers credentials, even for a saved network.
        if(!disconnecting&&!followed&&status?.name){
          typing=true;
          if(!name.value)name.value=status.name;
        }
        const reason=why(status,followed,asked);
        // Nothing left on the hub: nothing left to finish.
        finishing&&=file;
        if(reason){
          if(status.name&&['password','security','sign-in','open','forgotten'].includes(status.gaveUp||''))retype(status.name);
          say('bad',reason.text,{log:logOf(reason.code,status),read:true});
        }else if(silent)say('bad',PROBLEM['no-answer'](),{test:true});
        // Asked for again here, where the button is.
        else if(finishing)say('bad',PROBLEM.rebooting());
        else if(unfinished())say('bad','The USB cable came out before Torque had finished. Press Go back to the robot’s own Wi-Fi once more to finish.');
        arrived();
      },selected,press);
    }catch(e){
      // Closing Chrome's list without a hub is not a problem to report; the hub's own errors have a word for a code.
      if(!trigger&&typeof e.code!=='string')say('bad',e.message);
      // Pulled while a move was being followed: the robot carries on.
      else if(working&&whyNot(e)==='cable')say('bad',PROBLEM.cable('',null,true));
      else{found=true;tested=false;say('bad',whyNot(e)==='cable'?CABLE:e.message,{test:true});}
    }finally{
      await settled();
      if(trigger&&shown&&disconnecting&&!find('back').hidden)find('back').scrollIntoView({block:'nearest'});
      if(under())void restarting();
    }
  }
  // The hub may have gone, or come back, while it was busy.
  async function settled(){
    if(!env.usb.current()&&!(await env.usb.devices().catch(()=>[])).some(h=>h.serial===selected))found=false;
    working=busy=false;
    paint();if(again&&shown)look();
  }
  // CHANGES THE ROBOT'S WI-FI: one press, from its first step to its end. work(c,onStep) answers as web/hub-wifi.js does.
  async function change(n,work,done){
    if(busy||!selected||serial!==selected||!found)return;
    // Drive may have connected over Wi-Fi since the test: no press here closes it.
    if(env.overWifi()){say('bad',DRIVE,{test:true});return;}
    password.value='';busy=working=true;again=false;reaching++;owed='';say('');steps.replaceChildren();step('ready');paint();steps.scrollIntoView({block:'nearest'});
    let moved=false;
    try{
      // Drive on the cable closes for this, which stops an op mode it runs: never under someone driving. A robot that can't say is not
      // being driven. A cable that another tab or program holds stops the press here, before anything is closed.
      const ask=more=>env.cable(idle,serial,true).then(free=>free?'':'op-mode',e=>{
        if(more&&e.code==='USB_RELAY_RESTARTED')return ask(false);
        if(['tab','busy','usb','unanswered'].includes(e.code))throw e;
        return ['in-use','cable'].includes(whyNot(e))?whyNot(e):'';});
      const used=await ask(true);
      const r=used?{ok:false,problem:used}:await env.alone(c=>work(c,(key,s)=>{moved||=MOVES.has(key);step(key,s?.name||n);}),serial);
      if(r.status||moved)status=r.status||null;
      silent=r.problem==='no-answer';
      // What the hub holds now, for the way back. Unknown with the cable out.
      file=await env.cable(leftOnHub,serial).catch(()=>file);
      owed=LINK[r.link]||'';
      if(r.ok){typing=finishing=false;cut='';done(r);if(owed)say('bad',owed);}
      else{
        let text=problem(r.problem,n,r.status,r.begun,r.phase);
        const at=r.status?.state==='on'&&r.status.name,old=r.status?.kept;
        if(at&&STILL[r.problem])text=STILL[r.problem](at);
        // Only where the form is there to take it.
        const near=r.problem==='not-found'&&(!status?.name||typing)?nearName(n,r.status?.seen):'';
        if(near){name.value=near;text=`The robot sees ${near}, spelled a little differently from what you typed. Torque put that name in the field. Type the password again and press Connect the robot.`;}
        // Nothing was changed only when nothing was: not when the helper has just gone on.
        if(r.added&&text.includes(', so nothing was changed'))text=`${text.replace(', so nothing was changed','')} ${ON_ROBOT}`;
        else if(r.linked&&text.includes(', so nothing was changed'))text=`${text.replace(', so nothing was changed','')} Torque started putting its Wi-Fi link on the robot, but the robot’s Wi-Fi was not changed.`;
        if(owed&&!['rebuild','team-fails'].includes(r.problem))text+=' '+owed;
        if(r.phase&&r.phase!=='link')cut=serial;
        if(old&&old!==n)text+=' '+KEPT(old);
        if(status?.name&&['password','forgotten'].includes(r.problem))retype(status.name);
        // The hub goes down: what it said is over.
        if(r.problem==='rebooting'){status=null;finishing=true;}
        // Said once more where the sentence does not: the robot really is back. Not where its move is not over or was never made.
        say('bad',moved&&r.status?.hotspot&&!['moving','restarted','op-mode'].includes(r.problem)&&!text.includes('own Wi-Fi')?`${text} The robot is back on its own Wi-Fi.`:text,{log:logOf(r.problem,r.status||r.last)});
      }
    }catch(e){say('bad',e.message);}
    finally{await settled();}
    if(under())void restarting();
  }

  find('form').onsubmit=e=>{
    e.preventDefault();if(busy||!tested||find('form').hidden)return;
    const n=name.value,bad=checkForm(n,password.value);
    if(bad){say('bad',PROBLEM[bad]());(bad.startsWith('name')?name:password).focus();return;}
    const target=serial;
    const askBuild=()=>shown&&target===selected&&target===serial&&document.visibilityState==='visible'&&
      window.confirm('Build and continue Wi-Fi setup?\n\nThe Hub’s file dates are unreliable. Torque will build all saved OnBot Java code, including team edits, install the Wi-Fi tools and restart the Robot Controller app. If the build fails, some OpModes may be unavailable until you fix the code.\n\nChoose Cancel to review the code first.');
    let secret=password.value;password.value='';asked=n;
    void change(n,(c,onStep)=>{const p=secret;secret='';return joinWifi(c,n,p,{onStep,askBuild,backup:(file,text)=>env.keep(c.serial,file,text)});},()=>{name.value='';arrived();})
      // After a failure the password is typed again: the keyboard is put back there.
      .then(()=>{if(!find('form').hidden&&!find('notice').hidden)password.focus({preventScroll:true});});
  };
  find('again').onclick=()=>void change(status.name,(c,onStep)=>againWifi(c,{onStep,backup:(file,text)=>env.keep(c.serial,file,text)}),arrived);
  find('other').onclick=()=>{typing=!typing;password.value='';paint();if(typing)name.focus();};
  find('back').querySelector('button').onclick=()=>{
    if(find('back').hidden||disconnecting&&(!selected||serial!==selected))return;
    const was=status?.name||status?.trying||'that Wi-Fi';
    void change(was,(c,onStep)=>forgetWifi(c,{onStep,rebuild:unfinished()}),r=>{
      status=r.status;unkeep();
      // A note that still names the Wi-Fi, beside a helper that may still be built in, is read at the next start.
      const n=r.status?.trying||was,may=r.left==='file'&&r.build;
      const text=[BACK[r.left]?.(n),may&&`The robot may join ${n} again at its next start.`,
        may&&r.build==='left'?BACK.left().replace(' It does nothing by itself.',''):BACK[r.build]?.()].filter(Boolean);
      say(['broken','rebuild'].includes(r.build)?'bad':text.length?'warn':'',text.join(' ')||BACK.done(n));
    });
  };
  // Keep the picker on the button's user gesture. Reopening during an
  // outstanding build only shows its progress, never starts another change.
  for(const trigger of triggers)trigger.onclick=async()=>{
    if(working){
      if(!panel.open){shown=true;panel.showModal();}
      return;
    }
    const blocked=env.overWifi();
    let picked=null,error='';
    if(env.usb.supported&&!blocked){
      try{picked=await env.usb.choose();}catch(e){
        if(e.name==='NotFoundError')return;
        error=e.message;
      }
      if(!picked&&!error)return;
    }
    // A dialog can be closed and reopened before its first cable read
    // finishes. Ask Chrome immediately, then serialize the two reads.
    await reading;
    if(picked)look(true,trigger,picked);
    else{
      status=tested=null;showTool(trigger,null);
      say('bad',blocked?DRIVE:error,{test:blocked});
    }
  };
  find('test').onclick=()=>look(true);
  find('copy').onclick=()=>void navigator.clipboard.writeText(status.address).then(()=>window.toast?.('Address copied.'),()=>window.toast?.('Torque could not copy the address. Select it and copy it yourself.'));
  find('drive').onclick=()=>{dismiss();void env.open(robot).catch(e=>say('bad',e.message));};
  // A closed cable is not a pulled one: the page lets go of the hub by itself between reads.
  env.usb.onChange?.(({why})=>{
    if(why==='plugged'){if(shown)void look();}
    else if(why==='unplugged'){password.value='';if(!busy)gone();}
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&shown&&!found&&!busy)void look();});
  if(!env.usb.supported){find('only').hidden=false;find('empty').hidden=true;}
  paint();
}
