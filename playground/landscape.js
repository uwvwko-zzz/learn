import * as T from './vendor/three.module.min.js';
import {machines,moving,sand,sandZ,water} from './environments.js';

function texture(n,paint) {
  const tile=document.createElement('canvas');
  tile.width=tile.height=n;
  paint(tile.getContext('2d'),n);
  const map=new T.CanvasTexture(tile);
  map.colorSpace=T.SRGBColorSpace;
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.anisotropy=4;
  return map;
}

function sandTexture(ctx,n) {
  const image=ctx.createImageData(n,n);
  const k=2*Math.PI/n;
  for(let j=0;j<n;j++) {
    const y=j*k;
    for(let i=0;i<n;i++) {
      const x=i*k;
      const dune=Math.sin(2*x+Math.sin(y))+Math.cos(y-x);
      const ridge=Math.sin(19*x+3*Math.sin(2*y+x)+Math.sin(5*y)+dune);
      const light=6*dune+9*ridge+4*ridge*ridge+42*(Math.random()-.5);
      const p=4*(j*n+i);
      image.data[p]=216+light; image.data[p+1]=175+light; image.data[p+2]=116+light;
      image.data[p+3]=255;
    }
  }
  ctx.putImageData(image,0,0);
}

function warningTexture(ctx,n) {
  ctx.fillStyle='#ffad32';ctx.fillRect(0,0,n,n);
  ctx.fillStyle='#253341';
  for(let i=-2;i<5;i++) {
    ctx.beginPath();
    ctx.moveTo(i*64,0);ctx.lineTo(i*64+32,0);
    ctx.lineTo(i*64+160,n);ctx.lineTo(i*64+128,n);ctx.fill();
  }
  ctx.fillRect(0,0,n,18);ctx.fillRect(0,n-18,n,18);
  ctx.fillStyle='#ffc454';
  ctx.fillRect(0,18,n,6);ctx.fillRect(0,n-24,n,6);
}

// Decorative waves are separate from the submerged collision bed.
function waterSurface() {
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{
      time:{value:0},wakes:{value:Array.from({length:8},()=>new T.Vector3(0,0,-1))}
    },
    vertexShader:`
      varying vec3 p;
      varying float foam;
      uniform float time;
      uniform vec3 wakes[8];
      void main(){
        vec3 v=position;
        v.z+=.006*sin(v.x*5.+v.y*2.+time*2.)+.004*sin(v.y*9.-v.x*3.-time*3.);
        p=(modelMatrix*vec4(v,1.)).xyz;
        foam=0.;
        for(int i=0;i<8;i++){
          float age=time-wakes[i].z;
          if(age<0.65){
            float r=length(p.xy-wakes[i].xy)-.08-age*.85;
            foam+=exp(-110.*r*r)*(1.-age/.65);
          }
        }
        foam=min(1.,foam);
        v.z+=foam*.025;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(v,1.);
      }`,
    fragmentShader:`
      varying vec3 p;
      varying float foam;
      uniform float time;
      void main(){
        vec2 q=p.xy;
        float a=sin(q.x*8.+sin(q.y*7.+time)+time*2.);
        float b=cos(q.y*11.+q.x*6.+a-time*2.5);
        float c=sin(q.x*22.-q.y*9.+2.*b+time*3.);
        vec3 n=normalize(vec3(.09*a+.065*c,.10*b-.04*c,1.));
        vec3 eye=normalize(cameraPosition-p);
        float rim=pow(1.-max(dot(eye,n),0.),3.);
        float glint=.57*pow(max(0.,dot(reflect(-eye,n),normalize(vec3(.68,.42,.65)))),155.);
        vec3 tint=mix(vec3(.012,.28,.39),vec3(.64,.92,1.),rim+.07*(a+b));
        gl_FragColor=vec4(tint+glint+foam*.52,.54+.22*rim+.35*glint+.19*foam);
        #include <colorspace_fragment>
      }`
  });
  const sheet=new T.Mesh(new T.PlaneGeometry(24,10,240,100),material);
  sheet.raycast=()=>{};
  sheet.renderOrder=1;
  return sheet;
}

