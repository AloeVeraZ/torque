'use strict';
const dgram=require('node:dgram');
const {PORT}=require('../../ui/ftc/robocol.js');

// Some hosts only bind 127.0.0.1. Use that address for HTTP and TCP there too.
async function robotAddress(address){
  const probe=dgram.createSocket('udp4');
  try{
    await new Promise((ok,fail)=>{probe.once('error',fail);probe.bind(0,address,ok);});
    return address;
  }catch(error){
    if(error.code!=='EADDRNOTAVAIL')throw error;
    return '127.0.0.1';
  }finally{probe.close();}
}

// Inside the test Electron process, give each virtual address its own UDP port.
// Translate only the fixture's Robocol sockets, leaving other traffic alone.
function routeLoopback(addresses){
  const ports=new Map(),hosts=new Map(),bind=dgram.Socket.prototype.bind;
  dgram.Socket.prototype.bind=function(port,host,ready){
    if(port!==PORT||!addresses.includes(host))return bind.apply(this,arguments);
    // Preserve the real port-in-use error for a second Driver Station.
    if(ports.has(host))return bind.call(this,ports.get(host),'127.0.0.1',ready);
    const send=this.send,emit=this.emit;
    this.send=function(bytes,toPort,to,done){
      if(toPort!==PORT||!ports.has(to))return done?.();
      return send.call(this,bytes,ports.get(to),'127.0.0.1',done);
    };
    this.emit=function(event,bytes,from){
      if(event!=='message')return emit.apply(this,arguments);
      if(from.address!=='127.0.0.1'||!hosts.has(from.port))return false;
      return emit.call(this,event,bytes,{...from,address:hosts.get(from.port),port:PORT});
    };
    return bind.call(this,0,'127.0.0.1',()=>{
      const actual=this.address().port;
      ports.set(host,actual);hosts.set(actual,host);
      this.once('close',()=>{hosts.delete(actual);if(ports.get(host)===actual)ports.delete(host);});
      ready?.();
    });
  };
}
// Node runs each test file in its own process. A real alias stays on the SDK
// port. Otherwise only the virtual Robocol endpoints use local ephemeral ports.
let routed=false;
async function startUdpRobot(options){
  const tcpAddress=await robotAddress(options.address);
  if(tcpAddress!==options.address&&!routed){
    routeLoopback(Array.from({length:254},(_,i)=>'127.0.0.'+(i+1)));
    routed=true;
  }
  const robot=await require('../../tools/ftc-sim.cjs').startUdpRobot(options);
  return {...robot,tcpAddress};
}
module.exports={robotAddress,routeLoopback,startUdpRobot};
