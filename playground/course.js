import {layout} from './ame-layout.js';
export const ameLane=60;
import {stairs} from './stairs.js';

// Lane centre in metres. Obstacles and ground are shared by physics and rendering.
export const rcLane=48;
export const lanes = [
  ['上楼 · 20 cm',0], ['坡道 · 30°',20], ['窄桥',8],
  ['三连墙 · 30 cm',-40], ['低矮通道',12], ['错落石板',-8],
  ['高台 · 60 cm',-16], ['高台 · 80 cm',-24], ['高台 · 100 cm',-32],
  ['沟壑 · 60 cm',28], ['沟壑 · 80 cm',36], ['RC27 梅花桩',rcLane], ['AME 梅花桩 · L7',ameLane]
];
export const boxes=[];
function box(x,y,length,width,height,color,z=height/2,angle=0,isGround=false) {
  boxes.push({x,y,z,length,width,height,color,angle,isGround});
}
const slate=0x516b7e, teal=0x387e80, ochre=0xbf7940;
export const stairDepth=Math.max(...stairs.map(row=>row[4]));
for(const [x,y,length,width,h] of stairs) {
  box(x,y,length,width,h,slate,h/2-stairDepth);
}
for(const x of [1.2,3,4.8]) box(x,-40,.08,.8,.3,ochre);
for(const x of [2,8]) box(x,8,1.5,1.5,.09,slate);
box(5,8,4.5,.56,.09,teal);
for(const x of [3,6,9]) {
  for(const y of [11.25,12.75]) box(x,y,.16,.13,.44,teal);
  box(x,12,.24,1.64,.08,ochre,.4);
}

const slope=30*Math.PI/180, rise=2*Math.tan(slope);
box(5,20,2,3,rise,teal);
for(const sign of [-1,1]) {
  const a=sign*slope;
  box(5+sign*2-.05*Math.sin(a),20,2/Math.cos(a),3,.1,slate,rise/2-.05*Math.cos(a),a);
}
for(const [y,h] of [[-16,.6],[-24,.8],[-32,1]]) box(4,y,4,8,h,teal);

// The base plane is the stair landing. Give each trench its own shallower floor.
export const gaps=[[28,.6],[36,.8]];
for(const [y,length] of gaps) {
  box(2+length/2,y,length,8,stairDepth-.5,0x233544,-(stairDepth+.5)/2);
}
function ground(left,right,bottom,top) {
  box((left+right)/2,(bottom+top)/2,right-left,top-bottom,.5,0xffffff,-.25,0,true);
}
let edge=-120;
// Cut out the full 8 × 8 m stair footprint and the three obstacle strips.
const openings=[[-8,2,11,1.5],[0,-4,4,4],...gaps.map(([y,w])=>[y,2,2+w,4])];
for(const [y,left,right,halfWidth] of openings) {
  if(edge<y-halfWidth) ground(-100,100,edge,y-halfWidth);
  ground(-100,left,y-halfWidth,y+halfWidth);
  ground(right,100,y-halfWidth,y+halfWidth);
  edge=y+halfWidth;
}
ground(-100,100,edge,120);

// Sample once per page load so retries use the same stone layout.
for(let i=0;i<15;i++) for(let j=0;j<5;j++) {
  const h=(Math.floor(Math.random()*41)-20)/100;
  box(2.3+i*.6,-8+(j-2)*.6,.6,.6,.5+h,h<0?slate:teal,(h-.5)/2);
}

// Original RC27 six-stone course, relative to the entry platform centre.
for(const x of [0,2.7]) box(x,rcLane,.8,.8,.1,teal);
for(const x of [.6,1.2,1.8]) {
  box(x,rcLane+.2,.2,.2,.1,ochre);
  box(x+.3,rcLane-.2,.2,.2,.1,ochre);
}

// L7 random stones, indexed by 50 cm cell in the training generator's order.
for(const [x,y,l,w,h] of layout) box(x,y+ameLane,l,w,h,w>1?teal:ochre);
function surface(x,y) {
  if(Math.abs(y)>3.75 || x<-.5 || x>7.5) return 0;
  if(x<=.5 || x>=6.5) return .15;
  const cell=1+15*Math.floor((x-.5)*2)+Math.min(14,Math.floor((y+3.75)*2));
  const [cx,cy,l,w,h]=layout[cell];
  return Math.abs(x-cx)<=l/2 && Math.abs(y-cy)<=w/2 ? h : 0;
}
export function scanElevation(q,out) {
  const [px,py,pz,w,x,y,z]=q;
  const yaw=Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z));
  const c=Math.cos(yaw),s=Math.sin(yaw);
  let i=0;
  for(let v=-10;v<=10;v++) for(let u=-16;u<=16;u++) {
    const h=surface(px+.05*(u*c-v*s),py-ameLane+.05*(u*s+v*c));
    out[i++]=Math.max(-1.2,Math.min(0,h-pz));
  }
}
