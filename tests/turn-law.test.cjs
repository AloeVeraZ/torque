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
// IMU tuning goes up from the team's Turn power to 100%, 5% at a time. A power that misses goes on to the next; 3 misses in a row
// end it; the highest power that landed is kept. The page's copy of that walk (DeckChassisTeleop.turnLadder, turnKept) and the
// robot's (TorqueDebugTurn.ladder, walk) agree. Each case: what, start, whether each power on its ladder would land, how many are
// tried, which is kept (-1: none, the test fails).
const T_=true,F_=false,WALKS=[
  ['start 80%: misses at 80, 90 and 100, lands at 85 and 95: 95% is kept',.8,[F_,T_,F_,T_,F_],5,3],
  ['start 50%: lands at 50 to 75, misses at 80, 85 and 90: it stops there and keeps 75%',.5,[T_,T_,T_,T_,T_,T_,F_,F_,F_,T_,T_],9,5],
  ['start 100%, it lands',1,[T_],1,0],['start 100%, it misses',1,[F_],1,-1],['start 80%, every power lands: 100% is kept',.8,[T_,T_,T_,T_,T_],5,4],
  ['three misses at the start end it with nothing kept',.8,[F_,F_,F_,T_,T_],3,-1],['miss, land, miss, miss, land: two in a row only, so it goes on',.8,[F_,T_,F_,F_,T_],5,4]];
test('IMU tuning goes up from its Turn power to 100%, past a miss, until 3 misses in a row, and keeps the highest power that landed (the page’s copy)',()=>{
  assert.deepEqual(T.turnLadder(1),[1]);assert.deepEqual(T.turnLadder(.8),[.8,.85,.9,.95,1]);assert.equal(T.turnLadder(.5).length,11);assert.deepEqual(T.turnLadder(undefined),[1],'none said: 100%');
  for(const [what,start,landed,tried,kept] of WALKS){assert.equal(landed.length,T.turnLadder(start).length,what+': a case for each power');assert.deepEqual(T.turnKept(landed),{tried,kept},what);}
  assert.equal(T.turnLadder(.8)[3],.95);assert.equal(T.turnLadder(.5)[5],.75);
  // An old U line has no starting power (100%); a new one carries it as an odd last field, after the drive motors.
  const motors=[{name:'a',power:1},{name:'b',power:-1}],line=o=>T.turnLineOf({job:'tune',heading:{kind:'hub',name:'imu'},motors,...o}).line.split('\t');
  assert.equal(line({}).length,16,'100%: no extra field');assert.deepEqual(line({most:.8}).slice(-1),['0.8']);assert.equal(line({most:.8}).length,17);assert.equal(line({most:1}).length,16);});
