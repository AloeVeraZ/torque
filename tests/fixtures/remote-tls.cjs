'use strict';
// Generate a short-lived, test-only loopback certificate. No production keys.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
function certificate(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-test-tls-'));
  const keyPath=path.join(dir,'private.pem'),certPath=path.join(dir,'cert.pem');
  const cleanup=()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  try{
    const config=path.join(dir,'test.cnf');
    fs.writeFileSync(config,'[req]\ndistinguished_name=dn\nx509_extensions=local\n[dn]\n[local]\nsubjectAltName=IP:127.0.0.1\n');
    execFileSync('openssl',['req','-new','-x509','-newkey','rsa:2048','-nodes','-days','1',
      '-config',config,'-subj','/CN=127.0.0.1','-keyout',keyPath,'-out',certPath],{stdio:'pipe'});
    return {key:fs.readFileSync(keyPath),cert:fs.readFileSync(certPath),keyPath,certPath,cleanup};
  }catch(error){cleanup();throw error;}
}
module.exports={certificate};
