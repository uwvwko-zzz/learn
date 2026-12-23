// One-shot policies use their own observations, target slew rates and effort limits.
export const practiceY=-52;
export const maneuvers={
  roll:{name:'侧滚',file:'roll-3000',inputs:260,limits:[14,42,8],duration:5},
  flip:{name:'侧空翻',file:'flip-199',inputs:255,limits:[33,60,17],duration:4},
  backflip:{name:'后空翻',file:'backflip-450',inputs:255,limits:[33,60,17],duration:4},
  recovery:{name:'倾倒恢复',file:'recovery-2300',inputs:230,limits:[12,40,3],duration:6},
  // The spin actor reads wheel contact flags from the mjlab GPU contact sensor and
  // does not transfer to CPU MuJoCo, so this entry plays back its recorded run.
  spin:{name:'连续自转与前轮倒立（回放）',file:'front-spin-2400',inputs:325,limits:[17,60,17],duration:8.6,replay:true}
};
const clip=(x,lo,hi)=>Math.max(lo,Math.min(x,hi));
const turn=2*Math.PI;
export function maneuver(kind,model,data,home) {
  const recovery=kind==='recovery', back=kind==='backflip', flip=back || kind==='flip';
  const target=new Float64Array(12);
  const offset=new Float32Array(12);
  let phase=0,angle=0,rotation=0;
  let steady=0,completed=false;
  const start=0.6;
  const duration=flip?3:3.75;
  function reset(tilt,direction) {
    for(let a=0;a<12;a++) target[a]=home[a+Math.floor(a/3)];
    offset.fill(0);
    phase=angle=rotation=steady=0;
    completed=false;
    if(recovery) {
      const half=tilt*Math.PI/360;
      const axis=direction*Math.PI/180;
      const sin=Math.sin(half);
      data.qpos.set([.42,Math.cos(half),sin*Math.cos(axis),sin*Math.sin(axis),0],2);
    }
  }
  function observe(terms,last) {
    if(recovery) {
      terms.push(offset);
      return;
    }
    const age=data.time-start;
    const active=!completed && age>=-1e-8 && age<duration-1e-8;
    const command=active?[1,Math.max(0,age/duration)]:[0,0];
    if(flip) {
      if(!active) phase=0;
      else if(!phase) phase=1;
      command.push(Number(phase===2),Number(phase===3),active?clip(rotation/turn,-.5,1):0);
    }
    terms.push(flip?last.subarray(0,12):last,command);
  }
  function apply(last) {
    const limits=model.jnt_range;
    for(let a=0;a<12;a++) {
      const k=a+Math.floor(a/3), ref=home[k], idx=2*(k+1);
      const margin=.05*(limits[idx+1]-limits[idx]);
      const factor=flip && (phase===0 || phase===3) ? .3 : 1;
      const residual=(recovery?1.35:1.2)*clip(factor*last[a],-1,1);
      const goal=recovery && data.time<.3-1e-8 ? data.qpos[k+7] :
        clip(ref+residual,limits[idx]+margin,limits[idx+1]-margin);
      const delta=flip?Infinity:recovery?.05:.09;
      target[a]+=clip(goal-target[a],-delta,delta);
      offset[a]=target[a]-ref;
    }
  }
  function advance(contact) {
    if(!flip) return;
    const [w,x,y,z]=data.qpos.subarray(3,7);
    const next=Math.atan2(back?2*(x*z-w*y):2*(y*z+w*x),1-2*(x*x+y*y));
    const delta=Math.atan2(Math.sin(next-angle),Math.cos(next-angle));
    angle=next;
    if(phase===1 && !contact && data.qvel[2]>.35) phase=2;
    else if(phase===2) {
      if(Math.abs(delta)<.8) rotation+=delta;
      if(contact) phase=3;
    }
    // The ArcIdle actor hands control back to its idle head after stable landing.
    if(back && phase===3) {
      const q=data.qpos, v=data.qvel;
      let poseError=0, wheelSpeed=0;
      for(let i=0;i<16;i++) {
        if(i%4===3) wheelSpeed+=v[6+i]**2;
        else poseError+=(q[7+i]-home[i])**2;
      }
      const stable=data.ncon>=4 && 1-2*(x*x+y*y)>.94 && Math.abs(q[2]-.477)<.08 &&
        poseError<12*.16**2 && wheelSpeed<16 && Math.hypot(...v.subarray(0,3))<.3 &&
        Math.hypot(...v.subarray(3,6))<.75;
      steady=stable?steady+1:0;
      completed=steady>=10;
    }
  }
  return {reset,observe,apply,advance,target};
}
