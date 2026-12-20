import {Vector3,Quaternion} from './vendor/three.module.min.js';

const colors={wheels:'#55e8ff',center:'#ffbd51',speed:'#99ff82',contact:'#e5abff'};
const outline='#081f32d9';
const samples=201; // Four seconds at the 50 Hz control rate, including both endpoints.

// Project world-space history with the spectator camera only. Keeping this layer
// separate from the renderer also keeps it out of the policy's depth images.
export function motionOverlay(camera,{measurements,pull}) {
  const canvas=document.getElementById('motionLayer'), ctx=canvas.getContext('2d');
  const badge=document.getElementById('forceValue');
  const toggle=document.getElementById('paths'), legend=document.getElementById('layers');
  const layers={};
  toggle.disabled=false;
  toggle.onclick=()=>{
    legend.hidden=!legend.hidden;
    toggle.setAttribute('aria-pressed',String(!legend.hidden));
  };
  const switches=[...legend.querySelectorAll('[data-layer]')];
  const all=document.getElementById('allLayers');
  function syncLayers() {
    for(const button of switches) {
      button.setAttribute('aria-checked',String(layers[button.dataset.layer]));
    }
    all.textContent=Object.values(layers).every(Boolean)?'全关':'全开';
  }
  for(const button of switches) {
    const key=button.dataset.layer;
    button.style.setProperty('--ink',colors[key]);
    layers[key]=true;
    button.onclick=()=>{
      layers[key]=!layers[key];
      syncLayers();
    };
  }
  all.onclick=()=>{
    const enable=!Object.values(layers).every(Boolean);
    for(const key of Object.keys(layers)) layers[key]=enable;
    syncLayers();
  };
  syncLayers();

  const markers=[measurements.center,...measurements.points];
  const history=markers.map(()=>Array.from({length:samples},()=>new Vector3()));
  let head=0,count=0;
  function sample() {
    measurements.sample();
    for(let i=0;i<markers.length;i++) history[i][head].copy(markers[i]);
    head=(head+1)%samples;
    count=Math.min(count+1,samples);
  }
  function reset() {
    count=head=0;
    sample();
  }
  reset();

  let w,h;
  function resize(width,height,ratio) {
    w=width;h=height;
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.lineJoin=ctx.lineCap='round';
  }
  function project(p,out) {
    out.copy(p).project(camera);
    out.x=(1+out.x)*w/2;
    out.y=(1-out.y)*h/2;
    return Math.abs(out.z)<=1;
  }
  function stroke(color,width) {
    ctx.lineWidth=width+2;ctx.strokeStyle=outline;ctx.stroke();
    ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke();
  }
  function dot(p,r,color) {
    ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);
    ctx.fillStyle=color;ctx.fill();
    ctx.strokeStyle=outline;ctx.lineWidth=1.6;ctx.stroke();
  }
  const a=new Vector3(), b=new Vector3(), tip=new Vector3(), inverse=new Quaternion();
  function trail(i,color,width) {
    // Draw older segments first and fade them in simulation time.
    const path=history[i];
    for(let start=0;start<count-1;start+=25) {
      ctx.globalAlpha=1-.85*(count-1-start)/samples;
      ctx.beginPath();
      let connected=false;
      for(let j=start;j<=Math.min(count-1,start+25);j++) {
        if(!project(path[(head+samples-count+j)%samples],a)) {connected=false;continue}
        if(connected) ctx.lineTo(a.x,a.y); else ctx.moveTo(a.x,a.y);
        connected=true;
      }
      stroke(color,width);
    }
    ctx.globalAlpha=1;
  }
  function arrow(from,to,color,width) {
    const dx=to.x-from.x, dy=to.y-from.y, length=Math.hypot(dx,dy);
    if(length<3) return;
    const size=Math.min(length*.46,6+width*1.5);
    ctx.save();
    ctx.translate(from.x,from.y);
    ctx.rotate(Math.atan2(dy,dx));
    ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(length-size*.7,0);stroke(color,width);
    ctx.beginPath();ctx.moveTo(length,0);
    ctx.lineTo(length-size,size*.49);ctx.lineTo(length-size,-size*.49);ctx.closePath();
    ctx.lineWidth=1.5;ctx.strokeStyle=outline;ctx.stroke();
    ctx.fillStyle=color;ctx.fill();
    ctx.restore();
  }
  function vector(origin,v,scale,max,color) {
    tip.copy(v).multiplyScalar(scale).clampLength(0,max).add(origin);
    if(project(origin,a) && project(tip,b)) arrow(a,b,color,3);
  }
  function draw() {
    const hidden=legend.hidden && !pull.active;
    if(canvas.hidden!==hidden) canvas.hidden=hidden;
    if(!pull.active && !badge.hidden) badge.hidden=true;
    if(hidden || !w || !h) return;
    ctx.clearRect(0,0,w,h);
    if(!legend.hidden) {
      if(layers.wheels) for(let i=1;i<markers.length;i++) {
        trail(i,colors.wheels,1.8);
        if(project(markers[i],a)) dot(a,3,colors.wheels);
      }
      if(layers.contact) for(const load of measurements.reactions()) {
        if(load.weight>0) vector(load.point,load.force,.003,.42,colors.contact);
      }
      if(layers.center) trail(0,colors.center,2.5);
      if(layers.speed) vector(markers[0],measurements.speed(),.32,.7,colors.speed);
      if(layers.center && project(markers[0],a)) dot(a,5,colors.center);
    }
    if(pull.active) {
      if(!project(pull.position(),a)) {badge.hidden=true;return}
      const force=pull.force.length();
      // Screen-plane pull vector, shown at the actual point of application.
      b.copy(pull.force).applyQuaternion(inverse.copy(camera.quaternion).invert());
      b.set(a.x+b.x/pixelsToNewtons(h),a.y-b.y/pixelsToNewtons(h),0);
      arrow(a,b,'#ff8545',4);
      dot(a,5,'#ff8545');
      if(badge.hidden) badge.hidden=false;
      const label=Math.round(force)+' N';
      if(badge.textContent!==label) badge.textContent=label;
      const x=Math.max(4,Math.min(w-76,b.x+12));
      const y=Math.max(4,Math.min(h-36,b.y-38));
      badge.style.transform='translate('+x+'px,'+y+'px)';
    }
  }
  return {draw,resize,sample,reset};
}

// Reach the cap at a similar fraction of the viewport on touch and desktop.
export const maxForce=320;
export const pixelsToNewtons=height=>maxForce/Math.min(210,Math.max(100,height*.29));
