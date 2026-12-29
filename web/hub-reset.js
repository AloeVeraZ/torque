// Android 7.1 on the REV Control Hub. The system Settings app owns the
// factory data reset. Never send a privileged broadcast or erase individual files.
const PROPERTIES='getprop ro.product.model; getprop ro.product.manufacturer; getprop ro.serialno; getprop ro.build.version.sdk; getprop ro.controlhub.os.version; getprop ro.product.device; getprop sys.boot_completed';
const WRONG='Torque could not verify this REV Control Hub. Choose the Control Hub again with USB-C.';
const UNAVAILABLE='Torque could not verify the factory reset screen in Android Settings. No erase was requested. Check the Hub before trying again.';
const SETTINGS='com.android.settings';
const LAUNCH="am start -W -a android.settings.PRIVACY_SETTINGS -n 'com.android.settings/.Settings$PrivacySettingsActivity'";
const FOCUS=String.raw`dumpsys window windows | grep 'mCurrentFocus=' | grep -Eq ' u0 com\.android\.settings/(\.|com\.android\.settings\.)(Settings\$PrivacySettingsActivity|SubSettings)([ }]|$)'`;
// Only read Android Settings. Never log a screen or store its contents in the browser.
const SCREEN=FOCUS+" && (f=$(mktemp /data/local/tmp/torque-settings-XXXXXX) || exit 1; trap 'rm -f \"$f\"' EXIT; uiautomator dump \"$f\" >/dev/null 2>&1 && cat \"$f\")";
const pause=ms=>new Promise(r=>setTimeout(r,ms));

export async function identifyHub(c,serial){
  if(!serial||c.kind!=='usb'||c.host!=='usb'||c.serial!==serial)throw Error(WRONG);
  const lines=(await c.shell(PROPERTIES)).trim().split(/\r?\n/);
  const [model,maker,id,sdk,os,device,boot]=lines;
  if(lines.length!==7||maker!=='REV Robotics'||model!=='Control Hub v1.0'||id!==serial||device!=='rk3328_box'||!/^1\.\d+\.\d+$/.test(os)||sdk!=='25')throw Error(WRONG);
  if(boot!=='1')throw Error('The Control Hub is starting. Wait for it to finish, then choose it again.');
  return {serial,model,os};
}

// Each step must be the expected enabled system control on this screen.
// A PIN, restriction, overlay, other activity or unknown layout stops the flow.
function target(xml,step){
  const doc=new DOMParser().parseFromString(xml,'application/xml');
  if(doc.documentElement.nodeName!=='hierarchy'||doc.querySelector('parsererror'))return;
  const nodes=Array.from(doc.querySelectorAll('node'));
  if(!nodes.length||nodes.some(n=>n.getAttribute('package')!==SETTINGS))return;
  const matches=nodes.filter(n=>{
    const id=n.getAttribute('resource-id'),text=n.getAttribute('text');
    if(n.getAttribute('enabled')!=='true')return false;
    if(step===0)return id==='android:id/title'&&text==='Factory data reset';
    return n.getAttribute('class')==='android.widget.Button'&&n.getAttribute('clickable')==='true'&&
      (step===1?id===SETTINGS+':id/initiate_master_clear'&&/^Reset (tablet|phone)$/i.test(text):
        id===SETTINGS+':id/execute_master_clear'&&/^Erase everything$/i.test(text));
  });
  if(matches.length!==1)return;
  const bounds=/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(matches[0].getAttribute('bounds'));
  if(!bounds)return;
  const [,left,top,right,bottom]=bounds.map(Number);
  if(right-left<10||bottom-top<10||right>4096||bottom>4096)return;
  return Math.floor((left+right)/2)+' '+Math.floor((top+bottom)/2);
}

// Only called once per confirmed countdown. guard() checks the live USB session
// and cancellation again after every wait. Never retry an input, even on timeout.
export async function resetHub(c,hub,{guard,stopped,committing}){
  guard();
  const current=await identifyHub(c,hub.serial);
  if(current.os!==hub.os)throw Error(WRONG);
  guard();
  await stopped();
  guard();
  const launched=await c.shell(LAUNCH);
  if(!/^Status: ok\s*$/m.test(launched)||/Error|Exception/.test(launched))throw Error(UNAVAILABLE);
  for(let step=0;step<3;step++){
    guard();
    const point=target(await c.shell(SCREEN),step);
    if(!point)throw Error(UNAVAILABLE);
    if(step===2){
      // A new driver or op mode could have appeared while Settings opened.
      guard();await stopped();guard();
      if(target(await c.shell(SCREEN),step)!==point)throw Error(UNAVAILABLE);
    }
    guard();
    if(step===2)committing();
    const answer=await c.shell(FOCUS+' && input tap '+point+' && echo tapped');
    if(answer.trim()!=='tapped')throw Error(UNAVAILABLE);
    if(step<2)await pause(400);
  }
}
