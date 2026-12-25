'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),M=require('../ui/motor-check.js');

test('a motor that draws current is plugged in; one that reads about 0 A is not',()=>{
  assert.equal(M.decide({idle:[0,0],during:[.18,.22,.2]}).result,'on');
  assert.equal(M.decide({idle:[0,.01],during:[.9,1.4]}).result,'on','held still it draws more');
  const off=M.decide({idle:[0,0],during:[0,.01,0]});assert.equal(off.result,'off');assert.equal(off.text,'Draws no current: check its power cable and port');
  assert.equal(M.decide({idle:[],during:[0,0]}).result,'off','no idle reading counts as 0 A');
  assert.equal(M.decide({idle:[0,0],during:[.2,.2]}).text,'Plugged in');
});

test('too few or unclear readings say Couldn’t tell, never a guess',()=>{
  assert.equal(M.decide({idle:[0],during:[.3]}).result,'unknown','one reading is not enough');
  assert.equal(M.decide({idle:[0],during:[NaN,null,.3]}).result,'unknown','readings that are not numbers do not count');
  const mid=M.decide({idle:[0,0],during:[.06,.07,.05]});assert.equal(mid.result,'unknown','between the two bands');assert.match(mid.text,/^Couldn’t tell: /);
  assert.equal(M.decide({idle:[.3,.35],during:[.5,.5]}).result,'unknown','already drawing current at 0 power');
  assert.equal(M.decide({idle:[0,.03],during:[.13,.14]}).result,'on','noise under the band still lets a clear rise through');
  assert.equal(M.decide({idle:[0,.03],during:[0,.08,.02]}).result,'unknown','a single spike is neither');
});

// A robot running Torque Debug: a 10 ms loop reading one of three motors' current a loop, a frame every 20 ms. plugged: names
// with a motor on their power port. encoderOn: {motor: the port name its encoder cable is in} (default its own; null: none).
// Each turning motor's encoder counts about 600 ticks a second at 20 %, and coasts to a stop over about 150 ms.
// stiff: {motor: power} below which it does not turn (it still draws current).
function robot(plugged,{encoderOn={},jitter=0,stiff={}}={}){const names=['left','right','arm'],power=[0,0,0],speed=[0,0,0],pos=[0,0,0],amps=[NaN,NaN,NaN],reads=[0,0,0],sent=[],ends=new Set(),fns=new Set();let at=0,turn=0,on=true,t=0,frame=null;
  const encPort=n=>n in encoderOn?encoderOn[n]:n;
  const timer=setInterval(()=>{for(let k=0;k<2;k++){if(Date.now()-at>300)power.fill(0);const m=turn++%3;amps[m]=plugged.includes(names[m])?Math.abs(power[m])*1.1+.002:0;reads[m]++;}
    names.forEach((n,i)=>{const b=stiff[n]||0,target=plugged.includes(n)?Math.sign(power[i])*Math.max(0,Math.abs(power[i])-b)*3000:0;speed[i]+=(target-speed[i])*.25;const e=encPort(n);if(e)pos[names.indexOf(e)]+=speed[i]*.02;});
    frame={t:t+=20,m:names.map((_,i)=>[Math.round(pos[i]+(jitter?Math.round((Math.random()*2-1)*jitter):0)),0,power[i],amps[i],0,reads[i]])};for(const fn of fns)fn(frame);},20);
  const debug={running:()=>on,latest:()=>({manifest:{motors:names},frame}),listen(fn){fns.add(fn);return ()=>fns.delete(fn);},onEnd(fn){ends.add(fn);return ()=>ends.delete(fn);},
    async send(line){if(!on)return false;sent.push(line);const [c,n,v]=line.split('\t');if(c==='M'){power[names.indexOf(n)]=+v;at=Date.now();}if(c==='X')power.fill(0);
      if(power.filter(Boolean).length>1)throw Error('two motors at once');return true;}};
  return {debug,sent,pos,stop(){clearInterval(timer);},end(){on=false;for(const fn of ends)fn();}};}

// Encoder readings for decide(): every port's positions, frame by frame. still: the settled window; then: during the pulse.
const enc=(still,then)=>({idle:still,during:then});
const portOf=n=>({left:'port 0',right:'port 1',arm:'port 2'})[n];
const names=['left','right','arm'],ON={idle:[0,.01],during:[.2,.22,.21]},OFF={idle:[0,0],during:[0,.01,0]};
const S=[[0,0,0],[0,1,0],[1,0,0],[0,0,1]];// at rest, with a tick of jitter

