'use strict';
// A MotionModule robot's hardware.py (github.com/AloeVeraZ/MotionModule), read and edited as text, for Setup → Configure.
// MotionModule reads the file as data: HARDWARE = { ... } holding only Python literals (dicts, lists, strings, numbers,
// True, False, None). Torque parses that literal with every value's place in the text, and an edit replaces only those
// characters, so comments, layout and every GPIO stay exactly as they were. What may change is each motor's name and
// inverted, and each servo's name: MotionModule locks the wiring, so anything else differing after an edit is refused.
//
// Also here: reading the zip MotionModule's GET /api/projects/download gives (the active program's folder), and the rules
// its POST /api/projects/deploy checks, so a folder is only sent back when every one of its files will be taken.

const zlib=require('node:zlib');

// MotionModule's own rule for a motor or servo name (core/motion_module/config.py NAME_PATTERN).
const NAME=/^[A-Za-z][A-Za-z0-9_]{0,31}$/;

// ---- the literal, with where each value is
// A node: {type:'dict', pairs:[[key, value]], start, end} | {type:'list', items, start, end} | {type:'scalar', value, raw, start, end}.
function parseLiteral(text,from){let i=from;
  const fail=what=>{throw Error(`hardware.py could not be read at character ${i}: ${what}.`);};
  function skip(){for(;;){while(i<text.length&&/\s/.test(text[i]))i++;if(text[i]==='#'){while(i<text.length&&text[i]!=='\n')i++;continue;}if(text[i]==='\\'&&text[i+1]==='\n'){i+=2;continue;}return;}}
  function value(){skip();const start=i,c=text[i];
    if(c==='{'||c==='['){i++;const dict=c==='{',close=dict?'}':']',out=dict?{type:'dict',pairs:[],start}:{type:'list',items:[],start};
      for(;;){skip();if(text[i]===close){i++;break;}
        if(dict){const k=value();skip();if(text[i]!==':')fail('a colon was expected');i++;const v=value();out.pairs.push([k,v]);}
        else out.items.push(value());
        skip();if(text[i]===','){i++;continue;}if(text[i]===close){i++;break;}fail(`a comma or ${close} was expected`);}
      out.end=i;return out;}
    if(c==='"'||c==="'"){if(text.startsWith(c.repeat(3),i))fail('a triple-quoted string is not taken here');i++;let s='';
      while(i<text.length&&text[i]!==c){if(text[i]==='\n')fail('a string runs past its line');if(text[i]==='\\'){const n=text[i+1];s+=({n:'\n',t:'\t','\\':'\\',"'":"'",'"':'"'})[n]??fail('an escape Torque does not read');i+=2;continue;}s+=text[i++];}
      if(text[i]!==c)fail('a string does not end');i++;return {type:'scalar',value:s,raw:text.slice(start,i),quote:c,start,end:i};}
    const m=/^(?:True|False|None|-?0[xX][0-9a-fA-F_]+|-?\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?)/.exec(text.slice(i,i+40));if(!m)fail('a value was expected');i+=m[0].length;
    const raw=m[0],v=raw==='True'?true:raw==='False'?false:raw==='None'?null:/x/i.test(raw)?parseInt(raw.replace(/_/g,''),16):Number(raw.replace(/_/g,''));
    return {type:'scalar',value:v,raw,start,end:i};}
  const node=value();return {node,end:i};}

// The plain value of a node (dict keys as strings, as JSON has them).
function plain(n){if(n.type==='scalar')return n.value;if(n.type==='list')return n.items.map(plain);return Object.fromEntries(n.pairs.map(([k,v])=>[String(k.value),plain(v)]));}
const entry=(dict,key)=>dict?.type==='dict'?dict.pairs.find(([k])=>String(k.value)===String(key))?.[1]:undefined;

