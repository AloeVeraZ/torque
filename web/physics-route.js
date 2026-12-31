'use strict';
// Browser implementation of the built-in route only. Keep the control law in
// sync with tools/simulation/java/deck/{pathing/DeckFollower,sim/RouteAutonomous}.
// Inputs are the desktop bridge's init and sensor packets. The controller
// never reads a simulated robot's true pose after initial placement.
const {dist,headingAt}=require('../ui/sim-planner.js');
const rad=Math.PI/180;
const angle=a=>Math.atan2(Math.sin(a),Math.cos(a));
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const lerp=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
function point(points,t){
  let q=points;
  while(q.length>1)q=q.slice(1).map((p,i)=>lerp(q[i],p,t));
  return q[0];
}
function legPoint(segments,t){
  const index=t*segments.length;
  return point(segments[Math.floor(index)].points,index%1);
}
function continuous(a,b){
  if(!b||a.wait||a.action||a.turn!=null)return false;
  const p=a.samples.at(-1),q=b.samples[0];
  const u=legPoint(a.segments,.99),v=legPoint(b.segments,.01);
  const lengths=dist(p,u)*dist(v,q);
  return dist(p,q)<.01&&lengths>1e-6&&Math.abs(angle(p.heading-q.heading))<.01&&
    ((p.x-u.x)*(v.x-q.x)+(p.y-u.y)*(v.y-q.y))/lengths>.95;
}

// Quarter-inch arc length samples. Limit speed through bends, then walk
// backwards to reserve the braking distance needed before each bend.
function sampleLeg(segments,heading,acceleration){
  const samples=[];
  let s=0,lastLength=0,lastAngle=0;
  for(const [part,segment] of segments.entries()){
    const points=segment.points;
    if(!Array.isArray(points)||points.length<2)throw Error('A path needs at least two points.');
    const polygon=points.slice(1).reduce((sum,p,i)=>sum+dist(p,points[i]),0);
    const count=Math.max(32,Math.ceil(polygon*4));
    if(!Number.isFinite(count)||count+samples.length>250000)throw Error('The route is too large to simulate.');
    for(let i=0;i<=count;i++){
      const t=i/count,q=point(points,t),prev=samples.at(-1);
      if(prev){
        const length=dist(q,prev);
        s+=length;
        if(length>1e-9){
          const direction=Math.atan2(q.y-prev.y,q.x-prev.x),bend=Math.abs(angle(direction-lastAngle));
          if(lastLength&&bend>1e-4)prev.limit=Math.max(3,Math.sqrt(.25*acceleration*(length+lastLength)/bend));
          lastAngle=direction;lastLength=length;
        }
      }
      let h;
      if(segment.tangent){
        const a=point(points,Math.max(0,t-1e-4)),b=point(points,Math.min(1,t+1e-4));
        h=Math.atan2(b.y-a.y,b.x-a.x)+(segment.reverse?Math.PI:0);
      }else h=(headingAt(segment,t)??heading)*rad;
      samples.push({...q,s,part,heading:h,limit:Infinity});
    }
  }
  for(let i=samples.length-2;i>=0;i--){
    const a=samples[i],b=samples[i+1];
    a.limit=Math.min(a.limit,Math.sqrt(b.limit*b.limit+.7*acceleration*(b.s-a.s)));
  }
  return samples;
}
function sample(path,s){
  let lo=0,hi=path.length-1;
  while(lo<hi){
    const m=(lo+hi)>>1;
    if(path[m].s<s)lo=m+1;else hi=m;
  }
  const a=path[Math.max(0,lo-1)],b=path[lo],t=clamp((s-a.s)/Math.max(1e-9,b.s-a.s),0,1);
  return {...lerp(a,b,t),heading:a.heading+angle(b.heading-a.heading)*t};
}

