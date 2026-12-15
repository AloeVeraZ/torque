'use strict';
// Where a part sits and how it is turned, from its CAD alone (ui/sim-cad-locate.js). The real Control Hub and Pinpoint
// from the Starter Mecanum kit's CAD (tests/fixtures/cad-boards.json, each in its own board frame) are turned every way a
// team might mount them and moved about the robot; each must come back where it was put and turned as it was turned.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const L=require('../ui/sim-cad-locate.js'),M=require('../ui/sim-hub-mount.js');
const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/cad-boards.json'),'utf8'));
const boardPts=key=>{const a=fixture[key],out=[];for(let i=0;i<a.length;i++)out.push(a[i]/254);return out;};// tenths of a mm to inches
const rad=d=>d*Math.PI/180,mm=(a,b)=>a.map(r=>[0,1,2].map(j=>r[0]*b[0][j]+r[1]*b[1][j]+r[2]*b[2][j])),mul=(m,v)=>m.map(r=>r[0]*v[0]+r[1]*v[1]+r[2]*v[2]);
// Turns in the SDK's robot frame (X right, Y forward, Z up): yaw about Z, a bracket's lean about X (left-right) or Y.
const rot=(axis,d)=>{const c=Math.cos(rad(d)),s=Math.sin(rad(d));return axis==='x'?[[1,0,0],[0,c,-s],[0,s,c]]:axis==='y'?[[c,0,s],[0,1,0],[-s,0,c]]:[[c,-s,0],[s,c,0],[0,0,1]];};
// A board's points mounted by m (SDK robot from board) with its middle at `at` (Setup's frame: x forward, y left, z up).
function mounted(pts,m,at){const out=new Float32Array(pts.length);for(let i=0;i<pts.length;i+=3){const s=mul(m,[pts[i],pts[i+1],pts[i+2]]),v=L.fromSdk(s);out[i]=v[0]+at[0];out[i+1]=v[1]+at[1];out[i+2]=v[2]+at[2];}return out;}
// The angle between two turns given as quaternions.
const between=(p,q)=>2*Math.acos(Math.min(1,Math.abs(p.w*q.w+p.x*q.x+p.y*q.y+p.z*q.z)))*180/Math.PI;
// A random turn, the same each run.
let seed=7;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647;};
function randomTurn(){const u1=rnd(),u2=rnd(),u3=rnd(),a=Math.sqrt(1-u1),b=Math.sqrt(u1),w=a*Math.sin(2*Math.PI*u2),x=a*Math.cos(2*Math.PI*u2),y=b*Math.sin(2*Math.PI*u3),z=b*Math.cos(2*Math.PI*u3);
  return [[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y)],[2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x)],[2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)]];}
const DIRS=['up','down','forward','backward','left','right'],axisOf=n=>Math.floor(DIRS.indexOf(n)/2);
function check(kind,pts,m,at,what){const r=L.board(mounted(pts,m,at),{kind});
  assert.ok(Math.hypot(r.x-at[0],r.y-at[1],r.z-at[2])<=.1,`${what}: at ${[r.x,r.y,r.z]}, put at ${at}`);
  const turn=between(r.quaternion,M.quat(m));assert.ok(r.sure,`${what}: sure (${r.why})`);assert.ok(turn<=2,`${what}: ${turn.toFixed(2)}° from how it was turned`);return r;}

test('the kit’s signatures are the fixture’s: REF was measured on these parts',()=>{
  for(const [key,ref] of [['hub',L.REF.hub],['pinpoint',L.REF.pinpoint]]){const P=Float64Array.from(boardPts(key)),lo=[0,1,2].map(k=>Math.min(...P.filter((_,i)=>i%3===k))),hi=[0,1,2].map(k=>Math.max(...P.filter((_,i)=>i%3===k)));
    const sig=L._signature(L._slices({P,axes:[[1,0,0],[0,1,0],[0,0,1]],centre:lo.map((v,k)=>(v+hi[k])/2),size:hi.map((v,k)=>v-lo[k])}),[0,1,2],[1,1,1]);
    assert.equal(sig.length,ref.sig.length);for(let i=0;i<sig.length;i++)assert.ok(Math.abs(sig[i]-ref.sig[i])<.12,`${key} ${i}: ${sig[i]} vs ${ref.sig[i]}`);
    for(let k=0;k<3;k++)assert.ok(Math.abs(hi[k]-lo[k]-ref.size[k])<.05,`${key} size ${k}`);}});