// -> {tree, data, motors:[{channel, name, inverted, forwardGpio, reverseGpio}], servos:{...settings, channels:[{key, name, board, channel}]}}
function parse(text){text=String(text??'');const at=/^HARDWARE\s*=\s*/m.exec(text);if(!at)throw Error('hardware.py has no HARDWARE = { ... } in it.');
  const {node}=parseLiteral(text,at.index+at[0].length);if(node.type!=='dict')throw Error('HARDWARE in hardware.py is not a dictionary.');
  const data=plain(node),motorsNode=entry(node,'motors');if(motorsNode?.type!=='dict')throw Error('hardware.py has no motors dictionary that Torque can read.');
  const motors=motorsNode.pairs.map(([k,v])=>{const d=v.type==='dict'?plain(v):null;if(!d||!Number.isInteger(k.value))throw Error(`Motor ${k.raw} in hardware.py is not written as Torque reads it.`);
    return {channel:k.value,name:typeof d.name==='string'?d.name:`driver_${k.value}`,inverted:d.inverted===true,forwardGpio:d.forward_gpio??null,reverseGpio:d.reverse_gpio??null};}).sort((a,b)=>a.channel-b.channel);
  const s=data.servos&&typeof data.servos==='object'?data.servos:{},channelsNode=entry(entry(node,'servos'),'channels');
  const channels=channelsNode?.type==='dict'?channelsNode.pairs.map(([k,v])=>{const d=v.type==='dict'?plain(v):{};const board=Number.isInteger(d.board)?d.board:0,channel=Number.isInteger(d.channel)?d.channel:Number(k.value);
    return {key:String(k.value),name:typeof d.name==='string'?d.name:`servo_${board*16+channel}`,board,channel};}):[];
  return {tree:node,data,motors,servos:{enabled:s.enabled!==false,addresses:Array.isArray(s.addresses)?s.addresses:[],minPulse:s.minimum_pulse_us??null,maxPulse:s.maximum_pulse_us??null,frequency:s.frequency_hz??null,outputEnableGpio:s.output_enable_gpio??null,channels,named:channelsNode?.type==='dict'}};}

// What may not change: everything but the motors' names and inverted and the servos' names.
function locked(data){const d=JSON.parse(JSON.stringify(data));for(const m of Object.values(d.motors||{}))if(m&&typeof m==='object'){delete m.name;delete m.inverted;}
  for(const c of Object.values(d.servos?.channels||{}))if(c&&typeof c==='object')delete c.name;return d;}

// Python's way of writing the string, in the quote the file already uses.
const quoted=(s,q)=>q+String(s).replace(/\\/g,'\\\\').replace(new RegExp(q,'g'),'\\'+q)+q;

// edits: {motors: {channel: {name?, inverted?}}, servos: {key: {name?}}} (a servo by its key in hardware.py's channels).
// -> the new text. Unchanged values leave the text byte for byte as it was. Throws, with what to fix, for a name
// MotionModule would refuse, two outputs with one name, a channel hardware.py does not have, or anything locked moving.
function edit(text,edits={}){text=String(text??'');const before=parse(text),changes=[];
  const set=(dict,key,next,{quote='"',where}={})=>{const v=entry(dict,key);
    if(v){if(v.type!=='scalar')throw Error(`${where}: ${key} is not a plain value in hardware.py.`);const raw=typeof next==='boolean'?(next?'True':'False'):quoted(next,v.quote||quote);if(v.value!==next)changes.push([v.start,v.end,raw]);return;}
    // Not written yet: added after the entry's last value, as MotionModule's own files write it.
    if(next===(key==='inverted'?false:undefined))return;const last=dict.pairs.at(-1),raw=typeof next==='boolean'?(next?'True':'False'):quoted(next,quote);const q=last?.[0]?.quote||quote;
    changes.push(last?[last[1].end,last[1].end,`, ${quoted(key,q)}: ${raw}`]:[dict.start+1,dict.start+1,`${quoted(key,q)}: ${raw}`]);};
  const motorsNode=entry(before.tree,'motors');
  for(const [ch,e] of Object.entries(edits.motors||{})){const m=entry(motorsNode,ch);if(m?.type!=='dict')throw Error(`hardware.py has no motor on channel ${ch}.`);const where=`Motor ${ch}`;
    if(e.name!==undefined)set(m,'name',String(e.name).trim(),{where});if(e.inverted!==undefined)set(m,'inverted',!!e.inverted,{where});}
  const channelsNode=entry(entry(before.tree,'servos'),'channels');
  for(const [key,e] of Object.entries(edits.servos||{})){const s=entry(channelsNode,key);if(s?.type!=='dict')throw Error(`hardware.py has no servo ${key} under servos → channels.`);
    if(e.name!==undefined)set(s,'name',String(e.name).trim(),{where:`Servo ${key}`});}
  let out=text;for(const [a,b,raw] of changes.sort((x,y)=>y[0]-x[0]))out=out.slice(0,a)+raw+out.slice(b);
  const after=parse(out);check(after);
  if(JSON.stringify(locked(after.data))!==JSON.stringify(locked(before.data)))throw Error('Torque’s change would have moved something the controller locks, such as a GPIO, so nothing was changed.');
  return out;}
