(function(root,factory){const field=factory();if(typeof module==='object'&&module.exports)module.exports=field;else root.DeckFieldBiobuzz=field;})(typeof globalThis==='object'?globalThis:this,()=>{
  'use strict';
  // BIOBUZZ (2026-27) field dimensions, read by the 2D and the 3D field. Inches and degrees, z up, tile top z = 0.
  // Origin: bottom-left corner of the nominal 144 box. Red wall x = 0 (left), blue x = 144, audience y = 0, "scoring" side y = 144.
  // The real walls stand INSIDE that box: draw from wall.inside and tiles.seams, never from 0, 24, 48 ... 144.
  // Source tags: M = Competition Manual TU15 (section or figure), EG = Event Field Setup Guide V1.0, IG = Initial Field Element
  // Assembly Guide V1.0, CL = Field Acceptance Checklist 26-27.3, RG = Field Reset Guide 26-27.1, ART = AprilTag production art,
  // AM = AndyMark. "est" = measured in the picture named, not published. calc = follows from the values above it.
  const SIZE=144,C=SIZE/2;                                // M 9.2 "approximately 144 by 144"
  const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.freeze(o);Object.values(o).forEach(freeze);}return o;};
  const sides=make=>({red:make('red'),blue:make('blue')});

  // Helpers both artists need.
  const opposite=([x,y,...z])=>[SIZE-x,SIZE-y,...z];      // half a turn about the field centre: red <-> blue
  const oppositeRect=r=>({x0:SIZE-r.x1,y0:SIZE-r.y1,x1:SIZE-r.x0,y1:SIZE-r.y0});

  // ---- Floor ----
  const PITCH=23.55;                                      // est, M Fig 9-17 and 9-3: seam to seam. Not 24, see the ledger
  const TAB=0.83;                                         // est, M Fig 9-3: depth of the interlocking teeth, half each side of the seam
  const TILE_THICK=0.59;                                  // M 9.2
  const seams=[-2,-1,0,1,2].map(n=>C+n*PITCH);            // calc: seams V W X Y Z along x, 1 2 3 4 5 along y (M Fig 9-4)
  const tiles={
    count:36,across:6,nominal:24,thickness:TILE_THICK,    // M 9.2
    columns:['A','B','C','D','E','F'],rows:[1,2,3,4,5,6], // M Fig 9-5: A at the red wall, 1 at the audience
    pitch:PITCH,seams,
    tab:{depth:TAB,flips:9,first:1.135,lean:0.18,radius:0.12,corner:TAB/2}, // est, M Fig 9-3, CL Fig 3; used by seam()
    // Edge tiles are cut through the outer teeth. Body = solid tile; its cut teeth reach the wall with small gaps between them.
    body:{x0:C-3*PITCH+TAB/2,y0:C-3*PITCH+TAB/2,x1:C+3*PITCH-TAB/2,y1:C+3*PITCH-TAB/2}, // calc
    color:'#8f8f8f',seamColor:'#5f5f5f',                  // est, M Fig 9-3: mid grey EVA foam, all 36 alike
    material:'matte grey EVA foam'                        // AM am-2499 (search listing)
  };
  // Outline of one tile side as [along, across] from one tile junction to the next. The path is the same in both halves.
  // Seam along +x from (x,y): [x+s, y+d]. Seam along +y from (x,y): [x-d, y+s].
  function seam(){
    const half=PITCH/2,{flips,first,lean,corner}=tiles.tab,step=(half-2*first)/(flips-1),out=[[0,0]];
    for(const start of [0,half]){
      let d=-TAB/2;out.push([start+corner,d]);
      for(let i=0;i<flips;i++){const s=start+first+i*step;out.push([s+lean,d],[s-lean,-d]);d=-d;}
      out.push([start+half-corner,d],[start+half,0]);
    }
    return out;
  }

  // ---- Perimeter ----
  const INSIDE=141.4;                                     // est, M Fig 9-17 and 9-3: face to face
  const W0=C-INSIDE/2,W1=C+INSIDE/2,RAIL=1;               // RAIL: AM am-0481a panel depth 1 in (reseller listing), M Fig 9-3 measures 1.1
  const wall={
    inside:{x0:W0,y0:W0,x1:W1,y1:W1},outside:{x0:W0-RAIL,y0:W0-RAIL,x1:W1+RAIL,y1:W1+RAIL}, // calc
    base:-TILE_THICK,height:12,top:12-TILE_THICK,         // height: AM am-0481a panel, reseller listing only; stands on the venue floor beside the tiles
    rail:{depth:RAIL,height:1,color:'#2b2b2b'},           // height est, AM perimeter setup guide step 3; black extrusion top and bottom
    panel:{thickness:0.1,color:'#f3f3f3',opacity:0.18},   // est by eye, M Fig 9-1: clear sheet, no thickness published
    joints:[C-PITCH,C+PITCH],                             // EG 10.1: 3 panels a side, FLOWERS stand on a joint; no posts, only a hairline gap
    corner:{size:1.5,color:'#b0b0b0'}                     // est, M Fig 9-3: light grey hinge where the rails stop, no tall post
  };

  // ---- Tape, zones and areas ----
  const TAPE=1;                                           // M 9.3: 1 or 2 in allowed; figures show 1
  // Three strips inside a rectangle whose fourth side (open) is the field wall.
  function strips(r,open,w=TAPE){
    return [{x0:r.x0,y0:r.y0,x1:r.x1,y1:r.y0+w},{x0:r.x0,y0:r.y1-w,x1:r.x1,y1:r.y1},
      open==='x0'?{x0:r.x1-w,y0:r.y0+w,x1:r.x1,y1:r.y1-w}:{x0:r.x0,y0:r.y0+w,x1:r.x0+w,y1:r.y1-w}];
  }
  const AREA_WIDTH=97,AREA_DEPTH=54;                      // M 9.3, Fig 9-6; outside to outside, tape included
  const redZone={x0:W0,y0:seams[3]+TAB/2,x1:W0+11,y1:seams[4]-TAB/2}; // CL 3.2, 3.4: tile A5, between seams 4 and 5, 11 from the wall
  const redGarden={x0:tiles.body.x0,y0:tiles.body.y0,x1:seams[0]-TAB/2,y1:tiles.body.y0+2}; // CL 3.5-3.8, EG 8.4: full width of tile A1, 2 deep
  const redArea={x0:W0-RAIL-AREA_DEPTH,y0:C-AREA_WIDTH/2,x1:W0-RAIL,y1:C+AREA_WIDTH/2};     // M Fig 9-6: from the outer wall face
  const zones={
    loading:{red:{rect:redZone,open:'x0',strips:strips(redZone,'x0')},
      blue:{rect:oppositeRect(redZone),open:'x1',strips:strips(oppositeRect(redZone),'x1')}},
    garden:{red:{rect:redGarden},blue:{rect:oppositeRect(redGarden)}}, // solid tape: 2 strips of 1 in or 1 of 2 in (CL 3.8)
    area:{red:{rect:redArea,open:'x1',strips:strips(redArea,'x1')},    // on the venue floor, z = wall.base
      blue:{rect:oppositeRect(redArea),open:'x0',strips:strips(oppositeRect(redArea),'x0')}}
  };
  const tape={width:TAPE,widths:[1,2],z:0.01,color:{red:'#d62828',blue:'#3a66e6'}, // widths M 9.3; colour est, M Fig 9-3 and 9-17: matte gaffer, the blue lighter so it shows on a dark theme
    published:{loading:[23,11],garden:[23,2],area:[AREA_WIDTH,AREA_DEPTH]}};       // M 9.3 "approximately"; widths there are set by the seams

  // ---- HIVE structure ----
  const PIVOT=43.95,SPACING=25.5,TILT=30;                 // M 9.6.1, Fig 9-10
  const frame={
    width:49.46,depth:38.95,                              // M 9.6.1: along x and along y, at the base
    tube:1,                                               // est, M Fig 9-10: square tube, plain silver
    // Four legs, centre lines from the field centre: mirror x and y. They lean in both directions.
    leg:{length:45.75,bottom:[23.66,18.45,0.9],top:[12.64,0.27,41.4]}, // length IG p7; points est, M Fig 9-10
    // One bar under each pair of legs, running along y. L section: upright on the outside leaning with the legs, flange inward on the tile.
    footBar:{upright:2.1,flange:2,thickness:0.1,outerX:49.46/2}, // est, M Fig 9-10
    foot:{size:[1.5,1.6,2.1]},                            // est, M Fig 9-10: black moulded sleeve round each leg end, on the flange
    crossbar:{length:24,size:1,z:41.7},                   // length IG p8; rest est, M Fig 9-10; along x at y = 72
    // Black moulded plates each side of a pivot: y-z outline, and x measured from the HIVE centre line, + away from the field centre.
    apex:{outline:[[-0.43,44.1],[-0.25,44.33],[0.25,44.33],[0.43,44.1],[0.95,41.35],[0,41.05],[-0.95,41.35]], // est, M Fig 9-10
      outer:[0.5,0.97],inner:{top:[-1.2,-0.75],bottom:[-2.25,-0.75],z:[42.2,44]}}, // inner = axle holder, a triangular gusset on the crossbar
    underStrips:{length:48,y:16.5,hidden:true},           // length IG p8; y est, M Fig 9-10; along x, under the tiles
    colors:{metal:'#d9dbdd',plastic:'#262626'}            // est, M Fig 9-8
  };
  // Side panel, one on each face (+y and -y), flat against the outside of the legs. Draw a plain honeycomb: no words, no logos.
  const panel={
    halfWidth:{bottom:15,top:13.65},z:{bottom:34.2,top:40.1},offset:{bottom:4.05,top:1.4}, // est, M Fig 9-10, IG 8.1; offset = distance from y = 72
    height:6.47,lean:24.2,radius:0.6,thickness:0.12,      // calc: along its face, degrees from vertical; thickness est by eye
    border:0.3,ends:3.6,hexAcross:1.65,                   // est, IG 8.1: thin patterned edge, patterned end width, hexagon flat to flat
    colors:{base:'#eeea9c',hex:['#f0de0c','#c2a439','#eeea9c'],line:'#0c0c08'} // est, IG 8.1
  };
  // The tray (one HIVE), level, origin on the pivot, x and y as on the field. Two equal CELLS at +y and -y; mirror y.
  // An upright CELL and the opposite one share this frame, so the tilt is one rotation about x: see tilt() and trayToField().
  const LENGTH=42.91,CELL=12.04,GAP=18.84,END=LENGTH/2;   // M Fig 9-9
  const FLOOR=-1.36;                                      // calc from 53.5 (M Fig 9-10, CL 1.13); M Fig 9-11 with 9-9 measures -1.37
  const RIM=0.48;                                         // est, M Fig 9-11
  const tray={
    length:LENGTH,cellDepth:CELL,gap:GAP,end:END,back:END-CELL, // open mouth at |y| = end, back skin at |y| = back (calc)
    floor:FLOOR,                                          // z of the inner floor of a CELL. Outline heights h below are above it: z = floor + h
    opening:{width:20,height:14,shoulder:7.61},           // M Fig 9-11: height to the rounded apex, shoulder = churro centres
    // [x, h, corner radius]: straight edges run to these points, then round the corner. est, M Fig 9-11 (20 in = 1122.5 px)
    inner:[[-10,0,1],[10,0,1],[10,7.82,1.1],[0,14.21,1.12],[-10,7.82,1.1]],
    outer:[[-10.48,-RIM,1.48],[10.48,-RIM,1.48],[10.48,8.08,1.58],[0,14.78,1.6],[-10.48,8.08,1.58]],
    rim:RIM,
    // Two ribs a CELL, one at each end: a solid face plate, then a toothed flange behind it holding the skins.
    rib:{plate:0.59,depth:1,toothPitch:1.35},             // est, M Fig 9-15 lower view
    hub:{wide:3.79,narrow:0.75,bottom:-1.57,block:[1.48,2]}, // est, M Fig 9-11, 9-9: web under each rib from h = -rim to bottom; block = [x, y] round the tube
    tieHoles:[[10.31,1.51],[10.31,4.14],[10.31,6.77],[9.28,8.64],[7.28,9.92],[5.2,11.24],[2.67,12.86],[0,14.34],
      [0.93,-0.3],[2.24,-0.3],[0.93,-0.62],[2.24,-0.62],[5.36,-0.3],[8.5,-0.3]],    // est, M Fig 9-11: [x, h], mirror x; hole 0.2
    churro:{x:9.65,h:7.61,across:0.5,ties:[3.05,5.92,8.79]}, // h M Fig 9-11, rest est; hex rods between the ribs; ties = distance from the mouth
    // Clear: floor with both sides (one bent sheet), roof (one bent sheet), back. The mouth is open. Solid: ribs and hubs only.
    skins:{clear:['floor','sides','roof','back'],open:'mouth',thickness:0.04,width:11.625,color:'#eef0f1',opacity:0.16}, // IG p6-7; width IG p6; thickness, opacity est by eye
    baseTube:{size:1,h:-0.81,length:16.75},               // length IG p7; size, h est, M Fig 9-11; along y from the mouth end inward
    // Two plates side by side with the tubes between them. [|y|, z] of half the outline; mirror y.
    arm:{plates:2,innerGap:1,thickness:0.08,              // gap IG 7.2 (1 in spacers); thickness est, IG 7.1
      outline:[[0,0.82],[1.13,0.82],[4.71,-1.68],[6.9,-1.68],[6.9,-2.7],[4.32,-2.7],[1.24,-0.56],[0.9,-0.6],[0.51,-0.92],[0,-0.92]], // est, M Fig 9-9, IG 7.4
      holes:[[0,0],[1.5,0],[2.75,-0.88],[3.96,-1.74],[4.96,-2.18],[6.46,-2.18]],bearing:0.43}, // est, IG 7.4; bearing = radius shown on the plate
    // Black holder through each arm, square to its slope, with a steel rod under it that meets the frame leg.
    damper:{center:[3.28,-1.47],direction:[-0.54,-0.84],holder:{radius:0.28,from:-0.9,to:0.95},rod:{radius:0.15,to:1.4}}, // est, M Fig 9-9; [|y|, z], distances along direction
    colors:{red:'#e02020',blue:'#1c1cd0',metal:'#d9dbdd',damper:'#262626'} // est, M Fig 9-9 and 9-10, IG 7.8
  };
  // Side of the raised CELL at the start: south = audience, north = scoring side.
  const start={red:'south',blue:'north'};                 // EG 11.1, RG E.i, M Fig 10-2
  const hive={
    pivot:sides(a=>[C+(a==='red'?-1:1)*SPACING/2,C,PIVOT]),spacing:SPACING,tilt:TILT,start,frame,panel,tray, // calc from M 9.6.1, Fig 9-10
    published:{bottom:30.6,openingBottom:53.5,openingTop:65.6} // M Fig 9-10; check values, above the tiles
  };
  const tilt=up=>(up==='north'?1:-1)*TILT*Math.PI/180;    // radians about +x
  function trayToField(alliance,[x,y,z],up=start[alliance]){
    const a=tilt(up),c=Math.cos(a),s=Math.sin(a),p=hive.pivot[alliance];
    return [p[0]+x,p[1]+y*c-z*s,p[2]+y*s+z*c];
  }

  // ---- AprilTags ----
  const HOLE_Y=END-9.938,CLUSTER_Y=HOLE_Y+2.75;           // M Fig 9-15: holes 9.938 from the mouth, cluster centre 2.75 further out
  // ids in order of field x. Seen from below, facing the CELL, every cluster reads left to right in rising order.
  const CLUSTERS=[['red','north',[33,32,31,30]],['red','south',[34,35,36,37]],['blue','south',[38,39,40,41]],['blue','north',[45,44,43,42]]]; // M 9.9, Fig 9-17
  const tags={
    family:'36h11',size:3.25,                             // M 9.9: black square, edge to edge
    offsets:[-6.5,-2.75,2.75,6.5],                        // M Fig 9-15: centres from the cluster centre
    sticker:{width:17,height:5,radius:0.25,aboveCenter:2.25,belowCenter:2.75,band:0.5}, // ART; coloured band along the bottom edge
    holes:{diameter:0.5,x:7,y:HOLE_Y},                    // M Fig 9-15: in the floor skin at x = -7 and 7, on the sticker's bottom edge
    y:CLUSTER_Y,h:0,                                      // calc; stuck on the underside of the clear floor, facing down
    // The band edge points at the pivot, so the top of every tag points away from the field centre (M 9.9).
    clusters:CLUSTERS.map(([alliance,side,ids])=>({alliance,side,top:side==='north'?1:-1,tags:ids.map((id,i)=>({id,x:[-6.5,-2.75,2.75,6.5][i],y:(side==='north'?1:-1)*CLUSTER_Y}))})),
    colors:{black:'#100e0c',white:'#ffffff',red:'#bd1b29',blue:'#3871c1'} // est, M Fig 9-15, ART
  };

  // ---- FLOWERS ----
  const FLOWER_WALL=2.6;                                  // est, EG 10.2 plan view and M Fig 9-17: centre to the inner wall face
  const F=W0+FLOWER_WALL;
  // into = direction from the wall into the field. Each stands on a wall joint, which is also a tile seam.
  const flowers=[                                         // CL Fig 2, M Fig 9-4: seams 2, W, 4, Y
    {wall:'red',at:[F,C-PITCH],into:[1,0]},{wall:'scoring',at:[C-PITCH,SIZE-F],into:[0,-1]},
    {wall:'blue',at:[SIZE-F,C+PITCH],into:[-1,0]},{wall:'audience',at:[C+PITCH,F],into:[0,1]}];
  // One FLOWER in its own frame: origin on the tile under the hole, u into the field, v to the left of u, z up.
  const RING=[[2.4,2.13,0.4],[0,3.06,0.5],[-2.4,2.13,0.4],[-2.4,-2.13,0.4],[0,-3.06,0.5],[2.4,-2.13,0.4]]; // [u, v, radius]: 2.40 M Fig 9-12, rest est there
  const flower={
    height:21.5,ringToRing:17.5,                          // M 9.7, CL 1.7; IG 5.9: underside of the middle ring to the top of the top ring
    retrieval:{height:3.55,depth:3.57},                   // M 9.7: the opening above the bottom ring, facing the field
    top:{outline:RING,hole:4,z:[21.13,21.5],socket:{radius:0.66,z:[20.34,21.5]}},  // hole M 9.7; thicknesses est, M Fig 9-12
    middle:{outline:RING,hole:4,z:[4,4.4],socket:{radius:0.66,z:[4,5.35]}},        // z calc 21.5 - 17.5; rest est, M Fig 9-12
    bottom:{outline:RING,hole:2.79,z:[0,0.43]},                                    // M 9.7, Fig 9-12
    pipes:{diameter:1.05,z:[4.4,21.3],at:[[1.72,1.72],[1.72,-1.72],[-1.72,1.72],[-1.72,-1.72]]}, // 4 HIPS pipes M 9.7; sizes est, M Fig 9-12
    // Two square posts from the bottom ring to the middle ring on the wall side, each turned to face the hole.
    uprights:{size:0.93,z:[0.43,4],at:[[-1.86,1.28],[-1.86,-1.28]],turn:28},       // est, IG 5.3; turn in degrees, mirrored
    // Bent strip above the top ring on the wall side: centre line [u, v].
    backstop:{path:[[-0.62,2.47],[-2.14,0.96],[-2.14,-0.96],[-0.62,-2.47]],width:0.5,z:[22.5,22.75],innerDistance:[1.89,1.94],holes:0.2}, // 1.25, 1.89, 1.94 M Fig 9-12; rest est
    spacers:{diameter:0.4,z:[21.5,22.5],at:[[-0.62,2.47],[-0.62,-2.47]]},         // 1 in long IG 5.6; diameter est, M Fig 9-12
    // Black clip lying on the top rail and holding the two wall-side pipes.
    wallBracket:{width:6.8,u:[-FLOWER_WALL-RAIL,-1.4],thickness:0.32,z:wall.top},  // est, M Fig 9-17, IG 5.9
    baseBracket:{width:6.1,hidden:true},                                           // est, IG 5.3; metal, under the rail
    colors:{top:'#e0a04a',pipe:'#5fa544',middle:'#262626',bottom:'#262626',backstop:'#6d3570',upright:'#c9cbcc',spacer:'#f0efe8',bracket:'#262626'} // est, M Fig 9-12
  };
  function flowerToField(index,[u,v,z=0]){const {at,into:[a,b]}=flowers[index];return [at[0]+u*a-v*b,at[1]+u*b+v*a,z];}

  // ---- Pieces and where they start ----
  const POLLEN=2.8,NECTAR=3.6,PR=POLLEN/2,NR=NECTAR/2;    // M 9.8
  const pieces={
    pollen:{diameter:POLLEN,count:40,color:'#d9ab12',holes:26,holeDiameter:0.46},  // sizes, count M 9.8; colour, hole size est, M Fig 9-13; hole count is a drawing choice, not measured
    nectar:{diameter:NECTAR,count:{red:8,blue:8},color:{red:'#cf1b20',blue:'#1a35ad'},holes:26,holeDiameter:0.64}, // same, M Fig 9-14
    look:'hollow polyethylene shell with round holes and a faint moulded seam at the equator, satin' // M 9.8, Fig 9-13, 9-14
  };
  const four=[0,1,2,3];
  const redGardenPollen=four.map(i=>[W0+PR+i*POLLEN,W0+PR,PR]);                    // M 10.3.1, EG 11.3: touching both walls and each other
  const redPreload=[...four,4,5,6,7].map(i=>[W0-RAIL-PR,(redZone.y0+redZone.y1)/2+(i-3.5)*POLLEN,wall.base+PR]); // est, M Fig 10-2
  const TRAY_X=W0-RAIL-0.15-NR,TRAY_Z=wall.base+0.1+NR;
  const redSpare=[...[-1.5,-0.5,0.5,1.5].map(n=>[TRAY_X,C+n*NECTAR,TRAY_Z]),[TRAY_X-NR*Math.sqrt(3),C,TRAY_Z]]; // est, EG 11.3 picture: four along the wall, one behind
  // Three in the raised CELL, in the tray frame: on the floor, against the back skin, in a line from the side nearest their own wall.
  const cellNectar=sides(a=>[0,1,2].map(i=>[(a==='red'?-1:1)*(10-NR-i*NECTAR),(start[a]==='north'?1:-1)*(tray.back+NR),FLOOR+NR])); // M 10.3.1, EG 11.1: against the side nearest their own area, from there inwards
  // Every position is a ball CENTRE.
  const staging={
    pollen:{
      flowers:flowers.map(f=>four.map(i=>[...f.at,PR+i*POLLEN])),                  // M 10.3.1, EG 11.2: 4 in each, lowest on the tile; real ones zig-zag
      gardens:{red:redGardenPollen,blue:redGardenPollen.map(opposite)},
      // 4 a robot. They start in or touching a robot: this row outside the wall is only how Figure 10-2 pictures them.
      preload:{red:redPreload,blue:redPreload.map(opposite)}},
    nectar:{
      cell:{tray:cellNectar,field:sides(a=>cellNectar[a].map(p=>trayToField(a,p)))},
      area:{red:redSpare,blue:redSpare.map(opposite)}}                             // 5 each, M 10.3.1
  };
  // Open cardboard tray on the venue floor against the outer wall face, one an alliance.
  const redBox={x0:W0-RAIL-10.4,y0:C-7.8,x1:W0-RAIL,y1:C+7.8};                     // est, EG 11.3 picture
  const elementTray={rect:{red:redBox,blue:oppositeRect(redBox)},height:2.5,color:'#3a3a3a'}; // est, EG 11.3 picture, M Fig 9-1

  return freeze({SIZE,season:'BIOBUZZ 2026-27',manual:'TU15',tiles,wall,tape,zones,hive,tags,flowers,flower,pieces,staging,elementTray,
    opposite,oppositeRect,seam,tilt,trayToField,flowerToField});
});
