'use strict';
const {SimController}=require('../../tools/ftc-sim.cjs');
const {STOP_OP_MODE}=require('../../ui/ftc/robocol.js');
const teleop='Field Centric TeleOp';
// All packets stay in memory. No dgram socket, DNS or network discovery.
function fixture(){
  let incoming;
  const sim=new SimController({send:bytes=>setImmediate(()=>incoming?.(bytes))});
  const transport=()=>({
    async open(){sim.start();},
    onPacket(fn){incoming=fn;},
    send(bytes){sim.receive(bytes);},
    async close(){incoming=null;sim.stop();}
  });
  return {sim,transport,teleop,ftc:'127.0.0.1',STOP_OP_MODE};
}
module.exports={fixture};