test('current and encoder together: every combination',()=>{
  const mine=M.decide({...ON,enc:enc(S,[[40,0,0],[200,1,0],[420,0,1]]),self:0,names,portOf});
  assert.equal(mine.state,'ok');assert.equal(mine.encoder,'own');assert.equal(mine.result,'on');assert.equal(mine.text,'Working. Encoder on its own port.');assert.deepEqual(mine.encoderAt,{name:'left',own:true});
  const crossed=M.decide({...ON,enc:enc(S,[[0,40,0],[0,200,0],[1,420,0]]),self:0,names,portOf});
  assert.equal(crossed.state,'fix');assert.equal(crossed.encoder,'other');assert.deepEqual(crossed.encoderAt,{name:'right',own:false});
  assert.match(crossed.text,/^Runs, but the strongest encoder response came from port 1 \(right\)\. If this motor turned, move its encoder cable to its own port\. If the motor on port 1 \(right\) turned instead, the power cables of these two are swapped\.$/);
  const none=M.decide({...ON,enc:enc(S,[[1,0,0],[0,1,0],[2,0,0]]),self:0,names,portOf});
  assert.equal(none.state,'fix');assert.equal(none.encoder,'none');assert.match(none.text,/no encoder moved.*check its encoder cable.*something is holding it/);
  assert.equal(M.decide({...ON,enc:enc(S,[[1,0,0],[0,1,0]]),self:0,names,encoder:false}).text,'Working (no encoder).','no encoder cable, as Configure says');
  assert.equal(M.decide({...ON,enc:enc(S,[[1,0,0],[0,1,0]]),self:0,names,encoder:'other'}).state,'ok','a pod reads on its encoder input, and it does not turn on a stand');
  const unticked=M.decide({...ON,enc:enc(S,[[60,0,0],[300,0,0]]),self:0,names,encoder:false});assert.equal(unticked.state,'fix');assert.match(unticked.text,/Tick Encoder cable plugged in/);
  const quiet=M.decide({...OFF,enc:enc(S,[[0,1,0],[1,0,0]]),self:0,names,portOf});assert.equal(quiet.state,'fix');assert.equal(quiet.result,'off');assert.equal(quiet.text,'Draws no current: check its power cable and port');
  const ownNoAmps=M.decide({...OFF,enc:enc(S,[[50,0,0],[300,0,0]]),self:0,names,portOf});assert.equal(ownNoAmps.state,'fix');assert.match(ownNoAmps.text,/^Its encoder moved, but Torque read no current on this port/);
  const elsewhere=M.decide({...OFF,enc:enc(S,[[0,0,50],[0,0,300]]),self:0,names,portOf});assert.equal(elsewhere.state,'fix');assert.equal(elsewhere.result,'off','result stays the current alone');
  assert.match(elsewhere.text,/^No current on this port, yet the encoder on port 2 \(arm\) moved\. Nothing on this port turned it\./);assert.doesNotMatch(elsewhere.text,/power cables .* swapped/,'no current: a crossed power cable would have drawn current here');
  const unsure=M.decide({idle:[0],during:[.3],enc:enc(S,[[50,0,0],[300,0,0]]),self:0,names});assert.equal(unsure.state,'unknown');assert.match(unsure.text,/^Couldn’t tell: too few current readings/);
  const coupled=M.decide({...ON,enc:enc(S,[[200,0,190],[400,0,380]]),self:0,names,portOf});assert.equal(coupled.state,'ok');assert.equal(coupled.encoderAt.own,true);assert.match(coupled.text,/turn together/);
  // Its own encoder hardly moved while another moved like the motor turned: still a cable to check.
  const small=M.decide({...ON,enc:enc(S,[[30,0,190],[60,0,380]]),self:0,names,portOf});assert.notEqual(small.state,'ok');
});

test('an encoder moves only well above its idle jitter; one still moving before the pulse is Couldn’t tell',()=>{
  const noisy=[[0,0,0],[3,0,0],[0,0,0],[2,0,0]];
  assert.equal(M.decide({...ON,enc:enc(noisy,[[3,0,0],[8,0,0]]),self:0,names}).encoder,'none','a few ticks of jitter is not a turn');
  assert.equal(M.decide({...ON,enc:enc(noisy,[[30,0,0],[90,0,0]]),self:0,names}).encoder,'own');
  assert.equal(M.decide({...ON,enc:enc(S,[[9,0,0],[9,0,0]]),self:0,names}).encoder,'none','under ten ticks is never a turn');
  const coasting=M.decide({...ON,enc:enc([[0,500,0],[0,560,0],[0,600,0]],[[0,640,0],[0,660,0]]),self:0,names,portOf});
  assert.equal(coasting.state,'unknown');assert.equal(coasting.encoderAt,null,'a wheel coasting from the motor before is never paired');assert.match(coasting.text,/still moving/);
  assert.equal(M.decide({...ON,enc:enc([],[]),self:0,names}).encoder,'unknown','no encoder readings');
  const m=M.encoderMoves({idle:[[0,0],[1,0]],during:[[50,0],[100,1]]});assert.equal(m[0].moved,true);assert.equal(m[1].moved,false);
});

