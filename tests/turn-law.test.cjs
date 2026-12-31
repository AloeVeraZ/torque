'use strict';
// The turn law every turn on the spot uses (ui/sim-chassis-teleop.js turnStep): TorqueDebug.java's IMU turning (tuning, the check
// and the turn test) runs it step for step, it lands on simulated robots without hunting, and IMU tuning in Torque Debug runs end
// to end on a simulated robot (late, repeated IMU readings; a chassis that needs more power to start turning than to keep turning).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const T=require('../ui/sim-chassis-teleop.js');
const root=path.join(__dirname,'..'),bin=n=>path.join(root,'sim-runtime/java/bin',process.platform==='win32'?n+'.exe':n),stubs=path.join(root,'tools/simulation/java');

// A robot turning on the spot. ps: the power that starts it turning, p0: the power under which it stops; the IMU samples every
// imuEvery seconds and a read takes readMs; a power reaches the wheels about a loop later.
function robot({vmax=300,p0=.06,ps=.11,tauUp=.12,brakeTau=.05,imuEvery=.01,readMs=.007,loop=.012,seed=3}={}){
  let th=0,w=0,t=0,p=0,r=seed;const pending=[],samples=[{t:0,th:0}],rnd=()=>{r=(r*1664525+1013904223)%4294967296;return r/4294967296;};
  function adv(dt){const n=Math.ceil(dt/.001);for(let i=0;i<n;i++){const h=dt/n;t+=h;while(pending.length&&pending[0].at<=t)p=pending.shift().p;
    const a=Math.abs(p),stuck=Math.abs(w)<2&&a<ps,goal=!stuck&&a>p0?Math.sign(p)*vmax*(a-p0)/(1-p0):0;
    if(stuck)w=0;else if(goal===0||Math.sign(goal)!==Math.sign(w)&&Math.abs(w)>1)w-=w*h/brakeTau;else w+=(goal-w)*h/tauUp;th+=w*h;
    if(t-samples.at(-1).t>=imuEvery)samples.push({t,th:th+(rnd()-.5)*.05});if(samples.length>50)samples.shift();}}
  return {read(){const v=samples.at(-1).th;adv(readMs*(.8+.4*rnd()));return v;},set(x){pending.push({at:t+loop*(.5+rnd()),p:x});},wait(s){adv(s*(.8+.4*rnd()));},get t(){return t;},get th(){return th;}};}
function turn(target,k,o,secs=6){const R=robot(o),s=T.turnState(),t0=R.t,powers=[];let arrived=false,flips=0,last=0;
  while(R.t-t0<secs){const p=T.turnStep(s,target,R.read(),R.t-t0,k);R.set(p);powers.push(p);if(Math.abs(R.th-target)<=k.done)arrived=true;const sg=Math.abs(p)<1e-9?0:Math.sign(p);if(arrived&&sg&&last&&sg!==last)flips++;if(sg)last=sg;R.wait(.01);}
  return {off:R.th-target,flips,quiet:powers.slice(-100).every(p=>p===0)};}

const ROBOTS=[['a light robot, quick IMU',{},{top:.6,least:.13,slowFrom:45,brake:.0011,done:1.5,lag:.02}],
  ['a sticky robot, slow IMU',{ps:.16,p0:.05,imuEvery:.02,readMs:.009},{top:.6,least:.19,slowFrom:45,brake:.0011,done:2,lag:.025}],
  ['a sticky robot, gentle numbers',{ps:.16,p0:.05,imuEvery:.02,readMs:.009},{top:.25,least:.19,slowFrom:60,brake:.002,done:2,lag:.025}],
  ['a heavy robot',{ps:.2,p0:.08,imuEvery:.02,tauUp:.2,brakeTau:.09,readMs:.01},{top:.7,least:.22,slowFrom:60,brake:.0014,done:2,lag:.03}]];
test('the turn law lands inside its tolerance and stays there: no swinging back and forth, the motors quiet once it is there',()=>{
  for(const [name,o,k] of ROBOTS)for(const target of [90,-90,10,180])for(const seed of [1,2,3]){const r=turn(target,k,{...o,seed},10);
    assert.ok(Math.abs(r.off)<=k.done,`${name}, ${target}°: ended ${r.off.toFixed(2)}° off`);assert.ok(r.flips<=1,`${name}, ${target}°: turned back and forth ${r.flips} times once there`);assert.ok(r.quiet,`${name}, ${target}°: still driving its motors once there`);}
});

// A real mecanum (2026-12-22), one wheel dragging: the least power that turned it was measured as 0.132, and at 0.198 it once stood 14.6°
// short with every wheel stopped until the 5 s a turn may take were over. That was turn tuning's miss at 75% and at 85%.
test('a robot the floor grips harder than the least power measured still gets there inside the 5 s a turn may take, and is never given more than three times it',()=>{
  const k={top:.85,least:.132,slowFrom:60,brake:.0014,done:2,lag:.03};
  for(const target of [14.6,-14.6])for(const seed of [1,2,3,4]){const r=turn(target,k,{vmax:343,p0:.09,ps:.22,brakeTau:.11,readMs:.0137,seed},5);
    assert.ok(Math.abs(r.off)<=2*k.done,`${target}° left, floor ${seed}: ended ${r.off.toFixed(2)}° off`);}
  const s=T.turnState();let most=0;for(let i=0;i<400;i++)most=Math.max(most,Math.abs(T.turnStep(s,10,0,i*.02,k)));
  assert.ok(most>.35&&most<=3*k.least+1e-9,'held still, it gets up to three times the least power: '+most.toFixed(3));
});

test('a heading that repeats (the IMU had nothing new) does not make the power jump about',()=>{
  const k={top:.6,least:.13,slowFrom:45,brake:.0011,done:1.5,lag:.02},s=T.turnState(),out=[];let h=0;
  // Turning at 120°/s, read every 10 ms, but the reading only moves every third read.
  for(let i=0;i<60;i++){if(i%3===0)h=i*.01*120;out.push(T.turnStep(s,90,h,i*.01,k));}
  const jumps=out.slice(10,40).map((p,i,a)=>i?Math.abs(p-a[i-1]):0);assert.ok(Math.max(...jumps)<.05,'the power moved '+Math.max(...jumps).toFixed(3)+' in one step');
});

// Java is told to write UTF-8 (-Dstdout.encoding): on Windows it writes the system's code page, and a ’ would not come through.
function javaDir(t){if(!fs.existsSync(bin('javac'))||!fs.existsSync(stubs)){t.skip('the simulator’s JDK is not built here');return null;}return fs.mkdtempSync(path.join(os.tmpdir(),'turn-law-'));}
const compile=(dir,files)=>{try{execFileSync(bin('javac'),['-nowarn','-proc:none','-sourcepath',[stubs,path.join(root,'src/onbot'),dir].join(path.delimiter),'-d',path.join(dir,'out'),path.join(root,'src/onbot/TorqueDebug.java'),...files.map(f=>path.join(dir,f))],{stdio:'pipe'});}catch(e){assert.fail('the Java does not compile: '+String(e.stderr||e.message).slice(0,1500));}};

test('TorqueDebug’s IMU turning returns the reference law’s power, step for step',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{const k={top:.6,least:.15,slowFrom:45,brake:.0011,done:1.5,lag:.025},rows=[];
    for(const [target,seed] of [[90,1],[-90,2],[10,3],[0,4]]){const R=robot({ps:.16,p0:.05,imuEvery:.02,seed}),s=T.turnState(),t0=R.t;rows.push('B');
      while(R.t-t0<4){const h=R.read(),tt=R.t-t0,p=T.turnStep(s,target,h,tt,k);rows.push(`${target} ${h} ${tt} ${p}`);R.set(p);R.wait(.01);}}
    fs.writeFileSync(path.join(dir,'rows.txt'),rows.join('\n'));
    fs.writeFileSync(path.join(dir,'Cross.java'),['import java.nio.file.*;','public class Cross { public static void main(String[] a) throws Exception {',
      `  double top = ${k.top}, least = ${k.least}, slow = ${k.slowFrom}, brake = ${k.brake}, done = ${k.done}, lag = ${k.lag};`,
      '  TorqueDebugTurn d = null; double worstD = 0; int n = 0;',
      '  for (String row : Files.readAllLines(Paths.get(a[0], "rows.txt"))) {',
      '    if (row.equals("B")) { d = new TorqueDebugTurn(null, "check", 0, done); d.top = top; d.least = least; d.slowFrom = slow; d.brake = brake; d.lag = lag; d.begin(); continue; }',
      '    String[] f = row.split(" "); double target = Double.parseDouble(f[0]), h = Double.parseDouble(f[1]), t = Double.parseDouble(f[2]), want = Double.parseDouble(f[3]);',
      '    worstD = Math.max(worstD, Math.abs(d.step(target, h, t) - want)); n++; }',
      '  System.out.println(n + " " + worstD); } }'].join('\n'));
    compile(dir,['Cross.java']);
    const [n,d]=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Cross',dir],{encoding:'utf8'}).trim().split(' ').map(Number);
    assert.ok(n>500,'the run turns');assert.ok(d<1e-9,`TorqueDebug.java differs from the reference law (${d})`);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});

// The whole tuning, as TorqueDebug runs it, against a simulated robot in simulated time.
const SIM=['import java.util.*;','public class Sim implements TorqueDebugTurnRobot {',
  '  double th, w, t, p, vmax = 320, p0 = 0.05, ps = 0.15, tauUp = 0.14, brakeTau = 0.06, sign; long seed = 7; final ArrayDeque<double[]> pending = new ArrayDeque<>(); double sampleT, sample;',
  '  Sim(double sign) { this.sign = sign; } int reads; boolean glitch, flip;',
  '  double rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296L; return seed / 4294967296.0; }',
  '  void adv(double dt) { int n = (int) Math.ceil(dt / 0.001); for (int i = 0; i < n; i++) { double h = dt / n; t += h; while (!pending.isEmpty() && pending.peek()[0] <= t) p = pending.poll()[1];',
  '    double a = Math.abs(p); boolean stuck = Math.abs(w) < 2 && a < ps; double goal = !stuck && a > p0 ? Math.signum(p) * vmax * (a - p0) / (1 - p0) : 0;',
  '    if (stuck) w = 0; else if (goal == 0 || Math.signum(goal) != Math.signum(w) && Math.abs(w) > 1) w -= w * h / brakeTau; else w += (goal - w) * h / tauUp; th += w * h;',
  '    if (t - sampleT >= 0.02) { sampleT = t; sample = th; } } }',
  '  /** The yaw as the sensor gives it: wrapped, the way it counts (sign), late. */',
  '  public double heading() { if (glitch && ++reads % 400 == 0) { adv(0.008); return 0; } double v = sample * sign * (flip && t > 2 ? -1 : 1); adv(0.008); return v - 360 * Math.round(v / 360); }',
  '  public void power(double turn) { pending.add(new double[]{t + 0.012 * (0.5 + rnd()), turn}); }',
  '  public boolean alive() { return t < 900; }',
  '  public void pause(long ms) { adv(ms / 1000.0); }',
  '  public double seconds() { return t; }',
  '  public double loopMs() { return 15; }',
  '  public void setUp() { } public void tearDown() { }',
  '  public static void main(String[] a) {',
  '    for (String job : a) { String[] f = job.split(":"); Sim s = new Sim(Double.parseDouble(f[1])); TorqueDebugTurn u = new TorqueDebugTurn(s, f[0], 1, 2);',
  '      if (f.length > 3) u.most = Double.parseDouble(f[3]); if (f.length > 2 && f[2].equals("fast")) { s.vmax = 1100; s.brakeTau = 0.8; } if (f.length > 2 && f[2].equals("glitch")) s.glitch = true; if (f.length > 2 && f[2].equals("flip")) s.flip = true;',
  '      if (f[0].equals("check") || f[0].equals("test")) { u.top = 0.6; u.least = 0.18; u.slowFrom = 60; u.brake = 0.0011; u.lag = 0.02; }',
  '      u.run(); System.out.println(u.result == null ? "none " + u.state : u.result); } } }'].join('\n');
test('turn tuning measures the heading sign above 90% breakaway and reports a jam only after a full-power probe',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    const setup=SIM.replace('u.run(); System.out.println', 's.ps=f[2].equals("stiff")?.95:2; u.run(); System.out.println');
    fs.writeFileSync(path.join(dir,'Sim.java'),setup);compile(dir,['Sim.java']);
    const lines=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Sim','tune:-1:stiff','tune:1:jammed'],{encoding:'utf8'}).trim().split(/\r?\n/);
    assert.equal(JSON.parse(lines[0]).backwards,true);
    assert.match(JSON.parse(lines[1]).problem,/even at 100% power/);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a turn that drives away from its target is stopped, not spun for 5 s: a check or turn test by a heading that counts the wrong way',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),SIM.replace('System.out.println(u.result == null ? "none " + u.state : u.result);','System.out.println("t=" + Math.round(s.t * 10) / 10.0 + " " + (u.result == null ? "none " + u.state : u.result));'));compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim','check:-1','test:-1','check:1'],{encoding:'utf8',timeout:120000}).trim().split(/\r?\n/);
    for(const line of out.slice(0,2)){assert.match(line,/none problem: The robot turned away from where it was asked to go, so Torque stopped it\./,line);const secs=+/^t=([\d.]+)/.exec(line)[1];assert.ok(secs<4,`stopped in ${secs} s, not 20`);}
    assert.match(out[2],/"check":true/,'the right way round, the check runs as before: '+out[2]);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
// A kick (the robot spun by something outside, at the times given) and wheels that count, one of them hardly turning.
const KICKED=SIM.replace('int reads; boolean glitch, flip;','int reads; boolean glitch, flip; double[] kicks = {}; int kicked; boolean lame; double[] roll = new double[4];')
  .replace('th += w * h;','th += w * h; for (int j = 0; j < 4; j++) roll[j] += w * h * (lame && j == 3 ? 0.05 : 1); if (kicked < kicks.length && t > kicks[kicked]) { kicked++; w += 420; }')
  .replace('  public void setUp()','  public double[] rolls() { return roll.clone(); } public String[] wheelNames() { return new String[]{"lf", "rf", "lb", "rb"}; }\n  public void setUp()')
  .replace('u.run(); System.out.println','u.automatic = true; if (f.length > 4) { String[] k = f[4].split(","); s.kicks = new double[k.length]; for (int j = 0; j < k.length; j++) s.kicks[j] = Double.parseDouble(k[j]); } s.lame = f[2].equals("lame"); u.run(); System.out.println');
