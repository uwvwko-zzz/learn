// Shared routes for both projects. Coordinates and dimensions are in metres.
export const moving=710, sand=770, water=830;
export const routes=[
  {y:moving,name:'动态障碍',label:'障碍速度',options:['慢速','标准','快速']},
  {y:sand,name:'起伏沙地',label:'沙地',options:['紧实','松软','浮沙']},
  {y:water,name:'浅水涉渡',label:'水深',options:['10 cm','20 cm','30 cm']}
];

export const machines=[
  {name:'slider',x:2.4,z:.34,size:[.52,1.08,.62],mass:16,axis:'0 1 0',amplitude:1.5,rate:1.25},
  {name:'lift',x:5.6,z:.79,size:[.26,4.3,.26],mass:10,axis:'0 0 1',amplitude:.54,rate:1.45},
  {name:'pendulum',x:9,z:2.25,size:[.46,.54,.48],mass:9,axis:'1 0 0',amplitude:.84,rate:1.65,arm:1.85}
];

// Dynamic bodies come after Dog27, keeping all robot state indices unchanged.
export const machinesXML=machines.map(({name,x,z,size,mass,axis,amplitude,arm=0})=>
  `<body name="${name}" pos="${x} ${moving} ${z}" gravcomp="1">
    <joint type="${arm?'hinge':'slide'}" axis="${axis}" range="${-amplitude-.04} ${amplitude+.04}"/>
    <geom type="box" mass="${mass}" size="${size.map(s=>s/2).join(' ')}" pos="0 0 ${-arm}"/>
    ${arm?'<geom type="box" size=".035 .035 .85" pos="0 0 -1" mass="1"/>':''}
  </body>`).join('');

const dunes=[[-25,0],[.8,0],[3.5,.36],[6,.05],[8,.24],[10,-.1],[13,.49],[16,0],[20,.35],[24,0],[40,0]];
export function sandZ(x) {
  for(let i=1;i<dunes.length;i++) {
    const [a,za]=dunes[i-1], [b,zb]=dunes[i];
    if(x<=b) return za+(zb-za)*(x-a)/(b-a);
  }
  return 0;
}

export function addRoutes(boxes) {
  function slab(x,y,length,width,height,z,color,material,angle=0) {
    boxes.push({x,y,length,width,height,z,color,material,angle});
  }
  slab(5,moving,40,26,.5,-.25,0xffffff,'grid');
  for(const x of [5.6,9]) {
    const h=x===9?2.25:1.65;
    for(const side of [-1,1]) slab(x,moving+side*2.29,.2,.2,h,h/2,0x20364a);
    slab(x,moving,.22,4.8,.14,h+.07,0x375875);
  }
  // Straight connecting surfaces with their top edges exactly at the profile.
  function slope(y,width,a,b,za,zb,material) {
    const angle=-Math.atan2(zb-za,b-a);
    slab((a+b)/2-.2*Math.sin(angle),y,Math.hypot(b-a,zb-za),width,.4,
      (za+zb)/2-.2*Math.cos(angle),0xffffff,material,angle);
  }
  for(let i=1;i<dunes.length;i++) {
    const [a,za]=dunes[i-1], [b,zb]=dunes[i];
    slope(sand,38,a,b,za,zb,'sand');
  }
  // Flat gravel bed and two sloped banks. The surface itself has no collider.
  slab(4,water,20,10,.5,-.25,0x8ab5af,'bed');
  for(const side of [-1,1]) {
    slab(4,water+side*12.5,20,15,.8,0,0xffffff,'bank');
    slope(water,40,4+side*11-1,4+side*11+1,side>0?0:.4,side>0?.4:0,'bank');
    slab(4+side*22,water,20,40,.8,0,0xffffff,'bank');
  }
  // Course markers are solid too, so they appear in the policy camera.
  for(const lane of [sand,water]) for(let x=2;x<=18;x+=4) for(const side of [-1,1]) {
    const y=lane+side*2.55,z=lane===sand?sandZ(x):0;
    slab(x,y,.09,.09,.74,z+.34,0x254554);
    slab(x,y,.1,.1,.15,z+.775,0xffb041);
  }
}