test('pairing lists each motor’s encoder port and what to re-plug in one go',()=>{
  const r=(name,at,own,extra={})=>({name,result:'on',encoder:own===null?'none':own?'own':'other',encoderAt:at?{name:at,own}:null,...extra});
  const swap=M.pairing([r('left','right',false),r('right','left',false),r('arm','arm',true)],{portOf});
  assert.deepEqual(swap.rows.map(x=>x.text),['left: port 1 (right), not its own','right: port 0 (left), not its own','arm: port 2, its own']);
  assert.deepEqual(swap.fixes,['Swap the encoder cables in port 0 and port 1 (left and right). If the wrong motors turned instead, swap their power cables.']);
  const one=M.pairing([r('left','arm',false),r('right',null,null),{name:'arm',result:'off',encoder:'none',encoderAt:null}],{portOf});
  assert.deepEqual(one.fixes,['Move the encoder cable in port 2 to port 0, where left is. If arm turned instead, the power cables of left and arm are swapped.']);
  assert.deepEqual(one.rows.map(x=>x.own),[false,null,null]);assert.match(one.rows[2].text,/no current/);
  assert.deepEqual(M.pairing([r('left','left',true)]).fixes,[]);
});

test('motorsOn checks one motor at a time at no more than 50 %, and stops each with X',async()=>{
  const r=robot(['left','arm']);try{await new Promise(d=>setTimeout(d,100));
    const seen=[],out=await M.create({debug:r.debug}).motorsOn(['left','right','arm'],{power:.9,onEach:x=>seen.push(x.name)});
    assert.deepEqual(out.map(x=>[x.name,x.result]),[['left','on'],['right','off'],['arm','on']]);assert.deepEqual(out.map(x=>x.encoder),['own','none','own'],'each turning motor’s own encoder moved');assert.deepEqual(out.map(x=>x.state),['ok','fix','ok']);assert.deepEqual(seen,['left','right','arm']);
    const powers=r.sent.filter(l=>l.startsWith('M\t')).map(l=>+l.split('\t')[2]);assert.ok(Math.max(...powers)<=.5,'never above 50 %, whatever was asked');
    for(const n of ['left','right','arm']){const last=r.sent.map((l,i)=>[l,i]).filter(([l])=>l.startsWith(`M\t${n}\t`)).at(-1)[1];assert.equal(r.sent[last],`M\t${n}\t0`);assert.equal(r.sent[last+1],'X','X after each pulse');}
  }finally{r.stop();}
});

test('motorsOn stops at once when the page is left or Torque Debug drops, and says which motors it did not reach',async()=>{
  const r=robot(['left']);try{await new Promise(d=>setTimeout(d,100));let left=false;setTimeout(()=>{left=true;},300);
    const out=await M.create({debug:r.debug}).motorsOn(['left','right'],{still:()=>!left});assert.deepEqual(out.map(x=>x.stopped),[true,true]);assert.equal(r.sent.at(-1),'X');
    const c=M.create({debug:r.debug});setTimeout(()=>r.end(),300);const gone=await c.motorsOn(['left']);assert.equal(gone[0].stopped,true);assert.equal(c.busy(),false);
    assert.equal((await c.motorsOn(['left']))[0].why,'Torque Debug is not running on the robot.');
  }finally{r.stop();}
});

test('a motor the robot does not have, or an older Torque Debug, is never pulsed',async()=>{
  const r=robot(['left']);try{await new Promise(d=>setTimeout(d,100));const c=M.create({debug:r.debug});
    assert.match((await c.motorsOn(['lift']))[0].why,/no motor named “lift”/);
    const old={...r.debug,latest:()=>{const l=r.debug.latest();return {...l,frame:{...l.frame,m:l.frame.m.map(x=>x.slice(0,5))}};}};
    assert.match((await M.create({debug:old}).motorsOn(['left']))[0].why,/older than this Torque/);assert.equal(r.sent.length,0);
  }finally{r.stop();}
});

