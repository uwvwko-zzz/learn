import {Matrix3,Vector3} from './vendor/three.module.min.js';

// The pick point is fixed to its link. MuJoCo takes a world-frame wrench
// about the link's centre of mass, so rotate the lever on every motor tick.
export function perturbation(data) {
  const local=new Vector3(), arm=new Vector3(), torque=new Vector3();
  const rotation=new Matrix3(), anchor=new Vector3(), force=new Vector3();
  let body=0;
  function release() {
    if(body) data.xfrc_applied.fill(0,6*body,6*body+6);
    body=0;
    force.set(0,0,0);
  }
  function attach(id,point) {
    release();
    body=id;
    // xmat is row-major, Matrix3.fromArray reads column-major (R transpose).
    local.copy(point).sub(anchor.fromArray(data.xipos,3*id))
      .applyMatrix3(rotation.fromArray(data.xmat,9*id));
  }
  function position() {
    arm.copy(local).applyMatrix3(rotation.fromArray(data.xmat,9*body).transpose());
    return anchor.fromArray(data.xipos,3*body).add(arm);
  }
  function apply() {
    if(!body) return;
    position();
    const wrench=data.xfrc_applied;
    force.toArray(wrench,6*body);
    torque.crossVectors(arm,force).toArray(wrench,6*body+3);
  }
  return {attach,apply,release,position,force,get active(){return body!==0}};
}

export function motionData(mj,model,data) {
  function bodyId(name) {
    const body=model.body(name);
    const id=body.id;
    body.delete();
    return id;
  }
  const base=bodyId('base_link');
  const wheels=['FL','FR','RL','RR'].map(side=>bodyId(side+'_foot'));
  const points=wheels.map(()=>new Vector3());
  const center=new Vector3(), velocity=new Vector3();
  const loads=wheels.map(()=>({force:new Vector3(),point:new Vector3(),weight:0}));
  const wrench=new mj.DoubleBuffer(6);
  const frame=new Matrix3(), world=new Vector3(), point=new Vector3();
  function sample() {
    center.fromArray(data.subtree_com,3*base);
    const positions=data.xipos;
    wheels.forEach((body,i)=>points[i].fromArray(positions,3*body));
  }
  function speed() {
    mj.mj_subtreeVel(model,data);
    return velocity.fromArray(data.subtree_linvel,3*base);
  }
  function reactions() {
    for(const load of loads) {
      load.force.set(0,0,0);
      load.point.set(0,0,0);
      load.weight=0;
    }
    const contacts=data.contact, bodies=model.geom_bodyid;
    try {
      for(let i=0;i<data.ncon;i++) {
        const contact=contacts.get(i);
        try {
          const a=bodies[contact.geom1], b=bodies[contact.geom2];
          if(a && b) continue;
          const load=loads[wheels.indexOf(a || b)];
          if(!load || contact.efc_address<0) continue;
          mj.mj_contactForce(model,data,i,wrench);
          const f=wrench.GetView();
          // The contact frame stores axes in rows. Positive force acts on geom 2.
          world.fromArray(f).applyMatrix3(frame.fromArray(contact.frame));
          load.force.addScaledVector(world,b?1:-1);
          load.point.addScaledVector(point.fromArray(contact.pos),f[0]);
          load.weight+=f[0];
        } finally { contact.delete() }
      }
    } finally { contacts.delete() }
    for(const load of loads) if(load.weight>0) load.point.divideScalar(load.weight);
    return loads;
  }
  return {center,points,sample,speed,reactions};
}
