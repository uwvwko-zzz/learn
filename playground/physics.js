import {biped,jump} from './locomotion.js';
import {beginLoad,loadDone} from './progress.js';
import {maneuvers,maneuver} from './maneuvers.js';
import loadMuJoCo from './vendor/mujoco.js';
import * as ort from './vendor/ort.wasm.min.mjs';

async function asset(name) {
  const response = await fetch('./robot/' + name);
  if (!response.ok) throw Error(name + ' HTTP ' + response.status);
  return response;
}

import {boxes,stairDepth,gaps,proofBase,rcLane,ameLane,scanElevation} from './course.js';

export const policies = {
  terrain: {name:'通用地形',file:'3800-policy',lane:0,speed:1},
  blind: {name:'盲爬高台',file:'blind-6000',lane:6,speed:.5},
  vision: {name:'视觉高台与沟壑',file:'vision-1400',lane:9,speed:.5,camera:'platform'},
  rc: {name:'RC27 梅花桩',file:'stones_2000',lane:11,speed:.25,camera:'stones'},
  ame: {name:'AME 梅花桩',file:'ame-5000',lane:12,speed:.7},
  bridge: {name:'窄轮距',file:'2200_policy',lane:2,speed:.5},
  wall: {name:'高墙越障',file:'1700',lane:3,speed:.4},
  posture: {name:'站立与低趴',file:'posture_2100_policy',lane:4,speed:.4},
  jump:{name:'跳跃',file:'jump-7100',inputs:275,speed:.5,flat:true},
  biped:{name:'双足支撑',file:'biped-2800',inputs:275,speed:.3,flat:true},
  proof:{name:'Student · 视觉',file:'proof-2000',lane:0,speed:.65,camera:'stones',proof:true},
  proofBlind:{name:'Student · 盲走',file:'proof-2000',lane:0,speed:.65,proof:true},
  ...maneuvers
};

async function scene() {
  const [mj, xml] = await Promise.all([loadMuJoCo(), asset('dog27.xml').then(r => r.text())]);
  await Promise.all([...xml.matchAll(/file="([^"]+)"/g)].map(async ([,file]) => {
    const bytes = await (await fetch('./robot/' + file)).arrayBuffer();
    mj.FS.writeFile('/' + file, new Uint8Array(bytes));
  }));
  const ground = `<geom type="plane" pos="0 0 ${-stairDepth}" size="30 30 .1" friction=".8 .02 .001"/>`;
  const obstacles = boxes.map(s => `<geom type="box" ${s.isGround?'friction=".8 .02 .001"':''} pos="${s.x} ${s.y} ${s.z}" euler="0 ${s.angle} 0" size="${s.length/2} ${s.width/2} ${s.height/2}"/>`);
  mj.FS.writeFile('/dog.xml', xml.replace('<worldbody>', '<worldbody>' + ground + obstacles.join('')));
  return [mj, mj.MjModel.from_xml_path('/dog.xml')];
}

const clip = (x,lo,hi) => Math.max(lo,Math.min(x,hi));
function torque(u,v,peak,rpm) {
  const ratio = clip(v / (rpm * Math.PI / 30), -2, 2);
  return clip(u, peak * Math.max(-1,-1-ratio), peak * Math.min(1,1-ratio));
}

