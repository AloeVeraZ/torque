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
// When the simulator lives outside Electron, pass its ephemeral UDP port to
// the station. The simulator replies to the loopback port the station used.
function routeLoopback(addresses,{peer,port:peerPort,acceptStations=false}={}){
  const ports=new Map(),hosts=new Map(),bind=dgram.Socket.prototype.bind;
  if(peerPort)hosts.set(peerPort,peer);
  dgram.Socket.prototype.bind=function(port,host,ready){
    if(port!==PORT||!addresses.includes(host))return bind.apply(this,arguments);
    // Preserve the real port-in-use error for a second Driver Station.
    if(ports.has(host))return bind.call(this,ports.get(host),'127.0.0.1',ready);
    const send=this.send,emit=this.emit;
    this.send=function(bytes,toPort,to,done){
      const destination=to===peer?peerPort:ports.get(to);
      if(toPort!==PORT||!destination)return done?.();
      return send.call(this,bytes,destination,'127.0.0.1',done);
    };
    this.emit=function(event,bytes,from){
      if(event!=='message')return emit.apply(this,arguments);
      if(from.address!=='127.0.0.1')return false;
      if(acceptStations&&!hosts.has(from.port)){
        const station='station-'+from.port;
        hosts.set(from.port,station);ports.set(station,from.port);
      }
      if(!hosts.has(from.port))return false;
      return emit.call(this,event,bytes,{...from,address:hosts.get(from.port),port:PORT});
    };
    return bind.call(this,0,'127.0.0.1',()=>{
      const actual=this.address().port;
      ports.set(host,actual);hosts.set(actual,host);
      this.once('close',()=>{hosts.delete(actual);if(ports.get(host)===actual)ports.delete(host);});
      ready?.();
    });
  };
  return ports;
}
// Node runs each test file in its own process. A real alias stays on the SDK
// port. Otherwise only the virtual Robocol endpoints use local ephemeral ports.
let routed;
// Even with distinct robot aliases on Linux, two parallel stations both bind
// 127.0.0.1:20884. Let tests with in-process stations isolate that endpoint too.
async function startUdpRobot({isolateStation=false,...options}){
  const tcpAddress=await robotAddress(options.address);
  if(!routed&&(isolateStation||tcpAddress!==options.address)){
    routed=routeLoopback(Array.from({length:254},(_,i)=>'127.0.0.'+(i+1)),{acceptStations:true});
  }
  const robot=await require('../../tools/ftc-sim.cjs').startUdpRobot(options);
  return {...robot,tcpAddress,udpPort:routed?.get(options.address)??null};
}
module.exports={robotAddress,routeLoopback,startUdpRobot};