const rates=[.65,1,1.4];
const halfHeight=[.04,.12,.08,.097,.06];
const volumeLitres=[.1,.65,.55,1.05,6];
const dragArea=[.004,.012,.009,.015,.04];

export function environment(mj,model,data) {
  const state={lane:0,setting:1,depth:.2,generation:0,reset,apply};
  const drives=machines.map(machine=>{
    const body=model.body(machine.name);
    const dof=model.body_dofadr[body.id];
    body.delete();
    const q=model.jnt_qposadr[model.dof_jntid[dof]];
    return {...machine,dof,q,inertia:model.dof_M0[dof]};
  });
  const sandGeoms=Array.from(model.geom_priority.keys()).filter(i=>model.geom_priority[i]===2);
  const velocity=new mj.DoubleBuffer(6);
  function reset(lane,setting) {
    state.lane=lane;
    state.setting=setting;
    state.depth=[.1,.2,.3][setting];
    state.generation++;
    if(lane===sand) for(const g of sandGeoms) {
      model.geom_friction[3*g]=[.83,.55,.36][setting];
      model.geom_solref[2*g]=[.025,.045,.06][setting];
    }
    if(lane===moving) for(const drive of drives) {
      data.qvel[drive.dof]=drive.amplitude*drive.rate*rates[setting];
    }
  }
  function driveMachines() {
    for(const {rate,amplitude,dof,q,inertia} of drives) {
      const w=rate*rates[state.setting];
      const target=amplitude*Math.sin(w*data.time), speed=amplitude*w*Math.cos(w*data.time);
      // Finite servo stiffness lets an impact deflect a moving obstacle.
      data.qfrc_applied[dof]=inertia*(256*(target-data.qpos[q])+32*(speed-data.qvel[dof])-w*w*target);
    }
  }
  function rollingResistance() {
    const xyz=data.xipos;
    for(let i=0;i<4;i++) {
      const p=3*(5+i*4),dof=9+4*i;
      const sink=sandZ(xyz[p])+.098-xyz[p+2];
      const load=Math.max(0,Math.min(1,sink/.006));
      data.qfrc_applied[dof]=-[.25,.8,1.35][state.setting]*load*Math.tanh(data.qvel[dof]/2);
    }
  }
  // Approximate each submerged link by a displaced volume and a drag area.
  // Apply buoyancy and quadratic drag to the link COM, never to the camera.
  function immersion() {
    const xyz=data.xipos, forces=data.xfrc_applied;
    for(let body=1;body<=17;body++) {
      const kind=body===1?4:(body-2)%4;
      const half=halfHeight[kind];
      const x=xyz[3*body],y=xyz[3*body+1],z=xyz[3*body+2];
      const bottom=Math.max(0,Math.abs(x-4)-10)*.2;
      if(Math.abs(y-water)>5 || bottom>=state.depth || z-half>=state.depth) continue;
      const wet=Math.min(1,(state.depth-z+half)/(2*half));
      const litres=volumeLitres[kind];
      const area=dragArea[kind];
      mj.mj_objectVelocity(model,data,mj.mjtObj.mjOBJ_BODY.value,body,velocity,0);
      const v=velocity.GetView();
      const drag=500*area*wet*Math.hypot(v[3],v[4],v[5]);
      for(let k=0;k<3;k++) forces[6*body+k]-=drag*v[3+k];
      forces[6*body+2]+=9.81*litres*wet;
      if(kind===3) {
        const dof=model.body_dofadr[body],spin=data.qvel[dof];
        data.qfrc_applied[dof]=-.003*wet*spin*Math.abs(spin);
      }
    }
  }
  function apply(pull) {
    if(state.lane===water) {
      data.xfrc_applied.fill(0);
      data.qfrc_applied.fill(0);
    }
    pull.apply();
    if(state.lane===moving) driveMachines();
    if(state.lane===sand) rollingResistance();
    if(state.lane===water) immersion();
  }
  return state;
}