// MotionModule's checks on names: its pattern, and one name for one output across motors and servos, in any case.
function check(hw){const seen=new Map();
  for(const [what,name] of [...hw.motors.map(m=>[`Motor ${m.channel}`,m.name]),...hw.servos.channels.map(c=>[`Servo ${c.board}:${c.channel}`,c.name])]){
    if(!NAME.test(name))throw Error(`${what}’s name “${name}” has to start with a letter and use only letters, numbers and underscores, up to 32 characters, such as front_left.`);
    const k=name.toLowerCase();if(seen.has(k))throw Error(`${seen.get(k)} and ${what} are both called “${name}”. Give each its own name.`);seen.set(k,what);}}
// The names an edit takes away: [{old, now, what}].
function renamed(oldText,newText){const a=parse(oldText),b=parse(newText),out=[];
  for(const m of a.motors){const n=b.motors.find(x=>x.channel===m.channel);if(n&&n.name!==m.name)out.push({old:m.name,now:n.name,what:`motor ${m.channel}`});}
  for(const s of a.servos.channels){const n=b.servos.channels.find(x=>x.key===s.key);if(n&&n.name!==s.name)out.push({old:s.name,now:n.name,what:`servo ${s.board}:${s.channel}`});}
  return out;}
// Where a program's other files still use a name, in quotes as module.motor("front_left") does: [{name, file}].
function stillUsed(files,names,skip=[]){const out=[];for(const [p,body] of Object.entries(files)){if(!/\.py$/i.test(p)||skip.includes(p))continue;const text=Buffer.isBuffer(body)?body.toString('utf8'):String(body);
  for(const n of names)if(new RegExp(`["']${n}["']`).test(text))out.push({name:n,file:p});}return out;}

