import {Color} from './vendor/three.module.min.js';

const stops=['#4989ff','#1ddcc8','#ffdd56','#ff8532','#ff3248'];
const palette=stops.map(hex=>new Color(hex));
const colors=Array.from({length:101},(_,percent)=>{
  const t=percent*(palette.length-1)/100;
  const i=Math.min(Math.floor(t),palette.length-2);
  const color=palette[i].clone().lerp(palette[i+1],t-i);
  return {color,css:color.getStyle()};
});

export function torqueMap({model,data,torqueLimits},parts) {
  const button=document.getElementById('heatMode');
  const key=document.getElementById('heatKey');
  const peak=document.getElementById('peakLoad');
  const table=document.getElementById('heatTable');
  key.querySelector('i').style.background='linear-gradient(to right,'+stops.join(',')+')';

  // qfrc_actuator follows MuJoCo DOF order, not policy action or mesh order.
  const joints=[];
  const names=['侧摆','髋','膝','轮'];
  for(const leg of ['左前','右前','左后','右后']) {
    const row=table.tBodies[0].insertRow();
    const label=document.createElement('th');
    label.scope='row';
    label.textContent=leg;
    row.append(label);
    for(const name of names) {
      joints.push({name:leg+name,cell:row.insertCell(),links:[],percent:-1});
    }
  }
  for(const {obj,i} of parts) {
    const dof=model.body_dofadr[model.geom_bodyid[i]];
    if(dof<6) continue; // Floating base has no motor.
    const material=obj.material;
    joints[dof-6].links.push({material,base:material.color.clone(),glow:material.emissive.clone()});
  }

  function paint() {
    if(key.hidden) return;
    const forces=data.qfrc_actuator;
    let highest=0, leader;
    for(let i=0;i<joints.length;i++) {
      const joint=joints[i], limit=torqueLimits[i+6];
      const magnitude=Math.abs(forces[i+6]);
      const ratio=magnitude/limit;
      if(ratio>highest) { highest=ratio; leader=joint }
      const percent=Math.min(100,Math.round(100*ratio));
      if(percent!==joint.percent) {
        const {color,css}=colors[percent];
        for(const {material} of joint.links) {
          material.color.copy(color);
          material.emissive.copy(color).multiplyScalar(.18);
        }
        joint.cell.style.backgroundColor=css;
        joint.percent=percent;
      }
      const value=magnitude.toFixed(1);
      if(joint.cell.textContent!==value) joint.cell.textContent=value;
      const tip=joint.name+' · '+value+' / '+limit+' N·m · '+percent+'%';
      if(joint.cell.title!==tip) joint.cell.title=tip;
    }
    const label=leader?.percent ? '最高 '+leader.name+' '+leader.percent+'%' : '最高 0%';
    if(peak.textContent!==label) peak.textContent=label;
  }
  button.disabled=false;
  button.onclick=()=>{
    const enabled=key.hidden;
    key.hidden=table.hidden=!enabled;
    button.setAttribute('aria-pressed',String(enabled));
    if(enabled) paint();
    else for(const joint of joints) {
      for(const {material,base,glow} of joint.links) {
        material.color.copy(base);
        material.emissive.copy(glow);
      }
      joint.percent=-1;
    }
  };
  return paint;
}
