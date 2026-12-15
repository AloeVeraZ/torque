'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {env}=require('./no-robot.cjs');
const {blocked,install}=require('../src/test-isolation.cjs');

test('desktop copies never discover or send to a physical robot, even if the host joins its Wi-Fi',()=>{
  assert.equal(env({DECK_NO_ROBOT:'0'}).DECK_NO_ROBOT,'1');
  const net=require('node:net'),dgram=require('node:dgram'),os=require('node:os');
  const tcp=net.Socket.prototype,udp=dgram.Socket.prototype;
  const saved=[tcp.connect,udp.connect,udp.send,os.networkInterfaces];
  const calls=[];
  // Stub the OS boundary. Even a broken guard must not put packets on the wire.
  try{
    tcp.connect=udp.send=udp.connect=(...a)=>calls.push(a);
    os.networkInterfaces=()=>({wifi:[{address:'192.168.43.22'}]});
    install({on:()=>{}});
    assert.deepEqual(os.networkInterfaces(),{});
    for(const host of ['192.168.43.1','192.168.49.1','motionmodule.local','127.0.0.1.example.org']){
      assert.equal(blocked('http://'+host+':8080/'),true);
      assert.throws(()=>tcp.connect({host,port:8080}),{code:'EACCES'});
      assert.throws(()=>tcp.connect([{host,port:8080}]),{code:'EACCES'});
      assert.throws(()=>tcp.connect(8080,host),{code:'EACCES'});
      assert.throws(()=>tcp.connect('8080',host),{code:'EACCES'});
      assert.throws(()=>udp.connect(20884,host),{code:'EACCES'});
      assert.throws(()=>udp.send(Buffer.alloc(8),20884,host),{code:'EACCES'});
      assert.throws(()=>udp.send(Buffer.alloc(8),0,8,20884,host),{code:'EACCES'});
    }
    assert.equal(calls.length,0);
    tcp.connect(8080,'127.0.0.1');udp.send(Buffer.alloc(8),20884,'127.0.0.21');
    assert.equal(calls.length,2);
    assert.equal(blocked('http://127.0.0.1:8080/'),false);
  }finally{[tcp.connect,udp.connect,udp.send,os.networkInterfaces]=saved;}
});