// ---- the zip from GET /api/projects/download: Python's zipfile, stored or deflated, no ZIP64. -> {path: Buffer}
function readZip(buf){
  if(!Buffer.isBuffer(buf))buf=Buffer.from(buf);
  const damaged=()=>Error('The controller’s project download is damaged. Download it again before saving.');
  const tooLarge=reason=>Error(`${reason} Save hardware.py to a file instead.`);
  let eocd=-1;
  for(let i=buf.length-22;i>=Math.max(0,buf.length-22-65535);i--){
    if(buf.readUInt32LE(i)===0x06054b50&&i+22+buf.readUInt16LE(i+20)===buf.length){eocd=i;break;}
  }
  if(eocd<0)throw damaged();
  const count=buf.readUInt16LE(eocd+10),dirAt=buf.readUInt32LE(eocd+16);
  if(buf.readUInt32LE(eocd+4)!==0||buf.readUInt16LE(eocd+8)!==count||dirAt+buf.readUInt32LE(eocd+12)!==eocd)throw damaged();
  if(count>DEPLOY.files)throw tooLarge('The project contains more than 250 entries.');
  const entries=[],names=new Set();let p=dirAt,total=0;
  for(let n=0;n<count;n++){
    if(p+46>eocd||buf.readUInt32LE(p)!==0x02014b50)throw damaged();
    const flags=buf.readUInt16LE(p+8),method=buf.readUInt16LE(p+10),crc=buf.readUInt32LE(p+16);
    const size=buf.readUInt32LE(p+20),full=buf.readUInt32LE(p+24),nameLen=buf.readUInt16LE(p+28);
    const end=p+46+nameLen+buf.readUInt16LE(p+30)+buf.readUInt16LE(p+32),local=buf.readUInt32LE(p+42);
    if(end>eocd||local+30>dirAt||buf.readUInt32LE(local)!==0x04034b50)throw damaged();
    const nameBytes=buf.subarray(p+46,p+46+nameLen),name=nameBytes.toString(flags&0x800?'utf8':'latin1');
    if((flags&~0x806)!==0||![0,8].includes(method))throw Error(`${name} uses an unsupported ZIP format. Save hardware.py to a file instead.`);
    const directory=name.endsWith('/'),path=directory?name.slice(0,-1):name;
    if(!path||path.includes('\\')||path.includes('\0')||path.split('/').some(part=>!part||part==='.'||part==='..'))throw damaged();
    const key=path.toLowerCase();
    if(names.has(key))throw Error(`The controller’s project download has a duplicate path: ${name}. Save hardware.py to a file instead.`);
    names.add(key);
    const start=local+30+nameLen+buf.readUInt16LE(local+28);
    if(start+size>dirAt||buf.readUInt16LE(local+26)!==nameLen||!buf.subarray(local+30,local+30+nameLen).equals(nameBytes)||
      buf.readUInt16LE(local+6)!==flags||buf.readUInt16LE(local+8)!==method||buf.readUInt32LE(local+14)!==crc||
      buf.readUInt32LE(local+18)!==size||buf.readUInt32LE(local+22)!==full||(method===0&&size!==full)||(directory&&full!==0))throw damaged();
    if(full>DEPLOY.fileBytes)throw tooLarge(`${name} is larger than 2 MiB.`);
    total+=full;if(total>DEPLOY.bytes)throw tooLarge('The project is larger than 8 MiB.');
    entries.push({name,directory,start,size,full,method,crc});p=end;
  }
  if(p!==eocd)throw damaged();
  const out=Object.create(null);
  for(const {name,directory,start,size,full,method,crc} of entries){
    const raw=buf.subarray(start,start+size);let data;
    try{data=method===0?raw:zlib.inflateRawSync(raw,{maxOutputLength:Math.max(1,full)});}catch{throw damaged();}
    if(data.length!==full||zlib.crc32(data)!==crc)throw damaged();
    if(!directory)out[name]=data;
  }
  return out;
}

// ---- what POST /api/projects/deploy takes (core/motion_module/deploy.py), checked before anything is sent.
const DEPLOY={suffixes:['.py','.md','.txt','.ino'],fileBytes:2*1024*1024,files:250,bytes:8*1024*1024,
  skipped:['.git','.mypy_cache','.pytest_cache','.ruff_cache','.venv','__pycache__','build','dist','node_modules']};
// files: {path: Buffer}. -> {root, problems: [plain sentences]}. One folder, every file one deploy accepts.
function deployable(files){const paths=Object.keys(files),roots=new Set(paths.map(p=>p.split('/')[0])),problems=[];
  if(!paths.length)problems.push('The folder the controller sent is empty.');if(roots.size>1||paths.some(p=>!p.includes('/')))problems.push('The controller’s download is not one folder.');
  let total=0;for(const p of paths){const rest=p.split('/').slice(1),name=rest.at(-1)||'';if(rest.some(x=>DEPLOY.skipped.includes(x))){problems.push(`${rest.join('/')} would be omitted by the controller during upload.`);continue;}
    const dot=name.lastIndexOf('.'),suffix=dot>0?name.slice(dot).toLowerCase():'';if(!DEPLOY.suffixes.includes(suffix))problems.push(`${rest.join('/')} is not a .py, .md, .txt or .ino file, and the controller only takes those back.`);
    const n=files[p].length;total+=n;if(n>DEPLOY.fileBytes)problems.push(`${rest.join('/')} is larger than 2 MiB.`);if(files[p].includes(0))problems.push(`${rest.join('/')} is not a text file.`);}
  if(paths.length>DEPLOY.files)problems.push('The folder has more than 250 files.');if(total>DEPLOY.bytes)problems.push('The folder is larger than 8 MiB.');
  return {root:[...roots][0]||'',problems};}

module.exports={NAME,parse,edit,check,renamed,stillUsed,readZip,deployable,DEPLOY};