test('a kick in the middle of turn tuning is no miss: the turns are made again, and a wheel that hardly turns is named',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),KICKED);compile(dir,['Sim.java']);
    const run=(...jobs)=>execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim',...jobs],{encoding:'utf8',timeout:240000}).trim().split(/\r?\n/);
    // Each run is kicked 8 times, at other moments. Without making the turns again, about half of these runs keep nothing.
    const kicks=i=>{let t=5+i*.37;return [...Array(8)].map((_,n)=>{const x=t;t+=1.3+((i*7+n*13)%10)*.31;return x.toFixed(2);}).join(',');};
    const [plain,...hit]=run('tune:1::0.8',...[...Array(40)].map((_,i)=>'tune:1::0.8:'+kicks(i))),want=T.turnResultOf(plain);
    assert.equal(want.best?.power,1,plain);assert.equal(want.best.slow,undefined,'every wheel turned');
    const same=hit.map(T.turnResultOf).filter(r=>r?.best?.power===1).length;assert.ok(same>=34,`kicked 8 times, ${same} of 40 runs keep the same power`);
    // This simulator counts one tick per degree. Each accepted turn covers 90° between endpoints within 2°.
    for(const row of hit.filter(line=>line.startsWith('{')).flatMap(line=>JSON.parse(line).rounds).filter(r=>r.ok)){
      assert.ok(Math.abs(row.wheels.lf/row.turns-90)<5,`discarded turns changed wheel travel: ${row.wheels.lf} ticks for ${row.turns} turns`);}
    const lame=T.turnResultOf(run('tune:1:lame:0.8')[0]);assert.deepEqual(lame.best.slow,['rb']);
    const CT=require('../ui/chassis-tune.js');assert.equal(CT.slowWords(lame),`passed at ${Math.round(lame.best.power*100)}%, but rb hardly turned`);assert.equal(CT.slowWords(want),'');}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
// A slow shove (a foot against the robot, 0.4 s up to 100° a second and back) is never as sudden as a kick. On a real robot
// (2026-12-23) shoves right after a turn had ended were taken for the power's own misses, and it kept 60% where 100% had landed.
const SHOVED=KICKED.replace('w += 420; }','at0 = t; } if (t - at0 < 0.4) th += 100 * Math.pow(Math.sin(Math.PI * (t - at0) / 0.4), 2) * h;')
  .replace('int kicked;','int kicked; double at0 = -9;');
test('a slow shove after a turn has ended is no miss of the power either',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),SHOVED);compile(dir,['Sim.java']);
    const shoves=i=>{let t=5+i*.37;return [...Array(8)].map((_,n)=>{const x=t;t+=1.9+((i*7+n*13)%10)*.31;return x.toFixed(2);}).join(',');};
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim',...[...Array(40)].map((_,i)=>'tune:1::0.8:'+shoves(i))],{encoding:'utf8',timeout:240000}).trim().split(/\r?\n/).map(T.turnResultOf);
    // Turns that ended far off without going past: the robot was moved after its motors were cut.
    const blamed=out.flatMap(r=>r?.rounds||[]).filter(x=>!x.ok&&x.worst>6&&x.over<1&&!x.bumped).length,same=out.filter(r=>r?.best?.power===1).length;
    assert.ok(blamed===0&&same>=34,`${blamed} tries blamed on the power, ${same} of 40 runs keep the same power`);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
// Floors: grip is the most the wheels can change how fast the robot turns (degrees a second, each second) before they slip.
const FLOOR=SIM.replace('int reads; boolean glitch, flip;','int reads; boolean glitch, flip; double grip = 1e9;')
  .replace('if (stuck) w = 0; else if','double w0 = w; if (stuck) w = 0; else if').replace('th += w * h;','w = Math.max(w0 - grip * h, Math.min(w0 + grip * h, w)); th += w * h;')
  .replace('u.run(); System.out.println','u.automatic = true; if (f.length > 4) s.grip = Double.parseDouble(f[4]); if (f.length > 5) s.ps = Double.parseDouble(f[5]); u.run(); System.out.println');
// Pushed on in the middle of a turn, either way: the turn goes far past, comes back and lands. On the real robot (2026-12-23, stood on
// and kicked) nine of thirteen tries went 7 to 30° past and still ended within 3°, and the power was blamed for it.
test('a push in the middle of a turn is told from a power that goes too far by itself',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),KICKED.replace('int kicked;','int kicked; double at0 = -9, dir = 1;')
      .replace('w += 420; }','at0 = t; dir = rnd() < 0.5 ? -1 : 1; } if (t - at0 < 0.4) th += dir * 150 * Math.pow(Math.sin(Math.PI * (t - at0) / 0.4), 2) * h;')
      .replace('u.automatic = true;','u.automatic = true; s.vmax = Double.parseDouble(f[5]); s.brakeTau = Double.parseDouble(f[6]); s.tauUp = Double.parseDouble(f[7]); s.seed = Long.parseLong(f[8]);'));
    compile(dir,['Sim.java']);
    const at=i=>{let x=5+i*.37;return [...Array(12)].map((_,n)=>{const y=x;x+=2.6+((i*7+n*13)%10)*.31;return y.toFixed(2);}).join(',');};
    const run=jobs=>execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim',...jobs],{encoding:'utf8',timeout:240000}).trim().split(/\r?\n/).map(T.turnResultOf);
    const pushed=run([...Array(40)].map((_,i)=>`tune:1::0.75:${at(i)}:330:0.11:0.14:${i*31+7}`)),same=pushed.filter(r=>r?.best?.power===1).length;
    const blamed=pushed.flatMap(r=>r?.rounds||[]).filter(x=>!x.ok&&!x.bumped).length;
    // Before a push was told from the turn itself: 19 runs of 40, and 129 tries blamed.
    assert.ok(same>=34&&blamed<60,`pushed 12 times, ${same} of 40 runs keep the same power, ${blamed} tries blamed on it`);
    // A robot that rolls on far too long misses by itself, with nothing touching it: still the power's own miss.
    const rolls=run([...Array(6)].map((_,i)=>`tune:1::0.75:9999:600:0.5:0.25:${i*31+7}`));
    assert.ok(rolls.every(r=>!r?.best&&r.rounds.every(x=>!x.ok&&!x.bumped)),'a power that goes too far by itself is still turned down');}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
// Its own braking after the spin is no bump: on a real robot (2026-12-23) a check made after the coast named three in one run.
test('a robot nobody touches is never said to be bumped while its speed is measured',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),SIM.replace('public void pause(long ms) {','TorqueDebugTurn job; boolean said; public void pause(long ms) { if (job.state.contains("bumped")) said = true;')
      .replace('u.run(); System.out.println','s.job = u; u.automatic = true; s.vmax = 330; s.brakeTau = 0.11; s.seed = Long.parseLong(f[4]); u.run(); System.out.println(s.said); if (false) System.out.println'));
    compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Sim',...[...Array(20)].map((_,i)=>'tune:1::0.75:'+(i*31+7))],{encoding:'utf8',timeout:240000}).trim().split(/\r?\n/);
    assert.equal(out.length,20);assert.equal(out.filter(x=>x!=='false').length,0,out.join(' '));}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('turn tuning keeps a power on any floor, from waxed wood to rubber mats, without being told which',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),FLOOR);compile(dir,['Sim.java']);
    const grips=[500,800,1300,2500,6000],jobs=grips.flatMap(g=>[`tune:1::0.75:${g}:0.12`,`tune:1::0.75:${g}:0.3`]);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim',...jobs],{encoding:'utf8',timeout:240000}).trim().split(/\r?\n/).map(T.turnResultOf);
    out.forEach((r,i)=>{assert.ok(r?.best,`${jobs[i]}: ${r?.problem}`);assert.ok(r.best.worst<=2,jobs[i]);assert.ok(!r.rounds.some(x=>x.bumped),`${jobs[i]}: nothing bumped it`);});}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
// The hub's automatic tuning (tune-auto): a heading that comes late for 0.3 s (the IMU slow while a robot against a wall draws
// current) and a page that goes quiet. LATE: s.late is when the heading stops coming; QUIET: when the page stops being heard.
const LATE=SIM.replace('public double heading() { ','public double heading() { if (late > 0 && t > late && t < late + 0.3) { adv(0.008); return Double.NaN; } ')
  .replace('boolean glitch, flip;','boolean glitch, flip; double late, quiet;')
  .replace('public boolean alive() { return t < 900; }','public boolean alive() { return t < (quiet > 0 ? quiet : 900); }')
  .replace('u.run(); System.out.println','u.automatic = true; if (f.length > 4) s.late = Double.parseDouble(f[4]); if (f.length > 5) s.quiet = Double.parseDouble(f[5]); u.run(); System.out.println');
test('a heading that comes late stops the wheels and tries that power again; a page gone quiet ends the job, not as a sensor problem',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),LATE);compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim','tune:1::0.8','tune:1::0.8:12','tune:1::0.8:0:12'],{encoding:'utf8',timeout:180000}).trim().split(/\r?\n/);
    const plain=T.turnResultOf(out[0]),late=T.turnResultOf(out[1]);
    assert.ok(plain?.best,'the robot lands a power: '+out[0]);
    assert.ok(late,'a late heading is no end of the tuning: '+out[1]);assert.ok(late.best,'a power is still kept: '+out[1]);
    assert.ok(late.rounds.some(r=>['again','checked again'].includes(r.try)),'the power that came late is tried again, and says so: '+out[1]);
    assert.ok(late.rounds.length>plain.rounds.length,'one more try than without the late reading: '+plain.rounds.length+' vs '+late.rounds.length);
    assert.equal(out[2],'none ended','a page gone quiet ends it as ended (the page tunes again after that), not as the heading sensor: '+out[2]);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a higher turn power that misses twice keeps the heading timing from the successful lower recheck',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    // Stall only at 85% and simulate slow reads there. Capture the actual timing as each 80% check finishes.
    const sim=SIM.replace('boolean glitch, flip;', 'boolean glitch, flip; TorqueDebugTurn job; double keptMs;')
      .replace('public double heading() { ', 'public double heading() { if (job.powerAt == .85) job.readMs = 20; ')
      .replace('public void power(double turn) { ', 'public void power(double turn) { if (job.powerAt == .85) turn = 0; ')
      .replace('public void setUp()', 'public void keep(String frame) { if (job.powerAt == .85 && !job.state.equals("done")) keptMs = job.readMs; } public void setUp()')
      .replace('u.run(); System.out.println', 's.job = u; u.automatic = true; u.run(); System.out.println(s.keptMs); System.out.println');
    fs.writeFileSync(path.join(dir,'Sim.java'),sim);compile(dir,['Sim.java']);
    const [ms,line]=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Sim','tune:1::0.8'],{encoding:'utf8',timeout:30000}).trim().split(/\r?\n/);
    const result=JSON.parse(line);
    assert.equal(result.kept,.8);assert.match(result.issue,/missed at 85% twice/);
    assert.ok(result.rounds.some(r=>r.power===.8&&r.ok&&r.try==='checked again'));
    assert.ok(Math.abs(result.readMs-Number(ms))<=.005,`saved ${result.readMs} ms vs rechecked ${ms} ms`);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('an automatic turn with a lost heading keeps only a measured lower pass and never powers up again',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    const lost=SIM.replace('boolean glitch, flip;', 'boolean glitch, flip, lost, recheck; TorqueDebugTurn turn; String fault;')
      .replace('public double heading() { ', `public double heading() {
        if (fault.equals("recheck") && turn.powerAt == .85 && !recheck) { recheck = true; return Double.NaN; }
        if (fault.equals("early") || fault.equals("verify") || turn.powerNow != 0 &&
            (fault.equals("recheck") ? recheck && turn.powerAt == .8 : turn.powerAt == .85)) lost = true;
        if (lost) return Double.NaN; `)
      .replace('public void power(double turn) { ','public void power(double turn) { if (lost && turn != 0) throw new AssertionError("power after heading loss"); ')
      .replace('public boolean alive() { return t < 900; }',`public boolean hubUnresponsive() { return lost && (fault.equals("hub") || fault.equals("verify")); }
        public boolean alive() { return !(lost && fault.equals("quiet")); }`)
      .replace('u.run(); System.out.println','s.turn = u; s.fault = f[2]; u.automatic = true; u.pinpoint = f[2].equals("pin"); u.run(); System.out.println');
    fs.writeFileSync(path.join(dir,'Sim.java'),lost);compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim',
      'tune:1:imu:0.8','tune:-1:hub:0.8','tune:1:pin:0.85','tune:1:early:0.8','tune:1:quiet:0.8','angles-auto:1:verify:0.8','tune:1:recheck:0.75'],
      {encoding:'utf8',timeout:30000}).trim().split(/\r?\n/);
    for(const [i,sensor] of [[0,/Control Hub’s IMU/],[1,/Hub stopped responding/]]){
      const result=JSON.parse(out[i]);
      assert.equal(result.headingLost,true);assert.equal(result.failedPower,.85);
      assert.equal(result.kept,.8);assert.equal(result.backwards,i===1);
      assert.match(result.issue,sensor);assert.doesNotMatch(result.issue,/cable/i);
      assert.deepEqual(result.rounds.map(r=>[r.power,r.ok,r.turns]),[[.8,true,4]]);
      assert.equal(T.turnResultOf(out[i]).best.power,.8);
    }
    const pin=JSON.parse(out[2]);assert.match(pin.issue,/Pinpoint/);assert.equal(pin.failedPower,.85);
    assert.equal(pin.kept,null);assert.deepEqual(pin.rounds,[]);
    const early=JSON.parse(out[3]);assert.equal(early.headingLost,true);assert.equal(early.failedPower,null);
    assert.equal(early.kept,null);assert.equal(early.least,null);
    assert.equal(out[4],'none ended','a lost connection is never a heading warning');
    assert.match(out[5],/^none problem: heading unavailable: .*Hub stopped responding/);
    const recheck=JSON.parse(out[6]);assert.equal(recheck.failedPower,.8);assert.equal(recheck.kept,.75,'the earlier pass at the failed power cannot count');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('no false stops in IMU tuning: a fast robot that coasts a long way, and a single bad heading reading of 0, still finish the tuning',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),SIM);compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim','tune:1:fast','tune:1:glitch:0.5','check:1:glitch','tune:1:flip'],{encoding:'utf8',timeout:180000}).trim().split(/\r?\n/);
    for(const [i,name] of [[0,'fast'],[1,'glitch']]){assert.doesNotMatch(out[i],/^none/,`${name}: the tuning finished with a result: ${out[i]}`);const res=T.turnResultOf(out[i]);assert.ok(res,`${name}: ${out[i]}`);assert.doesNotMatch(out[i],/turned away/);}
    // With a bad reading now and then, every power it tries is measured to the end (3 misses in a row may then end it; a bad 0 makes a turn look far past).
    assert.ok(T.turnResultOf(out[1]).rounds.length>=3&&T.turnResultOf(out[1]).rounds.every(x=>Number.isFinite(x.worst)),'every power it tried was measured: '+out[1]);
    assert.match(out[2],/"check":true/,'a check with a bad reading now and then is not stopped: '+out[2]);
    // A heading that turns round after the tuning found its sign: every power's turns go the wrong way, and the tuning says that, not the hub's facing.
    const flip=T.turnResultOf(out[3]);assert.ok(flip,out[3]);assert.match(flip.problem,/^At every power, a turn went the wrong way, so Torque kept none of them\..*the Control Hub’s IMU may count a turn the other way/,flip.problem);assert.equal(flip.best,null);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
