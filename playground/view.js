import {motionOverlay,pixelsToNewtons,maxForce} from './motion-overlay.js';
import {moving} from './environments.js';
import {landscape} from './landscape.js';
import {torqueMap} from './torque-map.js';
import {depthCamera} from './depth.js';
import * as T from './vendor/three.module.min.js';
import {boxes,lanes,ameLane,gaps,stairDepth} from './course.js';

export function viewer(canvas,sim,canPull=()=>true) {
  const {model:m,data:d,pull}=sim;
  const renderer = new T.WebGLRenderer({canvas,antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(43,1,.025,80);
  camera.up.set(0,0,1);
  scene.background=new T.Color(0xb8cbd5);
  scene.fog=new T.FogExp2(0xb8cbd5,.068);
  const sky=new T.HemisphereLight(0xe2f2ff,0xb5c6d5,1.7);
  sky.position.set(0,0,1);
  const sun=new T.DirectionalLight(0xfff4df,2.35);
  sun.castShadow=true;
  sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera,{left:-3,right:3,top:3,bottom:-3,near:.1,far:18});
  sun.shadow.normalBias=.004;
  scene.add(sun,sun.target,sky);
  function mesh(geometry,color,shadow=false) {
    const obj=new T.Mesh(geometry,new T.MeshStandardMaterial({color,roughness:.68}));
    obj.receiveShadow=true;
    obj.castShadow=shadow;
    scene.add(obj);
    return obj;
  }
  const tile=document.createElement('canvas');
  tile.width=tile.height=512;
  const ctx=tile.getContext('2d');
  ctx.fillStyle='#415667'; ctx.fillRect(0,0,512,512);
  ctx.fillStyle='#506777';
  for(let i=0;i<512;i+=128) {
    ctx.fillRect(i,0,i?1:3,512); ctx.fillRect(0,i,512,i?1:3);
  }
  ctx.fillStyle='#a3b7bd';ctx.fillRect(0,0,15,3);ctx.fillRect(0,0,3,15);
  const grid=new T.CanvasTexture(tile);
  grid.colorSpace=T.SRGBColorSpace;
  grid.wrapS=grid.wrapT=T.RepeatWrapping;
  grid.anisotropy=8;
  const terrain=landscape(scene,sim,mesh,grid);
  const floor=mesh(new T.PlaneGeometry(80,80),0x233544);
  for(const [y,width] of gaps) {
    for(const x of [1.96,2+width+.04])
      mesh(new T.PlaneGeometry(.08,8),0xffad45).position.set(x,y,.001);
  }
  // Draw the entire AME course in one batch, including its two decks.
  const stones=boxes.filter(s=>Math.abs(s.y-ameLane)<4 && !s.isGround);
  const batch=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial({roughness:.68}),stones.length);
  stones.forEach((s,i)=>{
    batch.setMatrixAt(i,new T.Matrix4().makeScale(s.length,s.width,s.height).setPosition(s.x,s.y,s.z));
    batch.setColorAt(i,new T.Color(s.color));
  });
  batch.castShadow=batch.receiveShadow=true;
  scene.add(batch);
  for(const s of boxes) {
    if(Math.abs(s.y-ameLane)<4 && !s.isGround) continue;
    const block=mesh(new T.BoxGeometry(s.length,s.width,s.height),s.color,true);
    if(s.material) terrain.surface(block,s);
    if(s.isGround) {
      const uv=block.geometry.attributes.uv;
      for(let n=0;n<uv.count;n++) uv.setXY(n,
        s.x+(uv.getX(n)-.5)*s.length,s.y+(uv.getY(n)-.5)*s.width);
      block.material.map=grid;
      block.castShadow=false;
    }
    block.position.set(s.x,s.y,s.z);
    block.rotation.y=s.angle;
    if(s.width===.56) {
      for(const side of [-1,1])
        mesh(new T.BoxGeometry(s.length-.02,.04,.002),0xffad45).position.set(s.x,side*(s.width/2-.04)+s.y,s.height);
    }
  }
  for(const [,center] of lanes.filter(([,y])=>y<ameLane && y!==0 && y!==-8 && !gaps.some(g=>g[0]===y))) for(const y of [-1.45,1.45]) for(let i=-3;i<16;i++) {
    mesh(new T.PlaneGeometry(.47,.034),0xb6d8d8).position.set(i,y+center,.001);
  }
  const parts=[];
  for(let i=0;i<m.ngeom;i++) {
    if(m.geom_group[i]!==2) continue;
    const id=m.geom_dataid[i], start=m.mesh_vertadr[id]*3, face=m.mesh_faceadr[id]*3;
    const geom=new T.BufferGeometry();
    geom.setAttribute('position',new T.Float32BufferAttribute(m.mesh_vert.slice(start,start+3*m.mesh_vertnum[id]),3));
    geom.setIndex(Array.from(m.mesh_face.slice(face,face+3*m.mesh_facenum[id])));
    geom.computeVertexNormals();
    const wheel=id>0 && id%4===0;
    const obj=mesh(geom,wheel?0x18232e:id%4===3?0x344755:0xeff3f4,true);
    obj.material.flatShading=true;
    parts.push({obj,i});
  }
  const movingParts=[...parts,...terrain.machinesInView];
  let azimuth=-2.68,pitch=.59,radius=2.45,drag;
  const clamp=(x,min,max)=>Math.min(max,Math.max(min,x));
  const overlay=motionOverlay(camera,sim);
  const paintTorques=torqueMap(sim,parts);
  const forceMode=document.getElementById('forceMode');
  const ray=new T.Raycaster(), pointer=new T.Vector2();
  const bodies=new Map(parts.map(({obj,i})=>[obj,m.geom_bodyid[i]]));
  function stopDrag() {
    pull.release();
    drag=null;
    canvas.style.cursor='';
  }
  forceMode.disabled=false;
  forceMode.onclick=()=>{
    stopDrag();
    forceMode.setAttribute('aria-pressed',String(forceMode.getAttribute('aria-pressed')!=='true'));
  };
  function pick(e) {
    const rect=canvas.getBoundingClientRect();
    pointer.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
    ray.setFromCamera(pointer,camera);
    // Include the terrain so an occluded link cannot be picked through a wall.
    return ray.intersectObjects(scene.children,false)[0];
  }
  canvas.oncontextmenu=e=>e.preventDefault();
  canvas.onpointerdown=e=>{
    if(drag) return;
    canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};
    if(e.button!==0 || !canPull() || forceMode.getAttribute('aria-pressed')!=='true') return;
    const hit=pick(e);
    if(hit && bodies.has(hit.object)) {
      pull.attach(bodies.get(hit.object),hit.point);
      canvas.style.cursor='crosshair';
    }
  };
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    if(drag?.id===e.pointerId) stopDrag();
  };
  window.addEventListener('blur',stopDrag);
  document.addEventListener('visibilitychange',stopDrag);
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(pull.active) {
      // Drag distance controls force, independent of zoom or the follow camera.
      pull.force.set(dx,-dy,0).multiplyScalar(pixelsToNewtons(canvas.clientHeight))
        .clampLength(0,maxForce).applyQuaternion(camera.quaternion);
      return;
    }
    azimuth-=dx*.008;
    pitch=clamp(pitch+dy*.006,.1,1.48);
    drag.x=e.clientX;
    drag.y=e.clientY;
  };
  canvas.onwheel=e=>{e.preventDefault();radius=clamp(radius*Math.exp(.001*e.deltaY),1.2,9)};
  // Offset only the spectator camera. Keep the policy depth camera unchanged.
  const panel=document.getElementById('monitor');
  function frameCamera(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    const inset=panel?.open && w<=540 ? panel.offsetWidth : 0;
    camera.setViewOffset(w,h,inset/2,inset ? h*.055 : 0,w,h);
    camera.zoom=inset ? Math.min(.78,1.25*(w-inset)/w) : 1;
    camera.updateProjectionMatrix();
  }
  panel?.addEventListener('toggle',frameCamera);
  new ResizeObserver(()=>{
    frameCamera();
    renderer.setSize(canvas.clientWidth,canvas.clientHeight,false);
    overlay.resize(canvas.clientWidth,canvas.clientHeight,renderer.getPixelRatio());
  }).observe(canvas);
  const mat=new T.Matrix4(), target=new T.Vector3();
  let capture;
  function readDepth(profile) {
    capture ??= depthCamera(renderer,m,d,parts);
    return capture(profile);
  }
  function draw(){
    const pos=d.geom_xpos, rot=d.geom_xmat;
    for(const {obj,i} of movingParts) {
      obj.position.fromArray(pos,3*i);
      const k=i*9;
      mat.set(rot[k],rot[k+1],rot[k+2],0, rot[k+3],rot[k+4],rot[k+5],0,
              rot[k+6],rot[k+7],rot[k+8],0, 0,0,0,1);
      obj.quaternion.setFromRotationMatrix(mat);
    }
    const [x,y,z]=d.qpos;
    const obstacleCourse=sim.env.lane===moving;
    target.set(x+(obstacleCourse?.45:0),y,z-.09);
    floor.position.set(Math.round(x),Math.round(y),-stairDepth);
    sun.position.set(x+3,y-4,7); sun.target.position.copy(target);
    const r=radius*Math.max(1,.88/camera.aspect)*(obstacleCourse?1.35:1);
    camera.position.set(r*Math.cos(azimuth)*Math.cos(pitch),r*Math.sin(azimuth)*Math.cos(pitch),r*Math.sin(pitch)).add(target);
    camera.lookAt(target);
    terrain.animate();
    paintTorques();
    renderer.render(scene,camera);
    overlay.draw();
  };
  let savedView;
  function sideView(enable) {
    if(enable && !savedView) {
      savedView=[azimuth,pitch,radius];
      [azimuth,pitch,radius]=[-1.35,.28,2.4];
    } else if(!enable && savedView) {
      [azimuth,pitch,radius]=savedView;
      savedView=null;
    }
  }
  return {draw,readDepth,sideView,stopDrag,overlay};
}