export async function simulation() {
  beginLoad();
  ort.env.wasm.numThreads = 1;
  const sessions=new Map();
  let policy,kind,obs,input,blend,skill,motion;
  async function select(key) {
    const file=policies[key].file;
    if(!sessions.has(file)) {
      const session=await ort.InferenceSession.create('./robot/'+policies[key].file+'.onnx',{executionProviders:['wasm']});
      sessions.set(file,session);
    }
    policy=sessions.get(file);
    kind=key;
    obs=new Float32Array(policies[key].inputs ?? (kind==='posture'?285:265));
    skill=maneuvers[key] ? maneuver(key,model,data,home) : null;
    // These policies use the extended thigh limits in the training URDF.
    model.jnt_range.set(baseLimits);
    if(policies[key].proof || policies[key].flat || key==='ame' || key==='backflip') {
      // XML leg order FL, FR, RL, RR. The floating base is joint zero.
      for(const leg of [0,1,2,3]) {
        const thigh=2+4*leg;
        if(leg===0 || leg===3) model.jnt_range[2*thigh+1]=1.70;
        else model.jnt_range[2*thigh]=-1.70;
      }
    }
    for(let i=0;i<16;i++) {
      const range=model.jnt_actfrcrange;
      const limit=i%4===1?60:(key==='flip' || key==='backflip') && i%4!==3?33:17;
      range[2*i+2]=-limit;
      range[2*i+3]=limit;
    }
    input=new ort.Tensor('float32',obs,[1,obs.length]);
    home[0]=home[12]=kind==='bridge'?.12:0;
    home[4]=home[8]=-home[0];
  }
  const [mj,model]=await scene();
  const data = new mj.MjData(model);
  const baseLimits=model.jnt_range.slice();
  // XML and motor order FL FR RL RR. The policy observes FR FL RR RL.
  const home = [0,-.6,1.2,0, 0,.6,-1.2,0, 0,.6,-1.2,0, 0,-.6,1.2,0];
  const legs = [4,5,6, 0,1,2, 12,13,14, 8,9,10];
  const crouch=[-.43,-1.45,2.45,0, .43,1.45,-2.45,0, .43,1.45,-2.45,0, -.43,-1.45,2.45,0];
  const last = new Float32Array(16);
  // Four frames spaced by four policy ticks, newest first. Pad startup with frame zero.
  const frameSize=64*48;
  const frames=new Float32Array(13*frameSize);
  const stack=new Float32Array(4*frameSize);
  const depth=new ort.Tensor('float32',stack,[1,4,48,64]);
  const elevation=new Float32Array(693), map=new ort.Tensor('float32',elevation,[1,1,21,33]);
  // PROOF consumes one depth image plus the latest sample from each history term.
  const current=new ort.Tensor('float32',new Float32Array(53),[1,53]);
  const memory=new ort.Tensor('float32',new Float32Array(32),[1,32]);
  const previous=new ort.Tensor('float32',new Float32Array(1),[1,1]);
  const singleDepth=new ort.Tensor('float32',stack.subarray(0,frameSize),[1,1,48,64]);
  let first,frameIndex;
  function updateDepth(readDepth) {
    const image=readDepth(policies[kind].camera);
    frameIndex++;
    frames.set(image,(frameIndex%13)*frameSize);
    for(let i=0;i<4;i++) {
      const start=(Math.max(0,frameIndex-4*i)%13)*frameSize;
      stack.set(frames.subarray(start,start+frameSize),i*frameSize);
    }
  }
  function reset(lane=0,tilt=90,direction=0) {
    blend=0;
    frameIndex=-1;
    memory.data.fill(0);
    previous.data.fill(0);
    mj.mj_resetData(model,data);
    // Match the native vision demo: 1 m from the platform face or gap centre.
    const width=gaps.find(([y])=>y===lane)?.[1];
    const approach=width ? 1+width/2 : [-16,-24,-32].includes(lane) ? 1 : 0;
    const start=kind==='vision' ? approach : 0;
    data.qpos.set([start,lane,lane===0 ? .5-stairDepth : lane===ameLane ? .65 : lane===rcLane ? .6 : .5,1,0,0,0,...home]);
    if(policies[kind].proof) data.qpos[2]=.5+(proofBase.get(lane) ?? 0);
    motion=kind==='jump'?jump(model,data,home):kind==='biped'?biped(model,data,home):null;
    if(kind==='biped') data.qpos[2]=.47665;
    if(kind==='ame') scanElevation(data.qpos,elevation);
    skill?.reset(tilt,direction);
    last.fill(0);
    first = true;
    mj.mj_forward(model,data);
  }
  async function step(command,low=false,readDepth) {
    const proof=policies[kind].proof;
    if(kind==='rc') command=[clip(command[0],0,.35),0,0];
    if(kind==='vision') command=[clip(command[0],-.45,.75),clip(command[1],-.3,.3),clip(command[2],-.8,.8)];
    if(motion) command=motion.command(command);
    const posture=kind==='posture';
    if(posture && (low || blend>.01)) command=[clip(command[0],-.4,.4),0,clip(command[2],-.6,.6)];
    const q = data.qpos, v = data.qvel;
    const [w,x,y,z] = q.subarray(3,7);
    const gravity = [2*(w*y-x*z),-2*(y*z+w*x),2*(x*x+y*y)-1];
    // History is flattened per observation term, oldest sample first.
    let offset = 0;
    const terms=[v.subarray(3,6),gravity];
    if(!skill) terms.push(command);
    if(posture) {
      const phase=data.time*2*Math.PI/.6;
      terms.push(Math.hypot(...command)>=.1?[Math.sin(phase),Math.cos(phase)]:[0,0]);
    }
    terms.push(legs.map(i=>q[i+7]-home[i]),
                        legs.map(i=>v[i+6]),[7,3,15,11].map(i=>v[i+6]));
    if(skill) skill.observe(terms,last);
    else terms.push(last);
    motion?.observe(terms);
    if(posture) terms.push([Number(low),blend]);
    for(const term of terms) {
      const n = term.length;
      if(proof) current.data.set(term,offset/5);
      if (!first) obs.copyWithin(offset,offset+n,offset+5*n);
      for (let i=first?0:4;i<5;i++) obs.set(term,offset+i*n);
      offset += 5*n;
    }
    first = false;
    const feeds={[policy.inputNames[0]]:input};
    if(proof) {
      if(kind==='proofBlind') singleDepth.data.fill(1);
      else singleDepth.data.set(readDepth('stones'));
      frameIndex=0;
      Object.assign(feeds,{current,depth:singleDepth,memory,previous});
    } else if(policies[kind].camera) {
      updateDepth(readDepth);
      feeds.depth=depth;
    }
    if(kind==='ame') { scanElevation(q,elevation); feeds.height_map=map; }
    const output = await policy.run(feeds);
    if(proof) {
      memory.data.set(output.next_memory.data);
      previous.data.set(output.opened.data);
    }
    last.set(output[policy.outputNames[0]].data);
    if (!last.every(Number.isFinite)) throw Error('Invalid policy output');
    if(kind==='biped') for(let i=0;i<16;i++) last[i]=clip(last[i],-1,1);
    skill?.apply(last);
    motion?.apply(last);
    const effort=policies[kind].limits ?? [17,60,17];
    let contact=false;
    // 50 Hz policy, 200 Hz motor control.
    for (let tick=0;tick<4;tick++) {
      const pos=data.qpos, vel=data.qvel, ctrl=data.ctrl;
      for (let i=0;i<4;i++) {
        for (let j=0;j<3;j++) {
          const a=3*i+j, k=4*i+j, speed=vel[6+k];
          const scale=kind==='bridge' && j===0 ? .08 : .35;
          let target=(skill ?? motion)?.target[a] ?? home[k]+scale*last[a];
          if(posture) {
            const idx=2*(k+1), limits=model.jnt_range;
            const lo=limits[idx], hi=limits[idx+1], margin=.01*(hi-lo);
            const ref=home[k]+blend*(crouch[k]-home[k]);
            target=clip(ref+clip(.35*last[a],-.6,.6),lo+margin,hi-margin);
          }
          ctrl[a]=torque(80*(target-pos[7+k])-2*speed,speed,effort[Number(j===1)],j===1?200:410);
        }
        const speed=vel[9+4*i];
        const target=motion?.brake?0:clip(last[12+i]*(i%2?30:-30),-42.9351,42.9351);
        const damping=kind==='recovery'?.5:2;
        ctrl[12+i]=torque(damping*(target-speed),speed,effort[2],410);
      }
      mj.mj_step(model,data);
      contact ||= data.ncon>0;
    }
    mj.mj_forward(model,data);
    skill?.advance(contact);
    motion?.advance();
    if(posture) blend+=clip(Number(low)-blend,-.01,.01);
  }
  await select('terrain');
  reset();
  loadDone();
  return {get gate(){return previous.data[0]},model,data,elevation,step,reset,select,get motion(){return motion},get latestDepth(){return frameIndex<0?null:stack.subarray(0,frameSize)}};
}
