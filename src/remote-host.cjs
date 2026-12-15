'use strict';
// Separate from the local app and its browser storage. The only operator API is
// the object returned to the local terminal. No request can select a target.
const fs=require('node:fs'),path=require('node:path'),https=require('node:https'),net=require('node:net');
const {randomBytes,randomInt,timingSafeEqual,createHash}=require('node:crypto');
const {createDrive,allowedMode}=require('./remote-drive.cjs');
const {createRobotProxy}=require('./remote-robot.cjs');
const PREFIX='/_torque/',COOKIE='__Host-torque';
const digest=value=>createHash('sha256').update(value).digest();
const same=(secret,value)=>!!secret&&timingSafeEqual(secret,digest(value));
const hex=n=>randomBytes(n).toString('hex');
function privateIP(ip){
  if(!net.isIPv4(ip))return false;
  const [a,b]=ip.split('.').map(Number);
  return a===10||a===172&&b>=16&&b<=31||a===192&&b===168;
}
function options({origin,target,ftc,teleop,listen='127.0.0.1',port=9443}){
  if(ftc!==undefined){
    if(target!==undefined||!net.isIPv4(ftc)||!allowedMode(teleop))throw Error('Select a single Control Hub IPv4 address and one team TeleOp.');
  }else if(teleop!==undefined||!target)throw Error('Choose a web robot or an FTC driver session.');
  const site=new URL(origin),robot=new URL(ftc?'http://'+ftc:target);
  const localTest=process.env.DECK_NO_ROBOT==='1';
  if(site.protocol!=='https:'||site.href!==site.origin+'/')throw Error('Use a dedicated https:// hostname with its public port and no path.');
  if(!net.isIPv4(robot.hostname)||!['http:','https:'].includes(robot.protocol)||robot.href!==robot.origin+'/'||robot.port==='0')
    throw Error('Enter the HTTP or HTTPS address of the robot’s control page at the root of its IPv4 address.');
  if(localTest){
    if(robot.hostname!=='127.0.0.1'||listen!=='127.0.0.1'||site.hostname!=='127.0.0.1')
      throw Error('Isolated tests only allow loopback addresses.');
  }else{
    if(!privateIP(robot.hostname))throw Error('Use a private LAN IPv4 address for the robot.');
    if(!privateIP(listen)&&listen!=='127.0.0.1')throw Error('Bind to one private LAN IPv4 address or 127.0.0.1.');
    if(listen===robot.hostname||site.port==='0')throw Error('The robot needs its own address and the public port must be valid.');
  }
  if(!Number.isInteger(port)||port>65535||port<(localTest?0:1024))throw Error('Use a listening port between 1024 and 65535.');
  return {site,robot,listen,port};
}
function joinFiles(driver){
  const files=new Map();
  const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml',woff2:'font/woff2'};
  for(const file of ['join.html','join.js','join.css',...(driver?['drive.html','drive.js','drive.css']:[]),'tokens.css','base.css','icon.svg',
    'fonts/inter-latin.woff2','fonts/barlow-condensed-700-latin.woff2','fonts/opendyslexic-regular.woff2','fonts/opendyslexic-bold.woff2']){
    const from=/^(join|drive)\./.test(file)?'web/remote':'ui';
    files.set(PREFIX+(file==='join.html'?'':file),{type:types[file.split('.').pop()],body:fs.readFileSync(path.join(__dirname,'..',from,file))});
  }
  return files;
}
function sessionToken(req){
  const tokens=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+'='));
  return tokens.length===1?tokens[0].slice(COOKIE.length+1):'';
}
function reply(res,status,data){
  res.writeHead(status,{'Content-Type':'application/json'});
  res.end(JSON.stringify(data));
}
async function receive(req,limit=512){
  if(req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json'||
    req.headers['transfer-encoding']||!(Number(req.headers['content-length'])<=limit))return null;
  let text='';
  for await(const part of req)text+=part;
  try{return JSON.parse(text);}catch{return null;}
}
function createHost(config){
  const {site,robot,port,listen}=options(config);
  const {cert,key,notify=()=>{},now=Date.now}=config;
  if(!cert||!key)throw Error('An HTTPS certificate and key are required.');
  const driver=!!config.ftc;
  const assets=joinFiles(driver);
  const drive=driver?createDrive({...config,onStop:reason=>revoke(reason)}):null;
  let invite,pending,bridge,closed=false;
  const server=https.createServer({cert,key,minVersion:'TLSv1.3',maxHeaderSize:16384,headersTimeout:10000,
    requestTimeout:30000,connectionsCheckingInterval:3000,handshakeTimeout:10000,keepAliveTimeout:5000});
  server.maxConnections=64;
  server.maxRequestsPerSocket=500;
  server.setTimeout(30000);
  function revoke(reason='Access revoked.'){
    const was=pending||invite;
    pending=invite=null;
    bridge?.disconnect();drive?.disconnect();
    if(was)notify(reason);
  }
  function expire(){
    if(now()>=(pending||invite)?.until)revoke('The invitation or session expired.');
  }
  const timer=setInterval(expire,500);
  timer.unref();
  function issue(){
    expire();
    if(pending||closed||!server.listening)throw Error('End the current request or session before inviting someone.');
    const code=hex(16);
    invite={hash:digest(code),until:now()+120000};
    return code;
  }
  function approve(number){
    expire();
    if(!pending||pending.state!=='waiting'||number!==pending.number)return false;
    pending.state='active';pending.until=now()+300000;
    notify('Approved for five minutes. Press Enter to cut off access.');
    return true;
  }
  function identify(req){
    expire();
    return pending&&req.socket.remoteAddress===pending.peer&&same(pending.hash,sessionToken(req))?pending:null;
  }
  function allowed(req,strict){
    const {host,origin}=req.headers;
    const source=req.headers['sec-fetch-site'];
    return !closed&&host===site.host&&(origin===site.origin||!strict&&origin===undefined)&&
      (!source||source==='same-origin'||!strict&&source==='none')&&
      !req.headers['service-worker']&&req.url.startsWith('/')&&!req.url.startsWith('//')&&!/[\\\s#]/.test(req.url);
  }
  let attempts=0,reset=0;
  async function route(req,res){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=(), bluetooth=()');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; worker-src 'none'; form-action 'self'");
    const read=req.method==='GET'||req.method==='HEAD';
    const entry=req.url==='/'||req.url===PREFIX;
    // Following an invitation link from another site may only open the lobby.
    const outside=entry&&read&&req.headers.host===site.host&&req.headers['sec-fetch-mode']==='navigate'&&
      ['same-site','cross-site'].includes(req.headers['sec-fetch-site']);
    if(!outside&&!allowed(req,!read))return reply(res,403,{});
    if(driver&&req.url.startsWith(PREFIX+'drive')){
      const session=identify(req);
      if(session?.state!=='active')return reply(res,401,{message:'Ask for a new invitation.'});
      if(req.url===PREFIX+'drive'&&req.method==='POST'){
        const data=await receive(req,2048);
        if(identify(req)!==session)return reply(res,401,{message:'This session ended.'});
        try{return reply(res,200,await drive.handle(data));}
        catch(error){return reply(res,409,{message:error.message});}
      }
    }
    if(assets.has(req.url)&&read){
      const {type,body}=assets.get(req.url);
      res.writeHead(200,{'Content-Type':type});return res.end(body);
    }
    if(req.url===PREFIX+'status'&&read){
      const session=identify(req);
      return reply(res,200,{state:session?.state||'expired',number:session?.number});
    }
    if(req.method==='POST'&&[PREFIX+'join',PREFIX+'leave'].includes(req.url)){
      const data=await receive(req);
      if(!data||closed)return reply(res,400,{});
      const flags='; Path=/; HttpOnly; Secure; SameSite=Strict';
      if(req.url===PREFIX+'leave'){
        if(!identify(req))return reply(res,401,{});
        revoke('The guest left.');
        res.setHeader('Set-Cookie',COOKIE+'=; Max-Age=0'+flags);
        return reply(res,200,{state:'expired'});
      }
      expire();
      if(pending)return reply(res,409,{});
      if(now()>=reset){reset=now()+60000;attempts=0;}
      if(++attempts>10)return reply(res,429,{});
      if(typeof data.code!=='string'||!same(invite?.hash,data.code))return reply(res,401,{});
      invite=null;
      const token=hex(32),number=String(randomInt(1000000)).padStart(6,'0');
      pending={state:'waiting',peer:req.socket.remoteAddress,number,hash:digest(token),until:now()+120000};
      notify('Request from '+pending.peer+'. Ask the guest for the number shown on their screen. Type approve followed by that number, or press Enter to cancel.');
      res.setHeader('Set-Cookie',COOKIE+'='+token+'; Max-Age=420'+flags);
      return reply(res,202,{state:'waiting',number});
    }
    if(req.url.startsWith(PREFIX)||req.url==='/_torque')return reply(res,404,{});
    if(outside||identify(req)?.state!=='active'){
      if(entry&&read){res.writeHead(303,{Location:PREFIX});return res.end();}
      return reply(res,401,{});
    }
    if(driver){
      if(req.url!=='/'||!read)return reply(res,404,{});
      const {type,body}=assets.get(PREFIX+'drive.html');
      res.writeHead(200,{'Content-Type':type});return res.end(body);
    }
    bridge.request(req,res);
  }
  server.on('request',(req,res)=>{
    req.on('error',()=>res.destroy());
    route(req,res).catch(()=>{if(!res.headersSent)reply(res,400,{});else res.destroy();});
  });
  server.on('upgrade',(req,socket,head)=>{
    socket.on('error',()=>socket.destroy());
    if(driver||!allowed(req,true)||req.url.startsWith(PREFIX)||req.url==='/_torque'||identify(req)?.state!=='active')return socket.destroy();
    try{bridge.upgrade(req,socket,head);}catch{socket.destroy();}
  });
  server.on('connect',(_req,socket)=>socket.destroy());
  function close(){
    if(closed)return;
    closed=true;clearInterval(timer);revoke();server.close();server.closeAllConnections();
  }
  function start(){
    return new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(port,listen,()=>{
        server.removeListener('error',reject);
        if(site.port==='0')site.port=String(server.address().port);
        if(!driver)bridge=createRobotProxy(robot,site.origin);
        resolve(site.origin);
      });
    });
  }
  return {start,issue,approve,revoke,close};
}
module.exports={createHost,options};
