/* The Simulation theme (Settings → Appearance): what stands around the 3D field in Simulate and its run videos. All of it is
   drawn here in code, outside the walls and alliance areas, and never touches the physics. Inches, z up, the field's corner at 0. */
window.DeckSimScenes=(()=>{
  'use strict';
  const KEY='torque-sim-scene',C=72,TAU=Math.PI*2,SKY=1400;
  const rect=(x,y,w,h,fill)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`,tri=(x,y,w,h,fill)=>`<path d="M${x-w/2} ${y}h${w}L${x} ${y-h}z" fill="${fill}"/>`,dot=(x,y,r,fill)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
  const LIST=[
    {id:'plain',name:'Plain',art:''},
    {id:'christmas',name:'Christmas',art:rect(0,0,160,90,'#22345c')+rect(0,52,160,38,'#c3d3e6')+tri(38,60,40,26,'#1f6b46')+tri(38,46,32,24,'#268052')+tri(38,32,22,20,'#2f9661')+dot(38,12,3,'#ffd75e')+dot(30,55,2,'#ff5d5d')+dot(44,42,2,'#ffd75e')+dot(125,48,8,'#fff')+dot(125,35,5.5,'#fff')},
    {id:'beach',name:'Beach',art:rect(0,0,160,90,'#8fd6f5')+rect(0,36,160,24,'#1f9dbb')+rect(0,54,160,36,'#ecd49b')+dot(126,17,9,'#ffe27a')+'<path d="M34 62Q40 40 36 22" stroke="#8a5f38" stroke-width="4" fill="none"/><path d="M36 22Q20 14 12 26M36 22Q50 12 62 24M36 22Q30 8 18 10M36 22Q46 6 56 10" stroke="#2f9a55" stroke-width="4" fill="none"/>'},
    {id:'forest',name:'Forest',art:rect(0,0,160,90,'#cfe6d2')+rect(0,54,160,36,'#5c8a46')+[14,42,122,148].map((x,i)=>tri(x,62,30,44+i%2*8,i%2?'#2c6a41':'#3b7f4e')).join('')+tri(84,62,22,16,'#e0803c')},
    {id:'cabin',name:'Log cabin',art:rect(0,0,160,90,'#8a5a34')+[0,1,2,3].map(i=>rect(0,14*i+12,160,2,'#5f3b20')).join('')+rect(0,60,160,30,'#6b4326')+rect(58,14,44,48,'#8c8a86')+rect(68,34,24,28,'#241a16')+tri(80,62,16,20,'#ff9a3c')+rect(14,18,26,24,'#26406b')},
    {id:'space',name:'Space',art:rect(0,0,160,90,'#0a0d1f')+[[20,14],[50,30],[74,10],[96,26],[140,40],[12,46],[60,50]].map(p=>dot(...p,1.2,'#fff')).join('')+dot(122,24,15,'#3f7fd8')+rect(0,64,160,26,'#4b5568')+rect(0,63,160,2,'#59e0ff')}];
  let chosen='plain';try{chosen=localStorage.getItem(KEY)||'plain';}catch{}
  const get=()=>LIST.some(s=>s.id===chosen)?chosen:'plain';
  function set(id){chosen=id;try{localStorage.setItem(KEY,id);}catch{}window.dispatchEvent(new Event(KEY));}

  function build(id,THREE,L){
    if(id==='plain')return null;
    const group=new THREE.Group(),sectors=Array.from({length:8},()=>new THREE.Group()),lists=new Map(),movers=[],m4=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler();group.add(...sectors);
    let seed=7;const rnd=(a=0,b=1)=>{seed=(seed*16807)%2147483647;return a+(b-a)*seed/2147483647;},pick=list=>list[Math.floor(rnd(0,list.length))];
    const sectorOf=(x,y)=>(Math.round(Math.atan2(y-C,x-C)/TAU*8)+8)%8;
    // Everything still is baked into one mesh a side and kind, so a scene costs a few draw calls.
    function put(geometry,colour,x,y,z,o={}){let g=geometry.index?geometry.toNonIndexed():geometry.clone();geometry.dispose();for(const k of Object.keys(g.attributes))if(k!=='position')g.deleteAttribute(k);
      const s=o.s||[1,1,1];m4.compose(new THREE.Vector3(x,y,z),q.setFromEuler(e.set(o.rx||0,o.ry||0,o.rz||0)),new THREE.Vector3(...s));g.applyMatrix4(m4);g.computeVertexNormals();
      const c=new THREE.Color(colour),n=g.attributes.position.count,a=new Float32Array(n*3);for(let i=0;i<n;i++)a.set([c.r,c.g,c.b],i*3);g.setAttribute('color',new THREE.BufferAttribute(a,3));
      const key=(o.sector??sectorOf(x,y))+(o.glow?'g':'m');if(!lists.has(key))lists.set(key,[]);lists.get(key).push(g);}
    const up=g=>g.rotateX(Math.PI/2),box=(w,d,h,c,x,y,z=0,o)=>put(new THREE.BoxGeometry(w,d,h).translate(0,0,h/2),c,x,y,z,o),
      cone=(r,h,c,x,y,z=0,o)=>put(up(new THREE.ConeGeometry(r,h,o?.n||8)).translate(0,0,h/2),c,x,y,z,o),
      rod=(r0,r1,h,c,x,y,z=0,o)=>put(up(new THREE.CylinderGeometry(r1,r0,h,o?.n||8)).translate(0,0,h/2),c,x,y,z,o),
      ball=(r,c,x,y,z,o)=>put(new THREE.IcosahedronGeometry(r,o?.d??1),c,x,y,z,o);
    const solo=(geometry,colour,o={})=>{const m=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:colour,...o}));(o.in||group).add(m);return m;};
    // The sky is a dome and the ground a disc that fades into it. The ground faces up only, so from below the field still shows.
    function world(high,low,near){
      const dome=new THREE.SphereGeometry(SKY,24,16),p=dome.attributes.position,a=new Float32Array(p.count*3),h=new THREE.Color(high),l=new THREE.Color(low),c=new THREE.Color();
      for(let i=0;i<p.count;i++){c.copy(l).lerp(h,Math.min(1,Math.max(0,p.getZ(i)/SKY)*1.6));a.set([c.r,c.g,c.b],i*3);}dome.setAttribute('color',new THREE.BufferAttribute(a,3));
      const sky=new THREE.Mesh(dome,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.BackSide,depthWrite:false,toneMapped:false}));sky.position.set(C,C,0);sky.renderOrder=-9;group.add(sky);
      if(!near)return;const disc=new THREE.RingGeometry(0,SKY-20,48,8),d=disc.attributes.position,b=new Float32Array(d.count*3),n=new THREE.Color(near);
      for(let i=0;i<d.count;i++){c.copy(n).lerp(l,Math.max(0,Math.hypot(d.getX(i),d.getY(i))/SKY-.35)*1.5);b.set([c.r,c.g,c.b],i*3);}disc.setAttribute('color',new THREE.BufferAttribute(b,3));
      const ground=new THREE.Mesh(disc,new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:false}));ground.position.set(C,C,-2);ground.renderOrder=-8;group.add(ground);}
    // Spots round the field, clear of the walls, the alliance areas and whatever else is named.
    function spots(count,r0,r1,gap,keep=()=>true){const out=[];for(let i=0;i<count*12&&out.length<count;i++){const a=rnd(0,TAU),r=rnd(r0,r1),x=C+Math.cos(a)*r,y=C+Math.sin(a)*r;
      if(x>-75&&x<219&&y>-25&&y<172||!keep(x,y)||out.some(s=>Math.hypot(s[0]-x,s[1]-y)<gap))continue;out.push([x,y]);}return out;}
    // Specks that fall or drift, outside the field and kept by side, so those near the camera step aside with the rest.
    function specks(count,colour,size,move,o={}){const at=[];while(at.length<count*3){const x=rnd(-330,474),y=rnd(-330,474);if(x>-15&&x<159&&y>-15&&y<159)continue;at.push(x,y,rnd(0,o.top||220));}
      const material=new THREE.PointsMaterial({color:colour,size,transparent:true,opacity:.9,depthWrite:false,toneMapped:false});
      sectors.forEach((side,k)=>{const own=[];for(let i=0;i<at.length;i+=3)if(sectorOf(at[i],at[i+1])===k)own.push(at[i],at[i+1],at[i+2]);
        const g=new THREE.BufferGeometry(),home=Float32Array.from(own),p=new THREE.BufferAttribute(Float32Array.from(own),3);g.setAttribute('position',p);
        const m=new THREE.Points(g,material);m.frustumCulled=false;side.add(m);movers.push(t=>{for(let i=0;i<own.length/3;i++)move(p.array,i*3,home,t,i);p.needsUpdate=true;});});}
    const pine=(x,y,h,green,snow)=>{const r=h*.3;rod(h*.045,h*.035,h*.2,'#6a4a2f',x,y);for(let i=0;i<4;i++){const k=1-i*.21,z=h*(.13+i*.2);cone(r*k,h*.34,green,x,y,z,{n:9,rz:i});if(snow)cone(r*k*.62,h*.17,'#eef5fb',x,y,z+h*.175,{n:9,rz:i});}};
    const fire=(x,y,z,s)=>{const parts=[['#ff7a1f',7,20],['#ffb13d',5,15],['#fff0a0',2.6,9]].map(([c,r,h])=>{const f=solo(up(new THREE.ConeGeometry(r*s,h*s,7)).translate(0,0,h*s/2),c,{toneMapped:false,in:sectors[sectorOf(x,y)]});f.position.set(x,y,z);return f;});
      movers.push(t=>parts.forEach((f,i)=>{f.scale.set(1+.1*Math.sin(t*9+i),1+.1*Math.cos(t*8+i),1+.22*Math.sin(t*11+i*2));f.rotation.z=t*(1+i);}));};

    const scenes={
      christmas(){
        world('#16264d','#6f87b4','#a9bfda');
        // The big tree, with lights that take turns.
        const tx=10,ty=232;rod(7,6,20,'#6a4a2f',tx,ty);for(let i=0;i<6;i++)cone(46-i*7,40,i%2?'#1f7048':'#238052',tx,ty,14+i*19,{n:14,rz:i});
        const star=solo(new THREE.OctahedronGeometry(7),'#ffd75e',{toneMapped:false,in:sectors[sectorOf(tx,ty)]});star.position.set(tx,ty,152);movers.push(t=>{star.rotation.z=t;});
        ['#ff4d4d','#ffd75e','#5ec8ff','#ffffff'].forEach((c,k)=>{const at=[];for(let i=k;i<72;i+=4){const f=i/72,a=i*2.4,r=44*(1-f)+3,b=new THREE.IcosahedronGeometry(2,0);b.translate(tx+Math.cos(a)*r,ty+Math.sin(a)*r,19+f*112);at.push(b);}
          const m=solo(L.mergeGeometries(at),c,{toneMapped:false,in:sectors[sectorOf(tx,ty)]}),base=new THREE.Color(c);movers.push(t=>m.material.color.copy(base).multiplyScalar(.55+.45*Math.sin(t*2.2+k*1.57)));});
        for(const [x,y,w,h,c,r] of [[-42,214,20,14,'#c8323a','#f6e7b0'],[-24,192,14,18,'#2d6fc4','#ffffff'],[2,186,22,12,'#2f9a5c','#c8323a'],[36,190,16,16,'#f0b93a','#c8323a'],[56,208,20,20,'#8a4fc0','#ffffff'],[-60,236,16,22,'#f0f4f8','#c8323a']]){box(w,w,h,c,x,y,0,{rz:.3});box(w+.6,w*.18,h+.4,r,x,y,0,{rz:.3});box(w*.18,w+.6,h+.4,r,x,y,0,{rz:.3});}
        // A snowman, a cottage with its lamps on, candy canes and a wood behind.
        const sx=168,sy=206;ball(17,'#f7fbff',sx,sy,14,{d:2});ball(12.5,'#f7fbff',sx,sy,37,{d:2});ball(9,'#f7fbff',sx,sy,55,{d:2});cone(1.6,9,'#ff8a2b',sx,sy-8,55,{rx:Math.PI/2});for(const d of [-3,3])ball(1.2,'#1a1d22',sx+d,sy-8.2,58);for(const z of [32,38,44])ball(1.4,'#1a1d22',sx,sy-12.4,z);
        rod(10,10,2,'#1f2329',sx,sy,62,{n:14});rod(6.5,6.5,11,'#1f2329',sx,sy,63,{n:14});rod(10.5,10,4,'#c8323a',sx,sy,46,{n:14});
        const hx=262,hy=262;box(100,74,56,'#7a4a2c',hx,hy);put(new THREE.CylinderGeometry(52,52,112,3,1).rotateZ(Math.PI/2).rotateX(Math.PI/2),'#eef5fb',hx,hy,76,{s:[1,1,.8],rx:0});box(15,15,46,'#8c5a4a',hx+28,hy+8,72);for(const x of [-30,30])box(19,1,19,'#ffd98a',hx+x,hy-37.6,22,{glow:true});box(20,1.4,36,'#4c2c1a',hx,hy-37.6);
        for(let i=0;i<7;i++){const x=-58+i*44,y=178;if(i===5)continue;for(let k=0;k<6;k++)rod(1.8,1.8,5,k%2?'#ffffff':'#d8323a',x,y,k*5);for(let k=0;k<5;k++){const a=k/4*Math.PI;ball(2,k%2?'#d8323a':'#ffffff',x+5-5*Math.cos(a),y,30+5*Math.sin(a));}}
        for(const [x,y] of spots(58,205,640,38,(x,y)=>Math.hypot(x-tx,y-ty)>75&&Math.hypot(x-hx,y-hy)>95&&Math.hypot(x-sx,y-sy)>50))pine(x,y,rnd(70,130),pick(['#25603f','#2c6d49','#1f5538']),true);
        specks(520,'#ffffff',2.6,(p,i,h,t,n)=>{const z=h[i+2]-t*(9+n%7);p[i+2]=((z%220)+220)%220;p[i]=h[i]+Math.sin(t*.7+n)*4;});
      },
      beach(){
        world('#3fa9e6','#d5eef8','#e8cf98');
        const sea=solo(new THREE.PlaneGeometry(2600,1150),'#1d9cb8',{toneMapped:false}),foam=solo(new THREE.PlaneGeometry(2600,9),'#f4fdff',{toneMapped:false,transparent:true,opacity:.85}),shallow=solo(new THREE.PlaneGeometry(2600,46),'#5cc7cf',{toneMapped:false});
        movers.push(t=>{const y=262+7*Math.sin(t*.7);sea.position.set(C,y+575+46,-1.5);shallow.position.set(C,y+23,-1.45);foam.position.set(C,y,-1.4);foam.material.opacity=.65+.25*Math.sin(t*.7+1);});
        const sun=solo(new THREE.SphereGeometry(70,20,14),'#fff0a8',{toneMapped:false});sun.position.set(520,1120,430);
        const palm=(x,y,h,lean)=>{let px=x,pz=0;for(let i=0;i<8;i++){const k=i/8;rod(5-k*2,4.4-k*2,h/8+1.5,i%2?'#9a6f45':'#8a6038',px,y,pz,{ry:lean*k});px+=Math.sin(lean*k)*h/8;pz+=Math.cos(lean*k)*h/8;}
          for(let i=0;i<9;i++){const a=i/9*TAU+x,c=pick(['#2f9a55','#38a862','#268648']);for(let k=0;k<4;k++){const R=[0,14,28,40,48],Z=[2,8,6,-3,-16],dr=R[k+1]-R[k],dz=Z[k+1]-Z[k],r=(R[k]+R[k+1])/2;put(new THREE.BoxGeometry(Math.hypot(dr,dz)+1.5,[7,11,9,5][k],1).rotateY(-Math.atan2(dz,dr)),c,px+Math.cos(a)*r,y+Math.sin(a)*r,pz+(Z[k]+Z[k+1])/2,{rz:a,sector:sectorOf(x,y)});}}for(let i=0;i<3;i++)ball(3,'#6b4527',px+Math.cos(i*2.1)*4.5,y+Math.sin(i*2.1)*4.5,pz-2);};
        for(const [x,y,h,l] of [[-34,206,112,.45],[-78,186,88,-.4],[176,214,120,-.35],[236,190,92,.5],[-140,120,104,.4],[-160,30,90,-.4],[292,96,108,-.45],[300,10,92,.4],[-90,-90,100,.4],[240,-100,104,-.4]])palm(x,y,h,l);
        const shade=(x,y,a,b)=>{rod(1,1,58,'#f3f3ee',x,y);for(let i=0;i<10;i++)put(new THREE.ConeGeometry(34,15,2,1,false,i/10*TAU,TAU/10).rotateX(Math.PI/2).translate(0,0,7),i%2?a:b,x,y,50);box(26,58,1.2,b,x+26,y,-1);for(let i=0;i<4;i++)box(26.2,5,1.4,a,x+26,y-22+i*14,-1);};
        shade(34,204,'#e8484f','#fff6e6');shade(108,212,'#2f7fd0','#fff6e6');shade(-120,74,'#f2a72e','#fff6e6');
        // Up the beach: dunes with grass, a lifeguard's tower and a volleyball net.
        for(const [x,y,w] of [[-120,-330,190],[90,-390,250],[290,-320,180],[-330,-180,170],[470,-190,170]]){put(new THREE.SphereGeometry(1,16,8),'#e2c587',x,y,-6,{s:[w*.75,w*.42,w*.24]});for(let i=0;i<14;i++)cone(1.6,rnd(12,22),pick(['#7fa35a','#94b368']),x+rnd(-w*.4,w*.4),y+rnd(-14,14),w*.2,{n:4});}
        for(const [a,b] of [[-15,-15],[15,-15],[-15,15],[15,15]])rod(2,2,46,'#f3f3ee',176+a,-150+b);box(42,42,3,'#f3f3ee',176,-150,46);box(32,30,28,'#e8484f',176,-154,49);box(18,1.4,14,'#bfe6f5',176,-138.4,56);cone(29,14,'#fff6e6',176,-154,77,{n:4,rz:Math.PI/4});
        for(const x of [-34,86])rod(1.6,1.6,62,'#8a6038',x,-140);for(let i=0;i<5;i++)box(120,.6,1,'#ffffff',26,-140,36+i*5.6);ball(5.5,'#ffd34d',52,-112,3.5,{d:2});palm(240,-190,110,-.35);palm(-96,-200,104,.35);
        ball(8,'#ff5d5d',76,190,7,{d:2});box(3,16.4,16.4,'#ffffff',76,190,-1.2);
        const cx=148,cy=190;for(const [x,y] of [[-14,-10],[14,-10],[-14,10],[14,10]]){rod(6,5,17,'#d9b877',cx+x,cy+y);cone(6.4,8,'#cda963',cx+x,cy+y,17);}box(28,20,11,'#dfc083',cx,cy);rod(7,6,24,'#d9b877',cx,cy);cone(7.4,10,'#cda963',cx,cy,24);
        for(const [x,c] of [[206,'#ff7f50'],[220,'#33b8a5']])put(new THREE.SphereGeometry(1,12,8),c,x,196,30,{s:[7,2,34],ry:.12});
        const boat=new THREE.Group(),sail=new THREE.Shape([new THREE.Vector2(0,0),new THREE.Vector2(44,0),new THREE.Vector2(0,96)]);boat.add(new THREE.Mesh(new THREE.BoxGeometry(80,24,14),new THREE.MeshLambertMaterial({color:'#8a4b2c'})),new THREE.Mesh(new THREE.ShapeGeometry(sail).rotateX(Math.PI/2).translate(3,0,12),new THREE.MeshBasicMaterial({color:'#fffaf0',side:THREE.DoubleSide})),new THREE.Mesh(new THREE.ShapeGeometry(sail).rotateX(Math.PI/2).scale(-.6,1,.8).translate(-3,0,12),new THREE.MeshBasicMaterial({color:'#ff7f6b',side:THREE.DoubleSide})));
        group.add(boat);movers.push(t=>{boat.position.set(C+190*Math.sin(t*.06+.6),430,3+2*Math.sin(t*1.3));boat.rotation.y=.05*Math.sin(t*1.1);});
      },
      forest(){
        world('#7fb8d8','#d7e8d6','#5f8d48');
        const camp=[196,214],near=(x,y)=>Math.hypot(x-camp[0],y-camp[1])>62&&Math.hypot(x-84,y-206)>30;
        for(const [x,y] of spots(120,178,620,28,near)){if(rnd()<.62)pine(x,y,rnd(80,160),pick(['#2f6b43','#3a7c4d','#275c39','#4a8a50']));else{const h=rnd(60,100),g=pick(['#5f9e4a','#7cb04e','#4c8d45','#c98a35']);rod(5,3.6,h*.62,'#6e4d33',x,y);for(let i=0;i<4;i++)ball(rnd(15,23),g,x+rnd(-11,11),y+rnd(-11,11),h*.62+rnd(2,24));}}
        for(const [x,y] of spots(46,170,420,12,near)){const s=rnd(4,12);ball(s,pick(['#8b9088','#777d77','#9aa098']),x,y,s*.3,{d:0,rz:rnd(0,6),s:[1.3,1,.8]});}
        for(const [x,y] of spots(150,168,430,5))cone(rnd(1.6,3),rnd(5,10),pick(['#6ea551','#83b85c','#4f8440']),x,y,-1.6,{n:4});
        for(const [x,y] of spots(46,168,330,8)){const h=rnd(3,6);rod(1,.8,h,'#f3ead8',x,y,-1.4);put(new THREE.SphereGeometry(1,8,4,0,TAU,0,Math.PI/2).rotateX(Math.PI/2),pick(['#d8433b','#d8433b','#c98a4a']),x,y,h-1.6,{s:[3.2,3.2,2.6]});}
        // A tent, a camp fire and logs to sit on.
        const [x,y]=camp;put(new THREE.CylinderGeometry(34,34,62,3,1).rotateX(0),'#e07a34',x+34,y+30,15,{rz:.5,s:[1,1,1]});for(let i=0;i<9;i++){const a=i/9*TAU;ball(3.4,'#80857f',x-10+Math.cos(a)*11,y-14+Math.sin(a)*11,0,{d:0});}
        for(const a of [0,1,2])put(new THREE.CylinderGeometry(1.7,1.7,17,6),'#6b472c',x-10,y-14,2,{rz:a*1.05});fire(x-10,y-14,2,.9);
        for(const [dx,dy,a] of [[-40,-10,.1],[16,-30,1.2]])put(new THREE.CylinderGeometry(4.6,4.6,34,9),'#7a5536',x+dx,y+dy,3,{rz:a});
        put(new THREE.CylinderGeometry(8,8,52,10),'#75502f',84,206,5,{rz:1.35});ball(8,'#5f9450',98,203,9,{s:[1.6,.8,.5]});
        specks(110,'#fff3a0',3,(p,i,h,t,n)=>{p[i]=h[i]+9*Math.sin(t*.5+n);p[i+1]=h[i+1]+9*Math.cos(t*.4+n*2);p[i+2]=8+h[i+2]*.22+5*Math.sin(t*.9+n);});
      },
      cabin(){
        world('#0e1420','#1a2333');
        const X0=-190,X1=334,Y0=-190,Y1=292,H=150,E=0,N=2,W=4,S=6;
        for(let i=0,x=X0;x<X1;i++,x+=22)put(new THREE.PlaneGeometry(21.5,Y1-Y0),['#8a5c37','#7d5230','#946540','#84572f'][i*3%4],x+11,(Y0+Y1)/2,-2,{sector:'f'});
        put(new THREE.PlaneGeometry(X1-X0,Y1-Y0),'#3f2816',(X0+X1)/2,(Y0+Y1)/2,-2.3,{sector:'f'});
        // Log walls. The side nearest the camera is taken away (look), so the field is never hidden.
        const log=(x,y,len,z,turn,sector)=>put(new THREE.CylinderGeometry(7.6,7.6,len,8),['#a56d3f','#996338','#ad7546'][Math.round(z/14)%3],x,y,z,{rz:turn?0:Math.PI/2,sector});
        for(let z=5;z<H;z+=14){log(C,Y1+7,X1-X0+24,z,false,N);log(C,Y0-7,X1-X0+24,z,false,S);log(X0-7,(Y0+Y1)/2,Y1-Y0+24,z,true,W);log(X1+7,(Y0+Y1)/2,Y1-Y0+24,z,true,E);}
        // The fireplace.
        const F={sector:N};box(104,30,H,'#6f6a64',C,Y1-14,-2,F);for(let i=0;i<80;i++){const z=rnd(2,H-8),side=rnd(-50,50);if(z<50&&Math.abs(side)<30)continue;ball(rnd(5,8),pick(['#8f8a83','#7f7a74','#a09a92','#6d6862']),C+side,Y1-29,z,{d:1,s:[1.25,.35,.8],sector:N});}
        box(54,3,44,'#17110e',C,Y1-30,0,F);box(118,40,7,'#5a3a20',C,Y1-18,58,F);box(112,48,4,'#59544f',C,Y1-24,-2,F);for(const dx of [-9,0,9])put(new THREE.CylinderGeometry(3.4,3.4,34,8),'#5b3a22',C+dx*.4,Y1-34,4+Math.abs(dx)*.4,{rz:1.4+dx*.03,sector:N});fire(C,Y1-35,5,1.5);fire(C-11,Y1-34,4,1);fire(C+11,Y1-34,4,1);
        for(const [dx,c] of [[-44,'#c8323a'],[-30,'#e8d9b0'],[34,'#2f7a52']])rod(4,3,13,c,C+dx,Y1-22,65,F);box(36,2,26,'#c79a4c',C,Y1-32,76,F);box(31,2.4,21,'#3b6f8f',C,Y1-32.4,78.5,F);
        // Windows onto a snowy night, on three walls.
        const pane=(x,y,turn,sector)=>{const o={rz:turn,sector},a=turn?2:0,b=turn?0:-2,s=turn?Math.sign(C-x):0;box(58,5,60,'#5a3a20',x,y,48,o);box(50,1,52,'#27406e',x+s*2.8,y+(turn?0:-2.8),52,{...o,glow:true});box(50,1.2,10,'#c9d8ea',x+s*2.9,y+(turn?0:-2.9),52,{...o,glow:true});box(2.4,1.4,52,'#5a3a20',x+s*3.2,y+(turn?0:-3.2),52,o);box(50,1.4,2.4,'#5a3a20',x+s*3.2,y+(turn?0:-3.2),77,o);};
        for(const x of [-70,-140,214,284])pane(x,Y1-2,0,N);for(const x of [-110,-30,180,260]){const y=Y0+2;box(58,5,60,'#5a3a20',x,y,48,{sector:S});box(50,1,52,'#27406e',x,y+2.8,52,{glow:true,sector:S});box(50,1.2,10,'#c9d8ea',x,y+2.9,52,{glow:true,sector:S});box(2.4,1.4,52,'#5a3a20',x,y+3.2,52,{sector:S});box(50,1.4,2.4,'#5a3a20',x,y+3.2,77,{sector:S});}
        // By the door: coats, skis and a table laid for a game of checkers.
        box(56,6,100,'#4c2e19',C,Y0+2,-2,{sector:S});box(46,3,90,'#7a4a28',C,Y0+5,0,{sector:S});ball(2,'#e0b84f',C+17,Y0+8,44,{sector:S});box(66,34,.6,'#7c2f2f',C,Y0+30,-2,{sector:S});
        box(38,2,4,'#5a3820',C+58,Y0+3,70,{sector:S});for(const [d,c] of [[-12,'#c8323a'],[0,'#2f6f9a'],[12,'#d8a83f']])box(10,5,32,c,C+58+d,Y0+6,38,{sector:S});for(const d of [-46,-39])box(3.6,1.6,84,'#e8484f',C+d,Y0+6,-2,{sector:S,rx:-.05});
        box(54,54,3,'#7a4a28',-60,-110,25);rod(4,4,27,'#5a3820',-60,-110,-2);for(let i=0;i<64;i++)box(4,4,.4,(i+(i>>3))%2?'#2c1b12':'#e8d9b0',-74+(i%8)*4,-124+(i>>3)*4,28);for(const [x,y] of [[-104,-110],[-16,-110]]){box(24,24,3,'#8a5630',x,y,14);for(const [a,b] of [[-9,-9],[9,-9],[-9,9],[9,9]])box(2.6,2.6,16,'#5a3820',x+a,y+b,-2);box(3,24,30,'#8a5630',x+(x<-60?-11:11),y,16);}
        for(const y of [-60,60,180]){pane(X0+2,y,Math.PI/2,W);pane(X1-2,y,Math.PI/2,E);}
        // Sofa, armchair, rug, coffee table, lamp, bookshelf and a wood pile.
        const seat=(x,y,w,c,d,turn)=>{const g=(bw,bd,bh,cc,dx,dy,z)=>box(bw,bd,bh,cc,x+dx*Math.cos(turn)-dy*Math.sin(turn),y+dx*Math.sin(turn)+dy*Math.cos(turn),z,{rz:turn});g(w,36,17,c,0,0,0);g(w,10,34,d,0,14,0);for(const s of [-1,1])g(9,36,24,d,s*(w/2-4),0,0);const n=Math.max(1,Math.round(w/30));for(let i=0;i<n;i++)g((w-20)/n-1.5,24,5,d,(i-(n-1)/2)*(w-20)/n,-4,17);};
        rod(30,30,.4,'#2f5f4a',214,-104,-2,{n:24});seat(214,-104,48,'#c98a3a','#b0762d',Math.PI-.4);seat(-52,216,94,'#a5443a','#8f372f',.5);seat(196,216,46,'#3f7a5c','#33674c',-.55);seat(-138,60,88,'#4a6f94','#3d5e80',Math.PI/2);
        for(const [r,c] of [[46,'#7c2f2f'],[39,'#d9b98a'],[33,'#7c2f2f'],[19,'#d9b98a']])rod(r,r,.3,c,C,214,-2+(46-r)*.012,{n:28,sector:N});
        box(44,22,3,'#6b4426',C,206,14);for(const [a,b] of [[-18,-8],[18,-8],[-18,8],[18,8]])box(3,3,14,'#5a3820',C+a,206+b);rod(3,3,6,'#f2efe6',C-8,204,17);rod(3,3,6,'#c8323a',C+9,208,17);
        for(const [x,y] of [[-128,236],[262,236]]){rod(8,8,2,'#3a2a1c',x,y);rod(1.2,1.2,58,'#3a2a1c',x,y);rod(15,9,18,'#ffdf9c',x,y,56,{n:14,glow:true});}
        box(20,96,92,'#6b4426',X1-14,120,-2,{sector:E});for(let s=0;s<4;s++)for(let i=0;i<17;i++)box(12,4,rnd(13,18),pick(['#b8433c','#3f7a9c','#d8a83f','#4a8a5c','#e6dcc4','#7a5590']),X1-24,78+i*5.2,4+s*22,{sector:E});
        for(let r=0;r<4;r++)for(let i=0;i<6-r;i++)put(new THREE.CylinderGeometry(4.6,4.6,26,8),pick(['#8d6239','#7f5631']),C+72+i*9.4+r*4.7,Y1-18,3+r*8,{sector:N});
      },
      space(){
        world('#03040d','#141a3a');
        const at=[],a=[];for(let i=0;i<1500;i++){const u=rnd(-1,1),f=rnd(0,TAU),r=Math.sqrt(1-u*u),R=SKY-30,b=rnd(.35,1);at.push(C+r*Math.cos(f)*R,C+r*Math.sin(f)*R,u*R);a.push(b,b,Math.min(1,b*1.15));}
        const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(at,3));g.setAttribute('color',new THREE.Float32BufferAttribute(a,3));const stars=new THREE.Points(g,new THREE.PointsMaterial({size:2.4,sizeAttenuation:false,vertexColors:true,toneMapped:false,depthWrite:false}));stars.renderOrder=-8;stars.frustumCulled=false;group.add(stars);
        // The deck the field stands on, with lamps round its edge.
        const F={sector:'f'};for(let i=0;i<6;i++)for(let r=0;r<4;r++)put(new THREE.RingGeometry(r*78,r*78+76.5,3,1,i/6*TAU+.006,TAU/6-.012),(i+r)%2?'#4d586c':'#465063',C,C,-2,F);put(new THREE.CircleGeometry(313,48),'#1c2334',C,C,-2.6,F);put(new THREE.CylinderGeometry(314,250,26,48,1,true).rotateX(Math.PI/2),'#333c4e',C,C,-15,F);
        const rim=solo(new THREE.TorusGeometry(313,2.4,6,72),'#59e0ff',{toneMapped:false});rim.position.set(C,C,-1);const base=new THREE.Color('#59e0ff');movers.push(t=>rim.material.color.copy(base).multiplyScalar(.75+.25*Math.sin(t*1.6)));
        // Landing lights that run round the deck.
        for(let k=0;k<3;k++){const own=[];for(let i=k;i<36;i+=3)own.push(new THREE.CircleGeometry(3.2,12).translate(C+168*Math.cos(i/36*TAU),C+168*Math.sin(i/36*TAU),-1.8));const m=solo(L.mergeGeometries(own),'#59e0ff',{toneMapped:false});movers.push(t=>m.material.color.copy(base).multiplyScalar(.3+.7*Math.max(0,Math.sin(t*2.4-k*TAU/3))));}
        for(let i=0;i<24;i++){const f=i/24*TAU,x=C+300*Math.cos(f),y=C+300*Math.sin(f);rod(2,1.4,16,'#8a95a8',x,y);ball(3,i%2?'#59e0ff':'#ff8bd0',x,y,18,{glow:true});}
        // A planet with land and cloud, a moon and a ringed giant.
        const planet=(r,c,x,y,z,paint)=>{const s=new THREE.IcosahedronGeometry(r,24),p=s.attributes.position,k=new Float32Array(p.count*3),v=new THREE.Vector3(),col=new THREE.Color();for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i).normalize();col.set(paint?paint(v):c);k.set([col.r,col.g,col.b],i*3);}s.setAttribute('color',new THREE.BufferAttribute(k,3));const m=new THREE.Mesh(s,new THREE.MeshLambertMaterial({vertexColors:true}));m.position.set(x,y,z);group.add(m);return m;};
        const earth=planet(210,'',-190,880,-150,v=>{const n=Math.sin(v.x*5+1)*Math.sin(v.y*4+2)+Math.sin(v.z*6+v.x*3)*.6;return Math.abs(v.z)>.9?'#f2f8ff':Math.sin(v.x*7+v.z*16+Math.sin(v.y*9)*1.6)>.86?'#e8f2fb':n>.45?(n>.9?'#8d9a55':'#4b9a55'):'#2566c4';});
        const giant=planet(120,'',620,820,60,v=>['#d9a066','#e8bd86','#c98a55','#f0d2a4'][Math.floor((v.z+1)*7)%4]);const ring=new THREE.Mesh(new THREE.RingGeometry(155,235,64),new THREE.MeshBasicMaterial({color:'#e6cfa8',transparent:true,opacity:.6,side:THREE.DoubleSide,depthWrite:false}));ring.rotation.x=.5;ring.position.copy(giant.position);group.add(ring);
        planet(46,'#a9adb5',330,700,250);movers.push(t=>{earth.rotation.z=t*.02;giant.rotation.z=t*.03;});
        // A rocket ready to go, a rover and crates.
        const x=6,y=228;rod(15,15,70,'#eef1f5',x,y,16,{n:18});cone(15,30,'#d8433b',x,y,86,{n:18});rod(15.3,15.3,6,'#d8433b',x,y,30,{n:18});ball(5.4,'#59c8ff',x,y-13,64,{glow:true,d:2});rod(12,8,14,'#3c4454',x,y,2,{n:14});for(let i=0;i<4;i++){const f=i/4*TAU+.78;box(20,2.4,30,'#d8433b',x+19*Math.cos(f),y+19*Math.sin(f),4,{rz:f});}
        const rx=176,ry=212;box(44,26,9,'#dfe4ea',rx,ry,9,{rz:.4});box(34,40,1.6,'#2a4f9c',rx,ry,30,{rz:.4});rod(1.4,1.4,14,'#8a95a8',rx,ry,17);for(const [a1,b1] of [[-16,-15],[0,-15],[16,-15],[-16,15],[0,15],[16,15]])put(new THREE.CylinderGeometry(6.5,6.5,6,12),'#2b303a',rx+a1*Math.cos(.4)-b1*Math.sin(.4),ry+a1*Math.sin(.4)+b1*Math.cos(.4),5,{rz:.4});
        // On the far side: a glass dome with a garden in it, a landed saucer and a flag.
        const gx=-14,gy=-140;rod(48,48,5,'#8a95a8',gx,gy,-2,{n:28});rod(44,44,1,'#4a7a48',gx,gy,3,{n:28});for(const [a,b,h] of [[-18,6,30],[12,14,36],[2,-16,26],[24,-10,22]]){rod(1.6,1.2,h*.6,'#6e4d33',gx+a,gy+b,3);ball(h*.27,pick(['#4b9a55','#5fae5c']),gx+a,gy+b,h*.72);}
        const glass=solo(new THREE.SphereGeometry(46,24,10,0,TAU,0,Math.PI/2).rotateX(Math.PI/2),'#9fdcff',{transparent:true,opacity:.22,depthWrite:false,in:sectors[sectorOf(gx,gy)]});glass.position.set(gx,gy,3);
        const ux=170,uy=-150;for(let i=0;i<3;i++){const f=i/3*TAU;rod(3.4,1.6,20,'#8a95a8',ux+24*Math.cos(f),uy+24*Math.sin(f),-2);}put(new THREE.SphereGeometry(1,28,14),'#c3ccd8',ux,uy,23,{s:[46,46,9]});put(new THREE.SphereGeometry(1,18,10),'#8ff0c0',ux,uy,29,{s:[18,18,15],glow:true});for(let i=0;i<12;i++){const f=i/12*TAU;ball(2.2,'#ffd75e',ux+42*Math.cos(f),uy+42*Math.sin(f),23,{glow:true});}
        rod(1,1,60,'#dfe4ea',82,-150);box(30,1,18,'#ff8bd0',97.5,-150,41);
        for(const [cx,cy,s,c] of [[84,214,20,'#e0a03a'],[104,222,16,'#7f8a9c'],[90,216,14,'#7f8a9c'],[-92,150,22,'#e0a03a'],[262,150,20,'#7f8a9c']])box(s,s,s,c,cx,cy,cx===90?20:-2,{rz:cx});
        for(const [dx,dy] of [[-150,20],[290,30]]){rod(8,5,26,'#8a95a8',dx,dy);put(new THREE.SphereGeometry(24,18,8,0,TAU,0,1.1).rotateX(Math.PI),'#dfe4ea',dx,dy,54,{ry:.5});}
      }};
    scenes[id]();
    for(const [key,list] of lists){const glow=key.endsWith('g'),where=key.slice(0,-1),Kind=glow?THREE.MeshBasicMaterial:THREE.MeshLambertMaterial,mesh=new THREE.Mesh(L.mergeGeometries(list),new Kind({vertexColors:true,side:where==='f'?THREE.FrontSide:THREE.DoubleSide,...(glow?{toneMapped:false}:{})}));list.forEach(g=>g.dispose());(sectors[where]||group).add(mesh);}
    // Layer 1, like everything outside the walls: Run & review 2D leaves it out.
    group.traverse(o=>o.layers.set(1));
    const tick=t=>{for(const m of movers)m(t);};tick(0);
    // What stands between the camera and the field steps aside, so a robot is never hidden behind a tree or a wall.
    function look(camera){const d=camera.position,x=d.x-C,y=d.y-C,flat=Math.hypot(x,y),far=Math.hypot(flat,d.z)||1;sectors.forEach((g,i)=>{const a=i/8*TAU;g.visible=!(flat>110&&(x*Math.cos(a)+y*Math.sin(a))/far>.35);});}
    return {group,tick,look};
  }

  // Settings → Appearance → Simulation theme.
  const grid=document.querySelector('#sim-scenes');
  function cards(){for(const b of grid.children){const on=b.dataset.scene===get();b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1;}}
  if(grid){grid.innerHTML=LIST.map(s=>`<button type="button" class="theme-card" role="radio" data-scene="${s.id}"><svg class="scene-art" viewBox="0 0 160 90" aria-hidden="true">${s.art}<path d="M44 84L58 60H102L116 84Z" fill="#3c3f42" stroke="#8d9490"/></svg><span>${s.name}</span></button>`).join('');cards();
    grid.onclick=e=>{const b=e.target.closest('[data-scene]');if(b)set(b.dataset.scene);};
    grid.onkeydown=e=>{const step={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[e.key];if(!step)return;e.preventDefault();const all=[...grid.children],b=all[(all.findIndex(x=>x.dataset.scene===get())+step+all.length)%all.length];set(b.dataset.scene);b.focus();};
    window.addEventListener(KEY,cards);}
  return {KEY,LIST,get,set,build};
})();