test('the Control Hub mounted every square way is found by name, anywhere on the robot',()=>{const pts=boardPts('hub');let n=0;
  for(const logo of DIRS)for(const usb of DIRS){if(axisOf(logo)===axisOf(usb))continue;n++;const at=[(n%5)-2.3,(n%3)*1.7-1.4,2+(n%4)*.6],r=check('controlHub',pts,M.squareMatrix(logo,usb),at,`logo ${logo}, USB ${usb}`);
    assert.deepEqual([r.logo,r.usb],[logo,usb],`logo ${logo}, USB ${usb}`);assert.ok(r.off<=.5,`${logo}/${usb} square: ${r.off}`);}
  assert.equal(n,24);
  // The kit's own: logo up, USB backward once the kit is turned round. 143 x 103 x 29.5 mm.
  const r=L.board(mounted(pts,M.squareMatrix('up','backward'),[-1.1,-.475,3.57]),{kind:'controlHub'});assert.deepEqual([r.logo,r.usb,r.sure],['up','backward',true]);
  assert.ok([143,103,29.5].every((v,j)=>Math.abs(r.size[j]*25.4-v)<.5),`${r.size}`);});

test('a hub turned 30°, on 15° and 60° brackets, tilted 89° and turned at random comes back as it is',()=>{const pts=boardPts('hub'),base=M.squareMatrix('up','forward');
  const cases=[['30° yaw',mm(rot('z',30),base)],['15° bracket',mm(rot('x',15),base)],['60° bracket',mm(rot('x',60),base)],['89° tilt',mm(rot('x',89),base)],['89° on its side',mm(rot('y',89),base)],
    ['15° bracket, 30° yaw',mm(rot('z',30),mm(rot('x',15),base))],['upside down, 40° yaw',mm(rot('z',40),M.squareMatrix('down','left'))],['on its end, 25° lean',mm(rot('y',25),M.squareMatrix('forward','up'))]];
  for(let i=0;i<40;i++)cases.push([`random ${i}`,randomTurn()]);
  for(const [what,m] of cases){const at=[rnd()*16-8,rnd()*16-8,1+rnd()*8],r=check('controlHub',pts,m,at,what);
    // The nearest square facings are the turn's own.
    const z=mul(m,[0,0,1]),y=mul(m,[0,1,0]);assert.ok(r.off>=0&&r.off<=180,what);
    const dirs={right:[1,0,0],left:[-1,0,0],forward:[0,1,0],backward:[0,-1,0],up:[0,0,1],down:[0,0,-1]},d=(v,n)=>v[0]*dirs[n][0]+v[1]*dirs[n][1]+v[2]*dirs[n][2];
    assert.ok(DIRS.every(n=>d(z,r.logo)>=d(z,n)-1e-6),`${what}: logo ${r.logo}`);}
  // How far off square it reads is how far it was turned off square.
  const r=L.board(mounted(pts,mm(rot('x',15),base),[0,0,3]),{kind:'controlHub'});assert.deepEqual([r.logo,r.usb],['up','forward']);assert.ok(Math.abs(r.off-15)<1,`${r.off}`);
  const t=L.board(mounted(pts,mm(rot('z',30),base),[0,0,3]),{kind:'expansionHub'});assert.ok(Math.abs(t.off-30)<1&&t.sure);
  // A coarser mesh of the same hub (a third of its vertices) reads the same: what is measured is where its material
  // reaches, not how densely it is meshed.
  const coarse=[];for(let i=0;i<pts.length;i+=9)coarse.push(pts[i],pts[i+1],pts[i+2]);for(let i=0;i<10;i++)check('controlHub',coarse,randomTurn(),[rnd()*10-5,rnd()*10-5,3],`a third of the mesh, random ${i}`);});

