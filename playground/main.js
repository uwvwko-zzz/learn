import {watchFetch} from './progress.js';
import {telemetry} from './telemetry.js';
import {maneuvers,practiceY} from './maneuvers.js';
import {depthPanel} from './depth.js';
import {lanes,proofLanes,proofY,mixedLane,mixedSections,mixedFinish} from './course.js';
import {simulation,policies} from './physics.js';
import {viewer} from './view.js';

watchFetch();
const $=s=>document.querySelector(s);
const status=$('#status'), slider=$('#forward'), lateral=$('#lateral'), yaw=$('#yawSpeed');
const buttons=[...document.querySelectorAll('[data-key]')];
const held=new Map();
let paused=false,reset=false,low=false;
const policy=$('#policy'), lane=$('#lane'), pose=$('#pose');
const level=$('#level'), projects=[$('#uw'),$('#proof')];
for(let i=0;i<10;i++) level.add(new Option('L'+i,i));
function projectOptions(proof) {
  projects.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===Number(proof))));
  policy.replaceChildren();
  lane.replaceChildren();
  for(const [key,item] of Object.entries(policies)) {
    if(!!item.proof===proof) policy.add(new Option(item.name,key));
  }
  if(proof) proofLanes.forEach((name,i)=>lane.add(new Option(name,i)));
  else lanes.forEach(([name,y])=>lane.add(new Option(name,y)));
  level.closest('label').hidden=!proof;
}
projectOptions(false);
function posture(value) {
  low=value;
  lateral.disabled=low;
  pose.textContent=low?'切换站立 · C':'切换低趴 · C';
}
pose.onclick=()=>posture(!low);
function press(id,key) {
  if(key) held.set(id,key); else held.delete(id);
  for(const b of buttons) b.classList.toggle('active',[...held.values()].includes(b.dataset.key));
}
for(const b of buttons) {
  b.onpointerdown=e=>{
    b.setPointerCapture(e.pointerId);
    press(e.pointerId,b.dataset.key);
  };
  b.onlostpointercapture=b.onpointerup=b.onpointercancel=e=>press(e.pointerId);
  b.oncontextmenu=e=>e.preventDefault();
}
function release() {
  held.clear();
  press(null);
}
window.onblur=release;
document.onvisibilitychange=release;
window.onkeydown=e=>{
  if(e.ctrlKey || e.metaKey || e.altKey) return;
  const key=e.code.slice(3).toLowerCase();
  if(!e.repeat && e.code==='KeyJ' && !$('#jumpControls').hidden) $('#jump').click();
  if(!e.repeat && e.code==='KeyB' && !$('#balance').hidden) $('#balance').click();
  if(!e.repeat && e.code==='KeyF' && !$('#randomFall').hidden) $('#randomFall').click();
  if(!e.repeat && e.code==='KeyH' && !$('#perform').hidden) $('#perform').click();
  if(!e.repeat && e.code==='KeyC' && !pose.hidden) pose.click();
  if(e.code==='KeyR') $('#reset').click();
  if(buttons.some(b=>!b.disabled && b.dataset.key===key)) press(e.code,key);
};
window.onkeyup=e=>press(e.code);
for(const input of [slider,lateral,yaw]) {
  const output=input.nextElementSibling;
  input.oninput=()=>output.value=Number(input.value).toFixed(2)+(input===yaw?' rad/s':' m/s');
  input.oninput();
}
function speedDefaults(key,item) {
  const limited=key==='vision' || key==='biped';
  slider.max=item.proof?1.5:key==='vision'?.75:key==='biped'?.5:2;
  lateral.max=item.proof?.6:limited?.3:1;
  yaw.max=item.proof?1:limited?.8:2;
  slider.value=item.speed ?? 1;
  lateral.value=item.proof?.2:limited?.3:.5;
  yaw.value=item.proof?.6:limited?.8:1.1;
  for(const input of [slider,lateral,yaw]) input.oninput();
}
function command() {
  const keys=new Set(held.values());
  return [(keys.has('w')-keys.has('s'))*slider.value,
          (keys.has('a')-keys.has('d'))*lateral.value,(keys.has('q')-keys.has('e'))*yaw.value];
}
function error(e) {
  console.error(e);
  status.textContent='仿真未能运行，请刷新重试 · '+e.message;
}
async function start() {
  const sim=await simulation();
  const monitor=telemetry(sim);
  const {draw,readDepth,sideView}=viewer($('main > canvas'),sim);
  const panel=$('#depth'), canvas=$('#depth canvas');
  const showDepth=depthPanel(canvas);
  const automatic=()=>active==='rc' || active==='ame';
  function configurePanel(ame) {
    canvas.width=ame?33:64;
    canvas.height=ame?21:48;
    canvas.style.aspectRatio=ame?'33/21':'';
    canvas.setAttribute('aria-label',ame?'AME 局部高程图，向右为前进方向':'视觉模型最新输入深度图');
    panel.firstElementChild.innerHTML=ame?'局部高程 <small>33 × 21</small>':'前视深度 <small>64 × 48</small>';
    panel.lastElementChild.innerHTML=ame?'高 <span></span> 低':'近 5 cm <span></span> 远 3 m';
  }
  const ctx=canvas.getContext('2d'), heights=ctx.createImageData(33,21);
  function showElevation() {
    const floor=-sim.data.qpos[2];
    for(let i=0;i<693;i++) {
      const j=4*((20-Math.floor(i/33))*33+i%33);
      const value=255*(sim.elevation[i]-floor)/.2;
      heights.data[j]=heights.data[j+1]=heights.data[j+2]=value;
      heights.data[j+3]=255;
    }
    ctx.putImageData(heights,0,0);
  }
  const perform=$('#perform'), tilt=$('#tilt');
  let active='terrain', stage='ready';
  const balance=$('#balance'), jumpButton=$('#jump');
  for(const input of document.querySelectorAll('#jumpControls input')) {
    input.oninput=()=>input.parentNode.querySelector('output').value=input.value+' cm';
    input.oninput();
  }
  balance.onclick=()=>{
    if(active==='biped' && !reset) sim.motion.toggle();
  };
  jumpButton.onclick=()=>{
    if(active==='jump' && !reset && !paused) {
      sim.motion.trigger(Number($('#height').value)/100,Number($('#distance').value)/100);
    }
  };
  function motionState() {
    if(policy.disabled || !sim.motion) return;
    const motion=sim.motion;
    if(active==='jump') {
      jumpButton.disabled=paused || motion.stage!=='待命' || sim.data.time<.25;
      const label=motion.stage==='待命' ? motion.result || '平地 · 准备跳跃' : motion.stage;
      status.textContent=paused?'已暂停':label;
    } else if(active==='biped') {
      lateral.disabled=!!motion.mode;
      balance.textContent=motion.mode?'切回四轮 · B':'切换双足 · B';
      const switching=Math.abs(motion.mode-motion.progress)>.05;
      for(const b of buttons) b.disabled=switching || (motion.mode && ['a','d'].includes(b.dataset.key));
      const label=switching?(motion.mode?'正在起身':'正在落下'):(motion.mode?'双后轮支撑':'四轮支撑');
      status.textContent=paused?'已暂停':sim.data.qpos[2]<.25?'已倾倒 · R 重置':label;
    }
  }
  function state() {
    const skill=maneuvers[active];
    $('#pause').disabled=!!skill && stage!=='running';
    if(skill) {
      perform.textContent=(stage==='ready'?'开始':'重新')+skill.name+' · H';
      status.textContent=stage==='ready'?'平地 · 准备就绪':stage==='done'?'动作结束':paused?'已暂停':'● '+skill.name+'中';
    }
    $('#auto').setAttribute('aria-checked',String(automatic() && !paused));
    if(automatic()) {
      status.textContent=paused?'自动行走已关闭':'● '+policies[active].name+' · 自动行走中';
      return;
    }
    $('#pause').textContent=paused?'继续':'暂停';
    if(skill) return;
    const training=active==='terrain' && ['0','-40'].includes(lane.value);
    status.textContent=paused?'已暂停':training?'● 通用地形 · 课程 10 / 10':'● 运行中 · MuJoCo / ONNX';
  }
  $('#auto').onclick=$('#pause').onclick=()=>{
    if(active==='ame' && sim.data.qpos[0]>=6.95) restart(false);
    paused=!paused;
    release();
    state();
  };
  function restart(run) {
    stage=run?'running':'ready';
    reset=true;
    paused=automatic() || (!!maneuvers[active] && !run);
    posture(false);
    release();
    state();
  }
  $('#reset').onclick=tilt.onchange=()=>restart(false);
  perform.onclick=()=>restart(true);
  const randomFall=$('#randomFall');
  const randomPose=new Option('', 'random');
  let direction=0;
  randomFall.onclick=()=>{
    direction=(direction+1+Math.floor(Math.random()*359))%360;
    randomPose.text='随机 · '+direction+'°';
    if(!randomPose.parentNode) tilt.add(randomPose);
    tilt.value='random';
    restart(true);
  };
  function loading(value) {
    policy.disabled=lane.disabled=level.disabled=value;
    for(const button of projects) button.disabled=value;
  }
  projects.forEach((button,index)=>button.onclick=()=>{
    if(button.getAttribute('aria-pressed')==='true') return;
    projectOptions(index===1);
    policy.onchange();
  });
  loading(false);
  level.onchange=()=>restart(false);
  lane.onchange=()=>{
    if(active==='terrain') {
      slider.value=lane.value==='-40'?.4:1;
      slider.oninput();
    }
    $('#reset').click();
  };
  policy.onchange=()=>{
    loading(true);
    release();
    status.textContent='正在切换模型…';
  };
  state();
  let previous=performance.now(), debt=0;
  async function frame(now) {
    debt=Math.min(.1,debt+(now-previous)/1000);
    previous=now;
    // Change the session between inference steps, never during a pending run.
    if(policy.disabled) {
      const key=policy.value, item=policies[key];
      try {
        await sim.select(key);
        const keepSpeeds=item.proof && policies[active].proof;
        active=key;
        sideView(key==='backflip');
        const single=!!maneuvers[key];
        perform.hidden=!single;
        lane.closest('label').hidden=single || !!item.flat || key==='ame';
        balance.hidden=key!=='biped';
        $('#jumpControls').hidden=key!=='jump';
        randomFall.hidden=tilt.closest('label').hidden=key!=='recovery';
        if(!single && !item.flat && !item.proof) lane.selectedIndex=item.lane;
        panel.hidden=!item.camera && key!=='ame';
        configurePanel(key==='ame');
        const auto=automatic();
        $('#auto').hidden=!auto;
        $('#keys').hidden=auto || single;
        $('#speeds').hidden=auto || single || key==='jump';
        $('#pause').hidden=auto;
        for(const button of buttons) button.disabled=auto || single;
        if(!keepSpeeds) speedDefaults(key,item);
        pose.hidden=key!=='posture';
        $('#hint').textContent=single?'按 H 执行一次 · R 重置 · 拖动旋转视角':{
          jump:'按 J 跳跃 · 距离为 0 时原地跳',
          biped:'按 B 切换支撑 · W/S 前后 · Q/E 转向',
          terrain:'按住 W 前进 · 拖动旋转视角 · 滚轮缩放',
          blind:'按住 W 盲爬高台 · 建议速度 0.5 m/s',
          ame:'L7 起伏梅花桩 · 开启自动行走 · 高程图右侧为前方 · R 重置',
          rc:'开启自动行走踩桩 · 关闭暂停 · R 重置',
          vision:'按住 W 接近高台或沟壑 · 亮处近，暗处远',
          bridge:'按住 W 上桥 · 用 Q / E 微调方向',
          wall:'按住 W 连续越障 · 建议速度 0.4 m/s',
          posture:'按 C 切换姿态 · 低趴时限速 0.4 m/s'
        }[key];
        $('#reset').click();
      } catch(e) {
        console.error(e);
        if(!!item.proof!==!!policies[active].proof) {
          projectOptions(!!policies[active].proof);
          lane.value=sim.data.qpos[1];
        }
        policy.value=active;
        status.textContent='模型加载失败，请重新选择';
      } finally {
        loading(false);
        previous=performance.now();
      }
    }
    if(reset) {
      const random=tilt.value==='random';
      if(policies[active].proof && lane.value==='6') level.value='9';
      level.disabled=Number(lane.value)>=5 && !!policies[active].proof;
      const route=policies[active].proof?proofY(Number(lane.value),Number(level.value)):Number(lane.value);
      sim.reset((maneuvers[active] || policies[active].flat)?practiceY:route,
                random?90:Number(tilt.value),random?direction:0);
      if(active==='rc') showDepth(readDepth('stones'));
      if(active==='terrain') {
        const hints={'-40':'三道墙高 30 cm · 建议速度 0.4 m/s',
          '-8':'石板随机高度 −20 至 +20 cm · 刷新重新生成',
          28:'沟宽 60 cm · 沟深 50 cm',36:'沟宽 80 cm · 沟深 50 cm'};
        $('#hint').textContent=hints[lane.value] || '按住 W 前进 · 拖动旋转视角 · 滚轮缩放';
      }
      if(policies[active].proof) {
        $('#hint').textContent=active==='proofBlind'?'盲走模式 · 深度输入固定为 1 · R 重置':'W/S 前后 · A/D 横移 · Q/E 转向 · R 重置';
      }
      monitor.reset();
      reset=false;
      debt=0;
    }
    if(paused || document.hidden) debt=0;
    while(debt>=.02 && !paused) {
      const input=automatic() ? [policies[active].speed,0,0] : command();
      await sim.step(input,low,readDepth);
      monitor.sample();
      if(active==='ame' && sim.data.qpos[0]>=6.95 && !reset) {
        paused=true;
        state();
        status.textContent='到达终点 · R 重置';
      }
      debt-=.02;
      if(maneuvers[active] && sim.data.time>=maneuvers[active].duration-1e-8 && !reset) {
        stage='done';
        paused=true;
        state();
      }
    }
    motionState();
    if(policies[active].proof && !paused && !policy.disabled) {
      const mode=active==='proofBlind'?'盲走':sim.gate?'视觉开启':'视觉关闭';
      const text='Student 2000 · '+mode;
      if(status.textContent!==text) status.textContent=text;
    }
    if(policies[active].proof && proofY(Number(lane.value),Number(level.value))===mixedLane) {
      const [x,y,z]=sim.data.qpos;
      const section=mixedSections.find(([end])=>x<end);
      const hint=Math.abs(y-mixedLane)>2.1 || z<-.1?'已偏离赛道 · R 重置':section?section[1]+' ｜ 距终点 '+(mixedFinish-x).toFixed(1)+' m':'已到终点 · R 重置';
      if($('#hint').textContent!==hint) $('#hint').textContent=hint;
    }
    monitor.update(now,paused);
    if(active==='ame') showElevation();
    else if(sim.latestDepth) showDepth(sim.latestDepth);
    draw();
    schedule();
  }
  function schedule(){requestAnimationFrame(t=>frame(t).catch(error))}
  schedule();
}
start().catch(error);
