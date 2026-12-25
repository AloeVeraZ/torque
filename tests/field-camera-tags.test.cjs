'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const tags=require('../ui/field-camera-tags.js');

// A pinhole camera at `eye` looking at `at`, image top toward `up`, focal length f in pixels, Brown k1/k2.
// Integer (u,v) is a pixel centre. Points past the radius where r(1+k1r²+k2r⁴) stops growing return null, so a
// strong barrel lens never folds the far floor back over the frame.
function camera({eye,at,up=[0,1,0],f,width=1280,height=720,k1=0,k2=0}){
  const sub=(a,b)=>a.map((v,i)=>v-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const unit=a=>{const l=Math.hypot(...a);return a.map(v=>v/l);},dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const fw=unit(sub(at,eye)),right=unit(cross(fw,up)),down=cross(fw,right),cx=(width-1)/2,cy=(height-1)/2;
  let rmax2=Infinity;
  for(let r2=0;r2<50;r2+=.001)if(1+3*k1*r2+5*k2*r2*r2<=0){rmax2=r2*.92;break;}
  return (x,y,z)=>{
    const p=sub([x,y,z],eye),zc=dot(p,fw);if(zc<1e-6)return null;
    const xn=dot(p,right)/zc,yn=dot(p,down)/zc,r2=xn*xn+yn*yn;if(r2>rmax2)return null;
    const g=1+k1*r2+k2*r2*r2;return [cx+f*xn*g,cy+f*yn*g];
  };
}
// A tag lying flat (or on the robot's top) at (x,y,z), side s inches, turned `deg` counter-clockwise.
function flatTag(id,x,y,s,deg=0,z=0){
  const c=Math.cos(deg*Math.PI/180),n=Math.sin(deg*Math.PI/180),a=s/2;
  const at=(i,j)=>[x+a*(i*c-j*n),y+a*(i*n+j*c),z];
  return {id,corners:[at(-1,-1),at(1,-1),at(1,1),at(-1,1)]};
}
const W=1280,H=720;
function layout(size=8,robot=6,turns=[0,0,0,0,0]){
  return [flatTag(30,12,12,size,turns[0]),flatTag(31,132,12,size,turns[1]),flatTag(32,132,132,size,turns[2]),flatTag(33,12,132,size,turns[3]),flatTag(34,72,72,robot,turns[4],14)];
}
const overhead=(o={})=>camera({eye:[72,72,120],at:[72,72,0],f:600,...o});
const side=(o={})=>camera({eye:[72,-10,92],at:[72,66,0],f:560,...o});
const truth=(project,list)=>new Map(list.map(t=>[t.id,t.corners.map(p=>project(...p))]));

function roundTrip(project,list,frame={},opts={}){
  const img=tags.synth({width:W,height:H,project,tags:list,background:'field',seed:7,...frame});
  const found=tags.detect(img,W,H,opts),want=truth(project,list);
  for(const [id,cs] of want)for(const p of cs){assert.ok(p,`tag ${id} is in front of the camera`);assert.ok(p[0]>4&&p[1]>4&&p[0]<W-5&&p[1]<H-5,`tag ${id} is inside the frame: ${p}`);}
  const errs=[];
  for(const [id,cs] of want){
    const d=found.find(t=>t.id===id);assert.ok(d,`tag ${id} found (found ${found.map(t=>t.id)})`);
    const side=Math.hypot(cs[1][0]-cs[0][0],cs[1][1]-cs[0][1]);
    const e=Math.sqrt(cs.reduce((s,p,i)=>s+(p[0]-d.corners[i][0])**2+(p[1]-d.corners[i][1])**2,0)/4);
    errs.push({id,side:+side.toFixed(1),rms:+e.toFixed(3),hamming:d.hamming,margin:d.margin});
  }
  assert.equal(found.length,want.size,'no extra detections');
  return errs;
}
const report=(name,errs)=>{const worst=Math.max(...errs.map(e=>e.rms));console.log(`# ${name}: worst corner RMS ${worst.toFixed(3)} px`,JSON.stringify(errs));return worst;};

test('drawing a moving tag on a saved camera backdrop preserves the projected field',()=>{
  const params={width:160,height:160,project:(x,y)=>[x,y],seed:1};
  const backdrop=tags.synth({...params,background:'field'});
  const tag=flatTag(7,70,75,18);
  const drawn=tags.synth({...params,tags:[tag],background:backdrop});
  const original=tags.synth({...params,tags:[tag],background:'field'});
  assert.deepEqual(drawn,original);
  assert.deepEqual(tags.synth({...params,background:'field'}),backdrop);
  assert.throws(()=>tags.synth({...params,width:120,background:backdrop}),/background size/);
});

test('cells() draws exactly what three-view draws for ids 30–45',()=>{
  const src=fs.readFileSync(path.join(__dirname,'../ui/vendor/three-view.js'),'utf8');
  const m=src.match(/var sX=\[[^\]]*\],aX=\[[^\]]*\],rX=\{[^}]*\};function wY\(g\)\{.*?return I\}/);
  assert.ok(m,'three-view still has its tag drawing code');
  const wY=new Function(m[0]+';return wY;')();
  for(let id=30;id<=45;id++)assert.deepEqual(Array.from(tags.cells(id)),Array.from(wY(id)),`tag ${id}`);
  assert.throws(()=>tags.cells(587),/no 36h11 code/);
});

