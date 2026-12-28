/* The Simulation theme (Settings → Appearance): what stands around the 3D field in Simulate and its run videos. All of it is
   drawn here in code, outside the walls and alliance areas, and never touches the physics. Inches, z up, the field's corner at 0. */
window.DeckSimScenes=(()=>{
  'use strict';
  const KEY='torque-sim-scene',C=72,TAU=Math.PI*2,SKY=1400;
  const LIST=[
    {id:'plain',name:'Plain'},
    {id:'christmas',name:'Christmas'},
    {id:'beach',name:'Beach'},
    {id:'forest',name:'Forest'},
    {id:'cabin',name:'Log cabin'},
    {id:'space',name:'Space'},
    {id:'roosevelt',name:'Roosevelt Island'}
  ];
  let chosen='plain';try{chosen=localStorage.getItem(KEY)||'plain';}catch{}
  const get=()=>LIST.some(s=>s.id===chosen)?chosen:'plain';
  function set(id){chosen=id;try{localStorage.setItem(KEY,id);}catch{}window.dispatchEvent(new Event(KEY));}

  function build(id,THREE,L,{lite=false}={}){
    const textures=[];
    const group=new THREE.Group(),sectors=Array.from({length:8},()=>new THREE.Group()),lists=new Map(),movers=[],m4=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler();group.name='surroundings';group.add(...sectors);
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
      ball=(r,c,x,y,z,o)=>put(new THREE.IcosahedronGeometry(r,o?.d??(lite?0:1)),c,x,y,z,o);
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
    const pine=(x,y,h,green,snow)=>{shadeAt(x,y,h*.41);const r=h*.3;rod(h*.045,h*.035,h*.2+2,'#6a4a2f',x,y,-2);for(let i=0;i<4;i++){const k=1-i*.21,z=h*(.13+i*.2);cone(r*k,h*.34,green,x,y,z,{n:9,rz:i});if(snow)cone(r*k*.62,h*.17,'#eef5fb',x,y,z+h*.175,{n:9,rz:i});}};
    const fire=(x,y,z,s)=>{const parts=[['#ff7a1f',7,20],['#ffb13d',5,15],['#fff0a0',2.6,9]].map(([c,r,h])=>{const f=solo(up(new THREE.ConeGeometry(r*s,h*s,7)).translate(0,0,h*s/2),c,{toneMapped:false,in:sectors[sectorOf(x,y)]});f.position.set(x,y,z);return f;});
      movers.push(t=>parts.forEach((f,i)=>{f.scale.set(1+.1*Math.sin(t*9+i),1+.1*Math.cos(t*8+i),1+.22*Math.sin(t*11+i*2));f.rotation.z=t*(1+i);}));};

    // Draw a prop around its own ground point. Keep every part in one sector so orbiting
    // the camera never hides, for example, the chassis while leaving its wheels behind.
    function model(x,y,z=-2,angle=0,sector=sectorOf(x,y)){
      const add=(g,c,a=0,b=0,h=0,glow=false)=>put(g.translate(a,b,h),c,x,y,z,{rz:angle,sector,glow});
      const block=(w,d,h,c,a,b,k=0)=>add(new THREE.BoxGeometry(w,d,h),c,a,b,k+h/2);
      const post=(r,s,h,c,a,b,k=0,n=12)=>add(up(new THREE.CylinderGeometry(s,r,h,n)),c,a,b,k+h/2);
      const orb=(r,c,a,b,k)=>add(new THREE.IcosahedronGeometry(r,1),c,a,b,k);
      const line=(r,c,p,q,n=6)=>{
        const start=new THREE.Vector3(...p),v=new THREE.Vector3(...q).sub(start),mid=start.addScaledVector(v,.5);
        const g=new THREE.CylinderGeometry(r,r,v.length(),n);
        g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize()));
        add(g,c,mid.x,mid.y,mid.z);
      };
      const panel=(c,a,b,d,e)=>{
        const g=new THREE.BufferGeometry(),points=e?[a,b,d,a,d,e]:[a,b,d];
        g.setAttribute('position',new THREE.Float32BufferAttribute(points.flat(),3));add(g,c);
      };
      return {add,block,post,orb,line,panel};
    }

    // Batch radial contact shadows with each cutaway sector.
    function pools(sector,spots){
      const discs=spots.map(([x,y,z,w,h,colour,opacity,vertical])=>{
        const g=new THREE.CircleGeometry(1,16).scale(w,h,1),rgba=new Float32Array(g.attributes.position.count*4);
        if(vertical)g.rotateX(Math.PI/2);
        g.translate(x,y,z);const c=new THREE.Color(colour);
        for(let i=0;i<g.attributes.position.count;i++)rgba.set([c.r,c.g,c.b,i?0:opacity],4*i);
        g.setAttribute('color',new THREE.BufferAttribute(rgba,4));return g;
      });
      solo(L.mergeGeometries(discs),'#ffffff',{vertexColors:true,transparent:true,depthWrite:false,toneMapped:false,in:sectors[sector]});
      discs.forEach(g=>g.dispose());
    }
    const shadows=sectors.map(()=>[]);
    function shadeAt(x,y,w,h=w*.68){
      shadows[sectorOf(x,y)].push([x+4,y+2,-1.8,w,h,'#152034',.67]);
    }
    function hills(high,low){
      for(let i=0;i<35;i++){
        const a=i*TAU/35,r=rnd(800,1080);
        ball(rnd(118,225),i%2?high:low,C+r*Math.cos(a),C+r*Math.sin(a),-45,{sector:'fixed',s:[1.5,1.3,1],d:0,rz:a});
      }
    }
    // Soft points use one small radial texture. No extra lights or shadow passes.
    function motes(count,colour,size,opacity,move){
      const c=document.createElement('canvas');c.width=c.height=32;
      const ctx=c.getContext('2d'),gradient=ctx.createRadialGradient(16,16,0,16,16,16);
      gradient.addColorStop(0,'white');gradient.addColorStop(1,'transparent');ctx.fillStyle=gradient;ctx.fillRect(0,0,32,32);
      const map=new THREE.CanvasTexture(c);textures.push(map);
      const g=new THREE.BufferGeometry(),p=new THREE.BufferAttribute(new Float32Array((lite?Math.ceil(count/3):count)*3),3);
      g.setAttribute('position',p);
      const points=new THREE.Points(g,new THREE.PointsMaterial({map,color:colour,size,transparent:true,opacity,depthWrite:false,blending:THREE.AdditiveBlending}));
      points.frustumCulled=false;group.add(points);
      const seeds=Array.from({length:p.count},()=>[rnd(),rnd(),rnd()]);
      movers.push(t=>{seeds.forEach(([a,b,c],i)=>move(p,i,t,a,b,c));p.needsUpdate=true;});
    }
    // Roosevelt Island at blue hour. Coordinates in the plaza model below
    // are relative to the mat centre. Keep the atrium in the +Y home view.
    function campus(){
      world('#0e3972','#93b8e7');
      const river=solo(new THREE.CircleGeometry(SKY-20,64),'#335473');river.position.set(C,C,-11);
      const floor=-2,fixed={sector:'fixed'},lit={...fixed,glow:true};
      const {line,panel,block}=model(C,C,0,0,'fixed');
      const steel='#35465b',silver='#b1bfcc',bronze='#8b7462';
      // Curtain wall. Each bay has its own mullion, spandrels and floor lights.
      // The glass is modelled separately so highlights follow the orbit camera.
      const vertices=[],tints=[];
      function curtain(a,b,base,height,bays,levels,inside=false){
        const point=(u,z)=>[a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u,z];
        const tint=new THREE.Color();
        for(let i=0;i<bays;i++){
          const u=i/bays,v=(i+1)/bays;
          line(inside ? .8:1.15,silver,point(u,base),point(u,base+height),4);
          for(let j=0;j<levels;j++){
            const z=base+height*j/levels,top=z+height/levels;
            const warm=inside?(j===0||j===2||rnd()<.18):(j===1&&rnd()<.72);
            tint.set(warm?pick(['#ffdda1','#fff0cf','#e6bd89']):inside?'#495961':'#72a5de').multiplyScalar(rnd(.73,1.04));
            for(const p of [point(u,z),point(v,z),point(v,top),point(u,z),point(v,top),point(u,top)]){
              vertices.push(...p);tints.push(tint.r,tint.g,tint.b);
            }
          }
        }
        for(let j=0;j<=2*levels;j++){
          const z=base+height*j/(levels*2);
          line(j%2 ? .45:1.15,steel,point(0,z),point(1,z),4);
        }
      }
      // Recessed lobby, glass canopy, central spine and two projecting wings.
      block(382,210,232,steel,0,692,13);
      curtain([-191,497],[191,497],13,32,29,1,true);
      curtain([-84,583],[84,583],70,175,14,5,true);
      for(let i=-7;i<7;i++){
        const x=i*12;
        panel(i%2?'#88a0ab':'#718999',[x,496,45],[x+12,496,45],[x+12,583,70],[x,583,70]);
        line(.94,steel,[x,496,45],[x,583,70]);
      }
      for(let i=-2;i<=2;i++)block(1.4,3,31,silver,i*12,495,13);
      for(const side of [-1,1]){
        const front=side===1?396:457,inner=side*84,outer=side*222;
        const edge=side===1?98:61;
        const a=[inner,front+32],b=[outer,front],c=[outer,790],d=[inner,790];
        curtain(a,b,edge,255-edge,12,5);
        curtain([inner,584],a,edge,255-edge,11,5,true);
        curtain(b,c,edge,255-edge,22,5);
        curtain(c,d,edge,255-edge,12,5);
        panel(bronze,[...a,edge],[...b,edge],[outer,498,45],[inner,498,45]);
        panel(steel,[...a,edge],[inner,498,45],[inner,584,45],[inner,584,edge]);
        block(134,255,edge-13,'#384352',side*152,637,13);
        panel('#485971',[...a,255],[...b,255],[...c,255],[...d,255]);
        // Projecting sunshades with exposed ribs and a silver leading edge.
        for(let i=0;i<=12;i++){
          const x=inner+(outer-inner)*i/12,y=front+32*(1-i/12);
          line(1.45,silver,[x,y+38,255],[x,y-16,271],4);
        }
        line(2.8,silver,[inner,front+16,271],[outer,front-16,271],4);
        for(let i=0;i<4;i++){
          const x=inner+(outer-inner)*i/4,y=front+32*(1-i/4);
          line(1.2,steel,[x,y-1,edge],[x+side*34.5,y-9,255],4);
        }
      }
      // River, campus paths, the residential tower and the far bank.
      block(780,1690,8.7,'#67798a',0,45,-11);
      // Parallel steel rails and narrow planting strips along both promenades.
      for(const side of [-1,1]){
        for(const z of [6,13,20])block(1.4,1680,1.5,silver,side*385,45,z);
        for(let i=0;i<=42;i++)block(2,2,23,steel,side*385,i*40-795,-2);
        block(82,1440,2,'#465d4a',side*330,0,-2);
        for(let i=0;i<8;i++){
          const y=-560+i*150;
          block(2,2,51,steel,side*264,y,-2);
          box(5,5,7,'#ffe2ac',C+side*264,C+y,49,lit);
          block(6,6,1,steel,side*264,y,56);
        }
      }
      block(106,134,355,'#65788d',-237,733,-2);
      for(let j=1;j<19;j++)block(107,135,8,'#304763',-237,733,j*18);
      for(let i=0;i<78;i++){
        const a=TAU*i/78,x=1040*Math.cos(a),y=1040*Math.sin(a),h=rnd(55,268);
        block(78,70,h+9,pick(['#647890','#455d7b','#788ca2']),x,y,-11);
        for(let j=0;j<(lite?3:10);j++){
          const facing=Math.abs(y)>Math.abs(x);
          box(facing?8:3,facing?3:8,4,pick(['#ffdb9f','#bbdeff']),C+x+(facing?rnd(-29,29):-Math.sign(x)*40),C+y+(facing?-Math.sign(y)*36:rnd(-29,29)),rnd(9,h-8),lit);
        }
      }
      // Cantilever truss crossing the East River.
      block(1520,42,11,steel,-340,887,92);
      for(let i=0;i<38;i++){
        const x=-1100+i*40,top=x=>132+88*Math.exp(-Math.abs(x+420)/148);
        line(2,bronze,[x,864,top(x)],[x+40,864,top(x+40)]);
        line(1.7,silver,[x,864,top(x)],[x+20,864,103]);
        line(1.7,silver,[x+20,864,103],[x+40,864,top(x+40)]);
        box(3,3,3,'#ffdc93',C+x,C+864,105,lit);
      }
      for(const x of [-940,-440,-400,120])block(16,51,105,steel,x,887,-11);
      for(const side of [-1,1]){
        for(let j=0;j<10;j++){
          const x=C+side*rnd(295,365),y=C-615+j*117,h=rnd(60,100);
          rod(4,2,h,'#493e39',x,y,floor,fixed);
          for(let k=0;k<7;k++)ball(rnd(16,30),pick(['#27473e','#345448','#456657']),x+rnd(-19,19),y+rnd(-12,12),h+rnd(-19,17),{...fixed,d:0});
        }
        // Opposite academic building, visible when orbiting behind the field.
        block(219,193,129,steel,side*165,-618,-2);
        curtain([side*275,-520],[side*55,-520],0,127,16,4);
        block(259,236,5,silver,side*165,-614,128);
      }
      const glass=new THREE.BufferGeometry();
      glass.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
      glass.setAttribute('color',new THREE.Float32BufferAttribute(tints,3));glass.computeVertexNormals();
      const glazing=new THREE.Mesh(glass,new THREE.ShaderMaterial({
        vertexColors:true,side:THREE.DoubleSide,
        vertexShader:`varying vec3 tint,ray;
          void main(){
            vec4 w=modelMatrix*vec4(position,1.);
            ray=reflect(w.xyz-cameraPosition,normal);
            tint=color;
            gl_Position=projectionMatrix*viewMatrix*w;
          }`,
        fragmentShader:`varying vec3 tint,ray;
          void main(){
            vec3 r=normalize(ray);
            float skyline=.055+.08*fract(sin(floor(45.*r.x)*31.7)*812.);
            float sky=smoothstep(skyline-.01,skyline+.01,r.z);
            float haze=.5+.5*sin(34.*r.z+2.*sin(13.*r.x)+sin(r.x*32.));
            float shine=pow(max(0.,dot(r,normalize(vec3(.28,-1.,.24)))),95.);
            vec3 blue=tint*(.12+(.49+.23*haze)*sky)+vec3(.51,.49,.44)*shine;
            gl_FragColor=vec4(mix(blue,tint,smoothstep(.4,.7,tint.r)),1.);
            #include <colorspace_fragment>
          }`
      }));
      glazing.position.set(C,C,0);group.add(glazing);
      // The paved competition area, then three illuminated lawn terraces.
      const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#788ba4';ctx.fillRect(0,0,256,256);
      for(let i=0;i<12000;i++){ctx.fillStyle=i%2?'#ffffff13':'#00000012';ctx.fillRect(rnd(0,256),rnd(0,256),rnd(1,3),1);}
      ctx.fillStyle='#435570';ctx.fillRect(0,0,256,1);ctx.fillRect(0,128,256,1);ctx.fillRect(0,0,1,128);ctx.fillRect(128,128,1,128);
      const tile=new THREE.CanvasTexture(canvas);textures.push(tile);tile.colorSpace=THREE.SRGBColorSpace;tile.wrapS=tile.wrapT=THREE.RepeatWrapping;tile.repeat.set(16,34);
      const plaza=solo(new THREE.PlaneGeometry(780,1690),0xffffff,{map:tile});plaza.position.set(C,C+45,floor);
      for(const side of [-1,1]){
        for(let j=0;j<10;j++)shadeAt(C+side*332,C-615+j*117,74,54);
        shadeAt(C+side*165,C-498,169,63);
      }
      // Long planting beds flank the plaza, clear of the alliance stations.
      for(const side of [-1,1]){
        const x=C+side*288;
        box(95,358,5,'#4b5661',x,C+327,floor,fixed);
        box(88,352,1,'#293c31',x,C+327,floor+5,fixed);
        for(let i=0;i<(lite?55:130);i++){
          const size=rnd(6,16);
          put(new THREE.IcosahedronGeometry(size,0),['#1e463e','#416044','#324833','#274338'][i%4],x+rnd(-36,36),C+rnd(155,498),floor+size*.54,{sector:'fixed',rz:rnd(0,6),s:[1.3,1.3,1]});
        }
        for(let k=0;k<5;k++){
          box(3,3,17,'#263441',x-side*50,C+157+k*74,floor,fixed);
          box(3,3,3,'#ffdaaa',x-side*50,C+157+k*74,floor+17,lit);
        }
      }
      for(let i=0;i<3;i++){
        const y=C+215+i*63,z=floor+5*(i+1),w=460-i*42;
        box(w,61,z-floor,'#8495a1',C,y,floor,fixed);box(w-6,52,.4,'#354f3e',C,y,z,fixed);
        box(w-20,1,1.6,'#ffdfac',C,y-30.6,z-2,lit);
        box(98,62,.6,'#a4aec0',C,y,z,fixed);
        for(const side of [-1,1]){
          const x=C+side*(133+i%2*33);
          box(73,19,.6,'#20312b',x,y,z+.5,fixed);
          box(65,14,8,'#293446',x,y,z,fixed);
          for(let k=0;k<5;k++)box(70,3,1.4,'#96674b',x,y-7+k*3.5,z+8,fixed);
        }
      }
      motes(36,0xffda91,25,.21,(p,i,t)=>p.setXYZ(i,C+(i%12-5.5)*34,C+184+63*(i%3),2+5*(i%3)+.7*Math.sin(t+i)));
    }
    const scenes={
      roosevelt:campus,
      christmas(){
        world('#16264d','#6f87b4','#a9bfda');
        hills('#7788aa','#8193b1');
        shadeAt(10,232,78);shadeAt(168,206,33);
        // The big tree, with lights that take turns.
        const tx=10,ty=232;rod(7,6,22,'#6a4a2f',tx,ty,-2);for(let i=0;i<6;i++)cone(46-i*7,40,i%2?'#1f7048':'#238052',tx,ty,14+i*19,{n:14,rz:i});
        const star=solo(new THREE.OctahedronGeometry(7),'#ffd75e',{toneMapped:false,in:sectors[sectorOf(tx,ty)]});star.position.set(tx,ty,152);movers.push(t=>{star.rotation.z=t;});
        ['#ff4d4d','#ffd75e','#5ec8ff','#ffffff'].forEach((c,k)=>{const at=[];for(let i=k;i<72;i+=4){const f=i/72,a=i*2.4,r=44*(1-f)+3,b=new THREE.IcosahedronGeometry(2,0);b.translate(tx+Math.cos(a)*r,ty+Math.sin(a)*r,19+f*112);at.push(b);}
          const m=solo(L.mergeGeometries(at),c,{toneMapped:false,in:sectors[sectorOf(tx,ty)]}),base=new THREE.Color(c);movers.push(t=>m.material.color.copy(base).multiplyScalar(.55+.45*Math.sin(t*2.2+k*1.57)));});
        for(const [x,y,w,h,c,r] of [[-42,214,20,14,'#c8323a','#f6e7b0'],[-24,192,14,18,'#2d6fc4','#ffffff'],[2,186,22,12,'#2f9a5c','#c8323a'],[36,190,16,16,'#f0b93a','#c8323a'],[56,208,20,20,'#8a4fc0','#ffffff'],[-60,236,16,22,'#f0f4f8','#c8323a']]){box(w,w,h,c,x,y,-2,{rz:.3,sector:sectorOf(x,y)});box(w+.6,w*.18,h+.4,r,x,y,-2,{rz:.3,sector:sectorOf(x,y)});box(w*.18,w+.6,h+.4,r,x,y,-2,{rz:.3,sector:sectorOf(x,y)});}
        // A snowman, a cottage with its lamps on, candy canes and a wood behind.
        const sx=168,sy=206;ball(17,'#f7fbff',sx,sy,14,{d:2});ball(12.5,'#f7fbff',sx,sy,37,{d:2});ball(9,'#f7fbff',sx,sy,55,{d:2});cone(1.6,9,'#ff8a2b',sx,sy-8,55,{rx:Math.PI/2});for(const d of [-3,3])ball(1.2,'#1a1d22',sx+d,sy-8.2,58);for(const z of [32,38,44])ball(1.4,'#1a1d22',sx,sy-12.4,z);
        rod(10,10,2,'#1f2329',sx,sy,62,{n:14});rod(6.5,6.5,11,'#1f2329',sx,sy,63,{n:14});rod(10.5,10,4,'#c8323a',sx,sy,46,{n:14});
        const hx=262,hy=262;
        {
          const {add,block,post,orb,line,panel}=model(hx,hy,-2,-.49),icing='#fff4dc',cookie='#ad572e',cocoa='#643121';
          const gum=['#df3453','#51b778','#ffbd39','#55bfe4'];
          block(106,80,5,icing,0,0);block(100,74,51,cookie,0,0,5);
          // The ridge runs front to back. The gables, roof underside and icing all
          // share the same pitch, including the six-inch overhang beyond the walls.
          for(const side of [-1,1]){
            panel(cookie,[-50,37*side,56],[50,37*side,56],[0,37*side,96]);
            for(const end of [-1,1])post(2.5,2.5,51,icing,side*49,end*36,5);
            const slope=side*Math.atan(.8);
            add(new THREE.BoxGeometry(Math.hypot(56,44.8),86+side*.12,5).translate(0,0,2.5).rotateY(slope),cocoa,side*28,0,73.6);
            add(new THREE.BoxGeometry(Math.hypot(56,44.8),87+side*.12,3).translate(0,0,6.5).rotateY(slope),icing,side*28,0,73.6);
            for(let j=0;j<11;j++){
              orb(4,icing,side*59,-40+j*8,55);
              if(j%2===0)orb(3,gum[(j/2)%4],side*60,-40+j*8,58);
            }
            for(let j=0;j<7;j++)orb(3.1,gum[j%4],side*(8+8*j),-43.4,96-6.4*j);
            // Cross-paned windows on the front and both side walls.
            for(const wall of [false,true]){
              const windowPart=(w,h,c,offset,level,out,lit=false)=>add(new THREE.BoxGeometry(w,2,h).rotateZ(wall?Math.PI/2:0),c,
                wall?side*(50+out):30*side+offset,wall?offset:-37-out,level,lit);
              windowPart(22,24,icing,0,29,.5);windowPart(17,19,'#ffce71',0,29,1.7,true);
              windowPart(1.8,20,cocoa,0,29,2.8);windowPart(18,1.8,cocoa,0,29,2.9);
              windowPart(26,3,icing,0,16,2);
            }
          }
          line(6.6,icing,[0,-44,99],[0,44,99],12);
          for(let j=0;j<9;j++)orb(4.4,gum[j%4],0,-38+j*9.5,104);
          block(17,17,35,cocoa,27,12,70);block(20,20,5,icing,27,12,105);block(12,12,1,'#412530',27,12,110);
          for(const [radius,colour,depth] of [[13,icing,-38],[10,cocoa,-39.4]]){
            block(radius*2,2,27,colour,0,depth,4);
            line(radius,colour,[0,depth+1,31],[0,depth-1,31],20);
          }
          block(29,9,4,icing,0,-42);orb(1.8,'#ffbe3f',6,-41,20);
          line(10,icing,[0,-37,65],[0,-39,65],20);line(7,'#ce2b40',[0,-39,65],[0,-40,65],18);
          for(let j=0;j<6;j++){const a=j*TAU/6;line(1.4,icing,[0,-40,65],[6*Math.cos(a),-40,65+6*Math.sin(a)]);}
        }
        for(let i=0;i<7;i++){const x=-58+i*44,y=178;if(i===5)continue;for(let k=0;k<6;k++)rod(1.8,1.8,5,k%2?'#ffffff':'#d8323a',x,y,k*5-2);for(let k=0;k<5;k++){const a=k/4*Math.PI;ball(2,k%2?'#d8323a':'#ffffff',x+5-5*Math.cos(a),y,28+5*Math.sin(a));}}
        for(const [x,y] of spots(lite?34:58,205,640,38,(x,y)=>Math.hypot(x-tx,y-ty)>75&&Math.hypot(x-hx,y-hy)>95&&Math.hypot(x-sx,y-sy)>50))pine(x,y,rnd(70,130),pick(['#25603f','#2c6d49','#1f5538']),true);
        specks(lite?180:520,'#ffffff',2.6,(p,i,h,t,n)=>{const z=h[i+2]-t*(9+n%7);p[i+2]=((z%220)+220)%220;p[i]=h[i]+Math.sin(t*.7+n)*4;});
      },
      beach(){
        world('#087cc3','#ffe9cc','#dfc291');
        const sea=solo(new THREE.PlaneGeometry(2600,1150),'#1d9cb8',{toneMapped:false}),foam=solo(new THREE.PlaneGeometry(2600,9),'#f4fdff',{toneMapped:false,transparent:true,opacity:.85}),shallow=solo(new THREE.PlaneGeometry(2600,46),'#5cc7cf',{toneMapped:false});
        movers.push(t=>{const y=262+7*Math.sin(t*.7);sea.position.set(C,y+575+46,-1.5);shallow.position.set(C,y+23,-1.45);foam.position.set(C,y,-1.4);foam.material.opacity=.65+.25*Math.sin(t*.7+1);});
        // Several uneven rows of sunlit wavelets beyond the breaking surf.
        for(let i=0;i<(lite?100:310);i++){
          const y=rnd(318,840);
          box(rnd(4,32),rnd(1,3),.3,pick(['#49becb','#94d6de','#217fa6']),C+rnd(-780,780),y,-1.36,{sector:'fixed',glow:true,rz:rnd(-.08,.08)});
        }
        const sun=solo(new THREE.SphereGeometry(70,20,14),'#fff0a8',{toneMapped:false});sun.position.set(520,1120,430);
        const palm=(x,y,h,lean)=>{shadeAt(x,y,30);let px=x,pz=-2;for(let i=0;i<8;i++){const k=i/8;rod(5-k*2,4.4-k*2,h/8+1.5,i%2?'#9a6f45':'#8a6038',px,y,pz,{ry:lean*k});px+=Math.sin(lean*k)*h/8;pz+=Math.cos(lean*k)*h/8;}
          for(let i=0;i<9;i++){const a=i/9*TAU+x,c=pick(['#2f9a55','#38a862','#268648']);for(let k=0;k<4;k++){const R=[0,14,28,40,48],Z=[2,8,6,-3,-16],dr=R[k+1]-R[k],dz=Z[k+1]-Z[k],r=(R[k]+R[k+1])/2;put(new THREE.BoxGeometry(Math.hypot(dr,dz)+1.5,[7,11,9,5][k],1).rotateY(-Math.atan2(dz,dr)),c,px+Math.cos(a)*r,y+Math.sin(a)*r,pz+(Z[k]+Z[k+1])/2,{rz:a,sector:sectorOf(x,y)});}}for(let i=0;i<3;i++)ball(3,'#6b4527',px+Math.cos(i*2.1)*4.5,y+Math.sin(i*2.1)*4.5,pz-2);};
        for(const [x,y,h,l] of [[-34,206,112,.45],[-78,186,88,-.4],[176,214,120,-.35],[236,190,92,.5],[-140,120,104,.4],[-160,30,90,-.4],[292,96,108,-.45],[300,10,92,.4],[-90,-90,100,.4],[240,-100,104,-.4]])palm(x,y,h,l);
        const shade=(x,y,a,b,towel=x+26)=>{shadeAt(x,y,41);rod(1,1,60,'#f3f3ee',x,y,-2);for(let i=0;i<10;i++)put(new THREE.ConeGeometry(34,15,2,1,false,i/10*TAU,TAU/10).rotateX(Math.PI/2).translate(0,0,7),i%2?a:b,x,y,50);box(26,58,1.2,b,towel,y,-2);for(let i=0;i<4;i++)box(26.2,5,1.4,a,towel,y-22+i*14,-2);};
        shade(34,204,'#e8484f','#fff6e6');shade(108,212,'#2f7fd0','#fff6e6',93);shade(-120,74,'#f2a72e','#fff6e6');
        // Up the beach: dunes with grass, a lifeguard's tower and a volleyball net.
        for(const [x,y,w] of [[-120,-330,190],[90,-390,250],[290,-320,180],[-330,-180,170],[470,-190,170]]){put(new THREE.SphereGeometry(1,16,8),'#e2c587',x,y,-6,{s:[w*.75,w*.42,w*.24]});for(let i=0;i<14;i++)cone(1.6,rnd(12,22),pick(['#7fa35a','#94b368']),x+rnd(-w*.4,w*.4),y+rnd(-14,14),w*.165-6,{n:4});}
        for(const [a,b] of [[-15,-15],[15,-15],[-15,15],[15,15]])rod(2,2,48,'#f3f3ee',176+a,-150+b,-2);box(42,42,3,'#f3f3ee',176,-150,46);box(32,30,28,'#e8484f',176,-154,49);box(18,1.4,14,'#bfe6f5',176,-138.4,56);cone(29,14,'#fff6e6',176,-154,77,{n:4,rz:Math.PI/4});
        for(const x of [-34,86])rod(1.6,1.6,64,'#8a6038',x,-140,-2);for(let i=0;i<5;i++)box(120,.6,1,'#ffffff',26,-140,36+i*5.6);ball(5.5,'#ffd34d',52,-112,3.5,{d:2});palm(240,-190,110,-.35);palm(-96,-200,104,.35);
        ball(8,'#ff5d5d',76,179,6,{d:2});put(up(new THREE.SphereGeometry(8.08,16,4,0,TAU,1.28,.58)),'#ffffff',76,179,6,{ry:.6});
        {
          const {block,post,line,panel,orb}=model(147,189,-2,-.28);
          const sand='#d3a764',light='#f5d89a',deep='#95613c';
          post(28,24,3,'#dcb777',0,0,0,24);
          block(32,22,13,sand,0,0,2);block(32.6,22.6,1.5,light,0,0,14);
          for(const a of [-8,-4,0,4,8])block(2.3,2.6,2.8,light,a,-10,15);
          block(7,1,6,deep,0,-11,2);line(3.5,deep,[0,-11,8],[0,-11.6,8],12);
          for(let i=0;i<=8;i++){
            const a=i*Math.PI/8;orb(.98,light,4.35*Math.cos(a),-11.45,8+4.35*Math.sin(a));
          }
          for(const [x,y,h,r] of [[-15,-10,21,6],[15,-10,21,6],[-15,10,24,6],[15,10,24,6],[0,2,31,8]]){
            post(r,r*.78,h-3,sand,x,y,2);post(r*.8,r,2,light,x,y,h-1);
            post(r*.74,r*.74,.25,'#ae8046',x,y,h+1);
            for(let j=0;j<8;j++){
              const a=j*TAU/8;post(r*.24,r*.21,3.1,light,x+Math.cos(a)*r*.8,y+Math.sin(a)*r*.8,h+1,6);
            }
            block(1.7,1,4,deep,x,y-r*.8,h-7);
          }
          post(.48,.48,15,'#784528',0,2,32);
          panel('#ec4542',[0,2,47],[11,1,44],[0,2,41]);
        }
        for(const [x,c] of [[206,'#ff7f50'],[220,'#33b8a5']])put(new THREE.SphereGeometry(1,12,8),c,x,196,30,{s:[7,2,34],ry:.12});
        // A single moving mesh. Its keel stays below the waves even at maximum roll.
        const {panel,line,block}=model(0,0,0,0,'boat'),white='#fff9e8',red='#ed493f',navy='#173d62';
        const stations=[[-47,8,12],[-29,15,10],[5,16,9],[31,11,11],[51,0,16]];
        for(const side of [-1,1]){
          let prev;
          for(const [x,w,h] of stations){
            const row=[[x*.83,0,-9],[x*.94,side*w*.85,3],[x,side*w,h-3],[x,side*w,h],[x,0,h]];
            if(prev)for(let k=0;k<4;k++)panel([navy,white,red,'#bd7741'][k],prev[k],row[k],row[k+1],prev[k+1]);
            else panel(navy,row[0],row[1],row[3],row[4]);
            prev=row;
          }
        }
        block(26,18,8,white,-20,0,9);block(20,18.5,4,navy,-20,0,12);
        line(1.5,navy,[0,0,8],[0,0,108]);line(1.2,navy,[0,0,20],[-43,0,20]);line(.55,navy,[0,0,19],[47,0,19]);
        line(.46,navy,[0,0,101],[49,0,15]);line(.46,navy,[0,0,103],[-46,0,12]);
        panel(red,[0,0,108],[-17,2,105],[0,0,101]);
        // Each sail bows away from the stays and tapers to a single peak.
        for(const side of [-1,1]){
          const peak=side<0?100:96,foot=side<0?21:19;
          let prev;
          for(let j=0;j<=6;j++){
            const f=j/6,w=(1-f)*41,row=[];
            for(let k=0;k<=4;k++){
              const u=k/4;
              row.push([side*(1.2+w*u),w*.17*Math.sin(Math.PI*u),foot+(peak-foot)*f]);
              if(k&&prev)panel(side<0?(j===1?red:white):(j===2?white:'#ff7751'),prev[k-1],prev[k],row[k],j===6?null:row[k-1]);
            }
            prev=row;
          }
        }
        const parts=lists.get('boatm'),boat=new THREE.Mesh(L.mergeGeometries(parts),new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide}));
        parts.forEach(g=>g.dispose());lists.delete('boatm');group.add(boat);
        movers.push(t=>{boat.position.set(C+190*Math.sin(t*.06+.6),430,-1.5+1.3*Math.sin(t*1.3));boat.rotation.set(.07*Math.sin(t),.035*Math.sin(t*1.1),-.13);});
      },
      forest(){
        world('#6299c0','#f6e9c6','#596e40');
        hills('#547466','#668374');
        shadeAt(196,214,64);
        const camp=[196,214],near=(x,y)=>Math.hypot(x-camp[0],y-camp[1])>62&&Math.hypot(x-230,y-244)>77&&Math.hypot(x-84,y-206)>30;
        for(const [x,y] of spots(lite?65:120,178,620,28,near)){if(rnd()<.62)pine(x,y,rnd(80,160),pick(['#2f6b43','#3a7c4d','#275c39','#4a8a50']));else{shadeAt(x,y,34);const h=rnd(60,100),g=pick(['#5f9e4a','#7cb04e','#4c8d45','#c98a35']);rod(5,3.6,h*.62+2,'#6e4d33',x,y,-2);for(let i=0;i<4;i++)ball(rnd(15,23),g,x+rnd(-11,11),y+rnd(-11,11),h*.62+rnd(2,24));}}
        for(const [x,y] of spots(46,170,420,12,near)){const s=rnd(4,12);ball(s,pick(['#8b9088','#777d77','#9aa098']),x,y,s*.3,{d:0,rz:rnd(0,6),s:[1.3,1,.8]});}
        for(const [x,y] of spots(150,168,430,5,(x,y)=>Math.hypot(x-230,y-244)>48))cone(rnd(1.6,3),rnd(5,10),pick(['#6ea551','#83b85c','#4f8440']),x,y,-2,{n:4});
        for(const [x,y] of spots(46,168,330,8,(x,y)=>Math.hypot(x-230,y-244)>48)){const h=rnd(3,6);rod(1,.8,h+.6,'#f3ead8',x,y,-2);put(new THREE.SphereGeometry(1,8,4,0,TAU,0,Math.PI/2).rotateX(Math.PI/2),pick(['#d8433b','#d8433b','#c98a4a']),x,y,h-1.6,{s:[3.2,3.2,2.6]});}
        // A tent, a camp fire and logs to sit on.
        const [x,y]=camp;
        {
          const {line,block,post,panel,orb}=model(x+34,y+30,-2,-.69);
          const pole='#354054',gold='#ffbf53',canvas='#e56524',base='#284056';
          // Bending the hoops in both axes gives the fly its dome and the front
          // vestibule a recessed, open mouth. Front faces the campfire.
          const rows=[[36,30,0],[36,30,5],[34,28,18],[28,24,30],[20,17,38],[10,9,42],[0,0,43]];
          const point=([w,d,h],i)=>{
            const a=(i+.5)*TAU/12;
            return [w*Math.sin(a),-d*Math.cos(a),h];
          };
          for(let i=0;i<12;i++)for(let k=1;k<rows.length;k++){
            const a=point(rows[k-1],i),b=point(rows[k-1],i+1),c=point(rows[k],i+1),d=point(rows[k],i);
            let cloth=k===1?base:k>=5?gold:i%3===1?'#ff8d2f':canvas;
            if(i===11&&k>1&&k<=4)cloth='#172e40';
            if((i===0||i===10)&&k>1&&k<=4)cloth='#faac46';
            panel(cloth,a,b,c,k===6?null:d);
            if([1,4,7,10].includes(i))line(.8,pole,a,d);
            if((i===0||i===11)&&k>=2&&k<=4)line(.65,'#ffe39c',a,d);
            if(k===4)line(.62,pole,c,d);
          }
          // Entrance threshold, rolled flap, pegged guy ropes and a lantern.
          block(24,12,1,base,0,-30,.2);line(1.55,gold,[-8,-17,38],[8,-17,38],9);
          for(const side of [-1,1])for(const end of [-1,1]){
            line(.33,'#ffe7a0',[side*20,end*17,30],[side*35,end*31,1]);
            post(.7,.7,3,pole,side*35,end*31);
          }
          post(3.4,3,2,pole,-17,-32);post(2.6,2.6,6,'#ffd264',-17,-32,2);
          post(3.3,1.6,2,pole,-17,-32,8);orb(.9,pole,-17,-32,10);
        }
        for(let i=0;i<9;i++){const a=i/9*TAU;ball(3.4,'#80857f',x-10+Math.cos(a)*11,y-14+Math.sin(a)*11,0,{d:0});}
        for(const a of [0,1,2])put(new THREE.CylinderGeometry(1.7,1.7,17,6),'#6b472c',x-10,y-14,-.45+a*1.5,{rz:a*1.05});fire(x-10,y-14,2,.9);
        for(const [dx,dy,a] of [[-40,-10,.1],[16,-30,1.2]])put(new THREE.CylinderGeometry(4.6,4.6,34,9),'#7a5536',x+dx,y+dy,2.35,{rz:a});
        put(new THREE.CylinderGeometry(8,8,52,10),'#75502f',84,206,5,{rz:1.35});ball(8,'#5f9450',98,203,9,{s:[1.6,.8,.5]});
        specks(110,'#fff3a0',3,(p,i,h,t,n)=>{p[i]=h[i]+9*Math.sin(t*.5+n);p[i+1]=h[i+1]+9*Math.cos(t*.4+n*2);p[i+2]=8+h[i+2]*.22+5*Math.sin(t*.9+n);});
      },
      cabin(){
        world('#172238','#283953');
        const west=-132,east=276,south=-119,north=244,mid=(north+south)/2,N={sector:2},S={sector:6},floor={sector:'f'};
        // Wide, staggered pine boards. Only the four walls and their furnishings cut away with the camera.
        put(new THREE.PlaneGeometry(east-west+4,north-south+4),'#412519',C,mid,-2.2,floor);
        for(let row=0;row<33;row++){
          const y=south+5.5+11*row;
          for(let x=west;x<east;){const end=Math.min(east,x+(x===west?64+row%3*40:155));
            put(new THREE.PlaneGeometry(end-x-.22,10.8),pick(['#925d3b','#885535','#895837','#97623e','#8c5634']),.5*(x+end),y,-2,floor);x=end;}
        }
        const walnut='#4d2c1b',oak='#84512e';
        // Local coordinates run along each wall and into the room.
        function wall(x,y,length,sector,angle,windows){
          const dx=Math.cos(angle),dy=Math.sin(angle),o={rz:angle,sector};
          const slab=(w,d,h,c,u,v,z,glow=false)=>box(w,d,h,c,x+dx*u+dy*v,y+dy*u-dx*v,z,{...o,glow});
          for(let i=0;i<14;i++)put(new THREE.CylinderGeometry(5.8,5.8,length+18,10),['#915331','#844926','#995b33','#8c4e2b'][i%4],x-dy*5,y+dx*5,2+i*10,{rz:angle+Math.PI/2,sector});
          slab(length,6,7,walnut,0,1,-2);slab(length,9,10,walnut,0,1,129);
          for(const u of windows){
            slab(83,5,72,walnut,u,3,33);slab(74,1,62,'#405777',u,6,38,true);
            slab(74,1,24,'#809ab5',u,6.1,38,true);
            // Evergreens silhouetted against the snow, behind the divided lights.
            for(const [k,h] of [[-26,38],[-14,28],[4,31],[23,40],[30,24]]){
              const X=x+dx*(u+k)+dy*6.9,Y=y+dy*(u+k)-dx*6.9;
              cone(10,h,'#21394a',X,Y,43,{...o,s:[1,.03,1],glow:true});
            }
            slab(74,1,7,'#c5d4e0',u,7,38,true);
            for(const k of [-12.5,12.5])slab(2,3,62,walnut,u+k,7,38);
            slab(75,3,2,walnut,u,7,68);slab(88,12,4,oak,u,6,31);slab(88,9,5,oak,u,4,103);
          }
        }
        wall(C,north,east-west,2,0,[-126,126]);wall(C,south,east-west,6,Math.PI,[-126,126]);
        wall(west,mid,north-south,4,Math.PI/2,[-85,85]);wall(east,mid,north-south,0,-Math.PI/2,[-85,85]);

        // A recessed firebox with a lintel and a chimney of coursed fieldstone.
        const face=north-33,stone=['#796457','#887568','#9e8b79','#725f51','#937e69','#6d605a'];
        box(98,29,138,'#453934',C,north-13,-2,N);
        box(114,49,6,'#594a40',C,north-24.5,-2,N);
        for(let i=-1;i<=1;i++)box(38-.35,50,2,'#988370',C+38*i,north-25,4,N);
        box(55,2,34,'#241512',C,north-28,6,N);
        function course(left,right,z,height){
          const count=Math.round((right-left)/19),width=(right-left)/count;
          for(let i=0,x=left;i<count;i++){
            const end=i===count-1?right:left+width*(i+1)+rnd(-5,5),depth=rnd(6,8);
            box(end-x-.65,depth,height-.65,pick(stone),C+.5*(x+end),north-26-depth/2,z,N);x=end;
          }
        }
        for(let z=6;z<38;z+=8){course(-49,-26,z,8);course(26,49,z,8);}
        box(98,9,10,'#8e7a64',C,face+2,38,N);
        for(const sign of [-1,1])box(7,16,9,walnut,C+sign*38,face,43,N);
        box(111,21,7,walnut,C,face+2,52,N);box(113,22,2,oak,C,face+2,59,N);
        for(let z=61;z<136;z+=9)course(-49,49,z,9);
        // Flames share a single mesh. Their tips sway independently without lighting the playing field.
        box(49,13,2,'#261612',C,face-2,6,N);
        for(let i=0;i<3;i++)put(new THREE.CylinderGeometry(2.2,2.2,38,7),'#50281a',C,face-1-i*3,9+i*.8,{...N,rz:Math.PI/2+(i-1)*.2});
        const tongues=[];
        for(const [x,h,r] of [[-14,12,5],[-8,19,6],[0,23,7],[9,16,6],[15,11,5]]){
          for(const core of [false,true]){
            const g=up(new THREE.ConeGeometry(r*(core ? .68 : 1),h*(core ? .62 : 1),6,3)).translate(x,-(core?4:0),h*(core ? .31 : .5));
            const p=g.attributes.position,colors=[],base=new THREE.Color(core?'#fff6b0':'#ffb022'),tip=new THREE.Color(core?'#ffbb29':'#f34a13');
            for(let i=0;i<p.count;i++){const t=p.getZ(i)/h;colors.push(...base.clone().lerp(tip,t).toArray());p.setX(i,p.getX(i)+t*t*(x*.3+2));}
            g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));tongues.push(g);
          }
        }
        const flames=solo(L.mergeGeometries(tongues),'#ffffff',{vertexColors:true,toneMapped:false,in:sectors[2]});
        tongues.forEach(g=>g.dispose());flames.position.set(C,face-4,10);
        const pos=flames.geometry.attributes.position,base=pos.array.slice();
        movers.push(t=>{for(let i=0;i<pos.count;i++){const x=base[3*i],z=base[3*i+2];pos.setX(i,x+.12*z*Math.sin(6*t+x*.23));pos.setZ(i,z*(1+.13*Math.sin(9*t+x*.4)));}pos.needsUpdate=true;});

        // Fade soft contact shadows and the hearth glow into the room, without extra lights or shadow passes.
        pools(2,[[C,face+3,12,28,29,'#fc641c',.9,true],[C,face-7,6.05,36,13,'#ff812b',.68],
          [C,177,-1,34,15,'#2d1108',.7],...[-1,1].map(s=>[C+s*87,191,-1.9,32,52,'#231309',.9])]);
        pools(6,[[C,south+64,-1.9,79,39,'#261207',.8]]);

        // Matching leather sofas face inwards. Round the cushion edges and rake the backs toward the frame.
        function cushion(w,d,h,r,colour,x,y,z,lean=0){
          const g=new THREE.BoxGeometry(w,d,h,3,3,3),p=g.attributes.position,v=new THREE.Vector3(),inner=new THREE.Vector3();
          const max=new THREE.Vector3(w/2-r,d/2-r,h/2-r),min=max.clone().negate();
          for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i);inner.copy(v).clamp(min,max);v.sub(inner).setLength(r).add(inner);p.setXYZ(i,v.x,v.y,v.z);}
          put(g.rotateY(lean),colour,x,y,z,N);
        }
        const lounge=191;
        for(const s of [-1,1]){
          const x=C+s*87;
          for(const dx of [-13,13])for(const dy of [-31,31])box(4,4,6,walnut,x+dx,lounge+dy,-2,N);
          cushion(36,73,10,3,'#69321f',x,lounge,8);
          cushion(9,73,27,3,'#72341f',x+s*14,lounge,19);
          for(const dy of [-33,33])cushion(37,8,20,3,'#904524',x,lounge+dy,14);
          for(const dy of [-14.5,14.5]){
            cushion(26,28.6,7,3,'#b15d31',x-s*5,lounge+dy,15);
            cushion(9,28.6,21,3,'#a6512b',x+s*7,lounge+dy,25,s*.16);
          }
          cushion(9,16,15,4,'#e4c9a1',x-s*2,lounge+s*19,25,s*.28);
        }
        // Woven hearth rug and a trestle table.
        for(const [i,c] of ['#612b25','#ce9a64','#742e24','#a14b34'].entries())box(148-i*5,49-i*5,.2,c,C,181,-2+i*.18,N);
        for(const s of [-1,1])for(const dx of [32,51])box(11,11,.2,'#edc392',C+s*dx,181,-1.25,{...N,rz:Math.PI/4});
        for(const dx of [-15,15])box(4,18,13,walnut,C+dx,177,-1.2,N);
        box(34,3,4,oak,C,177,3,N);box(43,20,3,oak,C,177,11.8,N);

        // A panelled door opposite the hearth, and the checkers table with two spindle-back chairs.
        box(52,6,97,walnut,C,south+3,-2,S);box(44,3,90,oak,C,south+7,-2,S);
        for(const x of [-10,10])for(const z of [6,45])box(15,2,34,'#64391e',C+x,south+9,z,S);
        ball(2,'#dca654',C+17,south+12,42,S);
        const ty=south+64;
        box(48,48,3,oak,C,ty,25,S);
        for(const x of [-19,19])for(const y of [-19,19])box(4,4,27,walnut,C+x,ty+y,-2,S);
        box(34,34,.5,walnut,C,ty,28,S);
        for(let i=0;i<8;i++)for(let j=0;j<8;j++){
          const x=C+(i-3.5)*4,y=ty+(j-3.5)*4;
          if((i+j)%2)box(4,4,.1,'#dfb884',x,y,28.5,S);
          else if(i<3||i>4)rod(1.55,1.55,.7,i<3?'#aa3222':'#191413',x,y,28.5,S);
        }
        for(const s of [-1,1]){
          const x=C+s*38;
          box(21,22,3,oak,x,ty,14,S);
          for(const a of [-8,8])for(const b of [-8,8])box(2.8,2.8,16,walnut,x+a,ty+b,-2,S);
          for(const y of [-9,-4.5,0,4.5,9])rod(1,1,19,walnut,x+s*9,ty+y,17,S);
          box(3,23,5,oak,x+s*9,ty,36,S);
        }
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
        for(let i=0;i<24;i++){const f=i/24*TAU,x=C+300*Math.cos(f),y=C+300*Math.sin(f);rod(2,1.4,18,'#8a95a8',x,y,-2);ball(3,i%2?'#59e0ff':'#ff8bd0',x,y,18,{glow:true});}
        // A planet with land and cloud, a moon and a ringed giant.
        const planet=(r,c,x,y,z,paint)=>{const s=new THREE.IcosahedronGeometry(r,lite?8:20),p=s.attributes.position,k=new Float32Array(p.count*3),v=new THREE.Vector3(),col=new THREE.Color();for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i).normalize();col.set(paint?paint(v):c);k.set([col.r,col.g,col.b],i*3);}s.setAttribute('color',new THREE.BufferAttribute(k,3));const m=new THREE.Mesh(s,new THREE.MeshLambertMaterial({vertexColors:true}));m.position.set(x,y,z);group.add(m);return m;};
        const earth=planet(210,'',-190,880,-150,v=>{const n=Math.sin(v.x*5+1)*Math.sin(v.y*4+2)+Math.sin(v.z*6+v.x*3)*.6;return Math.abs(v.z)>.9?'#f2f8ff':Math.sin(v.x*7+v.z*16+Math.sin(v.y*9)*1.6)>.86?'#e8f2fb':n>.45?(n>.9?'#8d9a55':'#4b9a55'):'#2566c4';});
        const giant=planet(120,'',620,820,60,v=>['#d9a066','#e8bd86','#c98a55','#f0d2a4'][Math.floor((v.z+1)*7)%4]);const ring=new THREE.Mesh(new THREE.RingGeometry(155,235,64),new THREE.MeshBasicMaterial({color:'#e6cfa8',transparent:true,opacity:.6,side:THREE.DoubleSide,depthWrite:false}));ring.rotation.x=.5;ring.position.copy(giant.position);group.add(ring);
        planet(46,'#a9adb5',330,700,250);movers.push(t=>{earth.rotation.z=t*.02;giant.rotation.z=t*.03;});
        // A rocket ready to go, a rover and crates.
        const x=6,y=228;rod(15,15,70,'#eef1f5',x,y,16,{n:18});cone(15,30,'#d8433b',x,y,86,{n:18});rod(15.3,15.3,6,'#d8433b',x,y,30,{n:18});ball(5.4,'#59c8ff',x,y-13,64,{glow:true,d:2});rod(12,8,18,'#3c4454',x,y,-2,{n:14});for(let i=0;i<4;i++){const f=i/4*TAU+.78;box(20,2.4,36,'#d8433b',x+19*Math.cos(f),y+19*Math.sin(f),-2,{rz:f,sector:sectorOf(x,y)});}
        {
          // Six ribbed wheels on articulated rocker arms, an insulated instrument
          // deck, stereo cameras, sample arm and antenna. Wheels meet the deck at z=-2.
          const {add,block,post,line,orb}=model(182,220,-2,.28);
          const white='#e9edf3',dark='#222936',alloy='#8c9bb4',foil='#e9a446';
          block(43,26,10,white,0,0,13);block(46,28,2,alloy,0,0,23);
          block(25,22,4,foil,0,0,25);block(10,14,5,white,1,0,29);
          for(const sign of [-1,1]){
            block(26,1.4,5,foil,0,sign*13,16);
            for(const x of [-21,0,21]){
              const y=sign*20;
              line(8,dark,[x,y-3.7,8],[x,y+3.7,8],16);
              line(5,alloy,[x,y+3.8*sign,8],[x,y+4*sign,8],12);
              line(2.4,foil,[x,y+4*sign,8],[x,y+4.5*sign,8],10);
              for(let i=0;i<12;i++){
                const a=i*TAU/12;
                add(new THREE.BoxGeometry(1.1,7.6,.7).rotateY(a),alloy,x+7.77*Math.sin(a),y,8+7.77*Math.cos(a));
              }
              line(1.55,white,[x,y-3.5*sign,8],[x/2,sign*14,19]);orb(2.3,alloy,x/2,sign*14,19);
            }
          }
          for(let i=0;i<7;i++)block(1.4,17,14,alloy,20+i*1.75,0,14);
          line(2,white,[-17,7,24],[-17,7,44]);line(1,dark,[-14,7,24],[-14,7,41]);
          block(8,15,7,white,-17,7,42);block(1,14,5,dark,-21,7,43);
          for(const offset of [-3.6,3.6])line(2,'#57c5ff',[-21,7+offset,45.5],[-22,7+offset,45.5],12);
          post(1.4,1.4,9,alloy,13,-7,25);add(new THREE.CylinderGeometry(8,6,2,12).rotateX(1.05),white,13,-7,34);
          line(.52,alloy,[14,8,25],[14,8,41]);orb(1.3,'#ff5d56',14,8,41);
          const arm=[[-20,-7,18],[-32,-11,27],[-43,-6,11]];
          arm.forEach((p,i)=>{if(i)line(1.8,white,arm[i-1],p);orb(3,foil,...p);});
          post(2,3,6,dark,-43,-6,5);
        }
        // On the far side: a glass dome with a garden in it, a landed saucer and a flag.
        const gx=-14,gy=-140;rod(48,48,5,'#8a95a8',gx,gy,-2,{n:28});rod(44,44,1,'#4a7a48',gx,gy,3,{n:28});for(const [a,b,h] of [[-18,6,30],[12,14,36],[2,-16,26],[24,-10,22]]){rod(1.6,1.2,h*.6,'#6e4d33',gx+a,gy+b,3);ball(h*.27,pick(['#4b9a55','#5fae5c']),gx+a,gy+b,h*.72);}
        const glass=solo(new THREE.SphereGeometry(46,24,10,0,TAU,0,Math.PI/2).rotateX(Math.PI/2),'#9fdcff',{transparent:true,opacity:.22,depthWrite:false,in:sectors[sectorOf(gx,gy)]});glass.position.set(gx,gy,3);
        const ux=170,uy=-150;for(let i=0;i<3;i++){const f=i/3*TAU;rod(3.4,1.6,20,'#8a95a8',ux+24*Math.cos(f),uy+24*Math.sin(f),-2);}put(new THREE.SphereGeometry(1,28,14),'#c3ccd8',ux,uy,23,{s:[46,46,9]});put(new THREE.SphereGeometry(1,18,10),'#8ff0c0',ux,uy,29,{s:[18,18,15],glow:true});for(let i=0;i<12;i++){const f=i/12*TAU;ball(2.2,'#ffd75e',ux+42*Math.cos(f),uy+42*Math.sin(f),23,{glow:true});}
        rod(1,1,62,'#dfe4ea',82,-150,-2);box(30,1,18,'#ff8bd0',97.5,-150,41);
        for(const [cx,cy,s,c] of [[84,214,20,'#e0a03a'],[104,222,16,'#7f8a9c'],[86,215,14,'#7f8a9c'],[-92,150,22,'#e0a03a'],[262,150,20,'#7f8a9c']])box(s,s,s,c,cx,cy,cx===86?18:-2,{rz:cx});
        for(const [dx,dy] of [[-150,20],[290,30]]){rod(8,5,32,'#8a95a8',dx,dy,-2);put(new THREE.SphereGeometry(24,18,8,0,TAU,0,1.1).rotateX(-Math.PI/2),'#dfe4ea',dx+11.5,dy,50,{ry:.5});}
      }};
    scenes[id]();
    shadows.forEach((spots,i)=>{if(spots.length)pools(i,spots);});
    for(const [key,list] of lists){const glow=key.endsWith('g'),where=key.slice(0,-1),Kind=glow?THREE.MeshBasicMaterial:THREE.MeshLambertMaterial,mesh=new THREE.Mesh(L.mergeGeometries(list),new Kind({vertexColors:true,side:where==='f'?THREE.FrontSide:THREE.DoubleSide,...(glow?{toneMapped:false}:{})}));list.forEach(g=>g.dispose());(sectors[where]||group).add(mesh);}
    // Layer 1, like everything outside the walls: Run & review 2D leaves it out.
    group.traverse(o=>o.layers.set(1));
    const tick=t=>{for(const m of movers)m(t);};tick(0);
    // Centre the set on custom mats too. A larger mat needs more room between
    // props, without changing the scale of the robot, field or physics.
    function fit(bounds){
      const {x0,y0,x1,y1}=bounds||{x0:0,y0:0,x1:144,y1:144};
      const scale=Math.max(1,(x1-x0)/(2*C),(y1-y0)/(2*C));
      group.scale.setScalar(scale);
      group.position.set((x0+x1)/2-C*scale,(y0+y1)/2-C*scale,0);
    }
    // What stands between the camera and the field steps aside, so a robot is never hidden behind a tree or a wall.
    function look(camera){
      const d=camera.position,k=group.scale.x,x=(d.x-group.position.x)/k-C,y=(d.y-group.position.y)/k-C;
      const flat=Math.hypot(x,y),far=Math.hypot(flat,d.z/k)||1;
      sectors.forEach((g,i)=>{const a=i/8*TAU;g.visible=!(flat>110&&(x*Math.cos(a)+y*Math.sin(a))/far>.35);});}
    return {group,tick,look,fit,animated:movers.length>0,dispose:()=>textures.forEach(t=>t.dispose())};
  }

  // Settings → Appearance → Simulation theme.
  const grid=document.querySelector('#sim-scenes');
  function cards(){for(const b of grid.children){const on=b.dataset.scene===get();b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1;}}
  if(grid){grid.innerHTML=LIST.map(s=>`<button type="button" class="theme-card" role="radio" data-scene="${s.id}"><img class="scene-art" src="assets/scenes/${s.id}.webp" width="480" height="270" loading="lazy" decoding="async" alt=""><span>${s.name}</span></button>`).join('');cards();
    grid.onclick=e=>{const b=e.target.closest('[data-scene]');if(b)set(b.dataset.scene);};
    grid.onkeydown=e=>{const step={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[e.key];if(!step)return;e.preventDefault();const all=[...grid.children],b=all[(all.findIndex(x=>x.dataset.scene===get())+step+all.length)%all.length];set(b.dataset.scene);b.focus();};
    window.addEventListener(KEY,cards);}
  return {KEY,LIST,get,set,build};
})();