test('two callers never run at once: the second is told a check is already running',async()=>{
  const r=robot(['left','right']);try{await new Promise(d=>setTimeout(d,100));const a=M.create({debug:r.debug}),b=M.create({debug:r.debug});
    const [x,y]=await Promise.all([a.motorsOn(['left']),b.motorsOn(['right'])]);assert.equal(x[0].result,'on');assert.equal(y[0].why,'A check is already running.');assert.equal(y[0].stopped,true);
    assert.ok(!r.sent.some(l=>l.startsWith('M\tright\t')),'right was never pulsed');
  }finally{r.stop();}
});

test('on the robot: a crossed encoder cable is named by its port, a missing power cable draws nothing, and a coasting wheel is waited out',async()=>{
  const r=robot(['left','right','arm'],{encoderOn:{left:'right',right:'left'},jitter:1});try{await new Promise(d=>setTimeout(d,150));
    const out=await M.create({debug:r.debug}).motorsOn(['left','right','arm'],{portOf});
    assert.deepEqual(out.map(x=>[x.name,x.result,x.encoder,x.encoderAt?.name]),[['left','on','other','right'],['right','on','other','left'],['arm','on','own','arm']]);
    assert.match(out[0].text,/came from port 1 \(right\)/);assert.deepEqual(M.pairing(out,{portOf}).fixes.length,1);
  }finally{r.stop();}
  const b=robot(['left','arm']);try{await new Promise(d=>setTimeout(d,150));const out=await M.create({debug:b.debug}).motorsOn(['right','left']);
    assert.deepEqual(out.map(x=>[x.result,x.encoder,x.state]),[['off','none','fix'],['on','own','ok']]);assert.equal(out[0].text,'Draws no current: check its power cable and port');
  }finally{b.stop();}
});

test('a stiff motor: no climb on its own; the requested power climb finds it, and the words say it turned only then',async()=>{
  const r=robot(['left','right','arm'],{stiff:{arm:.6}});try{await new Promise(d=>setTimeout(d,150));const c=M.create({debug:r.debug});
    const out=await c.motorsOn(['left','arm','right'],{portOf});
    assert.deepEqual(out.map(x=>[x.name,x.encoder,x.power]),[['left','own',.5],['arm','none',.5],['right','own',.5]]);
    assert.ok(r.sent.filter(l=>l.startsWith('M\t')).every(l=>+l.split('\t')[2]<=.5),'never above 50 % by itself');
    assert.equal(M.canRetry(out[1],true),true);assert.equal(M.canRetry(out[0],true),false,'its encoder moved');assert.equal(M.canRetry(out[1],false),false,'no encoder cable');assert.equal(M.canRetry(out[1],'other'),false);
    r.sent.length=0;const again=M.harder(out[1],(await c.motorsOn(['arm'],{power:out[1].power,climb:true,cap:M.PICK_MAX,portOf}))[0]);
    assert.equal(again.power,.7);assert.equal(again.encoder,'own');assert.equal(again.state,'fix');
    assert.equal(again.text,'Working at 70 %, but it did not turn at 50 %. Encoder on its own port. Check its wheel for rubbing, a tight bevel gear or a bent shaft.');
    assert.equal(M.canRetry(again,true),false,'its encoder now counts');assert.deepEqual(r.sent.slice(-2),['M\tarm\t0','X']);
    // A person’s power: Debug's cap holds it at 100 %; Configure's slider asks for a cap of 100 %, and each motor may have its own.
    const most=()=>Math.max(...r.sent.filter(l=>l.startsWith('M\t')).map(l=>+l.split('\t')[2]));
    r.sent.length=0;await c.motorsOn(['left'],{power:1,cap:M.PICK_MAX});assert.equal(most(),1);
    r.sent.length=0;await c.motorsOn(['left'],{power:1});assert.equal(most(),.5,'no cap: 50 % at most');
    r.sent.length=0;await c.motorsOn(['left'],{power:2,cap:2});assert.equal(most(),1,'never above 100 %');
    r.sent.length=0;const each=await c.motorsOn(['left','right'],{power:n=>n==='left'?.2:.65,cap:1});assert.deepEqual(each.map(x=>x.power),[.2,.65]);
    assert.ok(r.sent.includes('M\tleft\t0.200')&&r.sent.includes('M\tright\t0.650'));
  }finally{r.stop();}
  const b=robot(['arm'],{stiff:{arm:.95}});try{await new Promise(d=>setTimeout(d,150));const c=M.create({debug:b.debug}),first=(await c.motorsOn(['arm']))[0];
    const again=M.harder(first,(await c.motorsOn(['arm'],{power:.8,cap:.85}))[0]);assert.match(again.text,/^Runs, but no encoder moved\..*No encoder movement was measured at 80 %\.$/);
  }finally{b.stop();}
});

