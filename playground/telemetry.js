import {wheelMask} from './locomotion.js';
import {proofBase,stairDepth,rcLane,ameLane} from './course.js';

export function telemetry({model,data}) {
  const panel=document.getElementById('monitor');
  const nodes=Object.fromEntries([...panel.querySelectorAll('[id]')].map(el=>[el.id,el]));
  const {trace}=nodes, ctx=trace.getContext('2d');
  const history=[];
  let lastUpdate=0, epoch=0, frames=0, ticks=0, base=0;
  try {
    const stored=localStorage.getItem('dog27-monitor');
    panel.open=stored===null ? matchMedia('(min-width: 840px)').matches : stored==='open';
  } catch {}
  panel.ontoggle=()=>{
    lastUpdate=0;
    try { localStorage.setItem('dog27-monitor',panel.open?'open':'closed'); } catch {}
  };
  function reset(){
    history.length=0;
    lastUpdate=epoch=frames=ticks=0;
    const lane=data.qpos[1];
    base=lane===0?-stairDepth:lane===ameLane?.15:lane===rcLane?.1:(proofBase.get(lane) ?? 0);
    for(const id of ['policyRate','physicsRate','fps']) nodes[id].textContent='—';
  }
  function sample(){
    ticks++;
    const forces=data.qfrc_actuator;
    let peak=0;
    for(let i=6;i<forces.length;i++) peak=Math.max(peak,Math.abs(forces[i]));
    history.push(peak);
    if(history.length>200) history.shift();
  }
  function plot(){
    const {width:w,height:h}=trace;
    ctx.clearRect(0,0,w,h);
    ctx.strokeStyle='#405664';ctx.lineWidth=1;
    for(let y=4;y<h;y+=32){
      ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();
    }
    ctx.beginPath();
    history.forEach((v,i)=>ctx.lineTo(w*(200-history.length+i)/199,h-4-v*(h-8)/60));
    ctx.lineWidth=3;ctx.strokeStyle='#94e2ca';ctx.stroke();
    nodes.torque.textContent=(history.at(-1)??0).toFixed(1)+' N·m';
  }
  function angle(id,radians,limit){
    const degrees=Math.round(radians*1800/Math.PI)/10;
    nodes[id].textContent=degrees.toFixed(1)+'°';
    nodes[id].previousElementSibling.style.setProperty('--pos',(50+48*degrees/limit)+'%');
  }
  function update(now,paused){
    if(!epoch) epoch=now;
    frames++;
    const elapsed=(now-epoch)/1000;
    if(elapsed>=1){
      nodes.policyRate.textContent=Math.round(ticks/elapsed)+' Hz';
      nodes.physicsRate.textContent=Math.round(ticks*4/elapsed)+' Hz';
      nodes.fps.textContent=Math.round(frames/elapsed)+' FPS';
      epoch=now;frames=ticks=0;
    }
    if(lastUpdate && now-lastUpdate<80) return;
    lastUpdate=now;
    const v=data.qvel,q=data.qpos;
    nodes.speed.textContent=paused?'—':Math.hypot(v[0],v[1]).toFixed(2);
    if(!panel.open) return;
    nodes.linear.textContent=nodes.speed.textContent+' m/s';
    nodes.angular.textContent=Math.hypot(v[3],v[4],v[5]).toFixed(2)+' rad/s';
    nodes.altitude.textContent=(q[2]-base).toFixed(2)+' m';
    const [w,x,y,z]=q.subarray(3,7);
    angle('roll',Math.atan2(2*(w*x+y*z),1-2*(x*x+y*y)),180);
    angle('pitch',Math.asin(Math.max(-1,Math.min(1,2*(w*y-x*z)))),90);
    angle('yaw',Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z)),180);
    const mask=wheelMask(model,data);
    Array.from(nodes.wheels.children).forEach((el,i)=>{
      const on=!!(mask & (1<<i));
      el.classList.toggle('on',on);
      el.dataset.state=on?'接地':'离地';
    });
    plot();
  }
  reset();
  return {reset,sample,update};
}