test('the Pinpoint is found as it is turned, sticker up or down',()=>{const pts=boardPts('pinpoint');
  for(const [a,b] of [['up','left'],['up','forward'],['up','right'],['up','backward'],['down','left'],['down','forward']]){const r=check('pinpoint',pts,M.squareMatrix(a,b),[-6.6,.16,3.34],`sticker ${a}, Y arrow ${b}`);assert.deepEqual([r.logo,r.usb],[a,b]);}
  for(const [what,m] of [['30° yaw',mm(rot('z',30),M.squareMatrix('up','left'))],['15° lean',mm(rot('x',15),M.squareMatrix('up','left'))],['60° lean',mm(rot('y',60),M.squareMatrix('up','forward'))],['random',randomTurn()],['random',randomTurn()]])check('pinpoint',pts,m,[2,-3,4],what);});

test('a shape that cannot tell two facings apart says so, with its best guess',()=>{
  // A plain box the hub's size: its logo side and USB end cannot be told from its other sides.
  const box=(sx,sy,sz,n=8)=>{const out=[];for(let i=0;i<=n;i++)for(let j=0;j<=n;j++)for(const [u,v] of [[i/n,j/n]])for(const s of [-1,1]){out.push(s*sx/2,(u-.5)*sy,(v-.5)*sz,(u-.5)*sx,s*sy/2,(v-.5)*sz,(u-.5)*sx,(v-.5)*sy,s*sz/2);}return out;};
  const hub=L.board(mounted(box(143/25.4,103/25.4,29.5/25.4),M.squareMatrix('up','forward'),[1,2,3]),{kind:'controlHub'});
  assert.equal(hub.sure,false);assert.deepEqual(hub.flips,['logo','usb']);
  assert.equal(hub.why,'Torque can’t tell from the CAD which side of the hub has the logo or which end has the USB ports. Check Logo faces and USB ports face below.');
  assert.ok(Math.hypot(hub.x-1,hub.y-2,hub.z-3)<.01);assert.equal(axisOf(hub.logo),axisOf('up'),'the thin way is still the logo’s');
  // An OTOS is square: its top is up (its lens looks at the floor), but which way its Y arrow points is not in the shape.
  const otos=L.board(mounted(box(1,1,1.6/25.4),mm(rot('z',20),M.squareMatrix('up','forward')),[3,-2,.45]),{kind:'otos'});
  assert.equal(otos.logo,'up');assert.equal(otos.sure,false);assert.deepEqual(otos.flips,['usb']);assert.match(otos.why,/Y arrow points, because its board is square\. Check Its Y arrow points below\.$/);
  // An IMU board: which board it measures like comes back with it.
  const imu=L.board(mounted(box(33/25.4,23/25.4,4/25.4),M.squareMatrix('up','forward'),[0,0,2]),{kind:'imuBoard'});assert.equal(imu.board,'navx');assert.equal(imu.logo,'up');assert.equal(imu.sure,false);
  assert.equal(L.board([0,0,0,1,1,1],{kind:'controlHub'}),null);});

// A pod's wheel (a tessellated cylinder, knurled) and its carriage above it, with its axle along `axle` (degrees from the
// robot's left, about z), its wheel's middle at `at`.
function podShape(yaw,at,{r=16/25.4,w=13/25.4,seg=64}={}){const out=[],c=Math.cos(rad(yaw)),s=Math.sin(rad(yaw)),ax=[-s,c],u=[c,s];
  const put=(along,across,z)=>out.push(at[0]+ax[0]*along+u[0]*across,at[1]+ax[1]*along+u[1]*across,at[2]+z);
  for(let i=0;i<seg;i++){const t=2*Math.PI*i/seg,rr=r*(1-.03*(i%2));for(let k=0;k<=6;k++)put((k/6-.5)*w,rr*Math.cos(t),rr*Math.sin(t));
    for(const f of [-.5,.5])for(const q of [.3,.6])put(f*w,q*r*Math.cos(t),q*r*Math.sin(t));}
  // The carriage: two side plates from the axle up and a block across the top, none of it below the wheel's lower half.
  for(const side of [-1,1])for(let i=0;i<=6;i++)for(let j=0;j<=8;j++)put(side*(w/2+.08),(i/6-.5)*.5,-.1+j/8*1.4);
  for(let i=0;i<=8;i++)for(let j=0;j<=4;j++)for(const z of [1.3,1.6])put((i/8-.5)*(w+.3),(j/4-.5)*1.2,z);
  return out;}
