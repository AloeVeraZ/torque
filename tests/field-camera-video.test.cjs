'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const V=require('../ui/field-camera-video.js');

class Track extends EventTarget {
  kind='video';
  readyState='live';
  stops=0;
  stop(){this.stops++;this.readyState='ended';}
}
class Stream {
  constructor(tracks){this.tracks=tracks;}
}
class Recorder extends EventTarget {
  static isTypeSupported(type){return type==='video/webm;codecs=vp8';}
  static current;
  state='inactive';
  constructor(stream,{mimeType}){super();this.stream=stream;this.mimeType=mimeType;Recorder.current=this;}
  start(){this.state='recording';}
  push(text){
    const e=new Event('dataavailable');e.data=new Blob([text]);this.dispatchEvent(e);
  }
  stop(){
    this.state='inactive';
    queueMicrotask(()=>{this.push('last');this.dispatchEvent(new Event('stop'));});
  }
}
function begin(options={}){
  const track=new Track(),r=V.record({Recorder,Stream,track,source:'local',dependency:'fixture',...options});
  return {r,track,media:Recorder.current};
}

test('finish returns an actual blob and leaves a borrowed camera track running',async()=>{
  const {r,track,media}=begin();
  assert.deepEqual(media.stream.tracks,[track]);
  media.push('first');
  const result=await r.finish();
  assert.equal(await result.blob.text(),'firstlast');
  assert.equal(result.bytes,9);
  assert.equal(result.ext,'webm');
  assert.equal(result.dependency,'fixture');
  assert.equal(track.stops,0);
});

test('the owned Pi track is released and invalidated scope, cancellation and oversize data are discarded',async()=>{
  let valid=true;
  const a=begin({source:'pi',owned:true,still:()=>valid});
  a.media.push('first');valid=false;
  assert.equal(await a.r.finish(),null);assert.equal(a.track.stops,1);
  const b=begin({maxBytes:5});
  b.media.push('bigger than five');
  assert.equal(await b.r.done,null);assert.equal(b.track.stops,0);
  const c=begin();
  c.media.push('first');const ending=c.r.finish();c.r.cancel();
  assert.equal(await ending,null);
});

test('time cap closes the recorder and identifies the partial clip; simulated sources cannot start',async()=>{
  const {r,track,media}=begin({source:'pi',owned:true,maxMs:12});
  media.push('first');
  const result=await r.done;
  assert.equal(result.truncated,true);assert.ok(result.seconds<=.012);
  assert.equal(track.stops,1);
  assert.throws(()=>begin({source:'sim'}),/unavailable/);
});
