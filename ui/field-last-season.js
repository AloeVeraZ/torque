(function(root,factory){const field=factory();if(typeof module==='object'&&module.exports)module.exports=field;else root.DeckFieldLastSeason=field;})(typeof globalThis==='object'?globalThis:this,()=>{
  'use strict';
  // DECODE (2025-26): numbers, a 2D drawing and simple solids for old setups. Inches, z up, tile top z = 0, origin the bottom-left
  // corner, audience y = 0, red ALLIANCE AREA at x = 0. Nominal field: inner wall faces at 0 and 144, seams every 24, as the simulator has it.
  // M = Competition Manual, section 9 (V8). est = measured in the figure named, from the nearest seam or wall. calc = follows from the rest.
  // The halves are a mirror image (x -> 144 - x), not half a turn. Everything below is the LEFT half: the blue GOAL, RAMP and GATE ZONE,
  // but the red SECRET TUNNEL, LOADING ZONE and BASE ZONE (M Fig 9-2, 9-3).
  const SIZE=144,TILE=24,TAPE=1;                          // M 9.2, 9.3
  const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.freeze(o);Object.values(o).forEach(freeze);}return o;};
  const mirror=p=>p.map(([x,y])=>[SIZE-x,y]),round=p=>p.map(q=>q.map(v=>+v.toFixed(3)));
  const box=({x0,y0,x1,y1})=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
  const wall={inside:{x0:0,y0:0,x1:SIZE,y1:SIZE},height:12,thickness:1}; // inside M 9.2; the rest as field-biobuzz.js, the same am-0481 kit

  // ---- GOAL: walls round a four-sided opening with its square corner in the field corner ----
  const SHEET=0.39,LIP=38.75,BACK=15,WIDE=26.5,DEEP=18.3; // M 9.7, Fig 9-9: sheet, lip height, backboard above it, opening front and depth
  const ANGLE=53.5*Math.PI/180;                           // est, M Fig 9-9 and 9-2: front face to the far wall
  const cos=Math.cos(ANGLE),sin=Math.sin(ANGLE),far=DEEP/sin,run=WIDE*sin,T=SIZE-SHEET; // calc
  const opening=round([[SHEET,T],[SHEET+far,T],[SHEET+far-WIDE*cos,T-run],[SHEET,T-run]]);
  const END=T-run-SHEET;                                  // calc: outside of the archway side; M Fig 9-2 measures 0.2 lower
  const front=y=>SHEET+far+SHEET/sin-(T-y)*cos/sin;       // calc: x of the front face's outside at y
  const goal={height:LIP,backboard:BACK,top:LIP+BACK,sheet:SHEET,openingWidth:WIDE,openingDepth:DEEP,opening,
    outline:round([[0,SIZE],[front(SIZE),SIZE],[front(END),END],[0,END]]),
    archway:[20,34],                                      // est, M Fig 9-8: z of the hole the RAMP comes out of
    colors:{red:'#cc0a0a',blue:'#0a0ab4'}};               // est, M Fig 9-8, 9-2
  // ---- CLASSIFIER: from the archway along the side wall, sloping down to the GATE ----
  const ramp={rect:{x0:0,y0:69.6,x1:7.6,y1:END},          // est, M Fig 9-2: ends 2.4 past the seam at y = 72
    rail:[27.3,13.3],panel:[19.7,6.2],                    // est, M Fig 9-8, 9-10, 9-16: heights at the GOAL and at the GATE
    rails:[[0.8,1.7],[5.5,6.7]],panelThickness:SHEET,holds:9, // rails est, M Fig 9-2; holds M 9.8.2
    color:'#a9abad'};                                     // est, M Fig 9-16
  const gate={contact:[3.75,5.5],open:3,travel:2,         // M 9.8.3, Fig 9-16
    arm:{x0:7.6,y0:70.4,x1:10.8,y1:71.6},color:'#262626'}; // est, M Fig 9-2
  // ---- Zones and tape. Sizes published; the places are seams, less the small gaps the figures show ----
  const loading={x0:0,y0:0,x1:23,y1:23};                  // M 9.3
  const base={x0:29.6,y0:24.4,x1:47.6,y1:42.4};           // 18 x 18 M 9.3; place est, M Fig 9-3: against seams x = 48 and y = 24
  const tunnel={x0:0,y0:24.4,x1:6.125,y1:70.9};           // 46.5 x 6.125 M 9.3; place est, M Fig 9-3
  const gateZone={x0:13.6,y0:70.625,x1:23.6,y1:73.375};   // 10 x 2.75 M 9.3; place est, M Fig 9-3: centred on y = 72, up to seam x = 24
  const spikes=[36,60,84].map(y=>({x0:19,y0:y-TAPE/2,x1:29,y1:y+TAPE/2})); // 10 long M 9.3; est, M Fig 9-3: on seam x = 24, mid tile
  const DEPOT=30,D=25.1,h=TAPE/2/sin;                     // length M 9.3; D est, M Fig 9-2: where its centre line meets the far wall
  const depot=round([[D-h,SIZE],[D+h,SIZE],[D+h-DEPOT*cos,SIZE-DEPOT*sin],[D-h-DEPOT*cos,SIZE-DEPOT*sin]]);
  const k=TAPE*Math.SQRT2;                                // a 1 in line at 45 degrees; the zones include their tape (M 9.3)
  const launch=[{zone:[[0,144],[72,72],[144,144]],line:round([[0,144],[72,72],[144,144],[144-k,144],[72,72+k],[k,144]])}, // 6 x 3 tiles, M 9.3
    {zone:[[48,0],[72,24],[96,0]],line:round([[48,0],[72,24],[96,0],[96-k,0],[72,24-k],[48+k,0]])}];                      // 2 x 1 tiles, M 9.3
  const F=11,obelisk={face:F,height:23,color:'#c4c6c8',   // M 9.6; colour est, M Fig 9-7
    points:round([[72-F/2,SIZE+wall.thickness],[72+F/2,SIZE+wall.thickness],[72,SIZE+wall.thickness+F*Math.sqrt(3)/2]])}; // M 9.6, Fig 9-2: OUTSIDE the wall
  const artifact={diameter:5,moldSeam:4.9,count:{purple:24,green:12},color:{purple:'#7a2fc0',green:'#2f9a35'}}; // M 9.9; colours est, M Fig 9-17

  // The 2D drawing, in field-plan.js's format. The OBELISK and the wall stand outside 0..144 and are left out.
  function shapes(){
    const both=(role,...areas)=>({role,areas:areas.flatMap(p=>[p,mirror(p)])});
    const pair=(role,left,right,...areas)=>[{role:`${role}-${left}`,areas},{role:`${role}-${right}`,areas:areas.map(mirror)}];
    const hole=(r,t)=>box({x0:r.x0+t,y0:r.y0+t,x1:r.x1-t,y1:r.y1-t}),seams=[1,2,3,4,5].map(n=>n*TILE);
    const {x1,y1}=loading,t=TAPE,g=gateZone;
    return [{role:'floor',areas:[box(wall.inside)]},{role:'seam',lines:seams.flatMap(s=>[[[s,0],[s,SIZE]],[[0,s],[SIZE,s]]])},
      ...pair('zone','red','blue',box(loading),box(base),box(tunnel)),
      both('tape-white',[[0,y1-t],[x1-t,y1-t],[x1-t,0],[x1,0],[x1,y1],[0,y1]],...spikes.map(box)),
      {role:'tape-white',areas:launch.map(l=>l.line)},both('tape-white',depot),
      ...pair('tape','red','blue',box(base),hole(base,t),box({...tunnel,x0:tunnel.x1-t})),
      ...pair('tape','blue','red',box({...g,y1:g.y0+t}),box({...g,y0:g.y1-t})),
      both('solid',box(ramp.rect)),both('post',...ramp.rails.map(([x0,x1])=>box({...ramp.rect,x0,x1})),box(gate.arm)),
      ...pair('solid','blue','red',goal.outline)];
  }

  // Upright solids for the 3D fallback: {points, z:[bottom, top], color, clear?}.
  function solids(){
    const out=[{points:obelisk.points,z:[-0.59,obelisk.height-0.59],color:obelisk.color}]; // on the venue floor, one tile thickness (M 9.2) down
    for(const [alliance,place] of [['blue',p=>p],['red',mirror]]){
      const color=goal.colors[alliance],add=(points,z,c=color,clear)=>out.push({points:place(round(points)),z,color:c,...(clear&&{clear})});
      const [a,b,c,d]=goal.outline,[A,B,C,E]=opening,[low,high]=goal.archway;
      add([a,b,B,A],[0,LIP]);add([b,c,C,B],[0,LIP]);add([a,A,E,d],[0,LIP]);add([d,E,C,c],[0,low]);add([d,E,C,c],[high,LIP]);
      // shortcut: five steps for the backboards and six for the RAMP, since a solid has a flat top; slope them if anyone looks closely again.
      for(let i=0;i<5;i++){const s=1-i*0.2,z=[LIP+i*BACK/5,LIP+(i+1)*BACK/5];
        add(box({x0:0,y0:SIZE-SHEET,x1:b[0]*s,y1:SIZE}),z);add(box({x0:0,y0:SIZE-(SIZE-END)*s,x1:SHEET,y1:SIZE-SHEET}),z);}
      const {rect:r,rail,panel}=ramp,n=6,step=(r.y1-r.y0)/n,at=([top,end],i)=>+(top+(end-top)*(i+0.5)/n).toFixed(3);
      for(let i=0;i<n;i++){const y1=r.y1-i*step,y0=y1-step,x=r.x1-ramp.panelThickness;
        add(box({...r,y0,y1,x1:x}),[0,at(panel,i)],ramp.color);add(box({...r,y0,y1,x0:x}),[0,at(panel,i)]);
        add(box({...r,y0,y1}),[at(panel,i),at(rail,i)],ramp.color,true);}
      add(box(gate.arm),gate.contact,gate.color);
    }
    return out;
  }

  return freeze({SIZE,season:'DECODE 2025-26',manual:'section 9 V8',tiles:{count:36,nominal:TILE,thickness:0.59},wall,tape:{width:TAPE},
    left:{goal:'blue',zones:'red'},goal,ramp,gate,zones:{loading,base,tunnel,gate:gateZone,launch},spikes,depot:{length:DEPOT,outline:depot},obelisk,artifact,mirror,shapes,solids});
});