// Reuse a bounded set of tread marks, wave crests and kicked-up particles.
function wheelEffects(scene) {
  const matrix=new T.Matrix4(),dummy=new T.Object3D();
  const treadMap=texture(64,(ctx,n)=>{
    ctx.fillStyle='#ffffff80';ctx.fillRect(0,4,n,56);
    ctx.fillStyle='#fff';
    for(let x=0;x<n;x+=16) ctx.fillRect(x,4,7,56);
  });
  function batch(geometry,color,count,opacity,map=null) {
    const mat=new T.MeshBasicMaterial({color,transparent:true,opacity,depthWrite:false,map});
    const obj=new T.InstancedMesh(geometry,mat,count);
    obj.count=0;
    obj.frustumCulled=false;
    obj.raycast=()=>{};
    obj.renderOrder=2;
    scene.add(obj);
    return obj;
  }
  const tracks=batch(new T.PlaneGeometry(.09,.069),0x905425,640,.56,treadMap);
  const spray=batch(new T.IcosahedronGeometry(1,0),0xcdfaff,180,.76);
  const pool=Array.from({length:180},()=>({t:-10}));
  const last=Array.from({length:4},()=>new T.Vector3());
  const delta=new T.Vector3();
  let mark=0,cursor=0;
  function clear() {
    tracks.count=spray.count=0;
    for(const p of pool) p.t=-10;
    for(const v of last) v.set(0,0,0);
    mark=cursor=0;
  }
  function draw(sim,sheet) {
    const {data,env,measurements}=sim;
    const wet=env.lane===water,t=data.time;
    spray.material.color.setHex(wet?0xd2fbff:0xe7bc7d);
    for(const [i,hub] of measurements.points.entries()) {
      const start=last[i];
      const z=wet?env.depth:sandZ(hub.x);
      if(!start.y || hub.z>z+.102 || (wet && (Math.abs(hub.y-water)>5 || Math.abs(hub.x-4)>10+z*5))) {
        start.copy(hub);continue;
      }
      delta.subVectors(hub,start);
      const dist=Math.hypot(delta.x,delta.y);
      if(dist<.063) continue;
      start.copy(hub);
      if(!wet) {
        // Fill gaps between rendered frames, even when physics outpaces the display.
        const stamps=Math.min(12,Math.ceil(dist/.085));
        for(let j=0;j<stamps;j++) {
          const x=hub.x-delta.x*j/stamps,y=hub.y-delta.y*j/stamps;
          const grade=(sandZ(x+.02)-sandZ(x-.02))/.04;
          dummy.rotation.set(0,-Math.atan(grade),Math.atan2(delta.y,delta.x),'YXZ');
          dummy.position.set(x,y,sandZ(x)+.004);
          dummy.updateMatrix();
          tracks.setMatrixAt(mark,dummy.matrix);
          mark=(mark+1)%tracks.instanceMatrix.count;
          tracks.count=Math.min(tracks.count+1,tracks.instanceMatrix.count);
        }
        tracks.instanceMatrix.needsUpdate=true;
      }
      if(wet) {
        const wakes=sheet.material.uniforms.wakes.value;
        const wake=wakes[i].z<wakes[i+4].z?wakes[i]:wakes[i+4];
        if(t-Math.max(wakes[i].z,wakes[i+4].z)>.25) wake.set(hub.x,hub.y,t);
      }
      const p=pool[cursor];
      cursor=(cursor+1)%pool.length;
      p.x=hub.x;p.y=hub.y;p.z=z;p.t=t;
      p.dx=-.25*delta.x/dist+Math.random()*.35-.175;
      p.dy=-.25*delta.y/dist+Math.random()*.35-.175;
      p.v=(wet?1.45:.8)+Math.random()*.65;
    }
    spray.count=0;
    for(const p of pool) {
      const age=t-p.t;
      const h=age*(p.v-4.905*age);
      if(h<0) continue;
      const size=wet?.012:.024;
      spray.setMatrixAt(spray.count++,matrix.makeScale(size,size,size).setPosition(p.x+age*p.dx,p.y+age*p.dy,p.z+h));
    }
    spray.instanceMatrix.needsUpdate=true;
  }
  return {clear,draw};
}

export function landscape(scene,sim,mesh,grid) {
  const {model,env,data}=sim;
  let grains,sheet,effects,lastTime=-1,generation=-1;
  const machinesInView=[];
  const hazard=texture(256,warningTexture);
  for(const machine of machines) {
    const body=model.body(machine.name);
    for(let j=0;j<model.body_geomnum[body.id];j++) {
      const i=model.body_geomadr[body.id]+j;
      const half=model.geom_size.subarray(3*i,3*i+3);
      const obj=mesh(new T.BoxGeometry(...Array.from(half,x=>2*x)),j?0x20364a:0xffffff,true);
      if(!j) {
        obj.material.map=hazard.clone();
        obj.material.map.repeat.x=machine.name==='lift'?5:1;
      }
      machinesInView.push({i,obj});
    }
    body.delete();
  }
  for(const side of [-1,1]) {
    mesh(new T.PlaneGeometry(15,.055),0xffba54).position.set(4.5,moving+side*2.12,.002);
  }
  for(const {x} of machines) {
    mesh(new T.PlaneGeometry(.22,4.2),0x213443).position.set(x,moving,.003);
    for(let i=-7;i<=7;i++) mesh(new T.PlaneGeometry(.12,.15),0xffba54).position.set(x,moving+i*.28,.005);
  }
  function surface(block,s) {
    const uv=block.geometry.attributes.uv;
    const sandy=s.material!=='grid';
    const scale=sandy?.32:1;
    for(let i=0;i<uv.count;i++) uv.setXY(i,
      scale*(s.x+(uv.getX(i)-.5)*s.length*Math.cos(s.angle)),
      scale*(s.y+(uv.getY(i)-.5)*s.width));
    block.material.map=sandy?(grains??=texture(512,sandTexture)):grid;
    block.castShadow=false;
  }
  function animate() {
    if(generation!==env.generation) {
      generation=env.generation;
      lastTime=-1;
      effects?.clear();
      if(env.lane===water && !sheet) {sheet=waterSurface();scene.add(sheet)}
      if(sheet) {
        sheet.visible=env.lane===water;
        for(const wave of sheet.material.uniforms.wakes.value) wave.z=-1;
      }
      scene.fog.color.setHex(env.lane===sand?0xe6c99e:env.lane===water?0xb1dbe1:0xb8cbd5);
      scene.background.copy(scene.fog.color);
    }
    if(lastTime===data.time || (env.lane!==sand && env.lane!==water)) return;
    lastTime=data.time;
    if(env.lane===water) {
      sheet.position.set(4,water,env.depth);
      sheet.material.uniforms.time.value=lastTime;
    }
    effects??=wheelEffects(scene);
    effects.draw(sim,sheet);
  }
  return {surface,animate,machinesInView};
}
