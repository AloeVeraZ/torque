'use strict';
const fs=require('node:fs'),readline=require('node:readline'),net=require('node:net');
const {parseArgs}=require('node:util'),{X509Certificate}=require('node:crypto');
const {createHost,options}=require('../src/remote-host.cjs');
const usage=`npm run host:robot -- --origin https://drive.example.org:9443 --listen 192.168.1.15 --port 9443 --robot http://192.168.1.80:8000 --cert /path/to/fullchain.pem --key /path/to/key.pem
For FTC practice replace --robot with --ftc 192.168.43.1 --teleop "Team TeleOp".
Use a dedicated hostname and an independently stoppable robot with its own web controls.
Read docs/REMOTE-ACCESS.md before opening a router port.`;
async function main(args=process.argv.slice(2)){
  const {values:v}=parseArgs({args,options:{help:{type:'boolean'},...Object.fromEntries(
    ['origin','listen','port','robot','ftc','teleop','cert','key'].map(name=>[name,{type:'string'}]))}});
  if(v.help||!Object.keys(v).length){console.log(usage);return;}
  if(!v.origin||(!v.robot&&!v.ftc)||!v.key||!v.cert)throw Error(usage);
  const config={origin:v.origin,target:v.robot,ftc:v.ftc,teleop:v.teleop,listen:v.listen,port:Number(v.port??9443)};
  const {site,listen,port}=options(config);
  const cert=fs.readFileSync(v.cert),key=fs.readFileSync(v.key),leaf=new X509Certificate(cert);
  if(!(net.isIP(site.hostname)?leaf.checkIP(site.hostname):leaf.checkHost(site.hostname))||
      Date.now()<Date.parse(leaf.validFrom)||Date.now()>=Date.parse(leaf.validTo))
    throw Error('Provide a current certificate for the guest hostname.');
  const host=createHost({...config,cert,key,notify:line=>console.log(line)});
  const origin=await host.start();
  console.log('Listening on '+listen+':'+(port||new URL(origin).port)+'. Guest page '+origin+'/_torque/');
  console.log(v.ftc?'Sharing only '+v.teleop+' on '+v.ftc+'. Approval allows INIT and START.':'Sharing the entire robot website at '+v.robot+'. Use a dedicated driver service.');
  console.log('Only share a robot with an independent stop and a tested loss-of-contact timeout.');
  console.log('Type invite to create a one-time code. Press Enter to revoke access or type quit to close the port.');
  const terminal=readline.createInterface({input:process.stdin,output:process.stdout});
  terminal.on('line',input=>{
    const line=input.trim();
    if(line==='quit')return terminal.close();
    if(line===''||line==='revoke')return host.revoke();
    if(line==='invite'){
      try{console.log('Private invitation, valid for two minutes\n'+host.issue().match(/.{4}/g).join('-'));}
      catch(e){console.error(e.message);}
      return;
    }
    if(/^approve \d{6}$/.test(line)){
      if(!host.approve(line.slice(8)))console.log('No matching request. Check the number or invite the guest again.');
      return;
    }
    console.log('Use invite, approve 123456, revoke or quit.');
  });
  terminal.on('close',()=>host.close());
  for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.once(signal,()=>terminal.close());
  return terminal;
}
module.exports={main};
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
