'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),B=require('../ui/field-biobuzz.js'),P=require('../ui/field-plan.js');
const list=P.shapes('biobuzz'),points=s=>[...(s.areas||[]).flat(),...(s.lines||[]).flat(),...(s.circles||[]).flatMap(([x,y,r])=>[[x-r,y-r],[x+r,y+r]])];
const bounds=p=>({x0:Math.min(...p.map(q=>q[0])),y0:Math.min(...p.map(q=>q[1])),x1:Math.max(...p.map(q=>q[0])),y1:Math.max(...p.map(q=>q[1]))});
const same=(a,b,what,tol=1e-6)=>{for(const k of Object.keys(b))assert.ok(Math.abs(a[k]-b[k])<=tol,`${what} ${k}: ${a[k]}, not ${b[k]}`);};
const role=r=>list.filter(s=>s.role===r);
function svgOf(game){const made=[],svg=(tag,at)=>{const e={tag,at,kids:[],append(...k){this.kids.push(...k);}};made.push(e);return e;},host=svg('host',{});P.drawSvg(host,game,svg);return made.slice(1);}

test('the drawing stays inside the field and the floor covers it to the walls',()=>{
  for(const s of list)for(const p of points(s))for(const v of p)assert.ok(Number.isFinite(v)&&v>=0&&v<=B.SIZE,`${s.role}: ${p}`);
  same(bounds(points(role('floor')[0])),B.wall.inside,'floor');same(bounds(points(role('wall')[0])),B.wall.outside,'wall');
  assert.ok(list.length<250);assert.deepEqual([...new Set(role('seam')[0].lines.filter(([a,b])=>a[0]===b[0]).map(([a])=>a[0]))],[...B.tiles.seams]);
});
test('half a turn swaps the alliances and changes nothing else',()=>{
  const of=r=>role(r).flatMap(s=>[...points(s),...(s.circles||[]).map(([x,y])=>[x,y])]);
  for(const r of new Set(list.map(s=>s.role))){
    const other=of(r.replace(/red|blue/,c=>c==='red'?'blue':'red'));assert.equal(of(r).length,other.length,r);
    for(const p of of(r)){const [x,y]=B.opposite(p);assert.ok(other.some(q=>Math.hypot(q[0]-x,q[1]-y)<1e-6),`${r}: nothing opposite ${p}`);}
  }
});
test('zones are where the game has them',()=>{
  for(const a of ['red','blue']){
    const tape=role('tape-'+a);assert.equal(tape.length,1);
    const boxes=tape[0].areas.map(bounds);[...B.zones.loading[a].strips,B.zones.garden[a].rect].forEach((r,i)=>same(boxes[i],r,a+' tape'));
    same(bounds(points(role('zone-'+a)[0])),B.zones.loading[a].rect,a+' zone');
  }
});
test('the trays are drawn at their starting tilt',()=>{
  for(const a of ['red','blue']){
    const cells=role('over-'+a),all=bounds(cells.flatMap(points)),{tray}=B.hive,to=(y,h)=>B.trayToField(a,[0,y,tray.floor+h])[1],up=B.hive.start[a]==='north'?1:-1;assert.equal(cells.length,8);
    // Both roofs point away from the raised side: the raised mouth ends at its floor, the lowered one reaches past its roof.
    const raised=to(up*tray.end,-tray.rim),lowered=to(-up*tray.end,14.7);
    same(all,up<0?{y0:raised,y1:lowered}:{y0:lowered,y1:raised},a,.25);
    const r=B.pieces.nectar.diameter/2,sheet=bounds(cells.slice(4).flatMap(points)); // the raised CELL is drawn last
    for(const [x,y] of B.staging.nectar.cell.field[a])assert.ok(x-r>sheet.x0&&x+r<sheet.x1&&y-r>sheet.y0&&y+r<sheet.y1,`${a} NECTAR is in its CELL`);
  }
});
test('the page drawing uses theme colours only, one path for each entry',()=>{
  const [group,...paths]=svgOf('biobuzz');assert.equal(paths.length,list.length);assert.equal(group.kids.length,list.length);
  for(const {tag,at} of paths){assert.equal(tag,'path');assert.ok(!/NaN|undefined/.test(at.d)&&at.d.startsWith('M'));
    for(const c of [at.fill,at.stroke])if(c!==undefined)assert.match(c,/^(none|var\(--[\w-]+\)|color-mix\(in srgb, var\(--[\w-]+\) \d+%, var\(--[\w-]+\)\))$/);}
  const css=require('node:fs').readFileSync(require.resolve('../ui/tokens.css'),'utf8');
  for(const [,name] of JSON.stringify(paths.map(p=>[p.at.fill,p.at.stroke])).matchAll(/var\((--[\w-]+)\)/g))assert.ok(css.includes(name+':'),name+' is a token');
});
test('the canvas gets fixed colours, and the caller can change one',()=>{
  const draw=colors=>{const used=[];let depth=0,strokes=0;const ctx=new Proxy({},{get:(_,k)=>k==='fill'?rule=>{assert.equal(rule,'evenodd');}:k==='stroke'?()=>strokes++:k==='save'?()=>depth++:k==='restore'?()=>depth--:()=>{},set:(_,k,v)=>{if(/Style$/.test(k))used.push(v);return true;}});
    P.drawCanvas(ctx,'biobuzz',colors);assert.equal(depth,0);assert.ok(strokes);return used;};
  const used=draw();assert.ok(used.length>=list.length);for(const c of used)assert.match(c,/^#[0-9a-f]{6}$/);
  assert.ok(draw({floor:'#123456'}).includes('#123456'));
});
test('an empty field has no drawing, and a page without last season\'s still works',()=>{
  assert.deepEqual(P.shapes('empty'),[]);assert.ok(Array.isArray(P.shapes('decode')));
  const fs=require('node:fs'),page={};for(const f of ['field-biobuzz','field-plan'])require('node:vm').runInNewContext(fs.readFileSync(require.resolve(`../ui/${f}.js`),'utf8'),page);
  assert.equal(page.DeckFieldPlan.shapes('biobuzz').length,list.length);assert.equal(page.DeckFieldPlan.shapes('decode').length,0);
  page.DeckFieldLastSeason={shapes:()=>[{role:'nonsense',areas:[]}]};assert.throws(()=>page.DeckFieldPlan.shapes('decode'),/nonsense/);
});