test('the full table: 587 codes, at least 11 apart in every quarter turn, its own turns included',()=>{
  assert.equal(tags.CODES.length,587);
  assert.equal(tags.CODES,require('../ui/field-camera-36h11.js'),'the default table is the official one');
  const rot=g=>{const o=new Uint8Array(100);for(let r=0;r<10;r++)for(let c=0;c<10;c++)o[r*10+c]=g[(9-c)*10+r];return o;};
  const words=[];// [id, hi 18 bits, lo 18 bits] for every code in four turns, read back through the bit layout
  for(let id=0;id<587;id++){let g=tags.cells(id);for(let k=0;k<4;k++){let hi=0,lo=0;for(let e=0;e<36;e++){const b=g[(tags.BIT_Y[e]+1)*10+tags.BIT_X[e]+1];if(e<18)hi=hi*2+b;else lo=lo*2+b;}words.push([id,hi,lo]);g=rot(g);}}
  const pop=x=>{let n=0;while(x){x&=x-1;n++;}return n;};
  let min=99;
  for(let i=0;i<words.length;i++){const a=words[i];for(let j=i+1;j<words.length;j++){const b=words[j],d=pop(a[1]^b[1])+pop(a[2]^b[2]);if(d<min)min=d;}}
  assert.ok(min>=11,`minimum distance ${min}`);
});

