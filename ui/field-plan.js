(function(root,factory){
  const node=typeof module==='object'&&module.exports;
  // Last season's drawing is looked up when it is asked for: it may load later, or not be there. A broken file still throws.
  const last=node?()=>{try{return require('./field-last-season.js');}catch(e){if(e.code==='MODULE_NOT_FOUND'&&/field-last-season/.test(e.message.split('\n')[0]))return null;throw e;}}:()=>root.DeckFieldLastSeason;
  const plan=factory(node?require('./field-biobuzz.js'):root.DeckFieldBiobuzz,last);if(node)module.exports=plan;else root.DeckFieldPlan=plan;
})(typeof globalThis==='object'?globalThis:this,(F,lastSeason)=>{
  'use strict';
  // The field from above, for the route planner: one list of shapes, drawn as SVG on the page and on a canvas for the flat picture.
  //
  // The list: bottom of the stack first, field inches, origin at the field's bottom-left corner, y up. Each entry becomes one path:
  //   {role, areas:[[[x,y],...],...], lines:[[[x,y],...],...], circles:[[x,y,r],...]}
  // areas are closed and circles full, filled together even-odd, so one inside another is a hole and two that overlap cancel out
  // (put those in two entries). lines are open and only stroked. At least one of the three. The role alone decides the look.
  // field-last-season.js makes the same list for its field.

  // role: [fill, its opacity, line, its opacity, line width in inches]. Widths are inches, so thin lines fade out by themselves
  // on a small screen and come back when zoomed in. What stands on the floor is filled; what hangs overhead is seen through.
  const ROLES={
    floor:['floor',1],seam:['',0,'line',.13,.83],teeth:['',0,'line',.38,.13],
    'tape-red':['red',.85],'tape-blue':['blue',.85],'tape-white':['white',.8],'zone-red':['red',.1],'zone-blue':['blue',.1],
    wall:['wall',1],corner:['solid',1,'line',.8,.15],
    solid:['solid',1,'line',1,.3],'solid-red':['red',.45,'red',1,.35],'solid-blue':['blue',.45,'blue',1,.35],post:['wall',1,'line',.6,.12],
    over:['line',.16,'line',.6,.18],'over-red':['red',.22,'red',.6,.15],'over-blue':['blue',.22,'blue',.6,.15],
    clear:['line',.07,'line',.45,.12],panel:['honey',.25,'honey',.6,.15],comb:['',0,'honey',.6,.1],
    'flower-ring':['gold',1],'flower-hole':['wall',1],backstop:['purple',1],tag:['white',.1,'line',.4,.1]
  };
  // The page's colours follow the theme and the App colour. Gold and purple are mixed from tokens that stand for no state.
  const mix=(a,part,b)=>`color-mix(in srgb, var(--${a}) ${part}%, var(--${b}))`;
  const THEME={floor:mix('surface',93,'text'),line:'var(--quiet)',solid:mix('quiet',65,'surface'),wall:mix('field',55,'bg'),white:'var(--text)',
    red:'var(--red)',blue:'var(--blue)',gold:mix('series-4',80,'surface'),honey:mix('series-4',65,'muted'),purple:mix('red',45,'blue')};
  // The flat picture lies on a 3D floor or in a run video, where no theme reaches it: the real things' colours, matte.
  const {tiles,wall,zones,tape,hive,flower}=F;
  const MATTE={floor:tiles.color,line:'#4a4a4a',solid:'#c4c6c8',wall:wall.rail.color,white:'#ececec',red:tape.color.red,blue:tape.color.blue,gold:flower.colors.top,honey:hive.panel.colors.base,purple:flower.colors.backstop};

  const C=F.SIZE/2,mirror=[-1,1];
  const box=(x0,y0,x1,y1)=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]],rect=r=>box(r.x0,r.y0,r.x1,r.y1);
  // Corners given as [x, y, radius], rounded with a few points.
  const round=list=>list.flatMap(([x,y,r],i)=>{
    const to=([a,b])=>{const d=Math.hypot(a-x,b-y);return [(a-x)/d,(b-y)/d];},p=to(list.at(i-1)),q=to(list[(i+1)%list.length]);
    const cut=r/Math.tan(Math.acos(p[0]*q[0]+p[1]*q[1])/2);
    return [0,.25,.5,.75,1].map(t=>[0,1].map(k=>[x,y][k]+cut*((1-t)**2*p[k]+t*t*q[k])));
  });
  function biobuzz(){
    const list=[],add=(role,parts)=>list.push({role,...parts});
    // Floor out to the walls, so the page's own 24 in grid never shows beside the real 23.55 in seams.
    const {inside:i,outside:o}=wall,run=[0,1,2,3,4,5].flatMap(n=>F.seam().map(([s,d])=>[C+(n-3)*tiles.pitch+s,d]));
    add('floor',{areas:[rect(i)]});
    add('seam',{lines:tiles.seams.flatMap(v=>[[[v,i.y0],[v,i.y1]],[[i.x0,v],[i.x1,v]]])});
    add('teeth',{lines:tiles.seams.flatMap(v=>[run.map(([s,d])=>[s,v+d]),run.map(([s,d])=>[v-d,s])])});
    for(const a of ['red','blue']){
      add('zone-'+a,{areas:[rect(zones.loading[a].rect)]});
      add('tape-'+a,{areas:[...zones.loading[a].strips,zones.garden[a].rect].map(rect)});
    }
    add('wall',{areas:[rect(o),rect(i)]});
    const k=wall.corner.size;add('corner',{areas:[o.x0,o.x1-k].flatMap(x=>[o.y0,o.y1-k].map(y=>box(x,y,x+k,y+k)))});

    // HIVE frame. A leg stands on the floor and ends overhead: up to 18 in, a robot's starting height (M R102), it is drawn solid.
    const {frame,panel,tray}=hive,{bottom,top}=frame.leg,h=frame.tube/2,bar=frame.footBar,at=z=>bottom.map((v,n)=>v+(top[n]-v)*(z-bottom[2])/(top[2]-bottom[2]));
    const tube=([ax,ay],[bx,by],w=h)=>{const d=Math.hypot(bx-ax,by-ay),u=(by-ay)/d*w,v=(ax-bx)/d*w;return [[ax+u,ay+v],[bx+u,by+v],[bx-u,by-v],[ax-u,ay-v]];};
    const legs=(from,to)=>mirror.flatMap(x=>mirror.map(y=>tube(...[from,to].map(p=>[C+x*p[0],C+y*p[1]])))),HIT=at(18);
    for(const x of mirror){
      add('solid',{areas:[box(C+x*(bar.outerX-bar.flange),C-frame.depth/2,C+x*bar.outerX,C+frame.depth/2)],
        lines:[mirror.map(y=>[C+x*(bar.outerX-bar.upright*(bottom[0]-top[0])/(top[2]-bottom[2])),C+y*frame.depth/2])]}); // the upright leans in with the legs
    }
    add('solid',{areas:legs(bottom,HIT)});
    const [fx,fy]=frame.foot.size;add('post',{areas:mirror.flatMap(x=>mirror.map(y=>box(C+x*bottom[0]-fx/2,C+y*bottom[1]-fy/2,C+x*bottom[0]+fx/2,C+y*bottom[1]+fy/2)))});
    add('over',{areas:legs(HIT,top)});

    // The honeycomb panels lean in, so from above they are thin bands. Hexagons only at their ends, as on the real ones; where they sit is est, IG 8.1.
    const face=(x,t,s)=>[C+x,C+s*(panel.offset.bottom+(panel.offset.top-panel.offset.bottom)*t)],{bottom:pb,top:pt}=panel.halfWidth,hex=panel.hexAcross/Math.sqrt(3);
    for(const s of mirror){
      add('panel',{areas:[[face(-pb,0,s),face(pb,0,s),face(pt,1,s),face(-pt,1,s)]]});
      add('comb',{areas:mirror.flatMap(x=>[[12.9,2],[11.25,2],[12.075,2+1.5*hex],[10.425,2+1.5*hex]].map(([cx,cy])=>
        [0,1,2,3,4,5].map(n=>{const a=(n+.5)*Math.PI/3;return face(x*(cx+hex*Math.cos(a)),(cy+hex*Math.sin(a))/panel.height,s);})))});
    }
    const bl=frame.crossbar.length/2,bs=frame.crossbar.size/2;add('over',{areas:[box(C-bl,C-bs,C+bl,C+bs)]});

    // Trays at their starting tilt. The two CELLS of a tray are the same part; the tilt alone makes the raised one look unlike the lowered one.
    for(const a of ['red','blue']){
      const to=(x,y,z)=>F.trayToField(a,[x,y,z]).slice(0,2),up=hive.start[a]==='north'?1:-1,arm=tray.arm,half=arm.innerGap/2+arm.thickness,[ay,az]=arm.outline.reduce((m,p)=>p[0]>m[0]?p:m);
      const bt=tray.baseTube,bz=tray.floor+bt.h,house=(outline,y)=>round(outline).map(([x,v])=>to(x,y,tray.floor+v));
      add('over',{areas:mirror.map(s=>[[-1,0],[1,0],[1,1],[-1,1]].map(([x,e])=>to(x*bt.size/2,s*(tray.end-e*bt.length),bz)))});
      add('over',{areas:[[[-half,-ay],[half,-ay],[half,ay],[-half,ay]].map(([x,y])=>to(x,y,az))]});
      for(const s of [-up,up]){
        const {sticker,y:ty}=F.tags,edge=y=>s*y;
        add('tag',{areas:[[[-1,-sticker.belowCenter],[1,-sticker.belowCenter],[1,sticker.aboveCenter],[-1,sticker.aboveCenter]].map(([x,d])=>to(x*sticker.width/2,edge(ty+d),tray.floor))]});
        // Clear floor and roof, each as its own sheet between the two ribs.
        const sheet=pts=>[...pts.map(([x,v])=>to(x,edge(tray.end),tray.floor+v)),...pts.toReversed().map(([x,v])=>to(x,edge(tray.back),tray.floor+v))],[p,q,r,apex,l]=tray.inner;
        add('clear',{areas:[sheet([p,q])]});add('clear',{areas:[sheet([l,apex,r])]});
        // Each rib has a face plate and a flange behind it: two rings a little apart. The higher rib is drawn last.
        const d=tray.rib.depth,mouth=[tray.end-d,tray.end],back=[tray.back+d,tray.back];
        for(const y of (s===up?[...back,...mouth]:[...mouth,...back]))add('over-'+a,{areas:[house(tray.outer,edge(y)),house(tray.inner,edge(y))]});
      }
    }
    // Black plates that hold each pivot, on top of the arms.
    const {outer,inner,outline}=frame.apex,pw=Math.max(...outline.map(p=>p[0]));
    add('over',{areas:mirror.flatMap(s=>[outer,inner.top].map(([x0,x1])=>box(C+s*(hive.spacing/2+x0),C-pw,C+s*(hive.spacing/2+x1),C+pw)))});

    // FLOWERS stand on the tile the whole way up, so nothing in them is see-through.
    F.flowers.forEach((_,n)=>{
      const to=([u,v])=>F.flowerToField(n,[u,v]).slice(0,2),{wallBracket:b,top:t,pipes,backstop:s}=flower,[x,y]=to([0,0]);
      add('post',{areas:[[[b.u[0],-b.width/2],[b.u[1],-b.width/2],[b.u[1],b.width/2],[b.u[0],b.width/2]].map(to)]});
      add('flower-ring',{areas:[round(t.outline).map(to)]});
      add('flower-hole',{circles:[[x,y,t.hole/2]]});
      add('post',{circles:pipes.at.map(p=>[...to(p),pipes.diameter/2])});
      const w=s.width/2;add('backstop',{areas:[[...s.path.map(([u,v])=>[u-w*(v?.7:1),v+Math.sign(v)*w*.7]),...s.path.toReversed().map(([u,v])=>[u+w*.7,v-Math.sign(v)*w*.7])].map(to)]});
    });
    return list;
  }
  function shapes(game){
    const list=game==='biobuzz'?biobuzz():game==='empty'?[]:lastSeason()?.shapes()||[];
    for(const s of list)if(!Object.hasOwn(ROLES,s.role))throw Error('No such role in the field drawing: '+s.role);
    return list;
  }
  // host: an SVG group whose y axis points up. svg(tag, attributes) makes an element.
  function drawSvg(host,game,svg){
    const n=v=>+v.toFixed(3),line=p=>'M'+p.map(([x,y])=>n(x)+' '+n(y)).join('L'),ring=([x,y,r])=>`M${n(x-r)} ${n(y)}a${r} ${r} 0 1 0 ${2*r} 0a${r} ${r} 0 1 0 ${-2*r} 0Z`;
    const group=svg('g',{class:'sim-field-detail','data-field-art':game,'pointer-events':'none','stroke-linejoin':'round'});
    for(const {role,areas=[],lines=[],circles=[]} of shapes(game)){
      const [fill,fillOpacity,stroke,strokeOpacity,width]=ROLES[role],look={'data-role':role,'fill-rule':'evenodd',fill:fill?THEME[fill]:'none',d:[...areas.map(p=>line(p)+'Z'),...circles.map(ring),...lines.map(line)].join('')};
      if(fill&&fillOpacity<1)look['fill-opacity']=fillOpacity;
      if(stroke)Object.assign(look,{stroke:THEME[stroke],'stroke-opacity':strokeOpacity,'stroke-width':width});
      group.append(svg('path',look));
    }
    host.append(group);
  }
  // ctx: already scaled to inches with y up and its origin at the field's bottom-left CORNER. colors replaces any of MATTE's.
  function drawCanvas(ctx,game,colors){
    const paint={...MATTE,...colors};ctx.save();ctx.lineJoin='round';
    const trace=(p,close)=>{p.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));if(close)ctx.closePath();};
    for(const {role,areas=[],lines=[],circles=[]} of shapes(game)){
      const [fill,fillOpacity,stroke,strokeOpacity,width]=ROLES[role];
      ctx.beginPath();for(const p of areas)trace(p,true);for(const [x,y,r] of circles){ctx.moveTo(x+r,y);ctx.arc(x,y,r,0,2*Math.PI);ctx.closePath();}
      if(fill){ctx.globalAlpha=fillOpacity;ctx.fillStyle=paint[fill];ctx.fill('evenodd');}
      for(const p of lines)trace(p);
      if(stroke){ctx.globalAlpha=strokeOpacity;ctx.strokeStyle=paint[stroke];ctx.lineWidth=width;ctx.stroke();}
    }
    ctx.restore();
  }
  return {shapes,drawSvg,drawCanvas};
});