// IMU tuning goes up from the team's Turn power to 100%, 5% at a time. A power that misses, with one below it that landed: that one
// is tried again (once more if it misses), then the missed one again; a second miss stops there and keeps the power below. With none
// below it landed: tried again once, then on up; 3 of those in a row end it. The top, landed only on its second try, lands once more.
// The page's copy (DeckChassisTeleop.turnLadder, turnWalk) and the robot's (TorqueDebugTurn.ladder, TorqueDebugWalk) agree. Each case:
// what, start, how each try at each power would go (the last answer repeats), the tries, which is kept (-1: none), where it stopped short.
const T_=true,F_=false,WALKS=[
  ['start 100%, it lands',1,[T_],1,0,-1],['start 100%, it misses twice: nothing kept',1,[F_],2,-1,-1],
  ['start 80%, every power lands: 100% is kept',.8,[T_,T_,T_,T_,T_],5,4,-1],
  ['one bad try at 90%: 85% checked again, 90% again, then on up to 100%',.8,[T_,T_,[F_,T_],T_,T_],7,4,-1],
  ['90% misses twice: it stops there and keeps 85%',.8,[T_,T_,F_,T_,T_],5,1,2],
  ['100% lands only on its second try and misses once more: 95% is kept',.8,[T_,T_,T_,T_,[F_,T_,F_]],8,3,4],
  ['100% lands on its second try and once more: 100% is kept',.8,[T_,T_,T_,T_,[F_,T_,T_]],8,4,-1],
  ['85%, checked again after 90% missed, misses twice: it stops and keeps 80%, the good power under it, once that lands checked again too',.8,[T_,[T_,F_,F_],F_,T_,T_],6,0,2],
  ['90% and then 85%, checked again after 95% missed, each miss twice: 80% is checked again and kept',.8,[T_,[T_,F_,F_],[T_,F_,F_],F_,T_],9,0,3],
  ['80%, checked again after 85% missed, misses twice: nothing good is left under it, so none is kept',.8,[[T_,F_,F_],F_,T_,T_,T_],4,-1,1],
  ['nothing lands at first: each power tried twice, three in a row end it',.8,[F_,F_,F_,T_,T_],6,-1,-1],
  ['a bad first try at 80%, tried again, lands: on up to 100%',.8,[[F_,T_],T_,T_,T_,T_],6,4,-1]];
test('IMU tuning goes up from its Turn power to 100%, steps back and tries a missed power again, and keeps the last good one (the page’s copy)',()=>{
  assert.deepEqual(T.turnLadder(1),[1]);assert.deepEqual(T.turnLadder(.8),[.8,.85,.9,.95,1]);assert.equal(T.turnLadder(.5).length,11);assert.deepEqual(T.turnLadder(undefined),[1],'none said: 100%');
  for(const [what,start,tries,count,kept,issue] of WALKS){assert.equal(tries.length,T.turnLadder(start).length,what+': a case for each power');const w=T.turnWalk(tries);assert.deepEqual({tries:w.tries,kept:w.kept,issue:w.issue},{tries:count,kept,issue},what);}
  assert.deepEqual(T.turnWalk(WALKS[3][2]).order,[0,1,2,1,2,3,4],'90% missed: 85% again, then 90% again');
  assert.deepEqual(T.turnWalk(WALKS[5][2]).order,[0,1,2,3,4,3,4,4],'100% missed: 95% again, 100% again, then 100% once more');
  // A quick check (one round of four turns) at each power on the way up, never what a power is kept by.
  assert.deepEqual(T.turnWalk(WALKS[2][2]).rounds,[1,1,1,1,3],'every power lands: 12 turns at 100%');
  assert.deepEqual(T.turnWalk(WALKS[3][2]).rounds,[1,1,1,5,3,1,3],'85% checked again: 20 turns; 90% tried again: 12');
  assert.equal(T.turnLadder(.8)[3],.95);assert.equal(T.turnLadder(.5)[5],.75);
  // An old U line has no starting power (100%); a new one carries it as an odd last field, after the drive motors.
  const motors=[{name:'a',power:1},{name:'b',power:-1}],line=o=>T.turnLineOf({job:'tune',heading:{kind:'hub',name:'imu'},motors,...o}).line.split('\t');
  assert.equal(line({}).length,16,'100%: no extra field');assert.deepEqual(line({most:.8}).slice(-1),['0.8']);assert.equal(line({most:.8}).length,17);assert.equal(line({most:1}).length,16);});
