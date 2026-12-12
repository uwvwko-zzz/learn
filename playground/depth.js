import * as T from './vendor/three.module.min.js';

// ONNX front_depth extrinsics relative to base_link, in Three.js quaternion order.
const width=64, height=48, pixels=width*height, far=3;
const cameras={
  platform:{fov:90,mount:new T.Vector3(.24,0,.1),
    orientation:new T.Quaternion(.37992819659,-.37992819659,-.59636781053,.59636781053)},
  stones:{fov:70,mount:new T.Vector3(.24,0,.04),
    orientation:new T.Quaternion(.241844762648,-.241844762648,-.664463024389,.664463024389)}
};

export function depthCamera(renderer,model,data,parts) {
  const scene=new T.Scene();
  const camera=new T.PerspectiveCamera(90,width/height,.02,far);
  scene.background=new T.Color(0xffffff);
  // Pack optical-axis depth in two bytes. No tone mapping or colour conversion.
  const material=new T.ShaderMaterial({
    vertexShader:`varying float depth;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        depth=-p.z;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`varying float depth;
      void main(){
        float n=floor(clamp(depth/3.,0.,1.)*65535.+.5);
        gl_FragColor=vec4(floor(n/256.)/255.,mod(n,256.)/255.,0.,1.);
      }`
  });
  const visuals=new Map(parts.map(({i,obj})=>[i,obj.geometry]));
  const moving=[];
  const matrix=new T.Matrix4();
  function sync(obj,i) {
    const rot=data.geom_xmat,k=9*i;
    obj.position.fromArray(data.geom_xpos,i*3);
    matrix.set(rot[k],rot[k+1],rot[k+2],0,rot[k+3],rot[k+4],rot[k+5],0,
      rot[k+6],rot[k+7],rot[k+8],0,0,0,0,1);
    obj.quaternion.setFromRotationMatrix(matrix);
  }
  // Match the Python renderer's groups 0, 2 and 3, including front-leg occlusion.
  for(let i=0;i<model.ngeom;i++) {
    if(![0,2,3].includes(model.geom_group[i])) continue;
    const [a,b,c]=model.geom_size.subarray(3*i,3*i+3);
    let geometry=visuals.get(i);
    switch(model.geom_type[i]) {
      case 0: geometry=new T.PlaneGeometry(300,300); break;
      case 5: geometry=new T.CylinderGeometry(a,a,2*b,32).rotateX(Math.PI/2); break;
      case 6: geometry=new T.BoxGeometry(2*a,2*b,2*c); break;
    }
    if(!geometry) throw Error('Unsupported camera geometry '+i);
    const obj=new T.Mesh(geometry,material);
    scene.add(obj);
    if(model.geom_bodyid[i]) moving.push({obj,i});
    else sync(obj,i);
  }
  const target=new T.WebGLRenderTarget(width,height);
  const rgba=new Uint8Array(4*pixels);
  const buffer=new Float32Array(pixels);
  return (profile='platform')=>{
    const {mount,orientation,fov}=cameras[profile];
    if(camera.fov!==fov) {
      camera.fov=fov;
      camera.updateProjectionMatrix();
    }
    for(const {obj,i} of moving) sync(obj,i);
    const q=data.qpos;
    camera.quaternion.set(q[4],q[5],q[6],q[3]);
    camera.position.copy(mount).applyQuaternion(camera.quaternion);
    camera.position.x+=q[0];camera.position.y+=q[1];camera.position.z+=q[2];
    camera.quaternion.multiply(orientation);
    renderer.setRenderTarget(target);
    renderer.render(scene,camera);
    renderer.readRenderTargetPixels(target,0,0,width,height,rgba);
    renderer.setRenderTarget(null);
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const k=4*((height-1-y)*width+x);
      buffer[y*width+x]=Math.max(.05/far,(rgba[k]*256+rgba[k+1])/65535);
    }
    return buffer;
  };
}

export function depthPanel(canvas) {
  const ctx=canvas.getContext('2d');
  const image=ctx.createImageData(width,height);
  return frame=>{
    if(!frame) return ctx.clearRect(0,0,width,height);
    for(let i=0;i<pixels;i++) {
      const value=255*(1-frame[i]);
      image.data[4*i]=image.data[4*i+1]=image.data[4*i+2]=value;
      image.data[4*i+3]=255;
    }
    ctx.putImageData(image,0,0);
  };
}