class Follower{
  constructor({start,tuning,drive,turn}){
    this.pose=start;this.velocity={x:0,y:0,heading:0};this.speed=0;
    this.tank=drive.kind==='tank';
    this.tuning=tuning;
    this.acceleration=clamp(tuning.maxAcceleration*.65,20,tuning.maxForward*3);
    this.turn=turn?{
      ...turn,top:turn.top,least:turn.least,slow:turn.slowFrom*rad,brake:turn.brake/rad,
      done:Math.max(1,turn.done)*.7*rad,lag:turn.lag
    }:{top:.25,least:.07,slow:60*rad,brake:.115,done:rad,lag:.02};
    this.path=[];this.progress=this.total=this.nearest=0;
  }
  // Integrate body-frame odometry at the midpoint heading of each tick.
  localize({odo,imu,dt}){
    const p=this.pose,turn=angle(imu-p.heading),mid=p.heading+turn/2;
    const x=odo.dx*Math.cos(mid)-odo.dy*Math.sin(mid),y=odo.dx*Math.sin(mid)+odo.dy*Math.cos(mid);
    this.pose={x:p.x+x,y:p.y+y,heading:imu};
    this.velocity={x:x/dt,y:y/dt,heading:turn/dt};
    this.speed=Math.hypot(x,y)/dt;
  }
  follow(path){
    this.path=path;this.target=path.at(-1);this.total=this.target.s;
    this.nearest=this.progress=this.reference=this.settled=0;
    this.commandSpeed=this.speed;this.following=true;this.lastTime=null;
  }
  hold(target){
    this.target=target;this.following=false;
    this.holdThere=false;this.push=this.way=0;
    this.pivotSpeed=this.pivotAngle=this.peak=this.command=this.elapsed=0;
    this.progressAt=-1;this.released=false;
  }
  get remaining(){return this.total-this.progress;}
  status(){
    return {mode:this.following?'FOLLOWING':'HOLDING',busy:this.following,
      pathIndex:this.path[this.nearest]?.part||0,completion:this.total?this.progress/this.total:1,
      remaining:this.remaining,closest:this.path.length?sample(this.path,this.progress):this.target};
  }
  // The reference can get only a short distance ahead of the nearest
  // measured point, even when an obstacle prevents the chassis moving.
  advance(dt,power){
    const {path,pose,total,tuning,acceleration}=this;
    let best=Infinity;
    for(let i=this.nearest;i<path.length&&path[i].s<=this.progress+20;i++){
      const d=dist(pose,path[i]);
      if(d<best){best=d;this.nearest=i;}
    }
    this.progress=path[this.nearest].s;
    const remaining=total-this.reference;
    let wanted=Math.min(tuning.maxForward*power,Math.sqrt(.5*acceleration*remaining));
    const here=sample(path,this.reference),look=sample(path,this.reference+.5);
    const angular=Math.abs(angle(look.heading-here.heading))/clamp(remaining,.001,.5);
    if(angular>1e-6)wanted=Math.min(wanted,tuning.maxTurn*power*.65/angular);
    for(let i=this.nearest;i<path.length&&path[i].s<=Math.max(this.progress,this.reference)+.5;i++)wanted=Math.min(wanted,path[i].limit);
    this.commandSpeed+=clamp(wanted-this.commandSpeed,-acceleration*dt,acceleration*dt);
    this.reference=Math.min(total,this.reference+this.commandSpeed*dt,this.progress+Math.max(2,this.commandSpeed*.12));
    this.settled=this.remaining<.6&&dist(pose,this.target)<.8?this.settled+dt:0;
    if(this.settled>.1){this.hold(this.target);return null;}
    const aim=sample(path,this.reference),ahead=sample(path,this.reference+.25),length=dist(aim,ahead);
    const scale=length>1e-8&&this.reference<total?this.commandSpeed/length:0;
    return {aim,vx:(ahead.x-aim.x)*scale,vy:(ahead.y-aim.y)*scale,omega:angle(ahead.heading-aim.heading)*scale};
  }
  holdTurn(error,dt){
    const {top,least,done,lag,slow,brake}=this.turn,rate=this.velocity.heading;
    const k=this.turn;
    this.pivotAngle ||= Math.abs(error)/rad;
    if(k.decel&&this.pivotAngle>=20){
      this.elapsed+=dt;
      if(this.progressAt<0||Math.abs(angle(this.pose.heading-this.progressHeading))>=.18*rad){
        this.progressHeading=this.pose.heading;this.progressAt=this.elapsed;
      }else if(this.elapsed-this.progressAt>.32&&this.command>0)this.released=true;
      this.way ||= Math.sign(error);
      const degrees=error*this.way/rad,speed=Math.max(0,rate*this.way/rad);
      const extra=clamp((this.pivotAngle-75)/15,0,1);
      let lead=this.way>0?k.leftLead+extra*k.leftLong:k.rightLead+extra*k.rightLong;
      let limit;
      if(k.rampTime){
        const x=clamp((this.pivotAngle-30)/45,0,1),blend=x*x*(3-2*x);
        lead=blend*(this.way>0?k.leftLead:k.rightLead)+extra*(this.way>0?k.leftLong:k.rightLong);
        this.pivotSpeed=Math.max(this.pivotSpeed,Math.abs(rate/rad));
        const peak=this.pivotSpeed,stop=speed*(k.coastTime+speed/10000+.5*Math.min(.04,dt));
        if(degrees<=Math.max(.05,Math.min(50,stop)+lead))this.released=true;
        const room=degrees-peak*(k.coastTime+peak/10000+lag);
        const fraction=clamp(room/Math.max(5,peak*k.rampTime),0,1);
        const cap=Math.min(k.shortTop+(top-k.shortTop)*blend,Math.sqrt(this.pivotAngle/100));
        const floor=Math.min(cap,k.minRolling,Math.max(.75*k.minRolling,least));
        limit=floor+(cap-floor)*(.5-.5*Math.cos(Math.PI*fraction));
      }else{
      const stop=speed*(k.coastTime+.5*Math.min(.04,dt)+speed/3800);
      if(degrees<=Math.max(.05,Math.min(40,stop)+lead))this.released=true;
      const room=Math.max(0,degrees-speed*(lag+.115+speed/3800));
      const desired=Math.min(Math.sqrt(2*k.decel*room),12+8*room);
      const demand=.045+desired/310+.0016*(desired-speed);
      const floor=Math.min(k.minRolling,Math.max(.75*k.minRolling,least));
      const cap=floor+(top-floor)*Math.min(1,room/26);
      limit=clamp(demand,floor,cap);
      }
      this.command=this.released?0:Math.min(limit,this.command+(this.command<this.peak?0:dt/(k.rampTime?.20:.25)));
      this.peak=Math.max(this.peak,this.command);
      return this.way*this.command;
    }
    const ahead=angle(error-rate*lag),still=Math.abs(rate)<10*rad;
    if(this.holdThere&&Math.abs(error)>2*done)this.holdThere=false;
    else if(Math.abs(error)<=done&&still)this.holdThere=true;
    if(this.holdThere||Math.abs(ahead)<=done/2){this.push=0;return 0;}
    if(Math.sign(ahead)!==this.way){this.way=Math.sign(ahead);this.push=0;}
    this.push=still?Math.min(3*least,Math.max(this.push,.5*least)+dt*2*least):Math.max(.5*least,Math.min(this.push,least)-dt*3*least);
    return clamp(this.way*Math.max(this.push,top*Math.min(1,Math.abs(ahead)/slow))-brake*rate,-top,top);
  }
  drive(time,power){
    // Match SimClock's nanosecond rounding so settling thresholds count
    // the same number of ticks as the desktop controller.
    const now=(1e9+Math.round(time*1e9))*1e-9;
    const dt=this.lastTime==null?1/60:clamp(now-this.lastTime,.00001,.1);
    this.lastTime=now;
    if(!power)return {forward:0,strafe:0,turn:0};
    const {pose:p,velocity:v,tuning:t,acceleration:a}=this;
    const {aim,vx,vy,omega}=(this.following&&this.advance(dt,power))||{aim:this.target,vx:0,vy:0,omega:0};
    const ex=aim.x-p.x,ey=aim.y-p.y,c=Math.cos(p.heading),s=Math.sin(p.heading);
    const error=Math.hypot(ex,ey),k=t.translationalP*.35*t.maxForward,knee=a/Math.max(1e-6,k*k);
    const correction=error<=knee?k:Math.sqrt(2*a*(error-knee/2))/error;
    const ff=(vx*c+vy*s)/t.maxForward,fs=this.tank?0:(-vx*s+vy*c)/t.maxStrafe,ft=omega/t.maxTurn;
    let forward=correction*(ex*c+ey*s)/t.maxForward-t.translationalD*((v.x-vx)*c+(v.y-vy)*s);
    let strafe=this.tank?0:correction*(-ex*s+ey*c)/t.maxStrafe-t.translationalD*(-(v.x-vx)*s+(v.y-vy)*c);
    let heading=aim.heading;
    if(this.tank&&this.following&&Math.abs(forward+ff)>.02)heading+=Math.sign(forward+ff)*clamp(Math.atan2(-ex*s+ey*c,4),-.35,.35);
    const offset=angle(heading-p.heading);
    let turn=t.headingP*.7*offset-Math.max(.08,t.headingD)*(v.heading-omega);
    if(!this.following)turn=this.holdTurn(offset,dt);
    else{
      const cap=clamp(.05+.4*Math.sqrt(Math.abs(offset)),.08,1);
      if(this.remaining<12)turn=clamp(turn,-cap,cap);
      if(Math.abs(offset)>.015&&Math.abs(v.heading)<.1&&Math.abs(turn+ft)<.045)turn=Math.sign(offset)*.045-ft;
    }
    // Reserve available motor power for position and heading corrections
    // before mixing in the velocity feedforward.
    const demand=f=>Math.abs(forward+f*ff)+Math.abs(strafe+f*fs)+Math.abs(turn+f*ft);
    const feedback=demand(0);
    if(feedback>power){forward*=power/feedback;strafe*=power/feedback;turn*=power/feedback;}
    let keep=1;
    if(demand(1)>power){
      let lo=0,hi=1;
      for(let i=0;i<20;i++){const m=(lo+hi)/2;if(demand(m)>power)hi=m;else lo=m;}
      keep=lo;
    }
    return {forward:forward+keep*ff,strafe:strafe+keep*fs,turn:turn+keep*ft};
  }
}

