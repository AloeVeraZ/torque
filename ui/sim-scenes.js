/* The Simulation theme (Settings → Appearance): what stands around the 3D field in Simulate and its run videos. All of it is
   drawn here in code, outside the walls and alliance areas, and never touches the physics. Inches, z up, the field's corner at 0. */
window.DeckSimScenes=(()=>{
  'use strict';
  const KEY='torque-sim-scene',C=72,TAU=Math.PI*2;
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

  function build(id,THREE,L,{lite=false,redraw=()=>{}}={}){
    const group=new THREE.Group(),sectors=Array.from({length:8},()=>new THREE.Group()),lists=new Map(),movers=[],m4=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler();group.add(...sectors);
    let seed=7;const rnd=(a=0,b=1)=>{seed=(seed*16807)%2147483647;return a+(b-a)*seed/2147483647;};
    const sectorOf=(x,y)=>(Math.round(Math.atan2(y-C,x-C)/TAU*8)+8)%8;
    // Everything still is baked into one mesh a side and kind, so a scene costs a few draw calls.
    function put(geometry,colour,x,y,z,o={}){let g=geometry.index?geometry.toNonIndexed():geometry.clone();geometry.dispose();for(const k of Object.keys(g.attributes))if(k!=='position')g.deleteAttribute(k);
      const s=o.s||[1,1,1];m4.compose(new THREE.Vector3(x,y,z),q.setFromEuler(e.set(o.rx||0,o.ry||0,o.rz||0)),new THREE.Vector3(...s));g.applyMatrix4(m4);g.computeVertexNormals();
      const c=new THREE.Color(colour),n=g.attributes.position.count,a=new Float32Array(n*3);for(let i=0;i<n;i++)a.set([c.r,c.g,c.b],i*3);g.setAttribute('color',new THREE.BufferAttribute(a,3));
      const key=(o.sector??sectorOf(x,y))+(o.glow?'g':'m');if(!lists.has(key))lists.set(key,[]);lists.get(key).push(g);}
    const up=g=>g.rotateX(Math.PI/2),box=(w,d,h,c,x,y,z=0,o)=>put(new THREE.BoxGeometry(w,d,h).translate(0,0,h/2),c,x,y,z,o),
      rod=(r0,r1,h,c,x,y,z=0,o)=>put(up(new THREE.CylinderGeometry(r1,r0,h,o?.n||8)).translate(0,0,h/2),c,x,y,z,o);
    const solo=(geometry,colour,o={})=>{const m=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:colour,...o}));(o.in||group).add(m);return m;};
    // A curved apron joins the ground to the horizon. The panorama uses two
    // mirrored arcs, with the seams at the sides of the initial view.
    const textures=[],floor=id==='plain'?-24.65:-2;
    function photo(name=id+'-world'){
      const map=new THREE.TextureLoader().load('assets/scenes/'+name+'.webp',redraw);
      map.colorSpace=THREE.SRGBColorSpace;textures.push(map);return map;
    }
    function landscape(){
      const rings=[[0,0,0],[80,0,.025],[160,0,.095],[213,4,.16],[254,22,.31],[282,51,.51],[300,250,1],[320,480,.97]];
      const pos=[],uv=[],idx=[],col=[],N=96;
      for(let j=0;j<rings.length;j++){
        const [r,z,v]=rings[j];
        for(let i=0;i<=N;i++){
          const a=i*TAU/N;
          pos.push(C+Math.cos(a)*r,C+Math.sin(a)*r,z+floor);
          uv.push(Math.abs(2*i/N-1),v);
          const shade=j<2 ? .48 : j===2 ? .74 : 1;col.push(shade,shade,shade);
          const k=j*(N+1)+i;if(j&&i)idx.push(k-N-2,k-1,k,k-N-2,k,k-N-1);
        }
      }
      const g=new THREE.BufferGeometry();
      for(const [name,a,n] of [['position',pos,3],['uv',uv,2],['color',col,3]])g.setAttribute(name,new THREE.Float32BufferAttribute(a,n));
      g.setIndex(idx);
      const sky=solo(g,0xffffff,{map:photo(),vertexColors:true,toneMapped:false});
      sky.frustumCulled=false;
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
    function campus(){
      const fixed={sector:'fixed'},lit={...fixed,glow:true};
      // In the front photograph the atrium is recessed, the wings project
      // toward the lawn, and the east soffit returns to the ground floor.
      // Project each break in that facade onto its own plane, in inches.
      const tex=photo(),pos=[],uv=[],idx=[],fade=[];
      // Continue around to the bridge and river on a second, more distant arc.
      const river=photo('river'),shore=new THREE.CylinderGeometry(870,870,540,112,1,true).rotateX(Math.PI/2);
      const texCoord=shore.attributes.uv;
      for(let i=0;i<texCoord.count;i++){
        const u=texCoord.getX(i),side=u>=.5;
        texCoord.setX(i,side ? .265*Math.abs(Math.cos(2*TAU*u)):.73+.27*Math.abs(Math.sin(2*TAU*u)));
      }
      const far=solo(shore,0xffffff,{map:river,side:THREE.BackSide,toneMapped:false});
      far.position.set(C,C,135);

      const columns=[[0,0],[.023,0],[.31,0],[.39,56],[.58,56],[.666,-16],[.81,-53],[.966,-53],[1,-53]];
      const rows=[0,.14,.30,.54,.76,.87,1];
      rows.forEach((v,j)=>columns.forEach(([u,recess],i)=>{
        const depth=recess*Math.min(1,Math.max(0,(v-.14)/.16));
        const projection=1+depth/760;
        pos.push(C+(u-.5)*445*projection,C+540+depth,floor+12+(v-.124)*445*projection);
        fade.push(1,1,1,u===0||u===1||v===1?0:1);
        uv.push(u,v);
        const k=j*columns.length+i,n=columns.length;
        if(i&&j)idx.push(k-n-1,k-n,k,k-n-1,k,k-1);
      }));
      const g=new THREE.BufferGeometry();g.setIndex(idx);g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
      g.setAttribute('color',new THREE.Float32BufferAttribute(fade,4));
      const front=solo(g,0xffffff,{map:tex,transparent:true,vertexColors:true,toneMapped:false});front.renderOrder=-2;
      // The paved competition area, then three illuminated lawn terraces.
      const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#788ba4';ctx.fillRect(0,0,256,256);
      for(let i=0;i<12000;i++){ctx.fillStyle=i%2?'#ffffff13':'#00000012';ctx.fillRect(rnd(0,256),rnd(0,256),rnd(1,3),1);}
      ctx.fillStyle='#435570';ctx.fillRect(0,0,256,1);ctx.fillRect(0,128,256,1);ctx.fillRect(0,0,1,128);ctx.fillRect(128,128,1,128);
      const tile=new THREE.CanvasTexture(canvas);textures.push(tile);tile.colorSpace=THREE.SRGBColorSpace;tile.wrapS=tile.wrapT=THREE.RepeatWrapping;tile.repeat.set(32,32);
      const plaza=solo(new THREE.PlaneGeometry(2048,2048),0xffffff,{map:tile});plaza.position.set(C,C,floor);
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
      // Sky behind the plaza when orbiting away from the atrium.
      const dome=solo(new THREE.SphereGeometry(1300,32,16),0x538bcb,{side:THREE.BackSide});
      dome.position.set(C,C,0);
      motes(36,0xffda91,25,.21,(p,i,t)=>p.setXYZ(i,C+(i%12-5.5)*34,C+184+63*(i%3),2+5*(i%3)+.7*Math.sin(t+i)));
    }
    const scenes={
      // Championship riser. The game surface stays at zero. The venue
      // floor, drive teams and field staff sit two feet below the deck.
      plain(){
        const floor=-24.65,steel='#778798',skirt='#132032',lit={glow:true,sector:'fixed'},fixed={sector:'fixed'};
        landscape();
        box(152,152,23,skirt,C,C,floor,fixed);
        box(153,153,1,steel,C,C,-1.65,fixed);
        for(const side of [-1,1]){
          const colour=side<0?'#f04049':'#287fff',x=C+side*76,y=C+side*76;
          // Skirt pleats and split red/blue light strips along the audience rail.
          for(let i=-74;i<=74;i+=3){
            box(1,1,21,'#1c2c41',C+i,y,floor+1,fixed);
            box(1,1,21,'#1c2c41',x,C+i,floor+1,fixed);
          }
          for(const end of [-1,1]){
            box(73,1,1.2,colour,C+side*38,C+end*77,-4,lit);
            box(72,1,.5,steel,C+side*38,C+end*77,floor+1,fixed);
          }
          box(1,150,1.2,colour,x+side,C,-4,lit);
          // A separate carpet and two consoles per alliance, facing the mat.
          const desk=C+side*99;
          box(54,97,.04,side<0?'#4c202c':'#152e59',C+side*102,C,floor,fixed);
          for(const lane of [-1,1]){
            const cy=C+lane*23;
            for(const offset of [-14,14]) {
              box(9,2,1,skirt,desk,cy+offset,floor,fixed);
              box(1.5,1.5,33,steel,desk,cy+offset,floor,fixed);
            }
            box(12,34,1.4,skirt,desk,cy,8.3,fixed);
            box(1,34,5,colour,desk-side*5.6,cy,4.6,lit);
            box(5,9,1,'#101522',desk,cy,9.7,fixed);
            box(4,8,.15,'#93c8da',desk,cy,10.7,lit);
            for(const d of [-9,9]){
              box(3,5,1,'#121925',desk+side*2,cy+d,9.7,fixed);
              for(const stick of [-1,1])rod(.55,.55,.5,steel,desk+side*2,cy+d+stick,10.7,fixed);
            }
          }
        }
      },
      roosevelt:campus,
      christmas(){
        landscape();
        motes(470,0xeef7ff,2,.84,(p,i,t,a,b,c)=>p.setXYZ(i,C+210*Math.cos(a*TAU)+6*Math.sin(t+b*9),C+210*Math.sin(a*TAU),180-((b*180+t*(10+c*8))%180)));
      },
      beach(){
        landscape();
        motes(260,0xffd49c,3,.52,(p,i,t,a,b,c)=>p.setXYZ(i,C+(a-.5)*110,C+214+b*10+3*Math.sin(t*1.2+a*4),10+1.4*Math.sin(t*3+c*20)));
      },
      forest(){
        landscape();
        motes(135,0xffda78,2.7,.72,(p,i,t,a,b,c)=>p.setXYZ(i,C+164*Math.cos(a*TAU)+7*Math.sin(t+c*6),C+164*Math.sin(a*TAU),b*90+8*Math.sin(t*.6+a*45)));
      },
      cabin(){
        landscape();
        motes(62,0xff8d33,4,.6,(p,i,t,a,b,c)=>p.setXYZ(i,C+10*(a-.5)+2*Math.sin(t*5+b*7),C+218,19+(c*19+t*(8+b*6))%19));
      },
      space(){
        landscape();
        motes(210,0xd3e9ff,2.5,.86,(p,i,t,a,b,c)=>p.setXYZ(i,C+252*Math.cos(a*TAU+t*.005),C+252*Math.sin(a*TAU+t*.005),54+b*80));
      }
    };
    scenes[id]();
    for(const [key,list] of lists){const glow=key.endsWith('g'),where=key.slice(0,-1),Kind=glow?THREE.MeshBasicMaterial:THREE.MeshLambertMaterial,mesh=new THREE.Mesh(L.mergeGeometries(list),new Kind({vertexColors:true,side:where==='f'?THREE.FrontSide:THREE.DoubleSide,...(glow?{toneMapped:false}:{})}));list.forEach(g=>g.dispose());(sectors[where]||group).add(mesh);}
    // Layer 1, like everything outside the walls: Run & review 2D leaves it out.
    group.traverse(o=>o.layers.set(1));
    const tick=t=>{for(const m of movers)m(t);};tick(0);
    // Centre the set on custom mats too. A larger mat needs more room between
    // props, without changing the scale of the robot, field or physics.
    function fit(bounds){
      const {x0,y0,x1,y1}=bounds||{x0:0,y0:0,x1:144,y1:144};
      if(id==='plain'){
        const sx=(x1-x0)/144,sy=(y1-y0)/144;
        group.scale.set(sx,sy,1);
        group.position.set(x0,y0,0);
        return;
      }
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
