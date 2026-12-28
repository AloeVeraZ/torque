/* The field in 3D with the app's own controls. Field frame: inches, bottom-left
   origin, +X right, +Y up (z up). Empty and DECODE fields use planar physics even in 3D. */
window.DeckSim3D={create(host,options){
  'use strict';
  const L=window.DeckThree,THREE=L.THREE,DEG=Math.PI/180;
  // `video: true` makes a run-video camera: a fixed-size picture with its own copy of the field, drawn only when
  // shoot() asks, either straight down at the whole field (2D, 'top') or following the robot (3D, 'chase').
  options=options||{};const video=!!options.video;let W=options.width||1280,H=options.height||720;
  if(!video)host.classList.add('busy-host');host.innerHTML='<div class="sim-3d-canvas"></div><div class="sim-field-cube view-cube" aria-label="Field view cube"></div><p class="sim-3d-note hint" id="sim-3d-note"></p>';
  const box=host.querySelector('.sim-3d-canvas'),note=host.querySelector('#sim-3d-note');
  const device=window.navigator,lite=!video&&(device.deviceMemory<=4||device.hardwareConcurrency<=4||matchMedia('(pointer:coarse)').matches);
  let renderer;try{renderer=new THREE.WebGLRenderer({antialias:!lite,preserveDrawingBuffer:!!video});}catch{throw Error(video?'Run videos need WebGL, which this device did not provide.':'3D needs WebGL.');}
  if(!video&&options.onUnavailable)renderer.domElement.addEventListener('webglcontextlost',()=>{if(!disposed)options.onUnavailable('The 3D view lost its graphics connection.');},{once:true});
  renderer.setPixelRatio(video||lite?1:Math.min(2,devicePixelRatio||1));box.append(renderer.domElement);if(video)renderer.setSize(W,H,false);
  // Shader errors are not read back: each check waits for the GPU process, and the shaders are three.js's own.
  // PCF shadows: this three.js replaces PCFSoftShadowMap with PCFShadowMap at the first shadow pass, which threw away
  // every shader compiled before it and compiled them all again while drawing.
  renderer.debug.checkShaderErrors=false;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFShadowMap;if(video)renderer.shadowMap.autoUpdate=false;renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.15;
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(40,1,1,3000);camera.layers.enable(1);// 1: what lies outside the field's walls
  camera.up.set(0,0,1);camera.position.set(72,-95,150);
  const top=new THREE.OrthographicCamera(-1,1,1,-1,1,3000);top.up.set(0,1,0);if(video){top.layers.enable(1);camera.fov=50;camera.aspect=W/H;camera.updateProjectionMatrix();}
  const controls=video?null:new L.OrbitControls(camera,renderer.domElement);if(controls){controls.target.set(72,72,0);controls.minPolarAngle=.001;controls.maxPolarAngle=Math.PI/2;controls.enablePan=false;controls.update();}
  // The whole field in view from a direction, whatever the box's shape: the camera backs off along it until every corner of
  // the field (walls included) projects inside the picture. A fixed distance cropped the near corners on narrower boxes
  // (a 16:10 Mac window, a docked side panel). framed: the camera is still where it was put, so a resize refits it.
  let fieldBox=null,framed=true;
  function fitCamera(direction){if(!controls||!fieldBox)return false;const t=controls.target,d=new THREE.Vector3(...direction).normalize(),probe=camera.clone(),corners=[];
    for(const x of [fieldBox.x0,fieldBox.x1])for(const y of [fieldBox.y0,fieldBox.y1])for(const z of [0,fieldBox.z])corners.push(new THREE.Vector3(x,y,z));
    const fits=dist=>{probe.position.copy(d).multiplyScalar(dist).add(t);probe.lookAt(t);probe.updateMatrixWorld();probe.updateProjectionMatrix();return corners.every(c=>{const v=c.clone().project(probe);return Math.abs(v.x)<=.94&&Math.abs(v.y)<=.92&&v.z<1;});};
    let lo=controls.minDistance||10,hi=Math.max(lo*2,controls.maxDistance||600);if(!fits(hi))lo=hi;else for(let i=0;i<24;i++){const mid=(lo+hi)/2;if(fits(mid))hi=mid;else lo=mid;}
    camera.position.copy(d).multiplyScalar(Math.max(lo,hi)).add(t);controls.update();framed=true;return true;}
  const HOME=[0,-1,.26];
  controls?.addEventListener('start',()=>{framed=false;});
  const navigator=video?null:window.DeckRobotModel.viewCube(host.querySelector('.sim-field-cube'),(direction,side,reset)=>{if(reset)return home();if(direction[2]<0)return;const d=[...direction];if(!d[0]&&!d[1])d[0]=-.0001;const distance=Math.min(controls.maxDistance,Math.max(controls.minDistance,camera.position.distanceTo(controls.target)));if(!fitCamera(d)){camera.position.copy(new THREE.Vector3(...d).normalize().multiplyScalar(distance)).add(controls.target);controls.update();}schedule();},{controls,canView:d=>d[2]>=0,orbit:(dx,dy)=>{window.DeckRobotModel.orbitCamera(camera,controls,dx,dy);schedule();}});
  scene.add(new THREE.HemisphereLight(0xffffff,0x8b96a5,2.8),new THREE.AmbientLight(0xffffff,.5));const sun=new THREE.DirectionalLight(0xffffff,1.8);sun.position.set(130,-40,220);scene.add(sun);
  sun.castShadow=true;sun.shadow.mapSize.setScalar(lite?512:1024);sun.shadow.camera.left=-180;sun.shadow.camera.right=180;sun.shadow.camera.top=180;sun.shadow.camera.bottom=-180;sun.shadow.bias=-.0005;sun.shadow.radius=2.5;
  const fieldGroup=new THREE.Group(),overlay=new THREE.Group(),trailGroup=new THREE.Group(),robotGroup=new THREE.Group(),estimateLine=new THREE.LineLoop(new THREE.BufferGeometry(),new THREE.LineDashedMaterial({dashSize:1.5,gapSize:1}));estimateLine.visible=false;estimateLine.frustumCulled=false;scene.add(fieldGroup,overlay,trailGroup,robotGroup,estimateLine);
  let info=null,frame=null,state=null,body=null,raf=0,lastOverlay='',fieldKey='',fieldSequence=0,visual=null,markers=null,disposed=false;
  const markersHost=new THREE.Group(),ballsHost=new THREE.Group(),elementMarkers=new THREE.Group();scene.add(markersHost,ballsHost,elementMarkers);const ballMeshes=new Map(),ballWires=new Map();
  const css=name=>getComputedStyle(options.style||host).getPropertyValue(name).trim()||'#888',color=name=>new THREE.Color(css(name));
  function dispose(object){object.traverse(o=>{o.geometry?.dispose?.();for(const m of [].concat(o.material||[]))m.dispose?.();});}
  // The robot model's geometry belongs to the model module; only drop our own objects.
  function clear(group){for(const c of [...group.children]){group.remove(c);if(c.userData.keep!==true)dispose(c);}}
  const v3=(p,z=0)=>new THREE.Vector3(p.x,p.y,z);
  function prism(points,height,material,z=0){const m=new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(points.map(p=>new THREE.Vector2(p.x,p.y))),{depth:height,bevelEnabled:false}),material);m.position.z=z;return m;}
  function line(points,material,z){const l=new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map(p=>v3(p,z))),material);if(material.isLineDashedMaterial)l.computeLineDistances();return l;}
  // The Simulation theme round the field (ui/sim-scenes.js). It moves only while it can be seen, and Reduce motion holds it still.
  const Scenes=window.DeckSimScenes;let scenery=null,sceneId='',sceneTime=0;
  // BIOBUZZ keeps off-field tape, stock and trays on layer 1. The field
  // model is cached, so always position relative to its original height.
  function venueLevel(){
    if(info.field!=='biobuzz')return;
    fieldGroup.traverse(m=>{
      if(!m.isMesh||m.layers.mask!==2)return;
      m.userData.venueZ??=m.position.z;
      m.position.z=m.userData.venueZ-(sceneId==='championship'&&scenery?24:0);
    });
  }
  function dress(){const id=Scenes?.get()||'plain';if(id===sceneId){scenery?.fit(info.bounds);return;}closeIsland();sceneId=id;if(scenery){scenery.dispose();scene.remove(scenery.group);clear(scenery.group);}scenery=null;try{scenery=id==='plain'?null:Scenes?.build(id,THREE,L,{lite});}catch(e){console.error('The '+id+' theme could not be drawn:',e);}// The field matters more than what stands round it.
    venueLevel();host.dataset.scene=id;if(scenery){scenery.fit(info.bounds);scene.add(scenery.group);}schedule();}
  scene.onBeforeRender=(r,s,cam)=>{if(scenery&&(cam!==top||video))scenery.look(cam);};
  const breeze=video||!Scenes?0:setInterval(()=>{if(scenery?.animated&&!overview&&!topView&&!document.hidden&&box.clientWidth&&!window.DeckMotion?.reduced()){sceneTime+=lite ? .1 : .05;schedule();}},lite?100:50);
  function home(){
    if(!controls||!fieldBox)return;
    const island=sceneId==='roosevelt',span=fieldBox.x1-fieldBox.x0-8;
    camera.fov=island?59:52;camera.updateProjectionMatrix();
    controls.target.z=span*(island ? .40 : .29);
    fitCamera(island?[0,-1,.17]:HOME);
  }
  const dressed=()=>{if(info){const previous=sceneId;dress();if(sceneId==='roosevelt'||previous==='roosevelt'||framed)home();}};if(Scenes)window.addEventListener(Scenes.KEY,dressed);
  async function setField(nextInfo){
    info=nextInfo;scene.background=video?new THREE.Color(0x15181c):color('--bg');if(!info)return;dress();const key=JSON.stringify([info.field,info.bounds]);
    const b=info?.bounds||{x0:0,y0:0,x1:144,y1:144},w=b.x1-b.x0,h=b.y1-b.y0;
    const cx=(b.x0+b.x1)/2,cy=(b.y0+b.y1)/2,span=Math.max(w,h);if(controls){controls.minDistance=span*.25;controls.maxDistance=span*2.15;}camera.near=Math.max(.25,span/200);camera.far=Math.max(3000,span*5);camera.updateProjectionMatrix();
    clear(markersHost);markers=window.DeckFieldArt.hitboxes(info,THREE,L);markersHost.add(markers.group);
    if(key!==fieldKey){fieldKey=key;const sequence=++fieldSequence,temporary=new THREE.Group();clear(fieldGroup);visual=null;clear(ballsHost);ballMeshes.clear();clear(elementMarkers);ballWires.clear();host.dataset.fieldReady='';host.setAttribute('aria-busy','true');
      controls?.target.set(cx,cy,4);camera.position.set(cx,cy-span*1.1,span*1.05);fieldBox={x0:b.x0-4,x1:b.x1+4,y0:b.y0-4,y1:b.y1+4,z:Math.min(24,span*.15)};if(controls)controls.maxDistance=span*3;home();sun.target.position.set(cx,cy,0);scene.add(sun.target);controls?.update();
      try{const next=await window.DeckFieldArt.build3d(temporary,info,THREE,L,{surface:color('--surface').lerp(color('--muted'),.18),line:color('--line-strong')},{own:!!video});if(disposed||sequence!==fieldSequence)return;fieldGroup.add(...temporary.children);visual=next;venueLevel();host.dataset.fieldReady=info.field;host.setAttribute('aria-busy','false');}
      catch(e){if(sequence===fieldSequence){fieldKey='';note.textContent='Field model could not load: '+e.message;host.setAttribute('aria-busy','false');options.onUnavailable?.(note.textContent);}return;}}
    note.textContent=!info?'':info.physics==='3d'?'3D physics':'Flat (2D) physics, shown in 3D';
    lastOverlay='';trailKey='';trailMaterials.themed=false;estimateLine.material.color.copy(color('--warning'));robotModel();warm();schedule();
  }
  // A swerve's modules as the 3D robot draws them with no CAD (swerveFrame), turned each frame to where the simulator steers them.
  let pods=null;
  function robotModel(){
    clear(robotGroup);pods=null;
    // What the robot is drawn as, for the UI tests: its model, a swerve's modules (with their number) or the mecanum frame.
    if(body){const c=body.clone();c.userData.keep=true;robotGroup.add(c);host.dataset.robot='model';return;}
    const f=info?.footprint||{front:10.5,rear:7.5,half:9},sw=swerveLayout();
    if(sw){const g=swerveFrame(f,sw);pods=g.userData.pods;robotGroup.add(g);host.dataset.robot=`swerve ${sw.length}`;}else{robotGroup.add(mecanumFrame(f));host.dataset.robot='mecanum';}
  }
  // A swerve's modules where Setup puts them ([{key, x, y}], inches forward and left of the chassis centre), or null for any other drivetrain.
  function swerveLayout(){const C=window.DeckSimConfig,r=info?.robot;if(!C||!r||C.drives?.[r.drivetrain]?.engine!=='swerve')return null;try{return C.moduleLayout(r);}catch{return null;}}
  // No CAD on a swerve: a frame and a low deck, and each module as a round housing that stands above the deck with its wheel
  // under it and a bar on top along the way the wheel rolls. The modules turn as the simulator steers them (frame.modules,
  // in moduleLayout's order); the ghost keeps them straight.
  function swerveFrame(f,layout,ghost){
    const group=new THREE.Group(),len=f.front+f.rear,mid=(f.front-f.rear)/2,list=[];
    const paint=(token,blend=0)=>ghost?.fill||new THREE.MeshStandardMaterial({color:color(token).lerp(color('--surface'),blend),roughness:.62});
    const rail=paint('--text',.28),motor=paint('--muted'),deck=paint('--surface'),rubber=paint('--text'),accent=paint('--accent');
    const part=(parent,geometry,mat,x,y,z,turn)=>{const mesh=new THREE.Mesh(geometry,mat);mesh.position.set(x,y,z);if(turn)mesh.rotation.set(...turn);parent.add(mesh);
      if(ghost){const edge=new THREE.LineSegments(new THREE.EdgesGeometry(geometry,35),ghost.edge);edge.position.copy(mesh.position);edge.rotation.copy(mesh.rotation);parent.add(edge);}return mesh;};
    const r=Math.max(.8,Math.min(1.6,f.half*.18)),t=.7*r,span=f.half,up=[Math.PI/2,0,0];
    // The deck sits low between the rails, so the housings stand out above it.
    part(group,new THREE.BoxGeometry(len*.9,span*1.8,.16*r),deck,mid,0,r*1.9);
    for(const side of [-1,1]){part(group,new THREE.BoxGeometry(len,t*.6,r*.7),rail,mid,side*(span-.3*t),r*2.1);part(group,new THREE.BoxGeometry(t*.6,span*2,r*.7),side===1?accent:rail,mid+side*(len/2-t*.3),0,r*2.1);}
    for(const m of layout){const pod=new THREE.Group();pod.position.set(m.x,m.y,0);group.add(pod);
      part(pod,new THREE.CylinderGeometry(r,r,t,18),rubber,0,0,r);part(pod,new THREE.CylinderGeometry(.42*r,.42*r,t*1.15,12),motor,0,0,r);
      part(pod,new THREE.CylinderGeometry(1.3*r,1.3*r,1.6*r,24),motor,0,0,r*2.6,up);
      part(pod,new THREE.BoxGeometry(2.2*r,.4*r,.2*r),accent,.25*r,0,r*3.5);
      list.push(pod);}
    // Two short bars form the forward chevron on the deck, visible from overhead.
    for(const side of [-1,1])part(group,new THREE.BoxGeometry(.2*len,.38*r,.2*r),accent,mid+len*.12,side*.06*len,r*2.05,[0,0,-side*.7]);
    group.userData.pods=list;return group;
  }
  // No CAD. Draw a mecanum chassis and its heading within the same collision footprint
  // as the planner. The ghost and the running robot share the same geometry.
  function mecanumFrame(f,ghost){
    const group=new THREE.Group(),len=f.front+f.rear,mid=(f.front-f.rear)/2;
    const paint=(token,blend=0)=>ghost?.fill||new THREE.MeshStandardMaterial({
      color:color(token).lerp(color('--surface'),blend),roughness:.62
    });
    const rail=paint('--text',.28),motor=paint('--muted'),deck=paint('--surface'),rubber=paint('--text'),accent=paint('--accent');
    const part=(geometry,mat,x,y,z)=>{
      const mesh=new THREE.Mesh(geometry,mat);mesh.position.set(x,y,z);group.add(mesh);
      if(ghost){const edge=new THREE.LineSegments(new THREE.EdgesGeometry(geometry,35),ghost.edge);edge.position.copy(mesh.position);group.add(edge);}
      return mesh;
    };
    const box=(l,w,h,...rest)=>part(new THREE.BoxGeometry(l,w,h),...rest);
    const r=Math.min(2.05,len*.19,f.half*.32),t=.86*r,span=f.half-t;
    box(len*.86,span*1.9,.16*r,deck,mid,0,r*.75);
    for(const side of [-1,1]){
      box(len,t*.55,r,rail,mid,side*(span-.3*t),r);
      box(t*.62,span*2,r,side===1?accent:rail,mid+side*(len/2-t*.31),0,r);
      for(const end of [-1,1]){
        const x=mid+end*(len/2-1.25*r),y=side*(f.half-t/2);
        part(new THREE.CylinderGeometry(.46*r,.46*r,span*.52,12),motor,x,side*span*.57,r*1.27);
        part(new THREE.CylinderGeometry(.76*r,.76*r,t*.84,16),rubber,x,y,r);
        part(new THREE.CylinderGeometry(.38*r,.38*r,t,12),accent,x,y,r);
        if(!ghost)for(let i=0;i<10;i++){
          const a=i*Math.PI/5,dx=Math.cos(a),dz=Math.sin(a);
          const roller=part(new THREE.SphereGeometry(1,8,6),motor,x+dx*r*.78,y,r+dz*r*.78);
          roller.scale.set(.21*r,t*.56,.21*r);
          roller.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),new THREE.Vector3(-dz*end*side,1,dx*end*side).normalize());
        }
      }
    }
    box(len*.32,span*.85,.75*r,rail,mid-len*.18,0,1.24*r);
    box(len*.24,span*.62,.1*r,deck,mid-len*.18,0,1.64*r);
    // Two short bars form the forward chevron, visible even from overhead.
    for(const side of [-1,1]){
      const mark=box(.23*len,.38*r,.2*r,accent,mid+len*.2,side*.073*len,1.73*r);
      mark.rotation.z=-side*.7;
      if(ghost)group.children.at(-1).rotation.copy(mark.rotation);
    }
    return group;
  }
  // A new body joins the scene once its shaders have compiled in the background, so a view on screen never stalls on them.
  function setModel(holder){
    body=holder||null;const next=body;if(!next||video||!renderer.compileAsync){robotModel();warm();schedule();return;}
    const trial=new THREE.Scene();trial.add(next.clone());renderer.compileAsync(trial,camera,scene).catch(()=>{}).then(()=>{if(body!==next||disposed)return;robotModel();warm();schedule();});
  }
  // Shaders compile in the background (KHR_parallel_shader_compile) as soon as the field or robot changes, and a
  // hidden view uploads its meshes when the page is idle, so the first picture shown does not stall the page. Each
  // shader's uniforms are read before that upload: the read waits for the GPU process, which is then idle.
  let warming=0;
  function warm(){if(video||!renderer.compileAsync)return;const n=++warming;prepare();Promise.all([renderer.compileAsync(scene,camera),shadowShaders()]).then(()=>{if(n!==warming||disposed)return;for(const p of renderer.info.programs||[])p.getUniforms?.();if(shown())return;(window.requestIdleCallback||setTimeout)(()=>{if(n===warming&&!disposed&&!shown()){prepare();renderer.render(scene,camera);}},{timeout:2000});}).catch(()=>{});}
  // The shadow pass draws every caster with a depth material of its own, which compileAsync does not see. One
  // stand-in per kind of caster (plain or instanced, coloured instances, which side) is compiled the same way, into
  // a target as the shadow map is, so the pass finds its shaders ready. The stand-ins stay, which keeps them cached.
  const standIns=new THREE.Scene(),standInKinds=new Set(),flip={[THREE.FrontSide]:THREE.BackSide,[THREE.BackSide]:THREE.FrontSide,[THREE.DoubleSide]:THREE.DoubleSide};
  function shadowShaders(){
    const fresh=[];scene.traverse(o=>{const m=[].concat(o.material||[])[0];if(!o.isMesh||!o.castShadow||!m)return;const side=m.shadowSide??flip[m.side]??THREE.BackSide,normals=!!o.geometry?.attributes?.normal,key=[!!o.isInstancedMesh,!!o.instanceColor,side,normals].join();
      if(standInKinds.has(key))return;standInKinds.add(key);const g=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3(1,0,0),new THREE.Vector3(0,1,0)]);if(normals)g.computeVertexNormals();
      const material=new THREE.MeshDepthMaterial({side}),stand=o.isInstancedMesh?new THREE.InstancedMesh(g,material,1):new THREE.Mesh(g,material);if(o.instanceColor)stand.setColorAt(0,new THREE.Color());fresh.push(stand);});
    if(!fresh.length)return Promise.resolve();const group=new THREE.Scene();group.add(...fresh);
    const target=new THREE.WebGLRenderTarget(1,1),before=renderer.getRenderTarget();renderer.setRenderTarget(target);const done=renderer.compileAsync(group,sun.shadow.camera,scene);renderer.setRenderTarget(before);
    return done.finally(()=>{standIns.add(...group.children);target.dispose();});
  }
  const planning=()=>!video&&!!(state?.planning??state?.editPose);
  function overlays(){
    const s=state;if(!s)return;const l=s.layout,signature=JSON.stringify([l.zones,l.pins,l.route?.samples?.length,l.route?.length,s.start,info?.footprint,planning()]);if(signature===lastOverlay)return;lastOverlay=signature;clear(overlay);
    const red=new THREE.MeshStandardMaterial({color:color('--danger'),transparent:true,opacity:.45});
    for(const z of l.zones){const p=window.DeckPlanner.polygon(z);
      if(p.length===2){const [a,b]=p,m=new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(b.x-a.x,b.y-a.y),1,3),red);m.position.set((a.x+b.x)/2,(a.y+b.y)/2,1.5);m.rotation.z=Math.atan2(b.y-a.y,b.x-a.x);overlay.add(m);}
      else overlay.add(prism(p,12,red));}
    // The planner draws its legs and pins together in screen space. Runs
    // and recorded videos keep the world-space route to respect occlusion.
    if(!planning()&&l.route?.segments?.length){const indices=window.DeckSimExport.pathIndex(l.route);for(const [i,seg]of l.route.segments.entries()){
      const path=l.pins[indices[i]]?.path,appearance=window.DeckPlanner.pathAppearance(path),points=Array.from({length:41},(_,j)=>{let ps=seg.points;const t=j/40;while(ps.length>1)ps=ps.slice(1).map((p,k)=>({x:ps[k].x+(p.x-ps[k].x)*t,y:ps[k].y+(p.y-ps[k].y)*t}));return ps[0];}),material=appearance.action?new THREE.LineDashedMaterial({color:appearance.color,dashSize:2.2,gapSize:1.2}):new THREE.LineBasicMaterial({color:appearance.color});
      overlay.add(line(points,material,.6));}}
    if(!planning()){
      const pin=new THREE.MeshStandardMaterial({color:color('--accent')}),stop=new THREE.MeshStandardMaterial({color:color('--warning')});
      for(const q of l.pins){const m=new THREE.Mesh(new THREE.CylinderGeometry(1.6,1.6,4,16),q.wait>0?stop:pin);m.rotation.x=Math.PI/2;m.position.set(q.x,q.y,2);overlay.add(m);}
    }
    if(s.start&&info){const c=window.DeckPlanner.body(s.start,info.footprint);overlay.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(c.map(p=>v3(p,.3))),new THREE.LineBasicMaterial({color:color('--muted')})));}
  }
  // The run's trail (and the sensor estimate's) grow with every frame: their lines are replaced on their own, with
  // materials that are kept, so the rest of the overlay is rebuilt (and its shaders compiled) only when the route changes.
  const trailMaterials={};let trailKey='';
  function trails(){
    const t=state?.trail||[],key=`${t.length}|${t.at(-1)?.x}|${t.at(-1)?.y}`;if(key===trailKey)return;trailKey=key;
    trailMaterials.line??=new THREE.LineBasicMaterial();trailMaterials.estimate??=new THREE.LineDashedMaterial({dashSize:2,gapSize:1.5});
    if(!trailMaterials.themed){trailMaterials.themed=true;trailMaterials.line.color.copy(color('--text'));trailMaterials.estimate.color.copy(color('--warning'));}
    for(const c of [...trailGroup.children]){trailGroup.remove(c);c.geometry.dispose();}
    if(t.length>1)trailGroup.add(line(t,trailMaterials.line,.4));const est=t.filter(p=>p.e).map(p=>p.e);if(est.length>1)trailGroup.add(line(est,trailMaterials.estimate,.5));
  }
  function update(nextFrame,nextState){frame=nextFrame;state=nextState||state;schedule();}
  function schedule(){if(!raf&&!video)raf=requestAnimationFrame(render);}
  // Draws now, from inside an animation frame (the run's glide), instead of on the next one.
  function drawNow(){if(raf){cancelAnimationFrame(raf);raf=0;}if(!video)render();}
  let boxSize=null;const lastCamera=new THREE.Matrix4();
  const watch=!video&&typeof ResizeObserver==='function'?new ResizeObserver(()=>{boxSize=null;schedule();}):null;watch?.observe(box);
  const shown=()=>{boxSize??={w:box.clientWidth,h:box.clientHeight};return boxSize.w>0&&boxSize.h>0;};
  // Run & review's 2D: the same scene straight down through the orthographic camera, framed on the field rectangle
  // topView() gives for this canvas ({x0,x1,y0,y1} in inches), so it lines up under the 2D field's labels and route.
  let topView=null;
  // Picking and field editing use the rendered canvas, including its current
  // orbit, zoom and cube orientation. Leave camera gestures to OrbitControls.
  const picker=new THREE.Raycaster();
  function cameraRay(event){
    const r=renderer.domElement.getBoundingClientRect();
    if(!r.width||!r.height||topView||overview)return null;
    camera.updateMatrixWorld();
    picker.setFromCamera({x:2*(event.clientX-r.left)/r.width-1,y:1-2*(event.clientY-r.top)/r.height},camera);
    return picker.ray;
  }
  function fieldPoint(event){
    const ray=cameraRay(event);
    if(!ray||ray.direction.z>=-1e-6)return null;
    const distance=-ray.origin.z/ray.direction.z;
    if(distance<0||distance>camera.far)return null;
    const p=ray.at(distance,new THREE.Vector3());
    return {x:p.x,y:p.y};
  }
  function screenPoint(point){
    const r=renderer.domElement.getBoundingClientRect();
    camera.updateMatrixWorld();
    const p=v3(point,point.z??0).project(camera);
    return {x:r.left+(1+p.x)*r.width/2,y:r.top+(1-p.y)*r.height/2};
  }
  function robotHit(event){
    if(!cameraRay(event))return false;
    robotGroup.updateMatrixWorld(true);
    return picker.intersectObject(robotGroup,true).some(({object})=>{
      if(!object.isMesh)return false;
      for(let o=object;o;o=o.parent)if(!o.visible)return false;
      return true;
    });
  }
  // The planner uses a single projected overlay. All handles and anchors are
  // at the raycast's floor, even if another field element stands above them.
  let guide,guideRoute,guideKey='',projectionKey='';
  const svg=(tag,attrs={},text)=>{
    const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,value] of Object.entries(attrs))n.setAttribute(key,value);
    if(text!==undefined)n.textContent=text;
    return n;
  };
  // Retain the sampled field geometry as the camera moves. Reproject it only on
  // orbit, zoom, resize or actual edits, never just for a scenery animation.
  const projections=[];
  function buildGuide(s){
    const [legs,,labels,controls]=guide.children;
    projections.length=0;legs.replaceChildren();labels.replaceChildren();controls.replaceChildren();
    function place(target,point){
      projections.push(project=>{
        const [x,y]=project(point);
        target.setAttribute('transform',`translate(${x} ${y})`);
      });
    }
    function trace(parent,points,attrs){
      const node=svg('polyline',attrs);
      parent.append(node);
      projections.push(project=>node.setAttribute('points',points.map(project).join(' ')));
      return node;
    }
    function arrow(parent,p,h,stroke,length,offset=0){
      if(!Number.isFinite(h))return;
      const end={x:p.x+Math.cos(h*DEG),y:p.y+Math.sin(h*DEG)};
      const node=svg('path',{class:'sim-heading-arrow',stroke,d:`M${offset} 0H${length}m-5 -3 5 3 -5 3`});
      parent.append(node);
      projections.push(project=>{
        const [x,y]=project(p),[a,b]=project(end);
        node.setAttribute('transform',`translate(${x} ${y}) rotate(${Math.atan2(b-y,a-x)/DEG})`);
      });
    }
    const l=s.layout,route=l.route,planner=window.DeckPlanner,warnings=new Set(s.issues);
    for(const item of route?.unclear||[])warnings.add(item.pin);
    const selected=s.pinIndex,focus=s.curveFocus,muted=' sim-muted-leg';
    const moved=(q,i)=>i===s.movingPin?s.handleOrigin:q;
    const pins=l.pins.map(moved),anchor=i=>i?pins[i-1]:s.start;
    function leg(i,points,draft=false){
      const warning=warnings.has(i),appearance=planner.pathAppearance(pins[i]?.path);
      const classes='sim-path'+(warning?' unclear':appearance.action?' action':'')+
        (draft?' draft':'')+(i===selected?' selected':'')+(focus>=0&&i!==focus?muted:'');
      const node=trace(legs,points,{class:classes,'data-path':i});
      if(!warning)node.style.stroke=appearance.color;
      return warning?'var(--sim-unclear,#ffd60a)':appearance.color;
    }
    const segments=route?.segments||[],indices=segments.length?window.DeckSimExport.pathIndex(route):[];
    const drawn=new Set();
    segments.forEach((seg,j)=>{
      const i=indices[j];
      if(s.movingPin===i||s.movingPin===i-1||i===focus)return;
      const points=Array.from({length:25},(_,j)=>s.bez(seg.points,j/24)),colour=leg(i,points);
      drawn.add(i);
      const path=pins[i]?.path;
      if(path?.rotate&&path.rotate!=='keep'&&!route.nonholonomic&&focus<0){
        for(const t of [.25,.75])arrow(legs,points[(points.length-1)*t],planner.headingAt(seg,t),colour,16);
      }
    });
    for(const [i,pin] of pins.entries()){
      if(drawn.has(i))continue;
      const c=i===selected&&s.controls||pin.path?.controls;
      const knots=c?.length?[anchor(i),...c,pin]:null;
      const points=knots?Array.from({length:49},(_,j)=>s.bez(knots,j/48)):[anchor(i),pin];
      leg(i,points,i!==focus);
    }
    for(const [i,pin] of pins.entries()){
      const active=selected===i,dim=focus>=0&&i!==focus&&i!==focus-1;
      const label=svg('g',{'data-pin':i,class:'sim-pin'+(active?' selected':'')+
        (warnings.has(i)?' unclear':pin.wait>0||pin.action?' stop':'')+(dim?muted:'')});
      label.append(svg('circle',{r:active?12:10}),svg('text',{y:4},i+1));
      labels.append(label);place(label,pin);
      if(!dim&&Number.isFinite(pin.turn))arrow(legs,pin,route?.stops?.[i]?.turn??pin.turn,'var(--text)',22,10);
    }
    const c=s.controls;
    if(!c?.length||selected<0)return;
    const dash={class:'sim-control-guide'};
    trace(controls,[anchor(selected),c[0]],dash);
    trace(controls,[c.at(-1),pins[selected]],dash);
    if(c.length>2)trace(controls,c,dash);
    c.forEach((p,j)=>{
      const handle=svg('g');
      handle.append(svg('circle',{class:'sim-control'+(s.controlIndex===j?' active':''),'data-control':j,r:9}),
        svg('text',{class:'sim-control-letter',y:3.8},String.fromCharCode(65+j)));
      controls.append(handle);place(handle,p);
    });
  }
  function planningGuide(){
    if(!planning()||topView){if(guide)guide.style.display='none';return;}
    if(!guide){
      guide=svg('svg',{'aria-hidden':'true',class:'sim-plan-3d','text-anchor':'middle'});
      guide.innerHTML=`<g class="sim-plan-legs"></g>
        <path fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round"/>
        <g class="sim-stop-numbers"></g><g class="sim-curve-controls"></g>
        <g stroke-linecap="round" stroke-linejoin="round">
          <path stroke="var(--on-accent)" stroke-width="4"/><path stroke="var(--accent)" stroke-width="2"/>
          <g class="sim-turn-handle"><circle r="11" fill="var(--accent)" stroke="var(--on-accent)" stroke-width="1.5"/>
          <path d="M5 -1 A5.2 5.2 0 1 0 4 3 M5 -5 V-1 H1" stroke="var(--on-accent)" stroke-width="2" fill="none"/></g>
        </g>`;
      box.append(guide);
    }
    guide.style.display='';
    const s=state,key=JSON.stringify([lastOverlay,s.pinIndex,s.issues,s.controls,s.controlIndex,s.curveFocus,s.movingPin,s.movingPin!=null&&s.handleOrigin]);
    if(guideRoute!==s.layout.route||guideKey!==key){
      guideRoute=s.layout.route;guideKey=key;projectionKey='';buildGuide(s);
    }
    const view=JSON.stringify([camera.matrixWorld.elements,camera.projectionMatrix.elements,boxSize,s.handle,s.handleOrigin,s.stroke]);
    if(projectionKey===view)return;
    projectionKey=view;
    const v=new THREE.Vector3();
    const project=q=>{
      v.set(q.x,q.y,0).project(camera);
      return [(1+v.x)*boxSize.w/2,(1-v.y)*boxSize.h/2];
    };
    for(const paint of projections)paint(project);
    const [,path,,,turn]=guide.children;
    path.setAttribute('d',s.stroke?.length?'M'+s.stroke.map(project).join('L'):'');
    turn.style.display=s.handle?'':'none';
    if(!s.handle)return;
    const [hx,hy]=project(s.handle),[cx,cy]=project(s.handleOrigin||s.editPose);
    // Leave a reachable grip even when the field is tilted away from us.
    const scale=Math.max(1,36/Math.max(.01,Math.hypot(hx-cx,hy-cy))),x=cx+(hx-cx)*scale,y=cy+(hy-cy)*scale;
    const d=`M${cx} ${cy}L${x} ${y}`;
    turn.children[0].setAttribute('d',d);turn.children[1].setAttribute('d',d);
    turn.children[2].setAttribute('transform',`translate(${x} ${y})`);
  }
  // Keep the field camera in inches and the district camera in metres. Sharing
  // only the renderer keeps the field precise, even after orbiting several km.
  let overview=null;
  const islandToggle=document.createElement('button'),plaza=document.createElement('button');
  if(!video&&window.DeckIsland){
    Object.assign(islandToggle,{type:'button',className:'secondary sim-island-view',textContent:'Explore island'});
    Object.assign(plaza,{type:'button',className:'sim-island-plaza',textContent:'FTC field',title:'Return to the Tata Innovation Center'});
    islandToggle.onclick=()=>overview?closeIsland():openIsland();
    plaza.onclick=()=>{closeIsland();islandToggle.focus({preventScroll:true});};
    host.append(islandToggle,plaza);
    islandToggle.onkeydown=e=>{if(e.key==='Escape')closeIsland();};
  }
  function openIsland(){
    const world=new THREE.Scene(),eye=new THREE.PerspectiveCamera(42,1,2,14000);
    world.background=new THREE.Color(0xbad7e4);
    world.fog=new THREE.Fog(0xbad7e4,3550,6600);
    const sky=new THREE.HemisphereLight(0xe9f3ff,0xa5b2bd,1.28),day=new THREE.DirectionalLight(0xffebcf,2.05);
    sky.position.set(0,0,1);day.position.set(-4,-3,6);
    world.add(sky,day,window.DeckIsland.build(THREE,{lite}));
    if(!lite){
      // This model never moves. Bake one sunlight pass for the entire visit.
      day.target.position.set(0,829,0);world.add(day.target);
      day.position.set(-1600,-370,2400);day.castShadow=true;
      Object.assign(day.shadow.camera,{left:-1900,right:1900,bottom:-1900,top:1900,near:100,far:5100});
      day.shadow.camera.updateProjectionMatrix();day.shadow.mapSize.set(2048,2048);
      day.shadow.normalBias=1.3;day.shadow.bias=-.00015;day.shadow.intensity=.72;
      day.shadow.autoUpdate=false;day.shadow.needsUpdate=true;
      world.traverse(o=>{if(o.isMesh){o.castShadow=o.name!=='East River';o.receiveShadow=true;}});
    }
    controls.enabled=false;
    eye.up.set(0,0,1);eye.position.set(0,-2000,1800);
    const orbit=new L.OrbitControls(eye,renderer.domElement);
    orbit.minDistance=90;orbit.maxDistance=6000;orbit.maxPolarAngle=Math.PI*.45;
    orbit.screenSpacePanning=false;orbit.zoomToCursor=true;
    orbit.addEventListener('change',schedule);
    overview={world,eye,orbit,day};
    host.dataset.island='';islandToggle.textContent='Back to field';schedule();
  }
  function closeIsland(){
    if(!overview)return;
    overview.orbit.dispose();overview.day.shadow.dispose();clear(overview.world);overview=null;
    controls.enabled=!topView;delete host.dataset.island;
    islandToggle.textContent='Explore island';if(!disposed)schedule();
  }
  function renderIsland(){
    const {world,eye,orbit}=overview;
    if(overview.aspect!==camera.aspect){
      const b=window.DeckIsland.bounds,wide=camera.aspect>1.28;
      eye.aspect=overview.aspect=camera.aspect;eye.updateProjectionMatrix();
      orbit.target.set(0,(b.y1+b.y0)/2+(wide?75:315),0);
      const direction=wide?new THREE.Vector3(1,-.28,.72):new THREE.Vector3(.49,-1,1.36);
      // Project both tips of the island and leave room for the field label.
      const tan=Math.tan(eye.fov*Math.PI/360);
      eye.position.copy(orbit.target).add(direction.normalize());eye.lookAt(orbit.target);eye.updateMatrixWorld();
      let distance=0;
      for(const x of [b.x0,b.x1])for(const y of [b.y0,b.y1]){
        const p=new THREE.Vector3(x,y,0).applyMatrix4(eye.matrixWorldInverse);
        distance=Math.max(distance,1+p.z+Math.max(Math.abs(p.x)/eye.aspect,Math.abs(p.y))/(tan*.91));
      }
      eye.position.copy(orbit.target).addScaledVector(direction,distance);orbit.update();
    }
    const distance=eye.position.distanceTo(orbit.target);
    // Bring back atmospheric depth for lower camera angles and zoomed views.
    world.fog.near=distance*.89;world.fog.far=distance+2250;
    renderer.render(world,eye);
    const p=new THREE.Vector3(0,0,0).project(eye);
    plaza.hidden=Math.abs(p.x)>.9||Math.abs(p.y)>.94||Math.abs(p.z)>1;
    plaza.style.left=(1+p.x)*50+'%';plaza.style.top=(1-p.y)*50+'%';
  }
  function setTop(fn){if(fn)closeIsland();topView=fn||null;host.classList.toggle('top',!!topView);if(controls)controls.enabled=!topView;schedule();}
  function render(){
    raf=0;if(video||!host.isConnected||host.hidden||!shown())return;resize();if(overview)return renderIsland();prepare();
    overlay.visible=trailGroup.visible=!topView;
    if(topView){planningGuide();const v=topView();if(!v||v.x1-v.x0<=0||v.y1-v.y0<=0)return;estimateLine.visible=false;const cx=(v.x0+v.x1)/2,cy=(v.y0+v.y1)/2,hw=(v.x1-v.x0)/2,hh=(v.y1-v.y0)/2;
      Object.assign(top,{left:-hw,right:hw,top:hh,bottom:-hh});top.position.set(cx,cy,1000);top.lookAt(cx,cy,0);top.updateProjectionMatrix();renderTop();return;}
    // The view cube is redrawn only when the camera turns (the orbit controls move it by rounding noise every frame).
    controls.update();camera.updateMatrixWorld();if(camera.matrixWorld.elements.some((v,i)=>Math.abs(v-lastCamera.elements[i])>1e-6)){lastCamera.copy(camera.matrixWorld);navigator.update(camera);}planningGuide();renderer.render(scene,camera);
  }
  // Puts the robot, pieces and overlays where the frame shown now has them.
  function prepare(){
    // Update moving props before Three computes the frame's world matrices.
    if(scenery?.animated&&!overview&&!topView)scenery.tick(sceneTime);
    overlays();trails();if(video)renderer.shadowMap.needsUpdate=true;
    const edit=!video&&state?.editPose,t=edit?null:frame?.truth,p=edit||t||state?.start;if(!robotGroup.children.length)robotModel();
    if(p){robotGroup.position.set(p.x,p.y,t?.z||0);robotGroup.rotation.set(0,0,p.heading*DEG);window.DeckRobotModel?.animate(robotGroup,frame);if(pods&&Array.isArray(frame?.modules))pods.forEach((g,i)=>{const a=frame.modules[i];if(Number.isFinite(a))g.rotation.z=a;});if(markers){markers.robot.position.copy(robotGroup.position);markers.robot.rotation.copy(robotGroup.rotation);}}
    markersHost.visible=!!state?.hitboxes;
    const world=frame?.fieldState;
    elementMarkers.visible=markersHost.visible;if(world&&markersHost.visible){const seen=new Set();for(const ball of world.balls){if(['held','stock','scored'].includes(ball.state?.kind))continue;seen.add(ball.id);let line=ballWires.get(ball.id);const radius=Number.isFinite(ball.r)?ball.r:info?.field==='biobuzz'?(ball.color==='yellow'?1.4:1.8):2.5;if(!line){line=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2*radius,2*radius,2*radius)),new THREE.LineBasicMaterial({color:0xff6373,depthTest:false}));line.renderOrder=12;ballWires.set(ball.id,line);elementMarkers.add(line);}line.position.set(ball.pos.x+72,ball.pos.y+72,(ball.z||0)+radius);}for(const [id,line]of ballWires)if(!seen.has(id)){elementMarkers.remove(line);dispose(line);ballWires.delete(id);}}
    if(world&&visual?.handles){L.updateBiobuzzField(visual.handles,world);L.updateBiobuzzElements(visual.elements,world);for(const a of ['red','blue'])if(markers?.trays[a]&&info?.trays?.[a])markers.trays[a].rotation.x=L.hiveTiltAngle(world,a)-info.trays[a].reference;}
    if(world&&info?.field==='decode'){const seen=new Set();for(const ball of world.balls){if(['held','stock','scored'].includes(ball.state?.kind))continue;seen.add(ball.id);let mesh=ballMeshes.get(ball.id);if(!mesh){mesh=new THREE.Mesh(new THREE.SphereGeometry(2.5,16,12),new THREE.MeshStandardMaterial({color:ball.color==='purple'?0x9d68cb:0x64bc70,roughness:.7}));mesh.castShadow=true;mesh.receiveShadow=true;ballMeshes.set(ball.id,mesh);ballsHost.add(mesh);}mesh.position.set(ball.pos.x+72,ball.pos.y+72,Math.max(0,ball.z||0)+2.5);}for(const [id,mesh]of ballMeshes)if(!seen.has(id)){ballsHost.remove(mesh);dispose(mesh);ballMeshes.delete(id);}}
    const e=!edit&&frame?.estimate;estimateLine.visible=!!(e&&info);if(estimateLine.visible){const c=window.DeckPlanner.body(e,info.footprint),pos=estimateLine.geometry.attributes.position;
      if(pos?.count===c.length){c.forEach((q,i)=>pos.setXYZ(i,q.x,q.y,7));pos.needsUpdate=true;}else estimateLine.geometry.setFromPoints(c.map(q=>v3(q,7)));estimateLine.computeLineDistances();}
    beams();previewGhost();
  }
  // ---------------------------------------------------------------- route preview ghost
  // Plan → Paths preview: a see-through robot drives the planned route without physics. With an imported model it is
  // that model itself, faded (the same meshes, not a blocky stand-in); without one, a pushbot chassis. At pins it acts out the action with
  // see-through pieces: shots arc to the goal, the intake side glows and pulls pieces in, a pause rings the floor.
  // One hologram blue in both themes: the theme accent is near black in light mode, which reads as solid, not see-through.
  const GHOST=0x5cc8ff,previewGroup=new THREE.Group(),previewFx=new THREE.Group();scene.add(previewGroup,previewFx);
  let previewKey='',fx=null;
  function ghostLook(){const accent=new THREE.Color(GHOST);return {fill:new THREE.MeshStandardMaterial({color:accent,emissive:accent,emissiveIntensity:.4,transparent:true,opacity:.26,depthWrite:false,roughness:.85}),
    edge:new THREE.LineBasicMaterial({color:accent,transparent:true,opacity:.55,depthWrite:false})};}
  // The model's surface sampled into cubes about 1/14 of its largest size: a low-poly copy that stays cheap to draw.
  function blocks(holder,look){
    holder.updateMatrixWorld(true);const inv=holder.matrixWorld.clone().invert(),size=new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3()),cell=Math.max(.75,Math.max(size.x,size.y,size.z)/14);
    const cells=new Map(),m=new THREE.Matrix4(),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),mark=(x,y,z)=>{const k=[Math.floor(x/cell),Math.floor(y/cell),Math.floor(z/cell)];cells.set(k.join(),k);};
    let triangles=0;holder.traverse(o=>{if(o.isMesh&&o.geometry?.attributes?.position)triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;});
    const stride=3*Math.max(1,Math.ceil(triangles/300000));
    holder.traverse(o=>{if(!o.isMesh||!o.geometry?.attributes?.position)return;m.multiplyMatrices(inv,o.matrixWorld);const pos=o.geometry.attributes.position,idx=o.geometry.index,count=idx?idx.count:pos.count,at=i=>idx?idx.getX(i):i;
      for(let i=0;i+2<count;i+=stride){a.fromBufferAttribute(pos,at(i)).applyMatrix4(m);b.fromBufferAttribute(pos,at(i+1)).applyMatrix4(m);c.fromBufferAttribute(pos,at(i+2)).applyMatrix4(m);
        const n=Math.min(24,Math.ceil(Math.max(a.distanceTo(b),b.distanceTo(c),c.distanceTo(a))/(cell*.5)));
        for(let u=0;u<=n;u++)for(let v=0;v<=n-u;v++){const p=n?u/n:0,q=n?v/n:0;mark(a.x+(b.x-a.x)*p+(c.x-a.x)*q,a.y+(b.y-a.y)*p+(c.y-a.y)*q,a.z+(b.z-a.z)*p+(c.z-a.z)*q);}}});
    const group=new THREE.Group(),list=[...cells.values()];if(!list.length)return group;
    const cube=Object.assign(new THREE.InstancedMesh(new THREE.BoxGeometry(cell*.94,cell*.94,cell*.94),look.fill,list.length),{frustumCulled:false}),place=new THREE.Matrix4(),corners=new THREE.EdgesGeometry(new THREE.BoxGeometry(cell,cell,cell)).attributes.position.array,lines=new Float32Array(list.length*corners.length);
    list.forEach(([i,j,k],n)=>{const x=(i+.5)*cell,y=(j+.5)*cell,z=(k+.5)*cell;cube.setMatrixAt(n,place.makeTranslation(x,y,z));for(let r=0;r<corners.length;r+=3){lines[n*corners.length+r]=corners[r]+x;lines[n*corners.length+r+1]=corners[r+1]+y;lines[n*corners.length+r+2]=corners[r+2]+z;}});
    const outline=new THREE.BufferGeometry();outline.setAttribute('position',new THREE.BufferAttribute(lines,3));
    group.add(cube,new THREE.LineSegments(outline,look.edge));return group;
  }
  // The model itself, see-through: its own meshes (the geometry is shared, not copied) as they stand now, each with a
  // faded copy of its material. Writing depth keeps it a clean shell instead of every inner face showing through.
  let ghostMaterials=[];
  function seeThrough(holder){
    holder.updateMatrixWorld(true);const inv=holder.matrixWorld.clone().invert(),group=new THREE.Group(),made=new Map();group.userData.keep=true;
    const fade=m=>{if(!m)return m;if(!made.has(m)){const c=m.clone();c.transparent=true;c.opacity=.4;c.depthWrite=true;made.set(m,c);}return made.get(m);};
    const shown=o=>{for(let p=o;p&&p!==holder.parent;p=p.parent)if(p.visible===false)return false;return true;};
    holder.traverse(o=>{if(!o.isMesh||o.isInstancedMesh||o.isSkinnedMesh||!o.geometry?.attributes?.position||!shown(o))return;
      const mesh=new THREE.Mesh(o.geometry,Array.isArray(o.material)?o.material.map(fade):fade(o.material));mesh.matrixAutoUpdate=false;mesh.matrix.multiplyMatrices(inv,o.matrixWorld);mesh.frustumCulled=false;group.add(mesh);});
    ghostMaterials=[...made.values()];return group;}
  function ghostBody(){const f=info?.footprint||{front:9,rear:9,half:9},key=JSON.stringify([body?.uuid||'',f,body?'':info?.robot?.drivetrain||'',body?'':swerveLayout()]);if(key===previewKey)return;previewKey=key;
    clear(previewGroup);for(const m of ghostMaterials)m.dispose();ghostMaterials=[];const look=ghostLook();
    // (A model with nothing to draw, or still loading, falls back to its coarse blocks.)
    const copy=body?seeThrough(body):null;const sw=body?null:swerveLayout();previewGroup.add(copy?.children.length?copy:body?blocks(body,look):sw?swerveFrame(f,sw,look):mecanumFrame(f,look));previewGroup.traverse(o=>{o.renderOrder=9;});
    for(const v of Object.values(fx||{}))v.dispose();const accent=new THREE.Color(GHOST),see=o=>new THREE.MeshBasicMaterial({color:accent,transparent:true,depthWrite:false,...o});
    fx={piece:new THREE.SphereGeometry(1.8,10,8),ring:new THREE.RingGeometry(.92,1,48),torus:new THREE.TorusGeometry(2.6,.35,6,20),slab:new THREE.BoxGeometry(1,1,1),
      solid:see({opacity:.45}),glow:see({opacity:.2,side:THREE.DoubleSide}),pulse:see({side:THREE.DoubleSide}),
      line:new THREE.LineDashedMaterial({color:accent,transparent:true,opacity:.7,dashSize:2,gapSize:1.4,depthWrite:false})};}
  function previewGhost(){
    // The effects share fx's geometry and materials; only each frame's aim arcs are their own.
    for(const o of [...previewFx.children]){previewFx.remove(o);if(o.isLine)o.geometry.dispose();}
    const q=state?.preview||(!video&&state?.editGhost);previewGroup.visible=!!q;if(!q)return;ghostBody();
    previewGroup.position.set(q.x,q.y,0);previewGroup.rotation.set(0,0,q.heading*DEG);
    const a=q.act;if(!a)return;const h=q.heading*DEG,c=Math.cos(h),s=Math.sin(h),f=q.fp||info?.footprint||{front:9,rear:9,half:9},at=(ox,oy)=>({x:q.x+ox*c-oy*s,y:q.y+ox*s+oy*c});
    const k=a.progress??(performance.now()/900)%1,keep=o=>{o.renderOrder=10;previewFx.add(o);return o;},mesh=(g,m)=>keep(new THREE.Mesh(g,m));
    // Anything with no picture of its own (a pause, a ramp, a turret angle, a moving part, the team's own action) rings the floor.
    if(!['intake','shoot','spin','aim'].includes(a.kind)){const ring=mesh(fx.ring,fx.pulse);fx.pulse.opacity=.5*(1-k);ring.scale.setScalar(Math.max(f.front,f.rear,f.half)+2+4*k);ring.position.set(q.x,q.y,.4);}
    if(a.kind==='intake')for(const side of a.intakes){const along=side==='front'||side==='back',sign=side==='front'||side==='left'?1:-1,edge=along?(sign>0?f.front:f.rear):f.half,span=along?2*f.half:f.front+f.rear;
      const o=along?at(sign*(edge+1.5),0):at((f.front-f.rear)/2,sign*(edge+1.5)),slab=mesh(fx.slab,fx.glow);slab.scale.set(along?3:span,along?span:3,4);slab.position.set(o.x,o.y,2.5);slab.rotation.set(0,0,h);
      for(let n=0;n<2;n++){const t=(k*2+n/2)%1,out=edge+12*(1-t),p=along?at(sign*out,(n?-1:1)*f.half*.4*(1-t)):at((n?-1:1)*f.half*.4*(1-t),sign*out),ball=mesh(fx.piece,fx.solid);ball.position.set(p.x,p.y,1.8);}}
    if(a.kind==='shoot'||a.kind==='aim'||a.kind==='spin')for(const sh of a.shooters){const [ox,oy]=window.DeckMechanisms.mountOffset(sh.mount,a.dims),o=at(ox,oy),dir=h+(sh.facing??0)*DEG;
      const goal=sh.facing===null&&a.target?{...a.target,z:22}:{x:o.x+Math.cos(dir)*48,y:o.y+Math.sin(dir)*48,z:2},from=new THREE.Vector3(o.x,o.y,12),to=new THREE.Vector3(goal.x,goal.y,goal.z),rise=Math.max(8,from.distanceTo(to)*.3);
      const arc=t=>from.clone().lerp(to,t).setZ(from.z+(to.z-from.z)*t+4*rise*t*(1-t));
      if(a.kind==='spin'){const spin=mesh(fx.torus,fx.solid);spin.position.copy(from);spin.rotation.set(Math.PI/2,0,dir+performance.now()/120);continue;}
      keep(new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({length:25},(_,j)=>arc(j/24))),fx.line)).computeLineDistances();
      if(a.kind==='shoot')for(let n=0;n<3;n++){const ball=mesh(fx.piece,fx.solid);ball.position.copy(arc((k*3+n/3)%1));}}
  }
  // ---------------------------------------------------------------- run video cameras
  const follow={};
  // Where each shooter points while the robot spins up, aims or shoots: from its spot on the robot along its
  // turret (or fixed facing) to the goal it points at, if one is within 25° of that line (sim-cameras.js).
  const aims=()=>window.DeckCameras.aims(frame,state?.aim);
  // A beam along each shooter's aim: amber while it spins up or turns, green once it is ready and on target.
  const beamGroup=new THREE.Group(),beamParts=[];scene.add(beamGroup);let beamList=[];
  function beams(){
    const list=beamList=aims();beamGroup.visible=list.length>0;
    list.forEach((b,n)=>{let p=beamParts[n];if(!p){const bar=new THREE.BoxGeometry(1,.7,.7);bar.translate(.5,0,0);p={bar:new THREE.Mesh(bar,new THREE.MeshBasicMaterial({transparent:true,opacity:.75,depthWrite:false})),end:new THREE.Mesh(new THREE.SphereGeometry(1.6,16,10),new THREE.MeshBasicMaterial({transparent:true,opacity:.85,depthWrite:false}))};p.bar.renderOrder=p.end.renderOrder=11;beamGroup.add(p.bar,p.end);beamParts[n]=p;}
      const hex=b.on?0x49cbb3:0xf2bc62;p.bar.material.color.setHex(hex);p.end.material.color.setHex(hex);p.bar.visible=p.end.visible=true;
      p.bar.position.set(b.x,b.y,13);p.bar.rotation.set(0,0,b.dir);p.bar.scale.set(b.len,1,1);p.end.position.set(b.x+Math.cos(b.dir)*b.len,b.y+Math.sin(b.dir)*b.len,13);});
    for(const p of beamParts.slice(list.length)){p.bar.visible=p.end.visible=false;}
  }
  // A beam passing within 10 in of a camera at P would fill its picture with a blur of colour, so that picture leaves
  // it out (a camera riding the turret, or trailing the robot as the turret swings past). No P draws every beam.
  function beamsFrom(P){
    beamList.forEach((b,n)=>{const p=beamParts[n],dx=Math.cos(b.dir)*b.len,dy=Math.sin(b.dir)*b.len,k=P?Math.max(0,Math.min(1,((P[0]-b.x)*dx+(P[1]-b.y)*dy)/(dx*dx+dy*dy||1))):0;
      p.bar.visible=p.end.visible=!P||Math.hypot(b.x+dx*k-P[0],b.y+dy*k-P[1],13-P[2])>10;});
  }
  // Straight down, a shadow lies beside what casts it and reads as a part of its own, so the sun casts none there.
  function renderTop(){const map=renderer.shadowMap,auto=map.autoUpdate;map.autoUpdate=false;if(!sun.shadow.map)map.needsUpdate=true;sun.shadow.intensity=0;renderer.render(scene,top);sun.shadow.intensity=1;map.autoUpdate=auto;}
  // The orthographic camera straight above the field, fitted to a picture of the given shape.
  function fitTop(aspect,margin){const b=info?.bounds||{x0:0,y0:0,x1:144,y1:144},cx=(b.x0+b.x1)/2,cy=(b.y0+b.y1)/2,hh=Math.max((b.y1-b.y0)/2,(b.x1-b.x0)/2/aspect)*margin;
    Object.assign(top,{left:-hh*aspect,right:hh*aspect,top:hh,bottom:-hh});top.position.set(cx,cy,1000);top.lookAt(cx,cy,0);top.updateProjectionMatrix();}
  // The follow camera: behind the robot and above it, turning with it (smoothly, so turning on the spot does not
  // whip the picture round). While the robot spins up, aims or shoots, and for 2 s after, the camera swings
  // behind the robot towards the goal and pulls up, so the robot, its aim and where the pieces land are all in view.
  // A robot that has stood still for 1.5 s (parked, or waiting) is seen from further back and higher up. It keeps
  // out of the walls, the hive, the flowers and the robot, and does not film the robot through them, moving round
  // them as it goes (mainLive). (sim-cameras.js has the follow camera's own description: it is camera 1 of the Video
  // workspace.) A replay hands in each picture's pose, worked out over the whole run.
  let camFor=null,camField=null,camRig=null;
  // A replay can carry an old camera track. Keep its near plane clear of the mat even
  // if that track dips below it, without changing the shared position in the recording.
  function setPose(pose){
    camera.fov=pose.fov||50;camera.updateProjectionMatrix();
    camera.position.set(pose.p[0],pose.p[1],Math.max(camera.near+.1,pose.p[2]));
    camera.lookAt(...pose.l);
  }
  function chase(dt,pose){
    const K=window.DeckCameras;
    if(!pose){if(camFor?.info!==info||camFor?.aim!==state?.aim||camFor?.body!==body){camFor={info,aim:state?.aim,body};camField=K.field(info);camRig=K.rig({footprint:info?.footprint,robot:info?.robot,mechanisms:info?.mechanisms,aim:state?.aim,turrets:body?.userData?.kin?.turrets});}
      pose=K.mainLive(follow,{frame,start:state?.start,aim:state?.aim,footprint:info?.footprint,bounds:info?.bounds,field:camField,rig:camRig},dt);}
    if(pose)setPose(pose);
  }
  // Draws the next picture of a run video `dt` seconds after the last, from above ('top') or following the robot
  // ('chase', with `pose` when the camera was worked out ahead). The follow camera has the whole field from above in
  // its corner; `inset` says where, to frame it.
  function shoot(nextFrame,nextState,dt,view='chase',pose){if(!window.DeckMotion?.reduced())sceneTime+=dt||0;
    frame=nextFrame;state=nextState||state;prepare();renderer.setScissorTest(false);renderer.setViewport(0,0,W,H);
    if(view==='top'){fitTop(W/H,1.06);renderTop();return {canvas:renderer.domElement,inset:null};}
    camera.fov=pose?.fov||50;camera.aspect=W/H;camera.updateProjectionMatrix();chase(dt,pose);beamsFrom(camera.position.toArray());renderer.render(scene,camera);
    const s=Math.round(H*.3),pad=Math.round(H*.03);fitTop(1,1.04);beamsFrom(null);renderer.setScissorTest(true);renderer.setScissor(W-s-pad,pad,s,s);renderer.setViewport(W-s-pad,pad,s,s);renderTop();renderer.setScissorTest(false);renderer.setViewport(0,0,W,H);
    return {canvas:renderer.domElement,inset:{x:W-s-pad,y:H-s-pad,size:s}};
  }
  // The Video workspace: one picture of the run seen by several cameras, each in its own rectangle of the canvas
  // ([x, y, w, h] from the top left). A shot is a camera pose ({p, l, fov}), or top: true for the whole field from
  // above; inset: true adds that top view in the corner, as the follow camera's videos have it.
  function picture(nextFrame,nextState,shots){
    // The editor can seek or draw the same source frame from several cameras.
    sceneTime=window.DeckMotion?.reduced()?0:nextFrame?.time||0;
    frame=nextFrame;state=nextState||state;prepare();renderer.setScissorTest(true);
    // guides: false leaves out what is drawn for the planner's eyes, not the audience's: the shooters' aim beams, the
    // planned route with its pins, the driven trail and the sensor estimate, and the collision outlines.
    const plain=state?.guides===false;trailGroup.visible=!plain;overlay.visible=!plain;if(plain){beamGroup.visible=false;estimateLine.visible=false;markersHost.visible=false;elementMarkers.visible=false;}
    for(const s of shots){const [x,y,w,h]=s.rect,yb=H-y-h;renderer.setViewport(x,yb,w,h);renderer.setScissor(x,yb,w,h);
      if(s.top){fitTop(w/h,1.06);beamsFrom(null);renderTop();continue;}
      camera.aspect=w/h;setPose(s.pose);beamsFrom(camera.position.toArray());renderer.render(scene,camera);
      if(s.inset){const size=Math.round(h*.3),pad=Math.round(h*.03),ix=x+w-size-pad,iy=yb+pad;fitTop(1,1.04);beamsFrom(null);renderer.setViewport(ix,iy,size,size);renderer.setScissor(ix,iy,size,size);renderTop();s.insetRect={x:ix,y:y+h-pad-size,size};}}
    renderer.setScissorTest(false);renderer.setViewport(0,0,W,H);return renderer.domElement;
  }
  // A video camera's picture size.
  function size(w,h){if(!video||(w===W&&h===H))return;W=w;H=h;renderer.setSize(W,H,false);}
  function resize(){shown();const w=Math.max(1,boxSize.w),h=Math.max(1,boxSize.h),size=renderer.getSize(new THREE.Vector2());if(size.x!==w||size.y!==h){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();if(framed&&controls)fitCamera(camera.position.clone().sub(controls.target).toArray());}}
  controls?.addEventListener('change',schedule);
  const themeObserver=new MutationObserver(()=>{if(info)setField(info);});themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});const scheme=matchMedia('(prefers-color-scheme: dark)'),themeChanged=()=>{if(info)setField(info);};scheme.addEventListener('change',themeChanged);
  return {closeIsland,fieldPoint,screenPoint,robotHit,setField,setModel,setTop,update,draw:drawNow,shoot,picture,size,canvas:()=>renderer.domElement,resize:()=>{boxSize=null;schedule();},dispose(){disposed=true;closeIsland();scenery?.dispose();clearInterval(breeze);if(Scenes)window.removeEventListener(Scenes.KEY,dressed);fieldSequence++;cancelAnimationFrame(raf);watch?.disconnect();themeObserver.disconnect();scheme.removeEventListener('change',themeChanged);navigator?.dispose();controls?.dispose();clear(scene);renderer.dispose();renderer.forceContextLoss();host.replaceChildren();}};
}};