test('a pod’s wheel says which way it measures and where its axle runs',()=>{
  for(const yaw of [0,7,15,30,60,90,120,165,180,270,-20]){const at=[rnd()*10-5,rnd()*10-5,16/25.4],r=L.pod(podShape(yaw,at));
    const want=[-Math.sin(rad(yaw)),Math.cos(rad(yaw)),0],cos=Math.abs(r.axle[0]*want[0]+r.axle[1]*want[1]);
    assert.ok(Math.acos(Math.min(1,cos))*180/Math.PI<=2,`yaw ${yaw}: axle ${r.axle}`);assert.ok(Math.hypot(r.x-at[0],r.y-at[1],r.z-at[2])<=.06,`yaw ${yaw}: at ${[r.x,r.y,r.z]} vs ${at}`);
    const off=Math.min(...[0,90,180,270,360].map(a=>Math.abs((((yaw%360)+360)%360)-a)));
    assert.equal(r.measures,off<45?(Math.abs(Math.cos(rad(yaw)))>.7?'forward':'sideways'):r.measures,`yaw ${yaw}`);assert.ok(Math.abs(r.off-Math.min(off,90-off))<=2,`yaw ${yaw}: off ${r.off}`);
    assert.equal(r.sure,Math.min(off,90-off)<=35,`yaw ${yaw}: ${r.why}`);}
  assert.equal(L.pod(podShape(0,[0,3,.63])).measures,'forward','axle left-right: rolls forward');assert.equal(L.pod(podShape(90,[0,3,.63])).measures,'sideways','axle forward-back: rolls sideways');
  const askew=L.pod(podShape(45,[0,0,.63]));assert.equal(askew.sure,false);assert.match(askew.why,/turned 45° from straight/);
  // A drive wheel: its middle, radius and axle.
  for(const [yaw,at] of [[0,[6.6,8.15,2.05]],[90,[-6.6,-8.15,2.05]],[20,[0,0,2.05]]]){const w=L.wheel(podShape(yaw,at,{r:2.05,w:1.5}).slice(0,64*11*3)),want=[-Math.sin(rad(yaw)),Math.cos(rad(yaw))];
    assert.ok(Math.abs(w.radius-2.05)<.05&&Math.abs(w.axle[0]*want[0]+w.axle[1]*want[1])>.999&&Math.hypot(w.x-at[0],w.y-at[1],w.z-at[2])<.06&&w.sure,JSON.stringify(w));}
  // Not a wheel: a box has no round underside.
  const block=[];for(let i=0;i<=10;i++)for(let j=0;j<=10;j++)for(const z of [0,1])block.push(i/10*2,j/10,z);const p=L.pod(block);assert.ok(!p||!p.sure,JSON.stringify(p));});

// The kit's own pods, when the kit's CAD is on this machine (it is fetched, not kept in git).
const kitFile=path.join(__dirname,'../ui/assets/robots/strafer.glb.gz');
test('the kit’s own odometry pods read as the kit has them',{skip:!fs.existsSync(kitFile)&&'the kit’s CAD is not here'},()=>{
  const buf=zlib.gunzipSync(fs.readFileSync(kitFile)),jl=buf.readUInt32LE(12),json=JSON.parse(buf.subarray(20,20+jl).toString()),bin=buf.subarray(28+jl);
  const points=name=>{const n=json.nodes.find(x=>x.name===name),a=json.accessors[json.meshes[n.mesh].primitives[0].attributes.POSITION],bv=json.bufferViews[a.bufferView],o=bin.byteOffset+(bv.byteOffset||0)+(a.byteOffset||0);
    return new Float32Array(bin.buffer.slice(o,o+a.count*12)).map((v,i)=>i%3===2?v+2.047:v);};// the GLB's z is from the wheels' axles; the robot's, from the floor
  const x=L.pod(points('goBILDA 4-Bar Odometry Pod X (forward)')),y=L.pod(points('goBILDA 4-Bar Odometry Pod Y (strafe)'));
  assert.deepEqual([x.measures,x.sure],['forward',true],JSON.stringify(x));assert.deepEqual([y.measures,y.sure],['sideways',true],JSON.stringify(y));
  for(const p of [x,y]){assert.ok(p.off<2,`${p.off}`);assert.ok(Math.abs(p.radius-16/25.4)<.06,`radius ${p.radius}`);}
  const hub=L.board(points('REV Control Hub'),{kind:'controlHub'});assert.deepEqual([hub.logo,hub.usb,hub.sure],['up','backward',true],JSON.stringify(hub));
  const pp=L.board(points('goBILDA Pinpoint'),{kind:'pinpoint'});assert.deepEqual([pp.logo,pp.usb,pp.sure],['up','right',true],JSON.stringify(pp));});

