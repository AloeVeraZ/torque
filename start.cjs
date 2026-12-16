'use strict';
// This is the portable download's entry point. Only built-in Node modules run
// here. Website updates never replace the launcher or driver code.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {serve}=require('./src/local-web.cjs');
const {current,update}=require('./src/local-updates.cjs');
const help=`Run Torque locally with Node 24 or later
  node start.cjs                Open the installed web version
  node start.cjs --updates      Check for new website builds at start and every 15 minutes
  node start.cjs --no-updates   Use the installed version without update checks
  node start.cjs --share ...    Also start the separate driver host (see docs/REMOTE-ACCESS.md)`;
async function launch(args=process.argv.slice(2),stateDir=path.join(os.homedir(),'.torque-web'),{fetchImpl}={}){
  if(args.includes('--help')){
    console.log(help);
    if(args.includes('--share'))await require('./tools/host-robot.cjs').main(['--help']);
    return;
  }
  const pivot=args.indexOf('--share'),local=pivot<0?args:args.slice(0,pivot);
  if(local.length>1||local.some(s=>!['--updates','--no-updates'].includes(s))||pivot===args.length-1&&pivot!==-1)throw Error(help);
  const preference=path.join(stateDir,'automatic-updates');
  if(local.length){
    fs.mkdirSync(stateDir,{recursive:true});
    if(local.includes('--updates'))fs.writeFileSync(preference,'enabled\n');
    else fs.rmSync(preference,{force:true});
  }
  const automatic=fs.existsSync(preference);
  const bundled=path.resolve(__dirname,'dist/web/torque');
  const installed=current(stateDir);
  // Opting out stops checks without downgrading an already updated site.
  let root=installed||bundled;
  async function refresh(){
    if(process.env.DECK_NO_ROBOT==='1'&&!fetchImpl)throw Error('Network updates are disabled in tests.');
    const next=await update(stateDir,{fetchImpl});
    if(next===root)return;
    root=next;
    console.log('The latest website build is ready. Close and reopen Torque tabs to finish updating.');
  }
  if(!fs.existsSync(path.join(root,'index.html'))){
    if(automatic)await refresh();
    else{
      // A GitHub source checkout has no built assets. Use the public build
      // scripts once. The downloadable ZIP is already ready to run offline.
      if(process.env.DECK_NO_ROBOT==='1')throw Error('No bundled site in the test folder.');
      const {execFileSync}=require('node:child_process');
      for(const [script,...flags] of [['simulation/fetch.cjs','--skip-java'],['simulation/build.cjs','--public','--skip-java'],['web.cjs','--build']])
        execFileSync(process.execPath,[path.join(__dirname,'tools',script),...flags],{cwd:__dirname,stdio:'inherit'});
    }
  }
  const port=Number(process.env.PORT||8787);
  // Only the source checkout serves its local product photos of the kit.
  const server=fs.existsSync(path.join(__dirname,'tools/web.cjs'))
    ?require('./tools/web.cjs').serve(()=>root,port,{desktopKit:true})
    :serve(()=>root,port);
  await require('node:events').once(server,'listening');
  console.log('Torque → http://127.0.0.1:'+server.address().port+'/torque/');
  console.log('Automatic website updates are '+(automatic?'on.':'off.'));
  if(pivot>=0){
    try{
      const terminal=await require('./tools/host-robot.cjs').main(args.slice(pivot+1));
      terminal.once('close',()=>{server.close();server.closeAllConnections();});
    }catch(error){server.close();throw error;}
  }
  if(automatic){
    let busy=false;
    async function check(){
      if(busy)return;
      busy=true;
      try{await refresh();}
      catch{console.log('Update unavailable. Keeping your working local version.');}
      finally{busy=false;}
    }
    void check();
    const timer=setInterval(check,15*60*1000);
    timer.unref();server.on('close',()=>clearInterval(timer));
  }
  return server;
}
module.exports={launch};
if(require.main===module)launch().catch(error=>{console.error(error.code==='EADDRINUSE'?'The requested port is busy. Close the other host or change its port.':error.message);process.exitCode=1;});