test('the robot’s own walk: TorqueDebugTurn.ladder and walk, for every case',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Walk.java'),['public class Walk { public static void main(String[] a) {',
      ...WALKS.map(([,start,tries])=>`  { double[] l = TorqueDebugTurn.ladder(${start}); java.util.List<Integer> o = new java.util.ArrayList<>(); int[] w = TorqueDebugTurn.walk(new boolean[][]{${tries.map(x=>`{${[].concat(x).join(',')}}`).join(',')}}, o); System.out.println(l.length + " " + l[0] + " " + l[l.length - 1] + " " + w[0] + " " + w[1] + " " + w[2] + " " + o); }`),
      // Carried on from the power that had landed: missed twice, nothing higher is tried.
      '  { TorqueDebugWalk w = new TorqueDebugWalk(5); w.landedFirst = true; w.landed(false); w.landed(false); System.out.println("carried " + w.done + " " + w.next() + " " + w.words(TorqueDebugTurn.ladder(0.8))); }',`  { TorqueDebugWalk w = new TorqueDebugWalk(5); for (boolean b : new boolean[]{true,true,true,true,true}) w.landed(b); System.out.println(w.words(TorqueDebugTurn.ladder(0.8))); }`,`  { TorqueDebugWalk w = new TorqueDebugWalk(5); for (boolean b : new boolean[]{true,true,false,true,false}) w.landed(b); System.out.println(w.words(TorqueDebugTurn.ladder(0.8))); }`,`  { TorqueDebugWalk w = new TorqueDebugWalk(5); for (boolean b : new boolean[]{true,true,false,false,false}) w.landed(b); System.out.println(w.words(TorqueDebugTurn.ladder(0.8))); }`,`  { TorqueDebugWalk w = new TorqueDebugWalk(5); for (boolean b : new boolean[]{true,true,true,true,false,true,true,false}) w.landed(b); System.out.println(w.words(TorqueDebugTurn.ladder(0.8))); }`,`  { TorqueDebugWalk w = new TorqueDebugWalk(1); for (boolean b : new boolean[]{false,true,false}) w.landed(b); System.out.println(w.words(TorqueDebugTurn.ladder(1))); }`,'} }'].join('\n'));compile(dir,['Walk.java']);
    const out=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Walk'],{encoding:'utf8',timeout:60000}).trim().split(/\r?\n/);
    WALKS.forEach(([what,start,tries,count,kept,issue],i)=>{const l=T.turnLadder(start),j=x=>x===1?'1.0':String(x),order=T.turnWalk(tries).order;
      assert.equal(out[i],`${l.length} ${j(l[0])} ${j(l.at(-1))} ${count} ${kept} ${issue} [${order.join(', ')}]`,what);});
    // What the student reads where it stopped short, for each way it can.
    assert.equal(out[WALKS.length],'carried true -1 Turn tuning missed at 80% twice, so no power was kept.');
    assert.deepEqual(out.slice(WALKS.length+1),['','Turn tuning missed at 90% twice, so Torque kept 85%.',
      'Turn tuning missed at 90%, and 85%, which had landed, missed twice when tried again, so Torque stopped there and kept 80%.',
      'Turn tuning landed 100% only on its second try and missed it once more, so Torque kept 95%.',
      'Turn tuning landed 100% only on its second try and missed it once more, so no power was kept.']);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('however a climb goes, the power it keeps has landed a full check, and the robot and the page’s copy make the same tries, the same rounds and say the same',t=>{
  const dir=javaDir(t);if(!dir)return;
  // Every way a climb of four powers can go: 1, the try landed; 0, it missed.
  const ladder=T.turnLadder(.85),page=[],ways=[''];
  while(ways.length){const way=ways.pop(),w=T.powerWalk(ladder,{misses:3,quick:true}),tries=ladder.map(()=>[]);
    for(const b of way){tries[w.next()].push(b==='1');w.landed(b==='1');}
    if(!w.done){ways.push(way+'1',way+'0');continue;}
    const r=T.turnWalk(tries),last=r.order.flatMap((i,k)=>i===r.kept&&way[k]==='1'?[r.rounds[k]]:[]).at(-1);
    if(r.kept>=0)assert.ok(last>=3,`${way}: kept on ${last} round`);
    page.push([way,r.order.join(''),r.rounds.join(''),r.kept,r.issue<0?'':w.words('Turn tuning')].join('|'));}
  assert.ok(page.length>300,page.length+' ways');
  try{fs.writeFileSync(path.join(dir,'Ways.java'),['public class Ways {',
      '  static void go(String way) { TorqueDebugWalk w = new TorqueDebugWalk(4); StringBuilder o = new StringBuilder(), r = new StringBuilder();',
      '    for (char c : way.toCharArray()) { o.append(w.next()); r.append(w.rounds()); w.landed(c == \'1\'); }',
      '    if (!w.done) { go(way + "1"); go(way + "0"); } else System.out.println(way + "|" + o + "|" + r + "|" + w.kept + "|" + w.words(TorqueDebugTurn.ladder(0.85))); }',
      '  static String alone(boolean landedFirst) { TorqueDebugWalk w = new TorqueDebugWalk(1); w.landedFirst = landedFirst; int first = w.rounds(); w.landed(false); return first + " " + w.rounds(); }',
      // One power alone: 3 rounds, or 5 when it had landed before the connection dropped (on the way up, so perhaps only a quick check).
      '  public static void main(String[] a) { go(""); System.out.println(alone(false) + ", " + alone(true)); } }'].join('\n'));compile(dir,['Ways.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Ways'],{encoding:'utf8',timeout:60000}).trim().split(/\r?\n/);
    assert.equal(out.pop(),'3 3, 5 3');assert.deepEqual(out.sort(),page.sort());}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a turn is done once the robot has really stopped: the hold and the wait after it are one wait, and a robot held still under power never counts as at rest',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),SIM);
    fs.writeFileSync(path.join(dir,'Rest.java'),['public class Rest { static class Timed extends Sim { double lastOn; Timed() { super(1); } public void power(double turn) { if (turn != 0) lastOn = t; super.power(turn); } }',
      '  public static void main(String[] a) throws Exception {',
      '    for (double brake : new double[]{0.03, 0.06, 0.12, 0.25}) { Timed s = new Timed(); s.brakeTau = brake; TorqueDebugTurn u = new TorqueDebugTurn(s, "check", 1, 2); u.top = 0.8; u.least = 0.18; u.slowFrom = 90; u.brake = 0.0014; u.read();',
      '      for (double target : new double[]{90, 0, -90, 0}) { double[] r = u.turnTo(target); double wait = s.t - s.lastOn, h = s.th; s.adv(1); System.out.println(brake + " " + r[0] + " " + wait + " " + Math.abs(s.th - h) + " " + r[8]); } }',
      '    Timed s = new Timed(); s.ps = 2; TorqueDebugTurn u = new TorqueDebugTurn(s, "check", 1, 2); u.top = 0.8; u.least = 0.18; u.read(); u.turnTo(90); System.out.println("held " + u.blind + " " + (s.t - s.lastOn)); } }'].join('\n'));
    compile(dir,['Rest.java']);
    const out=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Rest'],{encoding:'utf8',timeout:60000}).trim().split(/\r?\n/),held=out.pop().split(' ');
    assert.equal(out.length,16);
    for(const line of out){const [brake,off,wait,rolled,quiet]=line.split(' ').map(Number);
      assert.ok(off<=2,`it lands: ${line}`);assert.equal(quiet,1,line);
      // Counted twice, this simulated robot's wait would be .59 s and what it takes to brake.
      assert.ok(wait>=.25&&wait<.5+brake,`still for a quarter second, and not waited for twice: ${line}`);
      assert.ok(rolled<.25,`it was really at rest, within what the IMU can show: ${line}`);}
    assert.equal(held[1],'true');assert.ok(+held[2]>=.24,'held still under power, the count starts once the power is off: '+held[2]);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('IMU tuning runs in Torque Debug, start to end, on a simulated robot: up from its Turn power until a power misses, a heading that counts backwards, the check and the turn test',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),SIM);compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim','tune:1::0.8','tune:-1::0.8','check:1','test:1','tune:1'],{encoding:'utf8',timeout:120000}).trim().split(/\r?\n/);
    const [std,back]=out.slice(0,2).map(T.turnResultOf),check=JSON.parse(out[2]);
    for(const [name,res] of [['tuning',std],['backwards',back]]){assert.ok(res,`${name}: a result (${out.join(' | ')})`);assert.ok(res.best,`${name}: a power landed: ${JSON.stringify(res.rounds)}`);}
    assert.equal(std.backwards,false);const tried=std.rounds.map(x=>x.power),oks=std.rounds.map(x=>x.ok);assert.equal(tried[0],.8,'from 80% up');
    // The powers it tried, in order, are the walk's for how each try went; the power it kept is the walk's.
    const ladder=T.turnLadder(.8),each=ladder.map(p=>std.rounds.filter(x=>Math.abs(x.power-p)<.001).map(x=>x.ok)),walk=T.turnWalk(each.map(x=>x.length?x:[false]));
    assert.deepEqual(tried,walk.order.map(i=>ladder[i]),'it walks the powers as the page’s copy does: '+JSON.stringify(std.rounds));
    assert.equal(std.best.power,ladder[walk.kept],'the power the walk keeps is kept');
    // Each try's turns: all of its rounds when it landed, fewer when one missed. The try a power is kept by is never a quick check.
    std.rounds.forEach((r,i)=>assert.ok(r.ok?r.turns===4*walk.rounds[i]:r.turns>=1&&r.turns<=4*walk.rounds[i],JSON.stringify(r)));
    for(const res of [std,back])assert.ok(res.best.turns>=12,'kept on a full check: '+JSON.stringify(res.best));
    const full=T.turnResultOf(out[4]);assert.ok(full,out[4]);assert.deepEqual(full.rounds.map(x=>x.power),[1],'from 100%, only 100% is tried');
    assert.equal(back.backwards,true,'a heading that counts a left turn as a right one is found');
    assert.equal(check.check,true);assert.equal(check.turns.length,4);assert.ok(check.turns.every(x=>x.off<=2),JSON.stringify(check.turns));
    const tt=JSON.parse(out[3]);assert.equal(tt.test,true);assert.deepEqual(tt.turns.map(x=>x.target),T.TURN_TEST.angles,'a turn to each angle, 180° included');assert.ok(tt.turns.every(x=>x.off<=2),JSON.stringify(tt.turns));}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('the Hub IMU uses fresh SDK timestamps while raw scans stay off its address and out of automatic turns',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    fs.writeFileSync(path.join(dir,'Acquisition.java'),`import java.lang.reflect.Proxy;
import java.net.Socket;
import java.util.Collections;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.IMU;
import org.firstinspires.ftc.robotcore.external.navigation.*;
public class Acquisition {
  static void require(boolean yes, String why) { if (!yes) throw new AssertionError(why); }
  static class Hub extends LynxModule {
    boolean lost;
    public int getModuleAddress() { return 173; }
    public boolean isParent() { return true; }
    public boolean isNotResponding() { return lost; }
  }
  static class Debug extends TorqueDebug {
    int probes;
    boolean answers(LynxModule h, int bus, int addr) {
      require(!(bus == 0 && addr == 0x28 || bus == 1 && addr == 0x29), "raw IMU access");
      probes++;
      if (bus == 3 && addr == I2C_LAST) running = false;
      return false;
    }
    double portVolts(LynxModule h, int port) { return 0; }
  }
  public static void main(String[] args) throws Exception {
    Debug d = new Debug(); Hub h = new Hub(); d.hubs.add(h);
    long[] stamp = new long[2];
    IMU imu = (IMU) Proxy.newProxyInstance(IMU.class.getClassLoader(), new Class<?>[]{IMU.class},
      (proxy, method, params) -> {
        switch (method.getName()) {
          case "getRobotYawPitchRollAngles": return new YawPitchRollAngles(AngleUnit.DEGREES, 7, 0, 0, stamp[0]);
          case "getRobotAngularVelocity": return new AngularVelocity(AngleUnit.DEGREES, 0, 0, 0, stamp[1]);
          default: return null;
        }
      });
    d.i2c.add(imu); d.i2cKinds.add("imu"); d.i2cNames.add("imu"); d.i2cPlace = new int[][]{{0,1,0x29}};
    d.i2cLast = new String[1]; d.i2cAt = new long[1]; d.imuAt = new long[1]; d.i2cOn = new int[]{0};
    d.watchHub();
    require(d.probes == 4 * (d.I2C_LAST - d.I2C_FIRST + 1) - 2, "remaining addresses still checked");
    d.running = d.connected = true; d.client = new Socket(); d.heard = TorqueDebug.nowMs();
    TorqueDebugTurnHub robot = new TorqueDebugTurnHub(d, imu, false, Collections.emptyList(), new String[0]);
    robot.owner = d.client; robot.automatic = true;
    for (int i = 0; i < 2; i++) for (long bad : new long[]{0, System.nanoTime()-500_000_000, System.nanoTime()+500_000_000}) {
      stamp[0] = stamp[1] = System.nanoTime(); stamp[i] = bad;
      d.pollI2c(0, TorqueDebug.nowMs());
      require(d.i2cLast[0] == null && !Double.isFinite(robot.heading()), "missing, stale or future timestamp");
    }
    require(TorqueDebug.unitQ(new Quaternion(1,0,0,0,0)) == null, "SDK fallback identity is not an orientation");
    stamp[0] = stamp[1] = System.nanoTime();
    d.pollI2c(0, TorqueDebug.nowMs());
    require(d.i2cLast[0] != null && robot.heading() == 7, "SDK reading survives a raw address miss");
    System.out.println(d.frame(0,0,0,TorqueDebug.nowMs()));
    TorqueDebugTurn t = d.imuTurn = new TorqueDebugTurn(robot, "tune", 1, 2);
    t.automatic = true; t.i2cIndex = 0; t.motors = new int[]{0}; t.powers = new double[]{1}; t.powerNow = .3;
    d.motorPower = new double[1]; d.motorAt = new long[1]; d.motorCut = new boolean[1];
    require(d.pauseProbes(), "automatic turn owns the bus");
    d.runTurn(TorqueDebug.nowMs()); require(d.motorPower[0] == .3, "current heading permits power");
    robot.acquired = System.nanoTime() - 300_000_000L;
    d.runTurn(TorqueDebug.nowMs()); require(d.motorPower[0] == 0, "blocked sensor read cuts turn power");
    robot.acquired = System.nanoTime(); h.lost = true;
    d.runTurn(TorqueDebug.nowMs());
    require(d.motorPower[0] == 0 && t.headingFault.equals(TorqueDebugTurn.HUB_DOWN), "Hub outage has its own cause");
    require(!Double.isFinite(robot.heading()), "no heading during a Hub outage");
    System.out.println(d.frame(0,0,0,TorqueDebug.nowMs()));
  }
}`);
    compile(dir,['Acquisition.java']);
    const [ok,down]=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Acquisition'],{encoding:'utf8',timeout:15000}).trim().split(/\r?\n/).map(JSON.parse);
    assert.deepEqual(ok.on,[1]);assert.equal(ok.hubUnresponsive,false);
    assert.deepEqual(down.on,[0]);assert.equal(down.hubUnresponsive,true);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Torque Debug times and stops chassis pulses on the hub',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    fs.writeFileSync(path.join(dir,'Pulse.java'),`import java.lang.reflect.Proxy;
import java.net.Socket;
import java.util.Arrays;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.IMU;
import org.firstinspires.ftc.robotcore.external.navigation.*;

public class Pulse {
  static void require(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
  // q turned deg degrees about axis (0 X, 1 Y, 2 Z) from level.
  static void turn(float[] q, double deg, int axis) { double h = Math.toRadians(deg) / 2; q[0] = (float) Math.cos(h); q[1] = q[2] = q[3] = 0; q[1 + axis] = (float) Math.sin(h); }
  public static void main(String[] args) throws Exception {
    TorqueDebug d = new TorqueDebug();
    d.client = new Socket();
    d.connected = true;
    d.motorPower = new double[4];
    d.motorAt = new long[4];
    d.motorCut = new boolean[4];
    d.motorOverSince = new long[4];
    d.crPower = new double[0];
    d.lightOn = new boolean[0];
    d.i2cNames.add("imu");
    d.i2cKinds.add("imu");
    d.i2cOn = new int[]{1};
    long[] age = {0};
    // The IMU's fused orientation (w, x, y, z), as the SDK gives it.
    float[] q = {1, 0, 0, 0};
    d.i2c.add((IMU) Proxy.newProxyInstance(IMU.class.getClassLoader(), new Class<?>[]{IMU.class},
      (proxy, method, params) -> new Quaternion(q[0], q[1], q[2], q[3], System.nanoTime() - age[0])));
    DcMotorEx.ZeroPowerBehavior[] zero = new DcMotorEx.ZeroPowerBehavior[4];
    Arrays.fill(zero, DcMotorEx.ZeroPowerBehavior.FLOAT);
    zero[3] = DcMotorEx.ZeroPowerBehavior.BRAKE;
    int[] reads = new int[4], ticks = new int[4];
    double[] amps = new double[4];
    for (String n : Arrays.asList("lf", "rf", "lb", "rb")) {
      int port = d.motorNames.size();
      d.motorNames.add(n);
      d.motors.add((DcMotorEx) Proxy.newProxyInstance(DcMotorEx.class.getClassLoader(), new Class<?>[]{DcMotorEx.class},
        (proxy, method, params) -> {
          if (method.getName().equals("getZeroPowerBehavior")) return zero[port];
          if (method.getName().equals("setZeroPowerBehavior")) { zero[port] = (DcMotorEx.ZeroPowerBehavior)params[0]; return null; }
          if (method.getName().equals("getCurrent")) { reads[port]++; return amps[port]; }
          if (method.getName().equals("getCurrentPosition")) return ticks[port];
          return null;
        }));
    }
    String pulse = "A\\t1\\t500\\timu:imu\\tlf\\t0.25\\trf\\t0.25\\tlb\\t0.25\\trb\\t0.25";
    long now = TorqueDebug.nowMs();
    d.heard = now;
    // Reverse the motor names in the command: the pulse slot can differ from the manifest index.
    String one = "A\\t9\\t500\\timu:imu\\trb\\t0\\tlb\\t0\\trf\\t0.3\\tlf\\t0";
    amps[1] = .002;
    d.apply(one, d.client);
    d.runChassisPulse(now);
    require(d.chassisPulse.currentIndex == 2 && d.chassisPulse.idleAmps == .002 && reads[1] == 1,
      "idle belongs to rf; the power-on tick is not a second current reading");
    for (double a : new double[]{.16, .17}) {
      amps[1] = a; d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    }
    d.chassisPulse.start -= 600_000_000; amps[1] = 9; d.runChassisPulse(now);
    require(d.chassisPulse.duringAmps.toString().equals("0.16,0.17") && Arrays.equals(reads,new int[]{0,3,0,0}),
      "fresh ADC reads only on the powered port, excluding cutoff");
    require(d.chassisPulse.json().contains("\\"index\\":2,\\"idle\\":0.002,\\"during\\":[0.16,0.17]"), "proof carries its slot and times");
    d.apply(pulse, d.client);
    d.runChassisPulse(now);
    require(d.motorPower[0] == .25 && !d.chassisPulse.done, "first tick powers the motors");
    d.chassisPulse.start -= 600_000_000;
    d.runChassisPulse(now);
    require(d.motorPower[0] == 0 && d.chassisPulse.done && d.chassisPulse.problem.isEmpty(), "deadline cuts power");
    d.apply(pulse, d.client);
    d.runChassisPulse(now);
    d.client = new Socket();
    d.runChassisPulse(now);
    require(d.motorPower[0] == 0 && d.chassisPulse.problem.contains("disconnected"), "reconnect cannot continue the old pulse");
    d.apply(pulse, d.client);
    d.runChassisPulse(now);
    d.apply("X", d.client);
    require(d.motorPower[0] == 0 && d.chassisPulse.problem.contains("Stopped"), "stop cuts power");
    d.apply(pulse.replace("0.25", "1.00"), d.client);
    d.runChassisPulse(now);
    require(d.motorPower[0] == 1 && !d.chassisPulse.done, "a full-power bounded pulse is accepted");
    d.apply("X", d.client);
    d.apply(pulse.replace("0.25", "1.01"), d.client);
    require(d.chassisPulse.done && d.motorPower[0] == 0, "out-of-range power is refused");
    d.motorCut[0] = true;
    d.apply(pulse, d.client);
    require(d.motorCut[0] && d.chassisPulse.done && d.chassisPulse.cutIndex == 0 && d.chassisPulse.problem.contains("current"), "calibration identifies the latched port and preserves its cut");
    // X lets every motor go: the next pulse runs. A pulse the limit cut still says so after its X; the watchdog's own stop keeps the cut.
    d.apply("X", d.client); d.apply(pulse, d.client); d.runChassisPulse(now);
    require(!d.chassisPulse.done && d.motorPower[0] == .25, "a pulse runs after X: " + d.chassisPulse.problem);
    d.motorCut[2] = true; d.runChassisPulse(now); d.stopOutputs(false);
    require(d.motorCut[2], "the watchdog's stop keeps the cut");
    d.apply("X", d.client);
    require(!d.motorCut[2] && d.chassisPulse.cutIndex == 2 && d.chassisPulse.problem.contains("current limit"), "the cut pulse keeps its reason: " + d.chassisPulse.problem);
    d.apply(pulse.replace("0.25", "bad"), d.client);
    require(d.chassisPulse.done && d.motorPower[0] == 0, "bad commands cannot leave a pending pulse");
    // A stalled motor's jolt: the hub tips 10° about its X axis and back. The pulse goes on.
    d.apply(pulse, d.client);
    d.runChassisPulse(now);
    turn(q, 10, 0); d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    turn(q, 0, 0); d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    require(!d.chassisPulse.done && d.motorPower[0] == .25, "a jolt does not stop the pulse: " + d.chassisPulse.problem);
    // A real spin: 120° about Z, and the same turn read by a hub on its side (about its X), both cut power.
    for (int axis : new int[]{2, 0}) {
      turn(q, 0, 0);
      d.apply(pulse, d.client);
      d.runChassisPulse(now);
      turn(q, 120, axis); d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
      require(d.motorPower[0] == 0 && d.chassisPulse.problem.contains("more than 90°"), "a spin cuts power: " + d.chassisPulse.problem);
    }
    // Where the pulse began does not matter: from 170° to -170° is 20°.
    turn(q, 170, 2);
    d.apply(pulse, d.client);
    d.runChassisPulse(now);
    turn(q, -170, 2); d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    require(!d.chassisPulse.done, "20° across the wrap is 20°: " + d.chassisPulse.problem);
    d.apply("X", d.client);
    turn(q, 0, 0);
    d.apply(pulse, d.client);
    d.runChassisPulse(now);
    q[0] = Float.NaN; d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    require(d.motorPower[0] == 0 && d.chassisPulse.problem.contains("responding"), "a reading that is not a number cuts power");
    q[0] = Float.POSITIVE_INFINITY;
    d.apply(pulse, d.client);
    d.runChassisPulse(now);
    require(d.motorPower[0] == 0 && d.chassisPulse.done && d.chassisPulse.problem.contains("responding"), "infinite orientation cannot start a pulse");
    // An IMU with no orientation at all never starts a pulse.
    q[0] = 0;
    d.apply(pulse, d.client);
    d.runChassisPulse(now);
    require(d.motorPower[0] == 0 && d.chassisPulse.done && d.chassisPulse.problem.contains("responding"), "no orientation, no pulse");
    turn(q, 0, 0);
    d.apply(pulse, d.client);
    d.runChassisPulse(now);
    age[0] = 1_000_000_000; d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    require(d.motorPower[0] == 0 && d.chassisPulse.problem.contains("responding"), "stale sensor cuts power");

    // A line pulse uses raw encoder polarities, not the sides the motors are on.
    age[0] = 0; d.heard = now = TorqueDebug.nowMs();
    String line = "A\\t14\\t500\\timu:imu\\tlf\\t-.25\\trf\\t.25\\tlb\\t-.25\\trb\\t.25" +
        "\\tline\\tZ\\t1\\t0\\t4\\t-.01\\t.02\\t-.01\\t.02";
    for (String bad : Arrays.asList(line.replace("Z", "Yz"), line.replace("Z\\t1", "Z\\t0"),
          line.replace("Z\\t1\\t0", "Z\\t1\\t16"), line.replace(".25", ".3501"), line.replace("500", "501"),
          line.replace("line", "wrong"), line.replace(".02", "0"), line.replace(".02", "NaN"), line.replace(".02", "Infinity"),
          line.replace("0\\t4", "0\\t19"), line.replace("0\\t4", "0\\t0"), line + "\\texcess", line.substring(0, line.lastIndexOf('\\t')))) {
      d.apply(bad, d.client); d.runChassisPulse(now);
      require(d.chassisPulse.done && !d.chassisPulse.problem.isEmpty() && Arrays.equals(d.motorPower, new double[4]), "bad line ran: " + bad);
    }
    for (int sign : new int[]{1, -1}) {
      String command = sign == 1 ? line : "A\\t15\\t500\\timu:imu\\tlf\\t.25\\trf\\t-.25\\tlb\\t.25\\trb\\t-.25" +
          "\\tline\\tZ\\t1\\t0\\t-4\\t-.01\\t.02\\t-.01\\t.02";
      Arrays.fill(ticks, Integer.MIN_VALUE + 1); // At least one counter wraps.
      turn(q, 179, 2);
      d.apply(command, d.client); d.runChassisPulse(now);
      for (DcMotorEx.ZeroPowerBehavior z : zero) require(z == DcMotorEx.ZeroPowerBehavior.BRAKE, "brake during line");
      require(d.motorPower[0] == -.25 * sign && d.motorPower[1] == .25 * sign, "line starts straight");
      for (int i = 0; i < 4; i++) ticks[i] += (i%2 == 0 ? -100 : 50) * sign;
      turn(q, -177, 2); d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
      TorqueChassisLine control = d.chassisPulse.line;
      require(!d.chassisPulse.done && Math.abs(control.turn - 4) < .001 && control.distance == sign, "signed angle or travel");
      require((Math.abs(d.motorPower[0]) - Math.abs(d.motorPower[1])) * sign > 0, "right correction changes sides in reverse");
      for (int i = 0; i < 4; i++) {
        require(Math.abs(d.motorPower[i]) <= .25 && d.motorPower[i] * control.base[i] > 0, "steering limits");
        ticks[i] += (i%2 == 0 ? -250 : 125) * sign;
      }
      turn(q, 179, 2); d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
      require(!d.chassisPulse.done && Math.abs(d.motorPower[1]) < .25, "decelerate before target");
      for (int i = 0; i < 4; i++) ticks[i] += (i%2 == 0 ? -50 : 25) * sign;
      d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
      require(d.chassisPulse.done && d.chassisPulse.problem.isEmpty() && control.reached && control.distance == 4 * sign &&
          Arrays.equals(d.motorPower, new double[4]), "stop at signed distance before deadline");
      d.restoreLineBrakes(false);
      require(zero[0] == DcMotorEx.ZeroPowerBehavior.BRAKE, "brake while coasting");
      d.chassisPulse.finishedAt -= 310_000_000L;
      d.restoreLineBrakes(false);
      require(zero[0] == DcMotorEx.ZeroPowerBehavior.FLOAT && zero[3] == DcMotorEx.ZeroPowerBehavior.BRAKE, "restore per motor");
      System.out.println(d.chassisPulse.json());

      // The right side has an 80% balance adjustment. Keep that ratio throughout each launch.
      String faster = command.replace(".25", ".35").replace("rf\\t.35", "rf\\t.28").replace("rf\\t-.35", "rf\\t-.28")
          .replace("rb\\t.35", "rb\\t.28").replace("rb\\t-.35", "rb\\t-.28");
      d.apply(faster, d.client);
      d.chassisPulse.start -= 150_000_000L; // Delayed first sample must not skip the launch.
      d.runChassisPulse(now);
      control = d.chassisPulse.line;
      require(!d.chassisPulse.done && d.motorPower[0] == -.25 * sign && Math.abs(d.motorPower[1] - .20 * sign) < 1e-8,
          "balanced launch at 25%: " + d.chassisPulse.problem);
      control.launchedAt = System.nanoTime() - 60_000_000L;
      d.chassisPulse.last -= 20_000_000L; d.runChassisPulse(now);
      require(Math.abs(d.motorPower[0] + .30 * sign) < .015 && Math.abs(d.motorPower[1] + .8 * d.motorPower[0]) < 1e-8,
          "balanced halfway through launch");
      control.launchedAt -= 65_000_000L;
      d.chassisPulse.last -= 20_000_000L; d.runChassisPulse(now);
      require(d.motorPower[0] == -.35 * sign && d.motorPower[1] == .28 * sign, "reach requested wheel powers");
      for (int i = 0; i < 4; i++) ticks[i] += (i%2 == 0 ? -350 : 175) * sign;
      d.chassisPulse.last -= 20_000_000L; d.runChassisPulse(now);
      require(!d.chassisPulse.done && Math.abs(d.motorPower[0]) < .35 && d.motorPower[0] * sign < 0, "brake near target at 35%");
      for (DcMotorEx.ZeroPowerBehavior z : zero) require(z == DcMotorEx.ZeroPowerBehavior.BRAKE, "brake during faster line");
      d.runChassisPulse(now + TorqueDebug.WATCHDOG_MS + 1);
      require(d.chassisPulse.problem.contains("disconnected") && Arrays.equals(d.motorPower, new double[4]), "watchdog during faster line");

      // One tick at launch is insufficient. A slow wheel can catch up on the following sample.
      for (int wheel = 0; wheel < 4; wheel++) for (double ratio : new double[]{0, .08, .40}) {
        Arrays.fill(ticks, 0);
        d.heard = now = TorqueDebug.nowMs();
        d.apply(faster, d.client); d.runChassisPulse(now);
        for (int progress : new int[]{220, 300, 500}) {
          for (int j = 0; j < 4; j++) {
            int count = j%2 == 0 ? progress : progress / 2; // .01 in/tick on the left, .02 on the right.
            if (j == wheel) count = progress == 220 ? 1 : Math.max(1, (int) (ratio * count));
            ticks[j] = count * sign * (j%2 == 0 ? -1 : 1);
          }
          d.chassisPulse.last -= 20_000_000L; d.runChassisPulse(now);
          if (progress == 220) require(!d.chassisPulse.done, "allow a sample for a delayed encoder");
          if (d.chassisPulse.done) break;
        }
        require(d.chassisPulse.done && Arrays.equals(d.motorPower, new double[4]), "all four outputs stopped");
        if (ratio == .40) require(d.chassisPulse.line.reached && d.chassisPulse.problem.isEmpty(), "slow wheel falsely rejected");
        else require(!d.chassisPulse.line.reached && d.chassisPulse.problem.contains(TorqueChassisLine.WHEEL[wheel]) &&
            d.chassisPulse.problem.contains("encoder"), "identify the encoder with too little travel");
      }
      // A target reached on the first sample has no later sample to check against.
      Arrays.fill(ticks, 0);
      d.apply(faster, d.client); d.runChassisPulse(now);
      ticks[0] = ticks[2] = -540 * sign; ticks[1] = 270 * sign; ticks[3] = sign;
      d.chassisPulse.last -= 20_000_000L; d.runChassisPulse(now);
      require(!d.chassisPulse.line.reached && d.chassisPulse.problem.contains("back right") &&
          Arrays.equals(d.motorPower, new double[4]), "one tick cannot confirm the endpoint");
    }
    // Go through the current monitor instead of setting a simulated cut flag directly.
    d.motorAmps = new double[]{8.6, 0, 0, 0};
    d.apply(line, d.client); d.runChassisPulse(now);
    d.stall(0, now - 420); d.stall(0, now - 120);
    require(!d.motorCut[0], "a 300 ms surge is below the stall timeout");
    d.stall(0, now); d.runChassisPulse(now);
    require(d.motorCut[0] && d.chassisPulse.cutIndex == 0 && Arrays.equals(d.motorPower, new double[4]), "sustained current stops line");
    d.apply(line, d.client);
    require(d.chassisPulse.done && d.chassisPulse.problem.contains("current limit"), "stall stays latched");
    d.apply("X", d.client);
    d.apply(line.replace(".25", ".18"), d.client); d.runChassisPulse(now);
    require(d.motorPower[0] == -.18 && d.motorPower[1] == .18, "never boost a slower launch");
    d.apply("X", d.client);
    turn(q, 0, 0);
    d.apply(line.replace("Z\\t1\\t0", "X\\t-1\\t3"), d.client); d.runChassisPulse(now);
    require(Math.abs(d.motorPower[0]) < d.motorPower[1], "positive initial error requests left correction");
    turn(q, -3, 0); d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    require(Math.abs(d.motorPower[0] + d.motorPower[1]) < .0001, "upside down X axis corrected");
    ticks[0] -= 60; d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    require(Math.abs(d.motorPower[0]) < Math.abs(d.motorPower[2]), "slow the faster encoder on the same side");
    turn(q, 24, 0); d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    require(d.chassisPulse.problem.contains("Heading") && Arrays.equals(d.motorPower, new double[4]), "excess deviation ends the line");
    turn(q, 0, 2);
    d.apply(line, d.client); d.runChassisPulse(now);
    ticks[0] -= 220; ticks[1] += 110; ticks[2] -= 220;
    d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    require(d.chassisPulse.problem.contains("encoder") && Arrays.equals(d.motorPower, new double[4]), "a stuck drive encoder ends the line");
    d.apply(line, d.client); d.runChassisPulse(now);
    d.chassisPulse.start -= 600_000_000; d.runChassisPulse(now);
    require(d.chassisPulse.done && !d.chassisPulse.line.reached && Arrays.equals(d.motorPower, new double[4]), "deadline with no travel");
    d.apply(line, d.client); d.runChassisPulse(now);
    age[0] = 1_000_000_000; d.chassisPulse.last -= 20_000_000; d.runChassisPulse(now);
    require(d.chassisPulse.problem.contains("responding") && Arrays.equals(d.motorPower, new double[4]), "stale IMU ends the line");
    d.restoreLineBrakes(true);
    require(zero[1] == DcMotorEx.ZeroPowerBehavior.FLOAT, "restore even on an interrupted line");
  }
}`);
    compile(dir,['Pulse.java']);
    const lines=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Pulse'],{encoding:'utf8'}).trim().split(/\r?\n/).map(JSON.parse);
    assert.deepEqual(lines.map(p=>p.line.distance),[4,-4]);
    for(const p of lines)assert.ok(p.done&&p.line.reached&&p.line.correction>0&&p.samples.length===4&&p.samples.at(-1)[0]<.5);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('bounded relative turns report the signed peak, final angle and settlement in both directions',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    const data=SIM.replace('      u.run();','      u.testAngle = 45; u.automatic = true; u.top = .4; u.least = .20; u.scale = s.sign; u.run();');
    fs.writeFileSync(path.join(dir,'Sim.java'),data);compile(dir,['Sim.java']);
    const lines=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Sim','angles-auto:1','angles-auto:-1'],{encoding:'utf8'}).trim().split(/\r?\n/);
    for(const line of lines){
      const result=JSON.parse(line);
      assert.deepEqual(result.turns.map(t=>t.target),[45,-45]);
      for(const turn of result.turns){
        assert.equal(Math.sign(turn.peak),Math.sign(turn.target));
        assert.ok(Math.abs(turn.peak)>=Math.abs(turn.final));
        assert.equal(typeof turn.settled,'boolean');
        assert.ok(turn.seconds>0&&turn.seconds<8);
      }
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

// A heading that never moves while the wheels turn (a frozen Pinpoint, or an IMU that stopped mid-run): IMU tuning stops at 50%
// with a problem, not climbing to 100% power over 3 s of unchecked spinning; a check stops at its first quarter turn.
test('a frozen heading stops IMU tuning by 50% power, and stops the check at its first turn',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    const data=SIM.replace('public double heading() {','public double travel() { return Math.abs(th) * 5; } public double heading() { if (frozen) { adv(0.008); return 12.5; }')
      .replace('boolean glitch, flip;','boolean glitch, flip, frozen = true;')
      .replace('System.out.println(u.result == null ? "none " + u.state : u.result);','System.out.println("t=" + Math.round(s.t * 10) / 10.0 + " " + (u.result == null ? "none " + u.state : u.result));');
    fs.writeFileSync(path.join(dir,'Sim.java'),data);compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim','tune:1','check:1'],{encoding:'utf8',timeout:120000}).trim().split(/\r?\n/);
    const secs=l=>+/^t=([\d.]+)/.exec(l)[1];
    const tune=T.turnResultOf(out[0].replace(/^t=[\d.]+ /,''));assert.ok(tune,out[0]);assert.match(tune.problem,/^The wheels turned but the heading did not move at all/,out[0]);
    assert.equal(tune.rounds.length,0,'no power was tried');assert.ok(secs(out[0])<8,`stopped after ${secs(out[0])} s`);
    assert.match(out[1],/none problem: The heading did not change while it turned/,out[1]);assert.ok(secs(out[1])<5,`the check stopped after ${secs(out[1])} s`);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

// Before the first pulse the robot has to stand still, but an IMU too noisy to ever count as at rest is still tuned; a heading that is not a number never lands.
test('IMU tuning does not start on a robot that is still turning, still tunes one with a noisy IMU, and keeps no power by a heading that is not a number',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    const line='double v = sample * sign * (flip && t > 2 ? -1 : 1);';assert.ok(SIM.includes(line));
    const data=SIM.replace(line,line+' if (kind.equals("pushed")) v -= 60 * t; if (kind.equals("noisy")) v += rnd() - .5; if (kind.equals("nan") && t > 6) { adv(0.008); return Double.NaN; }')
      .replace('boolean glitch, flip;','boolean glitch, flip; String kind = ""; double firstOn = -1;').replace('public void power(double turn) {','public void power(double turn) { if (turn != 0 && firstOn < 0) firstOn = t;')
      .replace('u.run(); System.out.println(','s.kind = f[2]; u.run(); System.out.println(s.firstOn + " " + ');
    fs.writeFileSync(path.join(dir,'Sim.java'),data.replace('s.firstOn + " " + u.result == null ? "none " + u.state : u.result','s.firstOn + " " + (u.result == null ? "none " + u.state : u.result)'));compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim','tune:1:pushed:0.9','tune:1:noisy:0.9','tune:1:nan:0.9'],{encoding:'utf8',timeout:120000}).trim().split(/\r?\n/);
    assert.match(out[0],/^-1\.0 .*"problem":"The robot was still turning before the tuning\./,'no power at all: '+out[0]);
    const noisy=/^([\d.]+) (.*)$/.exec(out[1]);assert.ok(+noisy[1]>2.3,'it never counted as at rest: '+out[1]);assert.ok(T.turnResultOf(noisy[2]).best,out[1]);
    assert.match(out[2],/"kept":null/,out[2]);assert.doesNotMatch(out[2],/"ok":true/,out[2]);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

// IMU turning on the hub, as the op mode's loop runs it (runTurn): a dead IMU never turns the robot, and a turn started by hand
// stops at once for a new connection, a stall cut, an M on one of its motors, or a U that replaces it.
test('Torque Debug: a dead IMU is refused, and a hand-started turn lets go of its motors when it ends any way, and the servo power port waits for a servo command',t=>{
  const dir=javaDir(t);if(!dir)return;
  // Each wheel's own start and balance, as the exported code drives it (compensate): the page's line, and each wheel's power at some turn powers.
  const motors=[['lf',-1],['rf',1],['lb',-1],['rb',1]].map(([name,power])=>({name,power})),comp={kS:{lf:0,rf:.015,lb:.025,rb:.08},balance:{lf:.9}};
  const boosted=T.turnLineOf({job:'tune',heading:{kind:'hub',name:'imu'},mount:{logo:'UP',usb:'FORWARD'},motors,comp}).line.replace('U\ttune','U\ttune-auto');
  const gets=[.3,.01,.05,.75,1,-1,0].map(p=>[p,...T.compensate(motors.map(m=>m.power*p),T.compOf(comp,motors))]);
  try{
    fs.writeFileSync(path.join(dir,'Hub.java'),`import java.lang.reflect.Proxy;
import java.net.Socket;
import java.util.Arrays;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.ServoController;
import com.qualcomm.hardware.lynx.LynxModule;
import org.firstinspires.ftc.robotcore.external.navigation.*;

public class Hub {
  static void require(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
  static TorqueDebug d; static double most;
  // The op mode's loop, kept fed, until the turn has power on its motors (or ends).
  static void loopUntilPowered() throws Exception { loopUntilPowered(3000); }
  static void loopUntilPowered(long timeoutMs) throws Exception {
    long end = TorqueDebug.nowMs() + timeoutMs;
    while (TorqueDebug.nowMs() < end) {
      d.heard = TorqueDebug.nowMs(); d.runTurn(d.heard);
      for (double p : d.motorPower) most = Math.max(most, Math.abs(p));
      if (d.motorPower[0] != 0 || d.imuTurn.finished) return;
      Thread.sleep(5);
    }
  }
  static void waitFinished() throws Exception { long end = System.currentTimeMillis() + 3000; while (!d.imuTurn.finished && System.currentTimeMillis() < end) Thread.sleep(5); }
  static boolean allOff() { for (double p : d.motorPower) if (p != 0) return false; return true; }
  public static void main(String[] args) throws Exception {
    d = new TorqueDebug();
    d.client = new Socket(); d.connected = true; d.heard = TorqueDebug.nowMs();
    d.motorPower = new double[4]; d.motorAt = new long[4]; d.motorCut = new boolean[4]; d.motorOverSince = new long[4];
    d.crPower = new double[0]; d.lightOn = new boolean[0];
    d.i2cNames.add("imu"); d.i2cKinds.add("imu"); d.i2cOn = new int[]{1};
    float[] q = {0, 0, 0, 0};
    d.i2c.add((IMU) Proxy.newProxyInstance(IMU.class.getClassLoader(), new Class<?>[]{IMU.class}, (proxy, method, params) -> {
      switch (method.getName()) {
        case "getRobotOrientationAsQuaternion": return new Quaternion(q[0], q[1], q[2], q[3], System.nanoTime());
        case "getRobotYawPitchRollAngles": return new YawPitchRollAngles(AngleUnit.DEGREES, 0, 0, 0, System.nanoTime());
        case "getRobotAngularVelocity": return new AngularVelocity(AngleUnit.DEGREES, 0, 0, 0, System.nanoTime());
        case "initialize": return true;
        default: return null;
      }
    }));
    for (String n : Arrays.asList("lf", "rf", "lb", "rb")) {
      d.motorNames.add(n);
      d.motors.add((DcMotorEx) Proxy.newProxyInstance(DcMotorEx.class.getClassLoader(), new Class<?>[]{DcMotorEx.class},
        (proxy, method, params) -> method.getName().equals("getCurrentPosition") ? 0 : null));
    }
    String u = "U\\ttune\\t1\\t2\\t0.5\\t0.1\\t60\\t0.002\\t0.02\\timu:imu\\tL:UP:FORWARD\\t1\\tlf\\t-1\\trf\\t1\\tlb\\t-1\\trb\\t1";

    // A dead IMU (no orientation at all): refused before any power.
    // Keep checking power throughout all 50 IMU setup retries, even on a heavily loaded test host.
    d.heard = TorqueDebug.nowMs(); d.apply(u, d.client); loopUntilPowered(15000);
    require(d.imuTurn.finished && d.imuTurn.state.startsWith("problem: The IMU gives no reading") && most == 0, "a dead IMU is refused: " + d.imuTurn.state + " " + most);

    q[0] = 1;
    // A new connection: the turn is not its, so its motors go off on the very next loop.
    d.apply(u, d.client); loopUntilPowered();
    require(d.motorPower[0] != 0, "a live IMU turns: " + d.imuTurn.state);
    d.client = new Socket(); d.runTurn(TorqueDebug.nowMs());
    require(allOff() && d.imuTurn.stopped, "a new connection stops the turn: " + Arrays.toString(d.motorPower));

    // A stall cut on one drive motor stops the whole turn, and says why.
    d.apply(u, d.client); loopUntilPowered();
    require(d.motorPower[0] != 0, "turning again");
    d.motorCut[2] = true; d.runTurn(TorqueDebug.nowMs());
    require(allOff() && d.imuTurn.stopped, "a stall cut stops the turn: " + Arrays.toString(d.motorPower));
    waitFinished();
    require(d.imuTurn.state.startsWith("problem: The drive motor “" + d.motorNames.get(2) + "” drew too much current, so Torque stopped the turn."), "it says which motor the current limit stopped: " + d.imuTurn.state);

    require(!d.motorCut[2], "its page sends no X, so the cut ends with the turn");

    // An automatic one runs right after it. That says so too when it is cut, even after its page's X, and the next one runs.
    String auto = u.replace("tune", "tune-auto");
    d.apply(auto, d.client); loopUntilPowered();
    require(d.motorPower[0] != 0, "an automatic turn runs after a cut hand-started one: " + d.imuTurn.state);
    d.motorCut[2] = true; d.runTurn(TorqueDebug.nowMs()); d.apply("X", d.client); waitFinished();
    require(d.imuTurn.state.contains("“" + d.motorNames.get(2) + "” drew too much current") && d.imuTurn.result == null, "an automatic turn keeps the reason: " + d.imuTurn.state);
    d.apply(auto, d.client); loopUntilPowered();
    require(d.motorPower[0] != 0, "and the next one runs: " + d.imuTurn.state);
    d.apply("X", d.client); waitFinished();

    require(allOff() && d.imuTurn.state.equals("stopped"), "Stop is never retryable");

    // Both watchdog paths release power immediately and report a retryable gap.
    for (boolean main : new boolean[]{true, false}) {
      d.heard = TorqueDebug.nowMs(); d.apply(auto, d.client); loopUntilPowered();
      require(!allOff(), "automatic job started");
      d.heard = TorqueDebug.nowMs() - TorqueDebug.WATCHDOG_MS - 1;
      if (main) { d.endUnheardTurn(d.imuTurn, TorqueDebug.nowMs()); d.stopOutputs(false, true); }
      else d.runTurn(TorqueDebug.nowMs());
      require(allOff(), "expired heartbeat releases motors");
      d.heard = TorqueDebug.nowMs(); d.runTurn(d.heard); waitFinished();
      require(allOff() && d.imuTurn.finished && d.imuTurn.state.equals("ended") && d.imuTurn.result == null, "retry requires a new id: " + d.imuTurn.state);
    }
    d.heard = TorqueDebug.nowMs(); d.apply(auto, d.client); loopUntilPowered();
    d.client = new Socket(); d.runTurn(TorqueDebug.nowMs()); waitFinished();
    require(allOff() && d.imuTurn.state.equals("stopped"), "a change of owner is never retryable");
    d.heard = TorqueDebug.nowMs();

    // Every wheel gets what it needs to turn on top of its share, on the motors too.
    d.apply(${JSON.stringify(boosted)}, d.client); loopUntilPowered();
    double[][] gets = {${gets.map(r=>`{${r.join(', ')}}`).join(', ')}};
    for (double[] want : gets) for (int j = 0; j < 4; j++) require(Math.abs(d.imuTurn.wheels(want[0])[j] - want[j + 1]) < 1e-9, want[0] + ": " + Arrays.toString(d.imuTurn.wheels(want[0])));
    for (int j = 0; j < 4; j++) require(Math.abs(d.motorPower[j] - gets[0][j + 1]) < 1e-9, "the motors at 30%: " + Arrays.toString(d.motorPower));
    d.apply("X", d.client); waitFinished();

    // An M on one drive motor: the others let go now, and the M stays.
    d.apply(u, d.client); loopUntilPowered();
    d.apply("M\\tlf\\t0.2", d.client); d.runTurn(TorqueDebug.nowMs());
    require(d.motorPower[0] == 0.2 && d.motorPower[1] == 0 && d.motorPower[2] == 0 && d.motorPower[3] == 0, "M keeps its motor, the turn lets go of the rest: " + Arrays.toString(d.motorPower));
    d.motorPower[0] = 0; waitFinished();

    // A U that is refused still ends the turn before it, and its power with it.
    d.apply(u, d.client); loopUntilPowered();
    d.apply(u.replace("\\trb\\t", "\\tnone\\t"), d.client);
    require(allOff() && d.imuTurn.finished, "a refused U stops the old turn's power: " + Arrays.toString(d.motorPower));

    // A start or a balance that is not a number is refused, for a hand-started turn too.
    for (String w : new String[]{"1:NaN:1", "1:0.1:NaN"}) {
      d.apply(u.replace("\\trb\\t1", "\\trb\\t" + w), d.client);
      require(allOff() && d.imuTurn.finished && d.imuTurn.thread == null && d.imuTurn.state.contains("is not a number"), w + ": " + d.imuTurn.state);
    }

    // A turn that ends by itself lets go on the next loop, not 300 ms later.
    d.apply(u, d.client); loopUntilPowered();
    TorqueDebugTurn t = d.imuTurn; t.finished = true; d.runTurn(TorqueDebug.nowMs());
    require(allOff(), "a finished turn lets go at once: " + Arrays.toString(d.motorPower));
    t.stop();

    // A stalled motor at 9.2 A under a power sent again every 100 ms: cut after 0.4 s, still cut while the page keeps sending, free after M 0.
    d.apply("X", d.client); d.motorAmps = new double[]{0, 9.2, 0, 0};
    long at = 1000, cutAt = 0;
    for (int k = 0; k < 20; k++, at += 100) { d.apply("M\\trf\\t0.5", d.client); d.stall(1, at); if (d.motorCut[1] && cutAt == 0) cutAt = at; }
    require(cutAt > 1400 && cutAt <= 1600 && d.motorCut[1], "a held power does not start the stall count again: " + cutAt + " " + d.motorCut[1]);
    d.apply("M\\trf\\t0", d.client); require(!d.motorCut[1], "letting go clears the cut");
    d.apply("M\\trf\\t0.5", d.client); require(!d.motorCut[1] && d.motorPower[1] == 0.5, "and it runs again");
    d.apply("X", d.client);

    // Two launches of 0.3 s at 9.2 A, with a rest between them too short for a current reading: two short bursts, not one long one.
    for (int launch = 0; launch < 2; launch++) {
      d.motorPower[1] = 1; for (int k = 0; k < 4; k++, at += 100) { d.powerMotor(1); d.stall(1, at); }
      d.motorPower[1] = 0; d.powerMotor(1);
    }
    require(!d.motorCut[1], "a launch is not cut for the one before it");
    d.motorPower[1] = 1; for (int k = 0; k < 6; k++, at += 100) { d.powerMotor(1); d.stall(1, at); }
    require(d.motorCut[1], "a stall is still cut"); d.apply("X", d.client);

    // The servo power port: chosen at INIT with nothing sent, kept on from the first S, and off again with X.
    LynxModule hub = new Expansion();
    Ctl ctl = new Ctl(); ctl.hub = hub;
    d.servos.add((Servo) Proxy.newProxyInstance(Servo.class.getClassLoader(), new Class<?>[]{Servo.class},
      (proxy, method, params) -> method.getName().equals("getController") ? ctl : method.getName().equals("getPortNumber") ? 0 : null));
    d.servoNames.add("arm"); d.servoPos = new double[]{Double.NaN}; d.servoOn = new boolean[1]; d.servoLatched = new boolean[1];
    d.keepServoPower(); d.apply("S\\tarm\\t0.5", d.client);
    require(d.railKept.isEmpty() && d.railPort.isEmpty() && d.railOn.isEmpty(), "no analog input: no other port gets a pulse");
    d.i2cPlace = new int[1][]; System.out.println(d.manifest());
    d.apply("X", d.client);
    d.analogs.add(null); // only counted here
    d.keepServoPower();
    require(d.railKept.equals(Arrays.asList(2)) && d.railPort.get(hub) == 5 && d.railOn.isEmpty(), "INIT only picks the port: " + d.railKept + " " + d.railOn);
    d.apply("S\tarm\t0.5", d.client);
    require(d.railOn.equals(Arrays.asList(hub)), "the first S keeps its hub's servo power on");
    d.apply("X", d.client);
    require(d.railOn.isEmpty(), "X lets the port go");
    d.apply("E\tarm\t0", d.client);
    require(d.railOn.equals(Arrays.asList(hub)), "letting a servo go keeps its hub's servo power on, so an Axon still reads");
    d.analogs.clear(); System.out.println(d.manifest()); System.out.flush();
    System.exit(0);
  }
  static final class Expansion extends LynxModule { public int getModuleAddress() { return 2; } public boolean isParent() { return false; } }
  static final class Ctl implements ServoController { LynxModule hub; public void pwmEnable() { } public void pwmDisable() { } }
}`);
    compile(dir,['Hub.java']);
    const lines=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Hub'],{encoding:'utf8',timeout:60000}).trim().split(/\r?\n/);
    assert.ok(lines.every(l=>JSON.parse(l).chassisPulseLine===true),'the Hub advertises steering during straight-line pulses');
    assert.ok(lines.every(l=>JSON.parse(l).chassisPulseLineMax===.35),'the Hub advertises the numeric straight-line limit');
    assert.deepEqual(lines.map(l=>JSON.parse(l).railPorts),[[],['2:5']],'the first line names the port that gets the pulse, and none without an analog input');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

// Turn tuning's progress, for a connection that drops: handed over at each try's start and at the end, always at no power.
test('turn tuning keeps its progress at each try and with the result, only at no power, and a keep that fails never ends it',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    const data=SIM.replace('public double loopMs()','TorqueDebugTurn u; boolean broken; final List<String> kept = new ArrayList<>(); public void keep(String tt) { if (u.powerNow != 0 || p != 0) throw new Error("kept with power on"); kept.add(tt); if (broken) throw new RuntimeException("no disk"); } public double loopMs()')
      .replace('u.run(); System.out.println','s.u = u; s.broken = f.length > 2 && f[2].equals("broken"); u.run(); for (String k : s.kept) System.out.println("K" + k); System.out.println');
    fs.writeFileSync(path.join(dir,'Sim.java'),data);compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim','tune:1::0.8','tune:1:broken:0.8'],{encoding:'utf8',timeout:180000}).trim().split(/\r?\n/);
    const cut=out.findIndex(l=>!l.startsWith('K'))+1,[plain,broken]=[out.slice(0,cut),out.slice(cut)];
    const result=plain.at(-1),rounds=JSON.parse(result).rounds,kept=plain.slice(0,-1).map(l=>JSON.parse(l.slice(1)));
    assert.equal(kept.length,rounds.length+1,'once a try, and once with the result');
    rounds.forEach((r,i)=>{const good=rounds.slice(0,i).filter(x=>x.ok).map(x=>x.power);
      assert.deepEqual({at:kept[i].at,kept:kept[i].kept,result:kept[i].result,fin:kept[i].fin},{at:r.power,kept:good.length?Math.max(...good):null,result:null,fin:0},`try ${i}`);
      assert.equal(kept[i].rows.length,i,`try ${i}: the tries before it`);});
    assert.deepEqual([kept.at(-1).state,kept.at(-1).result],['done',result]);
    // Not line for line: the lag is read off the real clock, so a heading can differ in its last digit.
    const tried=l=>JSON.parse(l).rounds.map(r=>[r.power,r.ok]);
    assert.equal(broken.length,plain.length);assert.deepEqual(tried(broken.at(-1)),tried(result),'a keep that throws changes nothing');}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});

// The hub's side of the file: N names it for the next U, it is written whole, cleared by an empty N, and handed over in the
// first line of each connection. No port is opened: send() writes into a socket that only keeps the bytes.
test('Torque Debug keeps turn tuning’s progress in a file for the page that named it, and hands it over in its first line',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    fs.writeFileSync(path.join(dir,'Keep.java'),`import java.io.*;
import java.lang.reflect.Proxy;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.IMU;
import org.firstinspires.ftc.robotcore.external.navigation.*;

public class Keep {
  static void require(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
  static TorqueDebug d; static File file;
  /** While set, a turn starting up waits in the IMU's initialize, so it is surely still running. */
  static volatile boolean hold;
  static final class Wire extends Socket { final ByteArrayOutputStream out = new ByteArrayOutputStream(); public OutputStream getOutputStream() { return out; }
    String line() throws Exception { long end = System.currentTimeMillis() + 5000; while (System.currentTimeMillis() < end) { String s = new String(out.toByteArray(), StandardCharsets.UTF_8); if (s.indexOf('\\n') >= 0) return s.substring(0, s.indexOf('\\n')); Thread.sleep(5); } throw new AssertionError("no first line"); } }
  static String text() throws Exception { return file.exists() ? new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8) : null; }
  static void keep(String tt) { d.imuTurn.robot.keep(tt); }
  static void gone() throws Exception { long end = System.currentTimeMillis() + 5000; while (file.exists() && System.currentTimeMillis() < end) Thread.sleep(5); require(!file.exists(), "the file is deleted"); }
  static void nothing(String why) throws Exception { keep("{}"); require(!file.exists() && d.saved == null, why + ": " + text()); d.apply("X", d.client); }
  static void first(String name) { System.out.println(name + " " + d.firstLine()); }
  public static void main(String[] args) throws Exception {
    file = TorqueDebug.progressFile = new File(args[0], "torque/tuning/turn-progress.json");
    d = new TorqueDebug();
    d.client = new Socket(); d.connected = true; d.heard = TorqueDebug.nowMs();
    d.motorPower = new double[4]; d.motorAt = new long[4]; d.motorCut = new boolean[4]; d.motorOverSince = new long[4];
    d.crPower = new double[0]; d.lightOn = new boolean[0];
    d.i2cNames.add("imu"); d.i2cKinds.add("imu"); d.i2cOn = new int[]{1};
    // An IMU with no reading: every turn started here is refused by its own thread before it writes or moves anything.
    d.i2c.add((IMU) Proxy.newProxyInstance(IMU.class.getClassLoader(), new Class<?>[]{IMU.class}, (proxy, method, params) -> {
      if (method.getName().equals("initialize")) { while (hold) Thread.sleep(5); return Boolean.TRUE; }
      return method.getName().equals("getRobotOrientationAsQuaternion") ? new Quaternion(0, 0, 0, 0, System.nanoTime()) : null;
    }));
    for (String n : Arrays.asList("lf", "rf", "lb", "rb")) {
      d.motorNames.add(n);
      d.motors.add((DcMotorEx) Proxy.newProxyInstance(DcMotorEx.class.getClassLoader(), new Class<?>[]{DcMotorEx.class},
        (proxy, method, params) -> method.getName().equals("getCurrentPosition") ? 0 : null));
    }
    d.manifest = "{\\"deck\\":\\"debug\\"}";
    require(TorqueDebug.loadProgress() == null, "no file yet");
    first("none");
    String u = "U\\ttune-auto\\t1\\t2\\t0.5\\t0.1\\t60\\t0.002\\t0.02\\timu:imu\\tL:UP:FORWARD\\t1\\tlf\\t-1\\trf\\t1\\tlb\\t-1\\trb\\t1";

    d.apply(u, d.client); nothing("a U with no N before it");
    d.apply("N\\trun-A\\t0.95", d.client); d.apply(u.replace("\\trb\\t", "\\tnone\\t"), d.client); d.apply(u, d.client); nothing("a refused U uses up the N");
    for (String bad : new String[]{"N\\tbad token\\t", "N\\t" + "a".repeat(65) + "\\t", "N\\trun-A\\t1.2", "N\\trun-A\\t0.4", "N\\trun-A\\tNaN", "N\\trun-A\\tx", "N\\trun-A"}) {
      d.apply("N\\trun-A\\t", d.client); d.apply(bad, d.client); d.apply(u, d.client); nothing("a bad N names nothing: " + bad); }
    d.apply("N\\trun-A\\t", d.client); d.client = new Socket(); d.apply(u, d.client); nothing("another connection’s N");
    d.apply("N\\trun-A\\t", d.client); d.apply(u.replace("tune-auto", "angles-auto") + "\\t45", d.client); nothing("the 45° pair writes nothing");
    d.apply("N\\trun-A\\t", d.client); d.apply(u.replace("tune-auto", "tune"), d.client); nothing("a hand-started tuning writes nothing");

    hold = true; d.apply("N\\trun-A\\t0.95", d.client); d.apply(u.replace("tune-auto", "keep-auto"), d.client);
    keep("{\\"id\\":1}");
    require("{\\"v\\":1,\\"key\\":\\"run-A\\",\\"from\\":0.95,\\"tt\\":{\\"id\\":1}}".equals(text()), "written: " + text());
    d.apply("N\\t", d.client);
    Thread.sleep(100);
    require(d.imuTurn.finished == false && file.exists() && d.saved != null, "an empty N is ignored while a turn runs");
    hold = false;
    // The lock that hears Torque is not the file's: a write goes through while it is held.
    Thread write = new Thread(() -> keep("{\\"id\\":2}"));
    synchronized (d) { write.start(); write.join(5000); require(!write.isAlive(), "a write never waits on Torque Debug’s own lock"); }
    require(text().contains("\\"id\\":2"), "written over: " + text());
    require(!new File(file.getPath() + ".tmp").exists(), "no temporary file is left");
    first("good");

    // Stop, then clear; the stopped turn still ending does not bring the file back.
    File stray = new File(file.getPath() + ".tmp"); Files.write(stray.toPath(), new byte[1]);
    d.apply("X", d.client); d.apply("N\\t", d.client); gone(); for (int i = 0; i < 1000 && stray.exists(); i++) Thread.sleep(5);
    require(!stray.exists(), "a write cut by lost power leaves a .tmp, which goes too");
    keep("{\\"id\\":3}");
    require(!file.exists() && d.saved == null && !new File(file.getPath() + ".tmp").exists(), "cleared stays cleared: " + text());
    d.apply("N\\trun-B\\t", d.client); d.apply(u, d.client); keep("{\\"id\\":4}");
    require(text().contains("\\"key\\":\\"run-B\\",\\"from\\":null,"), "no power landed yet: " + text());

    // A second connection to the running op mode gets the newest progress.
    Wire one = new Wire(), two = new Wire();
    d.client = one; Thread send = new Thread(d::send); send.setDaemon(true); send.start();
    System.out.println("one " + one.line());
    keep("{\\"id\\":5}");
    d.client = two; System.out.println("two " + two.line());
    d.running = false;

    // A disk that cannot be written: nothing is thrown, and this run still has it to hand over.
    File plain = new File(args[0], "plain"); Files.write(plain.toPath(), new byte[1]);
    TorqueDebug.progressFile = new File(plain, "tuning/turn-progress.json");
    d.saveProgress("run-B", 0.8, "{}");
    require(d.saved.contains("\\"from\\":0.8") && TorqueDebug.loadProgress() == null, "kept in memory only: " + d.saved);

    TorqueDebug.progressFile = file;
    Files.write(file.toPath(), new byte[]{'{', '"', 'v', '\\\\', '\\n', 0, (byte) 0xff, '"', '}', '}', '\\r'});
    d.saved = TorqueDebug.loadProgress(); require(d.saved != null, "a damaged file is handed over as it is"); first("damaged");
    Files.write(file.toPath(), new byte[TorqueDebug.PROGRESS_MAX + 1]);
    require(TorqueDebug.loadProgress() == null, "too big to be the progress");
    Files.write(file.toPath(), new byte[0]);
    require(TorqueDebug.loadProgress() == null, "an empty file is none");
    System.exit(0);
  }
}`);
    compile(dir,['Keep.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Keep',dir],{encoding:'utf8',stdio:'pipe',timeout:120000}).trim().split(/\r?\n/);
    const line=Object.fromEntries(out.map(l=>[l.slice(0,l.indexOf(' ')),JSON.parse(l.slice(l.indexOf(' ')+1))]));
    assert.deepEqual(line.none,{deck:'debug'},'no file, no field');
    assert.equal(typeof line.good.saved,'string','the file as a string, never raw JSON');
    assert.deepEqual(JSON.parse(line.good.saved),{v:1,key:'run-A',from:.95,tt:{id:2}});
    assert.equal(JSON.parse(line.one.saved).tt.id,4);assert.equal(JSON.parse(line.two.saved).tt.id,5,'the newest, not the one from INIT');
    assert.equal(line.damaged.deck,'debug');assert.equal(typeof line.damaged.saved,'string','a damaged file leaves the line whole');
    // runOpMode reads it before the server can accept: not reachable here without a whole op mode, so the order is held to the source.
    assert.match(fs.readFileSync(path.join(root,'src/onbot/TorqueDebug.java'),'utf8'),/saved = loadProgress\(\);\s+manifest = manifest\(\);[\s\S]*serve\.start\(\)/);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});

// The whole op mode over a real socket: on a port of its own (never 20886, where a real robot may be listening), with a clock the test can set back.
test('Torque Debug’s op mode: a newer connection, a clock set back, a stalled link, a webcam that cannot start and no hub',t=>{
  const dir=javaDir(t);if(!dir)return;
  const put=(name,text)=>{const f=path.join(dir,name);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,text);};
  const swap=(text,from,to)=>{assert.ok(text.includes(from),'not in the source any more: '+from);return text.replaceAll(from,to);};
  try{
    put('TorqueDebug.java',swap(fs.readFileSync(path.join(root,'src/onbot/TorqueDebug.java'),'utf8'),'PORT = 20886','PORT = 0').replaceAll('System.currentTimeMillis()','Station.wall()'));
    put('org/firstinspires/ftc/vision/VisionPortal.java',swap(fs.readFileSync(path.join(stubs,'org/firstinspires/ftc/vision/VisionPortal.java'),'utf8'),'return CameraState.CAMERA_DEVICE_CLOSED;','return CameraState.ERROR;'));
    put('com/qualcomm/robotcore/eventloop/opmode/LinearOpMode.java',`package com.qualcomm.robotcore.eventloop.opmode;
public abstract class LinearOpMode extends OpMode {
  public volatile boolean stop;
  public abstract void runOpMode() throws InterruptedException;
  public final void waitForStart() { }
  public final boolean opModeIsActive() { try { Thread.sleep(10); } catch (InterruptedException e) { return false; } return !stop; }
  public final boolean isStopRequested() { return stop; }
  @Override public final void init() { }
  @Override public final void loop() { }
}`);
    put('Station.java',`import java.io.*;
import java.lang.reflect.*;
import java.net.Socket;
import java.util.function.BooleanSupplier;
import com.qualcomm.robotcore.hardware.*;
import org.firstinspires.ftc.robotcore.external.Telemetry;
import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;

public class Station {
  static volatile long shift; static long wall() { return System.currentTimeMillis() + shift; }
  static volatile double power, continuous = Double.NaN; static volatile String crash = "none";
  static Object fake(String name, Class<?> type) {
    return Proxy.newProxyInstance(Station.class.getClassLoader(), new Class<?>[]{type}, (p, m, a) -> {
      if (m.getName().equals("setPower")) { if (type == CRServo.class) continuous = (Double) a[0]; else power = (Double) a[0]; }
      if (m.getName().equals("equals")) return p == a[0];
      if (m.getName().equals("hashCode")) return name.hashCode();
      Class<?> r = m.getReturnType();
      return r == String.class ? name : r == int.class ? (Object) 0 : r == double.class ? (Object) 0.0 : r == boolean.class ? (Object) false : r == long.class ? (Object) 0L : null; });
  }
  static final class Page {
    final Socket s; volatile int lines; volatile String last = ""; volatile boolean ping = true;
    Page(TorqueDebug d) throws Exception {
      s = new Socket("127.0.0.1", d.server.getLocalPort());
      Thread read = new Thread(() -> { try { BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), "UTF-8")); for (String l; (l = in.readLine()) != null; lines++) last = l; } catch (IOException e) { } });
      Thread beat = new Thread(() -> { try { while (true) { if (ping) say("P"); Thread.sleep(50); } } catch (Exception e) { } });
      read.setDaemon(true); beat.setDaemon(true); read.start(); beat.start();
    }
    synchronized void say(String line) throws IOException { s.getOutputStream().write((line + "\\n").getBytes("UTF-8")); }
  }
  static boolean until(BooleanSupplier ok) throws Exception { long end = System.nanoTime() + 5_000_000_000L; while (!ok.getAsBoolean()) { if (System.nanoTime() > end) return false; Thread.sleep(5); } return true; }
  static void said(String what, Object v) { System.out.println(what + "=" + v); }
  public static void main(String[] args) throws Exception {
    Thread.setDefaultUncaughtExceptionHandler((t, e) -> crash = t.getName() + ": " + e);
    TorqueDebug.progressFile = new File(args[0], "turn-progress.json");
    TorqueDebug d = new TorqueDebug();
    d.hardwareMap = new HardwareMap() { };
    d.hardwareMap.put("arm", (DcMotorEx) fake("arm", DcMotorEx.class));
    d.hardwareMap.put("roller", (CRServo) fake("roller", CRServo.class));
    for (String n : new String[]{"front", "back"}) d.hardwareMap.put(n, (WebcamName) fake(n, WebcamName.class));
    d.telemetry = (Telemetry) fake("telemetry", Telemetry.class);
    Thread run = new Thread(() -> { try { d.runOpMode(); } catch (InterruptedException e) { } }); run.start();
    said("listening", until(() -> d.server != null && d.server.getLocalPort() > 0));

    Page one = new Page(d); until(() -> one.lines > 2);
    one.say("Q\\tarm\\tenc:arm\\tvel\\t0\\t0\\t0\\t0\\t0\\t0\\t0.6\\t0\\t0");
    said("loop runs", until(() -> power == 0.6));
    said("uncommanded CR servo left alone", Double.isNaN(continuous));
    one.say("C\\troller\\t0.4");
    said("CR servo runs", until(() -> continuous == 0.4));
    said("a CR servo without PWM disable stops on expiry", until(() -> continuous == 0));
    one.say("C\\troller\\t0.3"); until(() -> continuous == 0.3);
    d.chassisPulse = new ChassisPulse(1);
    Page two = new Page(d);
    said("a newer connection stops it", until(() -> power == 0 && continuous == 0 && d.loops.isEmpty()));
    said("its pulse", d.chassisPulse.problem);

    shift = -3600_000; Thread.sleep(200); int n = two.lines;
    said("readings after the clock went back", until(() -> two.lines > n + 5));
    shift = 0; until(() -> two.lines > n + 10);
    said("motor runs", until(() -> { try { two.say("M\\tarm\\t0.5"); } catch (IOException e) { } return power == 0.5; }));
    two.ping = false; Thread.sleep(100); shift = -3600_000;
    said("a quiet link stops it with the clock set back", until(() -> power == 0));
    shift = 0; two.ping = true;

    two.say("W\\tback");
    said("the webcam says it failed", until(() -> two.last.contains("\\"state\\":\\"ERROR\\"") && two.last.contains("\\"open\\":\\"back\\"")));
    Thread.sleep(3 * TorqueDebug.WATCH_MS);
    said("crash", crash);
    d.stop = true; run.join(5000);

    // The old link's write fails only once the next page has taken its place.
    TorqueDebug e = new TorqueDebug(); e.manifest = "{}"; e.connected = true;
    ByteArrayOutputStream got = new ByteArrayOutputStream();
    Socket next = new Socket() { public OutputStream getOutputStream() { return got; } };
    e.client = new Socket() { public OutputStream getOutputStream() { return new OutputStream() { public void write(int b) throws IOException { e.client = next; throw new IOException("closed"); } }; } };
    Thread send = new Thread(e::send); send.setDaemon(true); send.start();
    said("the next page is not hung up on", until(() -> got.size() > 0) && e.client == next && e.connected);
    // If the queue fills while the hardware loop is paused, even the stop can be the command that would be lost.
    TorqueDebug full = new TorqueDebug();
    full.connected = true;
    full.client = new Socket() { public InputStream getInputStream() { return new ByteArrayInputStream("X\\n".getBytes()); } };
    for (int i = 0; i < 256; i++) full.commands.add("M\\tarm\\t0.5");
    full.read(full.client);
    said("a full queue drops stale motion", !full.connected && full.client == null && full.commands.isEmpty());
    System.exit(0);
  }
}`);
    try{execFileSync(bin('javac'),['-nowarn','-proc:none','-sourcepath',[dir,stubs].join(path.delimiter),'-d',path.join(dir,'out'),path.join(dir,'Station.java')],{stdio:'pipe'});}catch(e){assert.fail('the Java does not compile: '+String(e.stderr||e.message).slice(0,1500));}
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Station',dir],{encoding:'utf8',stdio:'pipe',timeout:120000}).trim().split(/\r?\n/);
    assert.deepEqual(out,['listening=true','loop runs=true','uncommanded CR servo left alone=true','CR servo runs=true','a CR servo without PWM disable stops on expiry=true','a newer connection stops it=true','its pulse=Torque Debug disconnected.','readings after the clock went back=true','motor runs=true','a quiet link stops it with the clock set back=true','the webcam says it failed=true','crash=none','the next page is not hung up on=true','a full queue drops stale motion=true']);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('pivot curve blends full travel into the approach limit and stops at zero',()=>{
  const k={top:1,approach:.6,least:.03,slowFrom:20,brake:0,lag:0,done:.1};
  for(const [left,expected] of [[90,1],[85,1],[63.75,.8],[42.5,.6],[21.25,.315],[0,0]]){
    const s=T.turnState();
    T.turnStep(s,left,0,0,k);
    assert.ok(Math.abs(T.turnStep(s,left,0,.5,k)-expected)<1e-6);
  }
});

test('pivot speed check reports rest and oscillations from the simulated Hub',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    const data=SIM.replace('f[0], 1, 2);','f[0], 1, Double.parseDouble(f[2])*.005);')
      .replace('      u.run();','      u.testAngle = Double.parseDouble(f[2]); u.automatic = true; u.top = u.most; u.approach = Math.min(.6,u.top); u.slowFrom = 20; u.least = .18; u.scale = s.sign; u.run();');
    fs.writeFileSync(path.join(dir,'Sim.java'),data);compile(dir,['Sim.java']);
    const rows=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Sim','angles-auto:1:90:.25','angles-auto:1:25:.25','angles-auto:1:90:1'],{encoding:'utf8'}).trim().split(/\r?\n/);
    for(const row of rows){
      const r=JSON.parse(row);
      assert.equal(r.turns.length,2);
      for(const turn of r.turns){
        assert.ok(turn.quiet&&turn.settled&&turn.crossings<=2);
        assert.ok(Math.abs(turn.final-turn.target)<=r.tolerance);
        assert.equal(typeof turn.quiet,'boolean');assert.ok(Number.isInteger(turn.crossings));
        assert.equal(r.tolerance,Math.abs(turn.target)*.005);
      }
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('one smooth pivot never re-energizes after release, even on a noisy undershoot',()=>{
  const k={top:.8,approach:.4,minRolling:.18,least:.07,slowFrom:20,brake:.0016,lag:.02,done:.45};
  const s=T.turnState(),powers=[];
  for(let i=0;i<=100;i++)powers.push(T.turnStep(s,90,Math.min(90,i),i*.02,k));
  assert.ok(Math.max(...powers)>.7);
  const peak=powers.indexOf(Math.max(...powers));
  assert.ok(powers.slice(peak+1).every((p,i)=>p>=0&&p<=powers[peak+i]));
  assert.equal(T.turnStep(s,90,87,2.1,k),0);
});

test('pivot lab compares speed profiles without changing the calibration law',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{
    const data=SIM.replace('public double heading()', 'public double yawSpeed(){return w;} public double heading()').replace('f[0], 1, 2);','f[0], 1, Double.parseDouble(f[2])*.005);')
      .replace('      u.run();','      u.testAngle=Double.parseDouble(f[2]); u.automatic=true; u.top=u.most; u.approach=.25; u.minRolling=.18; u.least=.072; u.slowFrom=20; u.brake=.00162; u.lab=Integer.parseInt(f[4]); u.decel=Double.parseDouble(f[5]); u.coastTime=u.lab==3?.068:.036; u.rampTime=.16; s.vmax=355; u.run();');
    fs.writeFileSync(path.join(dir,'Sim.java'),data);compile(dir,['Sim.java']);
    const cases=[1,2,3].flatMap(lab=>[30,60,90].flatMap(a=>[.6,.8,1].map(p=>'angles-auto:1:'+a+':'+p+':'+lab+':760')));
    const rows=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Sim',...cases],{encoding:'utf8'}).trim().split(/\r?\n/);
    assert.equal(rows.length,cases.length);
    rows.forEach((line,i)=>{
      const r=JSON.parse(line);
      if(process.env.PIVOT_TRACE)console.log(cases[i],r.turns.map(x=>[x.motion,(x.final-x.target).toFixed(2),x.peakPower,x.cutRate].join("/")).join(" "));
      assert.equal(r.turns.length,2);
      for(const turn of r.turns){
        assert.ok(turn.quiet&&turn.off>0&&turn.motion>0&&turn.seconds>=turn.motion-.01);
        if(cases[i].includes(':3:760'))assert.ok(turn.fastShare>0&&turn.fastShare<=1);
        assert.ok(turn.peakPower<=Number(cases[i].split(':')[3]));
      }
    });
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
