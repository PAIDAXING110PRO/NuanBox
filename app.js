const $=s=>document.querySelector(s),viewer=$('#viewer'),model=$('#model'),loading=$('#loading'),error=$('#error');
let requested=false,ready=false,failed=false,modelDownloadComplete=false,modelObjectURL=null;
const showError=text=>{error.textContent=text;error.hidden=false;loading.hidden=true;};
function mode(three){viewer.classList.toggle('three',three);$('#imageMode').classList.toggle('active',!three);$('#modelMode').classList.toggle('active',three);$('#imageMode').setAttribute('aria-pressed',String(!three));$('#modelMode').setAttribute('aria-pressed',String(three));$('#modeLabel').textContent=three?'三维空间探索 · NuanBox V3.0':'原始风格预览 · NuanBox V3.0';if(!three){loading.hidden=true;error.hidden=true;}}
$('#imageMode').onclick=()=>mode(false);

async function loadSplitModel(){
  const manifestURL=new URL(model.dataset.src,document.baseURI);
  const response=await fetch(manifestURL,{cache:'no-cache'});
  if(!response.ok)throw Error('模型清单未上传');
  const manifest=await response.json();
  if(manifest.version!==1||manifest.format!=='glb'||!Array.isArray(manifest.parts)||!manifest.parts.length||manifest.parts.reduce((sum,p)=>sum+p.bytes,0)!==manifest.bytes)throw Error('模型清单不完整');
  const buffers=new Array(manifest.parts.length);let next=0,loaded=0;
  const worker=async()=>{while(next<manifest.parts.length){const index=next++,part=manifest.parts[index];const r=await fetch(new URL(part.file,manifestURL));if(!r.ok)throw Error('模型分片未上传完整');const bytes=await r.arrayBuffer();if(bytes.byteLength!==part.bytes)throw Error('模型分片大小不符');buffers[index]=bytes;loaded+=bytes.byteLength;$('#progress').value=.8*loaded/manifest.bytes;$('#loadText').textContent='正在下载模型 '+Math.round(loaded/manifest.bytes*100)+'%';}};
  await Promise.all([worker(),worker()]);
  const header=new DataView(buffers[0]);if(header.getUint32(0,true)!==0x46546c67||header.getUint32(4,true)!==2||header.getUint32(8,true)!==manifest.bytes)throw Error('模型文件格式不正确');
  modelObjectURL=URL.createObjectURL(new Blob(buffers,{type:'model/gltf-binary'}));
  modelDownloadComplete=true;$('#progress').value=.8;$('#loadText').textContent='正在准备模型与材质…';
  return modelObjectURL;
}
window.addEventListener('pagehide',event=>{if(!event.persisted&&modelObjectURL)URL.revokeObjectURL(modelObjectURL);});