test('overhead camera, straight down from 120 in',()=>{
  const p=overhead(),w=report('overhead',roundTrip(p,layout()));assert.ok(w<.5);
});
test('camera off the side, 92 in up, tilted about 40°',()=>{
  const p=side(),w=report('side tilted',roundTrip(p,layout(9,7)));assert.ok(w<.5);
});
test('the same with barrel distortion k1 = −0.25',()=>{
  const p=side({k1:-.25,f:640}),w=report('side tilted, k1 −0.25',roundTrip(p,layout(9,7)));assert.ok(w<.5);
});
test('small tags about 24 px across',()=>{
  const p=overhead(),w=report('small tags',roundTrip(p,layout(4.8,4.2)));assert.ok(w<.5);
});
test('large tags, about 300 px across, with and without barrel distortion',()=>{
  for(const k1 of [0,-.25]){
    const p=camera({eye:[72,72,40],at:[72,72,0],f:600,k1}),w=report(`large, k1 ${k1}`,roundTrip(p,[flatTag(40,72,72,20,23)]));assert.ok(w<.5);
  }
});
test('tags turned in their own plane',()=>{
  const p=overhead(),w=report('turned',roundTrip(p,layout(8,6,[15,37,128,251,300])));assert.ok(w<.5);
});
test('noise, blur and a light gradient',()=>{
  const p=side();
  const w=report('noise 4 + blur 1 + gradient 0.3',roundTrip(p,layout(9,7,[0,20,200,90,45]),{noise:4,blur:1,gradient:.3}));
  assert.ok(w<1.5);
  const p2=overhead(),w2=report('overhead noise 6 + blur 1.2 + gradient 0.4',roundTrip(p2,layout(),{noise:6,blur:1.2,gradient:.4}));
  assert.ok(w2<1.5);
});
test('the field with no tags gives no detections',()=>{
  for(const [name,p] of [['overhead',overhead()],['side',side()],['barrel',side({k1:-.25,f:640})]])for(const noise of [0,5]){
    const img=tags.synth({width:W,height:H,project:p,background:'field',noise,blur:noise?1:0,gradient:noise?.3:0,seed:3});
    assert.deepEqual(tags.detect(img,W,H),[],`${name}, noise ${noise}`);
  }
});
test('ids not asked for are ignored, and a tag still resolves to its true id',()=>{
  const p=overhead(),img=tags.synth({width:W,height:H,project:p,tags:layout(),background:'field'});
  assert.deepEqual(tags.detect(img,W,H,{ids:[30,32]}).map(t=>t.id).sort(),[30,32]);
  assert.deepEqual(tags.detect(img,W,H,{ids:new Set([45])}),[]);
  const only=Object.fromEntries([31,33].map(id=>[id,tags.CODES[id]]));
  assert.deepEqual(tags.detect(img,W,H,{codes:only}).map(t=>t.id).sort(),[31,33]);
});
test('decimate 2 still finds normal-size tags',()=>{
  const p=overhead(),img=tags.synth({width:W,height:H,project:p,tags:layout(),background:'field',noise:3,blur:.8});
  const found=tags.detect(img,W,H,{decimate:2});assert.deepEqual(found.map(t=>t.id).sort(),[30,31,32,33,34]);
});
test('timing on a 1280×720 frame',()=>{
  const p=side({k1:-.25,f:640}),frame={width:W,height:H,project:p,tags:layout(9,7),background:'field',noise:4,blur:1,gradient:.3};
  const median=fn=>{fn();const t=[];for(let i=0;i<10;i++){const s=process.hrtime.bigint();fn();t.push(Number(process.hrtime.bigint()-s)/1e6);}t.sort((a,b)=>a-b);return t[5];};
  const img=tags.synth(frame);
  const ts=median(()=>tags.synth(frame)),td=median(()=>tags.detect(img,W,H)),td2=median(()=>tags.detect(img,W,H,{decimate:2}));
  console.log(`# timing: synth ${ts.toFixed(1)} ms, detect ${td.toFixed(1)} ms, detect decimate 2 ${td2.toFixed(1)} ms`);
  assert.ok(ts<500&&td<500);
});
// ---- The team's printed tags, a field with walls, small tags, clutter ----
function readPgm(file){
  const b=fs.readFileSync(file);let i=0;const tok=[];
  while(tok.length<4){while(b[i]===32||b[i]===10||b[i]===13||b[i]===9)i++;if(b[i]===35){while(b[i]!==10)i++;continue;}let t='';while(b[i]>32)t+=String.fromCharCode(b[i++]);tok.push(t);}
  assert.equal(tok[0],'P5');const w=+tok[1],h=+tok[2];return {w,h,gray:new Uint8Array(b.buffer,b.byteOffset+i+1,w*h)};
}
const shrink=({w,h,gray},s)=>{const W2=Math.floor(w/s),H2=Math.floor(h/s),o=new Uint8Array(W2*H2);for(let y=0;y<H2;y++)for(let x=0;x<W2;x++){let a=0;for(let j=0;j<s;j++)for(let i=0;i<s;i++)a+=gray[(y*s+j)*w+x*s+i];o[y*W2+x]=Math.round(a/(s*s));}return {w:W2,h:H2,gray:o};};

