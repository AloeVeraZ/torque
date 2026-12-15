'use strict';
const dgram=require('node:dgram');
const {PORT}=require('../../ui/ftc/robocol.js');
const {robotAddress}=require('./robocol-loopback.cjs');

// The website has no FTC discovery service. On hosts without loopback aliases,
// keep the station from receiving its own UDP probe as a robot's reply.
async function listenRobot(server){
  const address=await robotAddress('127.0.0.2');
  if(address==='127.0.0.1'){
    const silent=dgram.createSocket('udp4');
    await new Promise((resolve,reject)=>{
      silent.once('error',reject);
      silent.bind(PORT,address,resolve);
    });
    silent.unref();
    server.once('close',()=>silent.close());
  }
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,address,()=>{server.off('error',reject);resolve();});
  });
  return `http://${address}:${server.address().port}`;
}
module.exports={listenRobot};