// What a team's "Control Hub" assembly usually carries besides the hub, in the hub's own frame (inches, the hub centred:
// X ±2.815, Y ±2.028, Z ±0.581): a plate under it, the four screws at its corners, a cable out of its USB end.
const IN=1/25.4;
const cylinder=(c,axis,r,len,nA=24,nL=10)=>{const out=[];for(let i=0;i<nA;i++){const t=2*Math.PI*i/nA;for(let j=0;j<=nL;j++){const a=j/nL*len,u=r*Math.cos(t),v=r*Math.sin(t);
  out.push(...(axis==='z'?[c[0]+u,c[1]+v,c[2]+a]:[c[0]+u,c[1]+a,c[2]+v]).map(q=>q*IN));}}return out;};
// A 200 x 160 x 3 mm plate meshed every 4 mm (as dense as a grid plate's holes make it), turned `deg` on the hub and moved by `at` mm.
const plate=({deg=0,at=[0,0],thick=3}={})=>{const out=[],c=Math.cos(rad(deg)),s=Math.sin(rad(deg));for(let x=-100;x<=100;x+=4)for(let y=-80;y<=80;y+=4)for(const z of [-14.75-thick,-14.75])out.push((c*x-s*y+at[0])*IN,(s*x+c*y+at[1])*IN,z*IN);return out;};
const screws=()=>{const out=[];for(const sx of [-1,1])for(const sy of [-1,1])out.push(...cylinder([sx*65,sy*45,-22],'z',2,26),...cylinder([sx*65,sy*45,3.7],'z',3.5,3,24,3));return out;};
const usbCable=()=>cylinder([-20,40,-5],'y',3,90,24,40);
test('a hub with its plate, screws and cable is still found where it is and as it is turned',()=>{const hub=boardPts('hub'),base=M.squareMatrix('up','backward');
  const cases=[['a plate under it',plate()],['four screws',screws()],['a USB cable',usbCable()],['a plate and screws',[...plate(),...screws()]],['plate, screws and cable',[...plate(),...screws(),...usbCable()]],
    ['a plate set off to one side',plate({at:[30,-20],thick:6})],['a plate it is turned 20° on, and screws',[...plate({deg:20}),...screws()]]];
  for(const [what,extra] of cases){const pts=[...hub,...extra];
    for(const [how,m] of [['square',base],['30° yaw',mm(rot('z',30),base)],['30° bracket',mm(rot('x',30),base)],['89° tilt',mm(rot('x',89),base)],['random',randomTurn()],['random',randomTurn()]]){
      const at=[rnd()*10-5,rnd()*10-5,2+rnd()*4],r=check('controlHub',pts,m,at,`${what}, ${how}`);assert.deepEqual(r.flips,[]);
      if(how==='30° bracket')assert.ok(Math.abs(r.off-30)<1,`${what}: ${r.off}° off square`);}}
  // The Pinpoint on its mount plate with screws.
  const pp=boardPts('pinpoint'),mount=[];for(let x=-40;x<=40;x+=3)for(let y=-40;y<=40;y+=3)for(const z of [-9-2,-9])mount.push(x*IN,y*IN,z*IN);
  for(const sx of [-1,1])for(const sy of [-1,1])mount.push(...cylinder([sx*16,sy*16,-14],'z',1.5,20,16,6));
  for(const m of [M.squareMatrix('up','left'),mm(rot('z',30),M.squareMatrix('up','left')),randomTurn()])check('pinpoint',[...pp,...mount],m,[1,1,3],'the Pinpoint on its mount');});