test("the team's printed tags: ids 0–3 read with no bit errors, the fifth is no 36h11 code",()=>{
  const pic=readPgm(path.join(__dirname,'fixtures/field-camera-printed-tags.pgm'));
  // centres in the crop; the fifth tag, upper right near (930,150), reads cleanly (every bit 75+ grey levels from the
  // threshold) but is 7 or more bits from every code in every turn and mirror, so it must stay unread
  const want={1:[414,150],0:[510,529],2:[1024,531],3:[605,906]};
  for(const s of [1,2,4,8,12]){// 1/12 leaves the black squares about 14 px across
    const p=s===1?pic:shrink(pic,s),found=tags.detect(p.gray,p.w,p.h);
    assert.deepEqual(found.map(t=>t.id).sort(),[0,1,2,3],`scale 1/${s}: ${found.map(t=>t.id)}`);
    for(const t of found){
      assert.equal(t.hamming,0,`scale 1/${s}: tag ${t.id} bit errors`);
      const [x,y]=want[t.id];assert.ok(Math.hypot(t.center[0]*s-x,t.center[1]*s-y)<4*s,`scale 1/${s}: tag ${t.id} at ${t.center}`);
    }
    assert.ok(!found.some(t=>Math.hypot(t.center[0]*s-930,t.center[1]*s-150)<100),'nothing read at the fifth tag');
    if(s<=4)assert.deepEqual(tags.detect(p.gray,p.w,p.h,{decimate:2}).map(t=>t.id).sort(),[0,1,2,3],`scale 1/${s}, decimate 2`);
  }
});

// The field as the overhead camera sees it: walls 12.25 in high, dark L arms on the wall tops at the corners with a
// 64 mm tag on each, and a tag on the robot. Field frame: inches, origin bottom-left, +X right, +Y up, +Z up.
const WALL=12.25,TAG64=64/25.4*.8;// a 64 mm tag's black square
function fieldShapes(){
  const S=[{points:[[0,0,0],[144,0,0],[144,0,WALL],[0,0,WALL]],shade:170},{points:[[144,0,0],[144,144,0],[144,144,WALL],[144,0,WALL]],shade:160},
    {points:[[144,144,0],[0,144,0],[0,144,WALL],[144,144,WALL]],shade:175},{points:[[0,144,0],[0,0,0],[0,0,WALL],[0,144,WALL]],shade:165},
    {points:[[-1,-1,WALL],[145,-1,WALL],[145,0,WALL],[0,0,WALL],[0,144,WALL],[-1,144,WALL]],shade:200},
    {points:[[145,-1,WALL],[145,145,WALL],[-1,145,WALL],[-1,144,WALL],[144,144,WALL],[144,0,WALL]],shade:200}];
  for(const [cx,cy,sx,sy] of [[0,0,1,1],[144,0,-1,1],[144,144,-1,-1],[0,144,1,-1]])
    S.push({points:[[0,0],[14,0],[14,3],[3,3],[3,14],[0,14]].map(([a,b])=>[cx+sx*(a-1.5),cy+sy*(b-1.5),WALL+.01]),shade:55});
  return S;
}
const fieldTags=(s=TAG64)=>[flatTag(0,2.8,2.8,s,0,WALL+.02),flatTag(1,141.2,2.8,s,90,WALL+.02),flatTag(2,141.2,141.2,s,180,WALL+.02),flatTag(3,2.8,141.2,s,270,WALL+.02),flatTag(4,70,80,s,33,14)];
const wholeField=(width,height,fill=.92)=>camera({eye:[72,72,130],at:[72,72,0],f:fill*height*(130-WALL)/150,width,height});

test('shapes: a flat polygon (convex or not) is filled with its shade, after the floor and before the tags',()=>{
  const p=overhead(),L={points:[[40,40,0],[100,40,0],[100,55,0],[55,55,0],[55,100,0],[40,100,0]],shade:240};
  const img=tags.synth({width:W,height:H,project:p,background:'field',shapes:[L],tags:[flatTag(35,47,47,4)],seed:4});
  const px=(x,y)=>{const [u,v]=p(x,y,0);return img[Math.round(v)*W+Math.round(u)];};
  assert.equal(px(90,48),240,'in the L');assert.equal(px(48,90),240,'in the L');
  assert.ok(Math.abs(px(80,80)-128)<12,'the notch keeps the floor');
  assert.ok(px(47,47)<60,'the tag is drawn over the shape');
  assert.throws(()=>tags.synth({width:8,height:8,project:p,shapes:[{points:[[0,0,0],[1,0,0]],shade:9}]}),/three or more/);
  // a wall: a vertical shape seen from the side
  const s=side(),img2=tags.synth({width:W,height:H,project:s,background:'field',shapes:[{points:[[20,20,0],[120,20,0],[120,20,12],[20,20,12]],shade:250}]});
  const [u,v]=s(70,20,6);assert.equal(img2[Math.round(v)*W+Math.round(u)],250);
});