test('the robot’s own walk: TorqueDebugTurn.ladder and walk, for every case',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Walk.java'),['public class Walk { public static void main(String[] a) {',
      ...WALKS.map(([,start,landed])=>`  { double[] l = TorqueDebugTurn.ladder(${start}); int[] w = TorqueDebugTurn.walk(new boolean[]{${landed.join(',')}}); System.out.println(l.length + " " + l[0] + " " + l[l.length - 1] + " " + w[0] + " " + w[1]); }`),'} }'].join('\n'));compile(dir,['Walk.java']);
    const out=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Walk'],{encoding:'utf8',timeout:60000}).trim().split(/\r?\n/);
    WALKS.forEach(([what,start,,tried,kept],i)=>{const l=T.turnLadder(start),j=x=>x===1?'1.0':String(x);assert.equal(out[i],`${l.length} ${j(l[0])} ${j(l.at(-1))} ${tried} ${kept}`,what);});}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('IMU tuning runs in Torque Debug, start to end, on a simulated robot: up from its Turn power until a power misses, a heading that counts backwards, the check and the turn test',t=>{
  const dir=javaDir(t);if(!dir)return;
  try{fs.writeFileSync(path.join(dir,'Sim.java'),SIM);compile(dir,['Sim.java']);
    const out=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'Sim','tune:1::0.8','tune:-1::0.8','check:1','test:1','tune:1'],{encoding:'utf8',timeout:120000}).trim().split(/\r?\n/);
    const [std,back]=out.slice(0,2).map(T.turnResultOf),check=JSON.parse(out[2]);
    for(const [name,res] of [['tuning',std],['backwards',back]]){assert.ok(res,`${name}: a result (${out.join(' | ')})`);assert.ok(res.best,`${name}: a power landed: ${JSON.stringify(res.rounds)}`);}
    assert.equal(std.backwards,false);const tried=std.rounds.map(x=>x.power),oks=std.rounds.map(x=>x.ok);assert.deepEqual(tried,T.turnLadder(.8).slice(0,tried.length),'from 80% up, 5% at a time');
    const walk=T.turnKept(oks);assert.equal(walk.tried,oks.length,'it stops at 3 misses in a row or at 100%: '+JSON.stringify(std.rounds));assert.ok(tried.at(-1)===1||oks.slice(-3).every(x=>!x),'stopped early only after 3 misses');
    assert.equal(std.best.power,tried[walk.kept],'the highest power that landed is kept');
    const full=T.turnResultOf(out[4]);assert.ok(full,out[4]);assert.deepEqual(full.rounds.map(x=>x.power),[1],'from 100%, only 100% is tried');
    assert.equal(back.backwards,true,'a heading that counts a left turn as a right one is found');
    assert.equal(check.check,true);assert.equal(check.turns.length,4);assert.ok(check.turns.every(x=>x.off<=2),JSON.stringify(check.turns));
    const tt=JSON.parse(out[3]);assert.equal(tt.test,true);assert.deepEqual(tt.turns.map(x=>x.target),T.TURN_TEST.angles,'a turn to each angle, 180° included');assert.ok(tt.turns.every(x=>x.off<=2),JSON.stringify(tt.turns));}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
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
    int[] reads = new int[4];
    double[] amps = new double[4];
    for (String n : Arrays.asList("lf", "rf", "lb", "rb")) {
      int port = d.motorNames.size();
      d.motorNames.add(n);
      d.motors.add((DcMotorEx) Proxy.newProxyInstance(DcMotorEx.class.getClassLoader(), new Class<?>[]{DcMotorEx.class},
        (proxy, method, params) -> {
          if (method.getName().equals("getCurrent")) { reads[port]++; return amps[port]; }
          if (method.getName().equals("getCurrentPosition")) return 0;
          return null;
        }));
    }
    String pulse = "A\\t1\\t500\\timu:imu\\tlf\\t0.25\\trf\\t0.25\\tlb\\t0.25\\trb\\t0.25";
    long now = System.currentTimeMillis();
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
    d.motorCut[0] = false;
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
  }
}`);
    compile(dir,['Pulse.java']);
    execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Pulse'],{stdio:'pipe'});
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

// IMU turning on the hub, as the op mode's loop runs it (runTurn): a dead IMU never turns the robot, and a turn started by hand
// stops at once for a new connection, a stall cut, an M on one of its motors, or a U that replaces it.
test('Torque Debug: a dead IMU is refused, and a hand-started turn lets go of its motors when it ends any way, and the servo power port waits for a servo command',t=>{
  const dir=javaDir(t);if(!dir)return;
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
  static void loopUntilPowered() throws Exception {
    long end = System.currentTimeMillis() + 3000;
    while (System.currentTimeMillis() < end) {
      d.heard = System.currentTimeMillis(); d.runTurn(d.heard);
      for (double p : d.motorPower) most = Math.max(most, Math.abs(p));
      if (d.motorPower[0] != 0 || d.imuTurn.finished) return;
      Thread.sleep(5);
    }
  }
  static void waitFinished() throws Exception { long end = System.currentTimeMillis() + 3000; while (!d.imuTurn.finished && System.currentTimeMillis() < end) Thread.sleep(5); }
  static boolean allOff() { for (double p : d.motorPower) if (p != 0) return false; return true; }
  public static void main(String[] args) throws Exception {
    d = new TorqueDebug();
    d.client = new Socket(); d.connected = true; d.heard = System.currentTimeMillis();
    d.motorPower = new double[4]; d.motorAt = new long[4]; d.motorCut = new boolean[4]; d.motorOverSince = new long[4];
    d.crPower = new double[0]; d.lightOn = new boolean[0];
    d.i2cNames.add("imu"); d.i2cKinds.add("imu"); d.i2cOn = new int[]{1};
    float[] q = {0, 0, 0, 0};
    d.i2c.add((IMU) Proxy.newProxyInstance(IMU.class.getClassLoader(), new Class<?>[]{IMU.class}, (proxy, method, params) -> {
      switch (method.getName()) {
        case "getRobotOrientationAsQuaternion": return new Quaternion(q[0], q[1], q[2], q[3], System.nanoTime());
        case "getRobotYawPitchRollAngles": return new YawPitchRollAngles(AngleUnit.DEGREES, 0, 0, 0, System.nanoTime());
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
    d.apply(u, d.client); loopUntilPowered(); waitFinished();
    require(d.imuTurn.finished && d.imuTurn.state.startsWith("problem: The IMU gives no reading") && most == 0, "a dead IMU is refused: " + d.imuTurn.state + " " + most);

    q[0] = 1;
    // A new connection: the turn is not its, so its motors go off on the very next loop.
    d.apply(u, d.client); loopUntilPowered();
    require(d.motorPower[0] != 0, "a live IMU turns: " + d.imuTurn.state);
    d.client = new Socket(); d.runTurn(System.currentTimeMillis());
    require(allOff() && d.imuTurn.stopped, "a new connection stops the turn: " + Arrays.toString(d.motorPower));

    // A stall cut on one drive motor stops the whole turn, and says why.
    d.apply(u, d.client); loopUntilPowered();
    require(d.motorPower[0] != 0, "turning again");
    d.motorCut[2] = true; d.runTurn(System.currentTimeMillis());
    require(allOff() && d.imuTurn.stopped, "a stall cut stops the turn: " + Arrays.toString(d.motorPower));
    waitFinished();
    require(d.imuTurn.state.equals(TorqueDebugTurn.CUT), "it says the current limit stopped it: " + d.imuTurn.state);
    d.motorCut[2] = false;

    // An M on one drive motor: the others let go now, and the M stays.
    d.apply(u, d.client); loopUntilPowered();
    d.apply("M\\tlf\\t0.2", d.client); d.runTurn(System.currentTimeMillis());
    require(d.motorPower[0] == 0.2 && d.motorPower[1] == 0 && d.motorPower[2] == 0 && d.motorPower[3] == 0, "M keeps its motor, the turn lets go of the rest: " + Arrays.toString(d.motorPower));
    d.motorPower[0] = 0; waitFinished();

    // A U that is refused still ends the turn before it, and its power with it.
    d.apply(u, d.client); loopUntilPowered();
    d.apply(u.replace("\\trb\\t", "\\tnone\\t"), d.client);
    require(allOff() && d.imuTurn.finished, "a refused U stops the old turn's power: " + Arrays.toString(d.motorPower));

    // A turn that ends by itself lets go on the next loop, not 300 ms later.
    d.apply(u, d.client); loopUntilPowered();
    TorqueDebugTurn t = d.imuTurn; t.finished = true; d.runTurn(System.currentTimeMillis());
    require(allOff(), "a finished turn lets go at once: " + Arrays.toString(d.motorPower));
    t.stop();

    // The servo power port: chosen at INIT with nothing sent, kept on from the first S, and off again with X.
    LynxModule hub = new Expansion();
    Ctl ctl = new Ctl(); ctl.hub = hub;
    d.servos.add((Servo) Proxy.newProxyInstance(Servo.class.getClassLoader(), new Class<?>[]{Servo.class},
      (proxy, method, params) -> method.getName().equals("getController") ? ctl : method.getName().equals("getPortNumber") ? 0 : null));
    d.servoNames.add("arm"); d.servoPos = new double[]{Double.NaN}; d.servoOn = new boolean[1]; d.servoLatched = new boolean[1];
    d.keepServoPower();
    require(d.railKept.equals(Arrays.asList(2)) && d.railPort.get(hub) == 5 && d.railOn.isEmpty(), "INIT only picks the port: " + d.railKept + " " + d.railOn);
    d.apply("S\tarm\t0.5", d.client);
    require(d.railOn.equals(Arrays.asList(hub)), "the first S keeps its hub's servo power on");
    d.apply("X", d.client);
    require(d.railOn.isEmpty(), "X lets the port go");
    d.apply("E\tarm\t0", d.client);
    require(d.railOn.equals(Arrays.asList(hub)), "letting a servo go keeps its hub's servo power on, so an Axon still reads");
    System.exit(0);
  }
  static final class Expansion extends LynxModule { public int getModuleAddress() { return 2; } public boolean isParent() { return false; } }
  static final class Ctl implements ServoController { LynxModule hub; public void pwmEnable() { } public void pwmDisable() { } }
}`);
    compile(dir,['Hub.java']);
    execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Hub'],{stdio:'pipe',timeout:60000});
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