$('#modelMode').onclick=async()=>{mode(true);if(failed){showError('3D 模型加载失败。请切回原貌预览，或重新打开页面重试。');return;}if(requested){loading.hidden=ready;return;}requested=true;loading.hidden=false;try{const {ModelViewerElement}=await import('./vendor/model-viewer.min.js');ModelViewerElement.dracoDecoderLocation=new URL('./vendor/draco/',import.meta.url).href;await customElements.whenDefined('model-viewer');model.src=await loadSplitModel();model.dismissPoster();}catch(e){failed=true;showError('模型未能载入。请确认 assets 文件夹中的清单和所有分片均已上传，并通过网站地址访问。');}};
model.addEventListener('progress',e=>{if(!modelDownloadComplete)return;const n=e.detail.totalProgress;$('#progress').value=.8+.2*n;$('#loadText').textContent=n<1?`正在载入空间 ${Math.round(n*100)}%`:'正在准备材质，请稍候…';});
model.addEventListener('load',()=>{ready=true;loading.hidden=true;error.hidden=true;});
model.addEventListener('error',()=>{failed=true;showError('当前设备无法加载此三维模型。可切回原貌预览；请关闭其他占用内存的页面后重试。');});
const surface=$('#controlSurface'),image=$('#preview');
let scale=1,offsetX=0,offsetY=0;
function paintImage(){const maxX=viewer.clientWidth*(scale-1)/2,maxY=viewer.clientHeight*(scale-1)/2;offsetX=Math.max(-maxX,Math.min(maxX,offsetX));offsetY=Math.max(-maxY,Math.min(maxY,offsetY));image.style.transform=`translate(${offsetX}px,${offsetY}px) scale(${scale})`;}
function panModel(dx,dy,state){const o=state.orbit,t=state.target,unit=2*o.radius*Math.tan(model.getFieldOfView()*Math.PI/360)/surface.clientHeight;const x=-dx*unit,y=dy*unit;const sx=Math.cos(o.theta),sz=-Math.sin(o.theta),ux=-Math.cos(o.phi)*Math.sin(o.theta),uy=Math.sin(o.phi),uz=-Math.cos(o.phi)*Math.cos(o.theta);t.x+=x*sx+y*ux;t.y+=y*uy;t.z+=x*sz+y*uz;model.cameraTarget=`${t.x}m ${t.y}m ${t.z}m`;}
function rotateModel(dx,dy,state){const o=state.orbit;o.theta-=dx*.0025;o.phi=Math.max(.02,Math.min(Math.PI-.02,o.phi-dy*.0025));model.cameraOrbit=`${o.theta}rad ${o.phi}rad ${o.radius}m`;}
function bindSurface(element,isModel){
  const points=new Map();let last=null,state=null,frame=0,hadMulti=false;
  const sample=()=>{const values=[...points.values()];if(!values.length)return null;const count=Math.min(values.length,2);return {x:values.slice(0,count).reduce((s,p)=>s+p.x,0)/count,y:values.slice(0,count).reduce((s,p)=>s+p.y,0)/count,count,pan:count===2||values[0].pan};};
  const currentState=()=>({orbit:{...model.getCameraOrbit()},target:{...model.getCameraTarget()}});
  element.addEventListener('pointerdown',e=>{if(isModel&&!ready)return;e.preventDefault();element.setPointerCapture(e.pointerId);points.set(e.pointerId,{x:e.clientX,y:e.clientY,pan:e.button===2||e.ctrlKey||e.shiftKey});if(points.size>1)hadMulti=true;last=sample();if(isModel)state=currentState();},{passive:false});
  element.addEventListener('pointermove',e=>{if(!points.has(e.pointerId))return;e.preventDefault();const old=points.get(e.pointerId);points.set(e.pointerId,{...old,x:e.clientX,y:e.clientY});if(frame)return;frame=requestAnimationFrame(()=>{frame=0;const next=sample();if(!next||!last)return;const dx=next.x-last.x,dy=next.y-last.y;if(next.count===last.count&&(!hadMulti||next.count===2)){if(isModel){if(next.pan)panModel(dx,dy,state);else rotateModel(dx,dy,state);}else{offsetX+=dx;offsetY+=dy;paintImage();}}last=next;});},{passive:false});
  const end=e=>{if(!points.has(e.pointerId))return;points.delete(e.pointerId);if(!points.size)hadMulti=false;last=sample();if(isModel&&points.size)state=currentState();};
  for(const type of ['pointerup','pointercancel','lostpointercapture'])element.addEventListener(type,end);
  for(const type of ['gesturestart','gesturechange','gestureend'])element.addEventListener(type,e=>e.preventDefault(),{passive:false});
  element.addEventListener('contextmenu',e=>e.preventDefault());
  let lastWheel=0;element.addEventListener('wheel',e=>{e.preventDefault();const now=performance.now();if(now-lastWheel<100)return;lastWheel=now;zoom(e.deltaY>0?1.01:1/1.01);},{passive:false});
}
function zoom(factor){if(viewer.classList.contains('three')){if(!ready)return;const o=model.getCameraOrbit(),radius=Math.max(.2,Math.min(500,o.radius*factor));model.cameraOrbit=`${o.theta}rad ${o.phi}rad ${radius}m`;model.jumpCameraToGoal();}else{scale=Math.max(1,Math.min(6,scale/factor));paintImage();}}
bindSurface(surface,true);bindSurface(image,false);image.draggable=false;
$('#zoomIn').onclick=()=>zoom(1/1.03);$('#zoomOut').onclick=()=>zoom(1.03);
surface.addEventListener('keydown',e=>{if(!ready)return;if(e.key==='+'||e.key==='='){e.preventDefault();zoom(1/1.03);}else if(e.key==='-'){e.preventDefault();zoom(1.03);}else if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const state={orbit:{...model.getCameraOrbit()},target:{...model.getCameraTarget()}};const dx=e.key==='ArrowLeft'?-10:e.key==='ArrowRight'?10:0,dy=e.key==='ArrowUp'?-10:e.key==='ArrowDown'?10:0;if(e.shiftKey)panModel(dx,dy,state);else rotateModel(dx,dy,state);}});
$('#preview').onerror=()=>showError('预览图片未找到，请确认 assets 文件夹一并上传。');
$('#reset').onclick=()=>{scale=1;offsetX=offsetY=0;paintImage();if(ready){model.cameraTarget='auto auto auto';model.cameraOrbit='35deg 65deg 75m';model.fieldOfView='auto';model.jumpCameraToGoal();}};
$('#fullscreen').onclick=async()=>{try{if(document.fullscreenElement){await document.exitFullscreen();return;}if(viewer.requestFullscreen){await viewer.requestFullscreen();return;}}catch(e){}viewer.classList.toggle('expanded');$('#fullscreen').textContent=viewer.classList.contains('expanded')?'收起':'展开';};
document.addEventListener('fullscreenchange',()=>$('#fullscreen').textContent=document.fullscreenElement?'收起':'展开');window.addEventListener('keydown',e=>{if(e.key==='Escape'){viewer.classList.remove('expanded');$('#fullscreen').textContent='展开';}});
if(location.protocol==='file:')showError('请部署这些文件后通过 http 或 https 网站地址访问；直接双击 HTML 无法加载三维模型。');
fetch('assets/model-info.json').then(r=>r.ok?r.json():null).then(info=>{if(info)$('#sizeNote').textContent=`三维文件 ${info.megabytes} MB · 缩放请使用画面右侧的 ＋ / − 按钮。`;}).catch(()=>{});
$('#interior').onclick=()=>{if(!ready){model.addEventListener('load',()=>$('#interior').click(),{once:true});$('#modelMode').click();return;}mode(true);model.cameraTarget='68.566m -1.089m -47.072m';model.cameraOrbit='169.732deg 80.77deg 19.792m';model.fieldOfView='35deg';};

$('#lampView').onclick=()=>{if(!ready){model.addEventListener('load',()=>$('#lampView').click(),{once:true});$('#modelMode').click();return;}mode(true);model.cameraTarget='65.5m 2.505m -46.66m';model.cameraOrbit='180deg 90deg .6m';model.fieldOfView='35deg';model.jumpCameraToGoal();};