test('the whole field at 1920×1080: four corner tags on the wall tops and one on the robot, about 14 px each',()=>{
  const width=1920,height=1080,p=wholeField(width,height),list=fieldTags();
  const sidePx=Math.hypot(...[0,1].map(i=>p(...list[0].corners[1])[i]-p(...list[0].corners[0])[i]));
  assert.ok(sidePx>13&&sidePx<15,`${sidePx} px`);
  const img=tags.synth({width,height,project:p,tags:list,shapes:fieldShapes(),background:'field',noise:2,blur:.6,gradient:.12,seed:5});
  const found=tags.detect(img,width,height,{decimate:'auto'});
  assert.deepEqual(found.map(t=>t.id).sort(),[0,1,2,3,4]);
  for(const t of list){const d=found.find(x=>x.id===t.id),cs=t.corners.map(q=>p(...q));
    const e=Math.sqrt(cs.reduce((s,q,i)=>s+(q[0]-d.corners[i][0])**2+(q[1]-d.corners[i][1])**2,0)/4);assert.ok(e<.6,`tag ${t.id} corner RMS ${e}`);}
});

test('small tags: 12 px on clean and simulated-camera frames, 16 px with noise 4 and blur 1',()=>{
  const rnd=(s=>()=>(s=(s*1103515245+12345)&0x7fffffff)/0x7fffffff)(42);
  for(const [px,frame] of [[12,{}],[12,{noise:2,blur:.6}],[14,{noise:2,blur:.6,gradient:.2}],[16,{noise:4,blur:1}]]){
    let hit=0,n=0;const errs=[];
    for(let f=0;f<4;f++){
      const p=camera({eye:[72+(rnd()-.5)*20,72,100],at:[72,72,0],f:600,width:640,height:480}),s=px*100/600,list=[];
      for(let k=0;k<6;k++)list.push(flatTag((k*97+f*13)%587,72+(k%3-1)*30+(rnd()-.5)*4,72+((k/3|0)-.5)*30+(rnd()-.5)*4,s,rnd()*360));
      const found=tags.detect(tags.synth({width:640,height:480,project:p,tags:list,background:'field',seed:f+1,...frame}),640,480);
      assert.ok(found.every(d=>list.some(t=>t.id===d.id)),'no extra detections');
      for(const t of list){n++;const d=found.find(x=>x.id===t.id);if(!d)continue;hit++;const cs=t.corners.map(q=>p(...q));
        errs.push(Math.sqrt(cs.reduce((a,q,i)=>a+(q[0]-d.corners[i][0])**2+(q[1]-d.corners[i][1])**2,0)/4));}
    }
    console.log(`# small tags ${px} px ${JSON.stringify(frame)}: ${hit}/${n} found, worst corner RMS ${Math.max(...errs).toFixed(2)} px`);
    assert.ok(hit>=n-1,`${px} px ${JSON.stringify(frame)}: ${hit}/${n}`);assert.ok(Math.max(...errs)<.8);
  }
});