class RouteController{
  request(msg){
    if(msg.type==='init')return this.init(msg);
    const f=this.follower;
    this.started??=msg.t;
    this.now=msg.t-this.started;
    f.localize(msg);
    const reply={estimate:f.pose,drive:f.drive(msg.t,this.leg.power)};
    this.update(reply,msg.mech?.busy);
    reply.telemetry={...this.telemetry};
    reply.follower=f.status();
    return reply;
  }
  init(msg){
    const f=this.follower=new Follower(msg),{route}=msg;
    this.turning=f.tank||route.turns;
    let from=0;
    this.legs=[];
    for(const leg of route.legs){
      const segments=route.segments.slice(from,leg.last+1);
      if(!segments.length)continue;
      const samples=sampleLeg(segments,route.heading/rad,f.acceleration);
      this.legs.push({...leg,segments,samples,end:samples.at(-1)});
      from=leg.last+1;
    }
    if(!this.legs.length)throw Error('Plan a route first.');
    this.telemetry={};this.index=-1;this.now=0;
    this.beginLeg();
    return {type:'ready',program:'Torque browser route follower'};
  }
  beginLeg(){
    const previous=this.leg;
    this.leg=this.legs[++this.index];
    this.telemetry.leg=`${this.index+1} of ${this.legs.length}`;
    this.arrived=this.pathEnded=null;
    this.recoveries=0;this.turned=this.short=false;
    const previousHeading=previous?(previous.turn==null?previous.end.heading:previous.turn*rad):this.follower.pose.heading;
    const heading=this.leg.heading*rad;
    if(this.turning&&Math.abs(angle(heading-previousHeading))>.5*rad)this.turnTo(heading);
    else this.follow();
  }
  follow(){
    this.follower.follow(this.leg.samples);
    this.legSince=this.now;this.slowSince=null;this.history=[];
  }
  turnTo(heading){
    this.follower.hold({...this.follower.pose,heading});
    this.turn={heading,start:this.now};
  }
  settleTurn(){
    const {turn,now,follower:f}=this;
    this.telemetry.phase=this.turned?'Turning at pin':'Turning chassis';
    if(now-turn.start>30)throw Error('Chassis turn did not settle within 30 seconds. Check clearance, motor power, gearing and sensor calibration.');
    if(Math.abs(angle(turn.heading-f.pose.heading))>(f.turn.decel?Math.min(2*rad,f.turn.done/.7):1.5*rad)){turn.since=null;return;}
    if(turn.since==null){turn.since=now;turn.initial=f.pose.heading;return;}
    const elapsed=now-turn.since;
    if(elapsed<.15)return;
    if(Math.abs(angle(f.pose.heading-turn.initial))/elapsed>.08){turn.since=null;return;}
    this.turn=null;
    if(this.turned)this.arrived=now;else this.follow();
  }
  near(target,inches,degrees){
    const p=this.follower.pose;
    return dist(p,target)<=inches&&Math.abs(angle(p.heading-target.heading))<=degrees*rad;
  }
  checkStall(){
    const {now,follower:f,leg:{end},history}=this,p=f.pose;
    if(now-this.legSince<.5||f.speed>1.5){
      history.push({...p,t:now});
      while(history.length>1&&now-history[0].t>1.2)history.shift();
      this.slowSince=null;return;
    }
    this.slowSince??=now;
    if(f.remaining<3){
      if(now-this.slowSince>1){
        this.short=true;
        this.telemetry.blocked=`Leg ${this.index+1} stopped ${dist(p,end).toFixed(1)} in short of its end point`;
        f.hold({...p,heading:end.heading});
      }
      return;
    }
    if(now-this.slowSince<=.8)return;
    if(++this.recoveries>3)throw Error(`The robot is stuck near (${Math.round(p.x)}, ${Math.round(p.y)}) in. Move the pins away from obstacles or increase Space around zones.`);
    const back=history[0]||lerp(p,end,-4/Math.max(1e-6,dist(p,end)));
    this.backoff={x:back.x,y:back.y,heading:end.heading,start:now};
    f.hold(this.backoff);
  }
  update(reply,busy){
    const {now,index,leg,follower:f,telemetry}=this;
    if(!leg.power){telemetry.phase='Zero motor power: stopped';return;}
    if(this.turn)return this.settleTurn();
    if(this.backoff){
      telemetry.phase='Backing out';
      if(this.near(this.backoff,1,5)||now-this.backoff.start>=2.5){this.backoff=null;this.follow();}
      return;
    }
    if(leg.moving&&leg.path!==this.movingPath){this.movingPath=leg.path;this.movingSince=now;}
    const moving=leg.moving&&(leg.movingSeconds==null||now-this.movingSince<leg.movingSeconds);
    telemetry.phase=moving?'Action path: '+leg.moving:'Driving leg';
    if(moving&&f.following)reply.act={name:leg.moving,leg:index,moving:true};
    if(f.remaining<1.5&&this.near(leg.end,1.5,3)&&continuous(leg,this.legs[index+1]))return this.beginLeg();
    if(f.following)return this.checkStall();
    const target=this.turned?{...leg.end,heading:leg.turn*rad}:leg.end;
    const settled=this.short||(this.near(target,.9,3)&&f.speed<.5);
    this.pathEnded??=now;
    if(this.arrived==null&&(settled||now-this.pathEnded>3)){
      if(!this.turned&&leg.turn!=null){this.turned=true;return this.turnTo(leg.turn*rad);}
      this.arrived=now;
    }
    const held=this.arrived==null?0:now-this.arrived;
    if(this.arrived==null||held<leg.wait){
      if(leg.wait)reply.wait={stop:index,action:leg.action,remaining:leg.wait-held};
      if(this.arrived!=null)telemetry.phase='Pause';
      return;
    }
    const acted=held-leg.wait;
    if(leg.action&&(leg.actionSeconds==null?acted<.05||(busy&&acted<30):acted<leg.actionSeconds)){
      reply.act={name:leg.action,leg:index,moving:false};telemetry.phase='Action: '+leg.action;
      return;
    }
    if(!settled&&acted<3)return;
    if(index===this.legs.length-1)reply.done=true;
    else this.beginLeg();
  }
}
module.exports={RouteController};