test('when only the facing is in doubt the tilt is still known, and the team’s facing keeps it',()=>{
  const box=(sx,sy,sz,n=10)=>{const out=[];for(let i=0;i<=n;i++)for(let j=0;j<=n;j++){const u=i/n-.5,v=j/n-.5;for(const s of [-1,1])out.push(s*sx/2,u*sy,v*sz,u*sx,s*sy/2,v*sz,u*sx,v*sy,s*sz/2);}return out;};
  // A plain hub-sized box on a 30° bracket: neither facing can be told, but the box is 30° off square however it is named.
  const m=mm(rot('x',30),M.squareMatrix('up','backward')),r=L.board(mounted(box(143/25.4,103/25.4,29.5/25.4),m,[2,1,4]),{kind:'controlHub'});
  assert.equal(r.sure,false);assert.deepEqual(r.flips,['logo','usb']);assert.ok(Math.abs(r.off-30)<.5,`${r.off}`);
  for(const k of ['x','y','z'])assert.ok(Math.abs(Math.hypot(...r.axes[k])-1)<1e-5,`axes.${k} is a unit vector`);
  // axes.z is where the logo faces, in the robot frame: the quaternion turns the board's Z to it.
  const q=r.quaternion,R=[[1-2*(q.y*q.y+q.z*q.z),2*(q.x*q.y-q.w*q.z),2*(q.x*q.z+q.w*q.y)],[2*(q.x*q.y+q.w*q.z),1-2*(q.x*q.x+q.z*q.z),2*(q.y*q.z-q.w*q.x)],[2*(q.x*q.z-q.w*q.y),2*(q.y*q.z+q.w*q.x),1-2*(q.x*q.x+q.y*q.y)]];
  const zr=L.fromSdk(mul(R,[0,0,1]));for(let i=0;i<3;i++)assert.ok(Math.abs(zr[i]-r.axes.z[i])<1e-4,'axes.z matches the quaternion');
  // The team says logo up, USB backward: the exact 30° turn comes back, not the square one.
  const f=L.withFacing(r,{logo:'up',usb:'backward'});assert.deepEqual([f.logo,f.usb,f.sure,f.why,f.flips],['up','backward',true,'',[]]);
  assert.ok(between(f.quaternion,M.quat(m))<.5,`${between(f.quaternion,M.quat(m))}° from the real mounting`);assert.ok(Math.abs(f.off-30)<.5);
  // Flipped by hand to logo down, USB forward: still 30° off square, the other way up.
  const g=L.withFacing(r,{logo:'down',usb:'forward'});assert.deepEqual([g.logo,g.usb],['down','forward']);assert.ok(Math.abs(g.off-30)<.5);
  assert.ok(between(g.quaternion,M.quat(mm(rot('x',30),M.squareMatrix('down','forward'))))<.5);
  // A sure result named the way it already is comes back the same; a pair on one axis cannot be.
  const sure=L.board(mounted(boardPts('hub'),m,[0,0,3]),{kind:'controlHub'}),same=L.withFacing(sure,{logo:sure.logo,usb:sure.usb});assert.ok(between(same.quaternion,sure.quaternion)<1e-3);
  assert.equal(L.withFacing(sure,{logo:'up',usb:'down'}),null);assert.equal(L.withFacing({x:0},{logo:'up',usb:'left'}),null);});
test('pod and wheel never throw: any points give a result, null, or sure:false with a why',()=>{
  // Points it cannot read (an error inside, as the kit's own pod's 40 000 points once gave): sure:false and a plain why.
  const bad=new Proxy([0,0,0,1,1,1],{get(t,k){if(k==='length')return 300;if(/^\d+$/.test(String(k)))throw new Error('unreadable');return t[k];}});
  for(const fn of [L.pod,L.wheel]){const got=fn(bad);assert.equal(got.sure,false);assert.match(got.why,/could not read a wheel/);assert.equal(got.x,null);}
  for(const pts of [null,undefined,[],new Float32Array(0),new Float32Array([1,2,3]),new Float32Array([NaN,NaN,NaN,1,1,1]),'points',{length:6}])
    for(const fn of [L.pod,L.wheel]){let got;assert.doesNotThrow(()=>{got=fn(pts);});assert.ok(got===null||got.sure===false||Number.isFinite(got.x));}
  // A real pod wheel still reads as one: a 0.7 in wheel rolling forward.
  const cyl=[];for(let i=0;i<400;i++){const t=i/400*2*Math.PI;for(const y of [-.25,.25])cyl.push(.7*Math.cos(t),y,.7*Math.sin(t)+.7);}
  const p=L.pod(new Float32Array(cyl));assert.equal(p.measures,'forward');assert.ok(Math.abs(p.radius-.7)<.01&&p.sure);});