test('no false readings against the full table: clutter, walls, arms and tag-like squares that are no code',()=>{
  const rnd=(s=>()=>(s=(s*1103515245+12345)&0x7fffffff)/0x7fffffff)(777);
  for(let i=0;i<24;i++){
    const width=i%2?1280:960,height=720,p=wholeField(width,height,.8+rnd()*.4),shapes=fieldShapes();
    for(let k=0;k<25;k++){const x=rnd()*144,y=rnd()*144,s=2+rnd()*14,a=rnd()*6.28,nv=3+(rnd()*5|0),pts=[];for(let v=0;v<nv;v++){const r=s*(.5+rnd()*.5),t=a+v*6.28/nv;pts.push([x+r*Math.cos(t),y+r*Math.sin(t),rnd()*6]);}shapes.push({points:pts,shade:rnd()<.5?20+rnd()*40:180+rnd()*70});}
    // squares drawn like tags (black border, white ring) with random 6×6 cells
    for(let k=0;k<10;k++){
      const x=10+rnd()*124,y=10+rnd()*124,s=1.5+rnd()*4,a=rnd()*6.28,c=Math.cos(a),n=Math.sin(a),at=(u,v)=>[x+s*(u*c-v*n),y+s*(u*n+v*c),.02];
      shapes.push({points:[at(-.625,-.625),at(.625,-.625),at(.625,.625),at(-.625,.625)],shade:225},{points:[at(-.5,-.5),at(.5,-.5),at(.5,.5),at(-.5,.5)],shade:25});
      for(let r=0;r<6;r++)for(let q=0;q<6;q++)if(rnd()<.5){const u0=-.375+q*.125,v0=-.375+r*.125;shapes.push({points:[at(u0,v0),at(u0+.125,v0),at(u0+.125,v0+.125),at(u0,v0+.125)],shade:225});}
    }
    const img=tags.synth({width,height,project:p,shapes,background:'field',noise:rnd()*5,blur:rnd()*1.2,gradient:rnd()*.4,seed:i+1});
    assert.deepEqual(tags.detect(img,width,height),[],`frame ${i}`);
  }
});

test('timing: the field at 1280×720 (tags printed 1.5× larger, so 14 px), 1920×1080 and 3840×2160 with decimate auto',()=>{
  // Best of 10, the two taken in turns: a busy computer only adds time, and slows both about alike.
  const ms=fn=>{const s=process.hrtime.bigint();fn();return Number(process.hrtime.bigint()-s)/1e6;};
  const out=[];let drawn;// the 1080p frame stays as the 4K detect's yardstick
  for(const [width,height] of [[1280,720],[1920,1080],[3840,2160]]){
    const frame={width,height,project:wholeField(width,height),tags:fieldTags(width===1280?TAG64*1.5:TAG64),shapes:fieldShapes(),background:'field',noise:2,blur:.6,gradient:.12,seed:5};
    const img=tags.synth(frame);let found;
    if(width<3000)drawn=frame;
    const read=()=>{found=tags.detect(img,width,height,{decimate:'auto'});};read();
    let ts=Infinity,td=Infinity;for(let i=0;i<10;i++){ts=Math.min(ts,ms(()=>tags.synth(drawn)));td=Math.min(td,ms(read));}
    out.push(`${width}×${height} ${width<3000?`synth ${ts.toFixed(1)} ms, `:""}detect ${td.toFixed(1)} ms${width===3840?` (${(td/ts).toFixed(2)} of drawing 1080p)`:""}, ${found.length} tags`);
    assert.deepEqual(found.map(t=>t.id).sort(),[0,1,2,3,4],`${width}×${height}`);
    if(width===1280)assert.ok(ts<500,`synth ${ts} ms`);// 25 ms idle on the development Mac, over 150 on a busy one: only for runaways
    if(width===3840){
      assert.ok(td<360,`detect ${td} ms`);
      // 0.4–0.55 of drawing the 1080p frame, idle or busy; a detector twice as slow reads 0.8 or more
      assert.ok(td<.7*ts,`detect ${td} ms against ${ts} ms to draw 1080p`);
    }
  }
  console.log(`# timing, decimate auto: ${out.join('; ')}`);
});

test('print sheet is in real inches and names the tag',()=>{
  const svg=tags.printSheet(32,6);
  assert.match(svg,/^<svg [^>]*width="8in" height="8\.6in"/);
  assert.match(svg,/Tag 32 · 6 in<\/text>/);
  // black area: 28 border cells plus the zero bits, each (6/8)² square inches
  const cells=tags.cells(32);let black=0;for(const v of cells)black+=v?0:1;
  const rects=[...svg.matchAll(/<rect x="[\d.]+" y="[\d.]+" width="([\d.]+)" height="([\d.]+)"\/>/g)].reduce((s,m)=>s+(+m[1])*(+m[2]),0);
  assert.ok(Math.abs(rects-black*(6/8)**2)<1e-6);
  assert.throws(()=>tags.printSheet(32,0));
});