test('leaving the page during an 80 % pulse stops it with 0 and X, and the motors after it are not reached',async()=>{
  const r=robot(['arm','left'],{stiff:{arm:.6}});try{await new Promise(d=>setTimeout(d,150));
    const out=await M.create({debug:r.debug}).motorsOn(['arm','left'],{power:.8,cap:.85,still:()=>!r.sent.includes('M\tarm\t0.800')});
    assert.equal(out[0].stopped,true);assert.equal(out[1].stopped,true);assert.deepEqual(r.sent.slice(-2),['M\tarm\t0','X']);
    assert.ok(!r.sent.some(l=>l.startsWith('M\tleft\t')),'left was never pulsed');
  }finally{r.stop();}
});

test('the presence check: 5 % for about 0.3 s, current only, plugged in or nothing on the port, with the amps it read',async()=>{
  // A stiff arm that does not turn at 5 %: its current still rises. right has no motor on its port.
  const r=robot(['left','arm'],{stiff:{arm:.6}});try{await new Promise(d=>setTimeout(d,150));
    const t0=Date.now(),out=await M.create({debug:r.debug}).motorsOn(['left','right','arm'],{presence:true}),took=Date.now()-t0;
    assert.deepEqual(out.map(x=>[x.name,x.result,x.state,x.power]),[['left','on','ok',.05],['right','off','fix',.05],['arm','on','ok',.05]]);
    assert.equal(out[1].text,'Nothing on this port. Check its power cable.');
    for(const x of out){assert.ok(Number.isFinite(x.amps)&&Number.isFinite(x.idleAmps),'the amps read come back for tuning');assert.equal(x.encoder,'unknown','no encoder finding');}
    assert.ok(out[0].amps>=M.PRESENCE_ON&&out[1].amps<=M.PRESENCE_OFF);
    const powers=r.sent.filter(l=>l.startsWith('M\t')).map(l=>+l.split('\t')[2]);assert.deepEqual([...new Set(powers)].sort(),[0,.05],'5 % and 0 only');
    for(const n of ['left','right','arm']){const last=r.sent.map((l,i)=>[l,i]).filter(([l])=>l.startsWith(`M\t${n}\t`)).at(-1)[1];assert.equal(r.sent[last],`M\t${n}\t0`);assert.equal(r.sent[last+1],'X');}
    assert.ok(took<3*1500,`quick: ${took} ms`);
  }finally{r.stop();}
  // The bands: a rise under the noise is Couldn’t tell, never plugged in.
  assert.equal(M.current({idle:[0,0],during:[.05,.05]},{on:M.PRESENCE_ON,off:M.PRESENCE_OFF}).result,'on');
  assert.equal(M.current({idle:[0,.002],during:[.004,.006]},{on:M.PRESENCE_ON,off:M.PRESENCE_OFF}).result,'off');
  assert.equal(M.current({idle:[0,0],during:[.02,.02]},{on:M.PRESENCE_ON,off:M.PRESENCE_OFF}).result,'unknown');
  assert.equal(M.current({idle:[0,.02],during:[.04,.05]},{on:M.PRESENCE_ON,off:M.PRESENCE_OFF}).result,'unknown','four times the idle noise is needed');
});
test('a computer clock set back during a check never keeps the motor running',async()=>{
  const r=robot(['left']),real=Date.now;let on=0,off=0;try{await new Promise(d=>setTimeout(d,150));
    const c=M.create({debug:{...r.debug,send(line){if(/^M\tleft\t0\.[1-9]/.test(line)&&!on){on=performance.now();setTimeout(()=>{Date.now=()=>real()-60000;},100);}if(line==='M\tleft\t0')off=performance.now();return r.debug.send(line);}}});
    const giveUp=setTimeout(()=>c.stop(),4000),[x]=await c.motorsOn(['left']);clearTimeout(giveUp);
    assert.ok(on&&off-on<2000,`powered for ${Math.round(off-on)} ms`);assert.equal(x.result,'on',x.text);
  }finally{Date.now=real;r.stop();}
});
test('a turn that has ended on the robot does not hold the motor checks; one still running does',async()=>{
  const r=robot(['left']);try{await new Promise(d=>setTimeout(d,150));
    const after=fin=>M.create({debug:{...r.debug,latest:()=>{const l=r.debug.latest();return {...l,frame:{...l.frame,tt:{id:1,fin}}};}}}).motorsOn(['left']);
    assert.match((await after(0))[0].why,/Another motor is running/i);assert.equal(r.sent.length,0);
    const [x]=await after(1);assert.equal(x.result,'on',x.text);
  }finally{r.stop();}
});
