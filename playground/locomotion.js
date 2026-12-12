// Both actors have 275 inputs but use different commands and history layouts.
const clip=(x,min,max)=>Math.max(min,Math.min(max,x));
const zero=[0,0,0];
function limit(model,k,value,margin) {
  const limits=model.jnt_range, i=2*(k+1);
  const lo=limits[i], hi=limits[i+1], pad=margin*(hi-lo);
  return clip(value,lo+pad,hi-pad);
}

// One bit per wheel in the XML order FL, FR, RL, RR.
export function wheelMask(model,data) {
  let mask=0;
  const contacts=data.contact;
  for(let i=0;i<data.ncon;i++) {
    const c=contacts.get(i);
    for(const geom of [c.geom1,c.geom2]) {
      const body=model.geom_bodyid[geom];
      if(body>=5 && (body-5)%4===0) mask|=1<<((body-5)/4);
    }
    c.delete();
  }
  contacts.delete();
  return mask;
}

export function biped(model,data,home) {
  const target=new Float64Array(12);
  const bent=[0,.29,-1.65,0,0,-.29,1.65];
  const upright=[0,-.88,-.5,0,0,.88,.5];
  let mode=0, progress=0, support=0;
  for(let a=0;a<12;a++) target[a]=home[a+Math.floor(a/3)];
  return {
    target,
    toggle(){mode=1-mode},
    get mode(){return mode},
    get progress(){return progress},
    command([vx,vy,yaw]){
      if(Math.abs(mode-progress)>.05) return zero;
      return mode ? [clip(vx,-.5,.5),0,clip(yaw,-.6,.6)] :
        [clip(vx,-.45,.65),clip(vy,-.3,.3),clip(yaw,-.8,.8)];
    },
    observe(terms){terms.push([mode,progress])},
    apply(action){
      const rise=Math.min(1,progress/.55), extend=Math.max(0,(progress-.55)/.45);
      for(let a=0;a<12;a++) {
        const k=a+Math.floor(a/3), j=k-8;
        let ref=home[k];
        if(j>=0) ref+=(bent[j]-home[k])*rise+(upright[j]-bent[j])*extend;
        const goal=limit(model,k,ref+.35*clip(action[a],-1,1),.05);
        target[a]+=clip(goal-target[a],-.06,.06);
      }
    },
    advance(){
      const [w,x,y,z]=data.qpos.subarray(3,7);
      const pitch=Math.atan2(2*(x*z-w*y),1-2*(x*x+y*y));
      const rear=wheelMask(model,data)===12;
      const stable=mode && rear && pitch>=65*Math.PI/180 && pitch<1.65 &&
        Math.abs(2*(y*z+w*x))<.2 && Math.hypot(data.qvel[3],data.qvel[4])<1;
      support=stable?support+1:0;
      const rise=.55*clip((pitch+Math.PI/10)/1.3,0,1);
      const extend=progress>=.55-1e-6 && rear && (support>=8 || progress>.55);
      const goal=mode ? (extend?1:Math.max(progress,rise)) : (progress>.55?.55:0);
      progress+=clip(goal-progress,-.01,.01);
    }
  };
}

export function jump(model,data,home) {
  const target=new Float64Array(12);
  let stage='待命',height=.477,distance=0,age=0,buffer=0,previous=0;
  let airborne=true,settled=false,brake=false,origin,heading,peak=0,travel=null;
  function finish(){
    stage='待命';
    height=.477;
    distance=0;
  }
  return {
    target,
    get brake(){return brake},
    get stage(){return stage},
    get result(){return travel===null?'':`峰值 ${Math.round(peak*100)} cm · 前跳 ${Math.round(travel*100)} cm`},
    trigger(h,d){
      if(stage!=='待命' || !settled) return;
      const [a,b,c,w,x,y,z]=data.qpos;
      const yaw=Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z));
      origin=[a,b];heading=[Math.cos(yaw),Math.sin(yaw)];
      peak=c;travel=null;
      height=clip(h,.62,1);distance=clip(d,0,1.2);
      stage='准备起跳';age=0;
    },
    command(cmd){
      brake=!airborne && (Math.hypot(...cmd)<=.05 || stage==='准备起跳');
      return stage==='准备起跳' || stage==='腾空' ? zero : cmd;
    },
    observe(terms){terms.push([2*height],[distance])},
    apply(action){
      for(let a=0;a<12;a++) {
        const k=a+Math.floor(a/3);
        target[a]=limit(model,k,home[k]+.6*action[a],.01);
      }
    },
    advance(){
      const contact=wheelMask(model,data), filtered=contact|previous;
      previous=contact;airborne=!filtered;
      const [x,y,z]=data.qpos;
      if(filtered===15 && z<=.58) settled=true;
      if(stage==='待命') return;
      if(++age>=38) height=.477;
      if(stage!=='落地缓冲') peak=Math.max(peak,z);
      if(stage==='准备起跳' && airborne) stage='腾空';
      else if(stage==='腾空' && !airborne) {
        travel=(x-origin[0])*heading[0]+(y-origin[1])*heading[1];
        stage='落地缓冲';buffer=15;height=.477;
      } else if(stage==='落地缓冲' && --buffer===0) finish();
      if(age>=200 || z<.3) finish();
    }
  };
}
