'use strict';
// Scripted USB transfers for both the VM and Chrome, independent of the app's encoder.
function replies(){
  const reads=[];
  function reply(command, a, b, text = '') {
    const body = Buffer.from(text);
    const header = Buffer.alloc(24);
    header.write(command);
    header.writeUInt32LE(a, 4);
    header.writeUInt32LE(b, 8);
    header.writeUInt32LE(body.length, 12);
    header.writeUInt32LE(body.reduce((n, x) => n+x, 0), 16);
    header.writeUInt32LE(0xffffffff - header.readUInt32LE(), 20);
    reads.push(header);
    if (body.length) reads.push(body);
  }
  return {reads,reply};
}
module.exports={replies};
