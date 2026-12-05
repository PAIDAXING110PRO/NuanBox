const $=s=>document.querySelector(s),viewer=$('#viewer'),model=$('#model'),loading=$('#loading'),error=$('#error');
let requested=false,ready=false,failed=false,modelDownloadComplete=false,modelObjectURL=null;
const showError=text=>{error.textContent=text;error.appendChild(retry);error.hidden=false;loading.hidden=true;};
function mode(three){viewer.classList.toggle('three',three);$('#imageMode').classList.toggle('active',!three);$('#modelMode').classList.toggle('active',three);$('#imageMode').setAttribute('aria-pressed',String(!three));$('#modelMode').setAttribute('aria-pressed',String(three));$('#modeLabel').textContent=three?'三维空间探索 · NuanBox V3.1':'原始风格预览 · NuanBox V3.0';if(!three){loading.hidden=true;error.hidden=true;}}
$('#imageMode').onclick=()=>mode(false);


let loadController=null,loadSequence=0,decodeTimer=0,loadPoll=0,viewerModule=null,selectedManifest=null,pendingView=null;
let quality=$('#quality'),retry=$('#retryLoad');
if(!quality){quality=document.createElement('select');quality.id='quality';quality.innerHTML='<option value="tablet">流畅（平板推荐）</option><option value="original">原画（更占内存）</option>';const row=document.createElement('div');row.className='viewerSettings';const label=document.createElement('label');label.textContent='模型质量 ';label.appendChild(quality);row.appendChild(label);viewer.before(row);}
if(!retry){retry=document.createElement('button');retry.id='retryLoad';retry.textContent='重试加载';retry.hidden=true;error.appendChild(retry);}
const releaseTimers=()=>{clearTimeout(decodeTimer);clearInterval(loadPoll);};
function loadError(message){releaseTimers();failed=true;requested=false;ready=false;loadController?.abort();showError(message);retry.hidden=false;}
async function fetchPart(url,expected,signal,onProgress){
  for(let attempt=0;attempt<3;attempt++){
    if(signal.aborted)throw new DOMException('Aborted','AbortError');
    const controller=new AbortController(),cancel=()=>controller.abort();signal.addEventListener('abort',cancel,{once:true});let timer;
    const tick=()=>{clearTimeout(timer);timer=setTimeout(()=>controller.abort(),30000);};tick();
    try{
      onProgress(0);const response=await fetch(url,{signal:controller.signal,cache:expected?'default':'no-cache'});
      if(!response.ok)throw Error(response.status===404?'有模型文件未上传完整':'服务器暂时未能返回模型文件');
      if(!expected)return await response.json();
      const buffer=new Uint8Array(expected);let count=0;
      if(response.body){const reader=response.body.getReader();while(true){const {done,value}=await reader.read();if(done)break;tick();if(count+value.length>expected)throw Error('模型分片内容不正确');buffer.set(value,count);count+=value.length;onProgress(count);}}
      else{const data=new Uint8Array(await response.arrayBuffer());if(data.length!==expected)throw Error('模型分片未下载完整');buffer.set(data);count=data.length;onProgress(count);}
      if(count!==expected)throw Error('模型分片未下载完整');return buffer;
    }catch(error){if(signal.aborted)throw error;if(attempt===2)throw Error(error.name==='AbortError'?'网络下载停滞，请检查网络后重试':error.message);await new Promise(r=>setTimeout(r,400*(attempt+1)));}
    finally{clearTimeout(timer);signal.removeEventListener('abort',cancel);}
  }
}
async function loadSplitModel(signal){
  const manifestURL=new URL(quality.value==='tablet'?'assets/model-tablet.json':model.dataset.src,document.baseURI),manifest=await fetchPart(manifestURL,0,signal,()=>{});
  if(manifest.version!==1||manifest.format!=='glb'||!Array.isArray(manifest.parts)||!manifest.parts.length||manifest.parts.reduce((sum,p)=>sum+p.bytes,0)!==manifest.bytes)throw Error('模型清单不完整');
  selectedManifest=manifest;const buffers=new Array(manifest.parts.length),counts=new Array(manifest.parts.length).fill(0);let next=0,lastPaint=0;
  const progress=()=>{const now=performance.now();if(now-lastPaint<100)return;lastPaint=now;const loaded=counts.reduce((a,b)=>a+b,0);$('#progress').value=.75*loaded/manifest.bytes;$('#loadText').textContent='下载模型 '+Math.round(loaded/manifest.bytes*100)+'% · '+(loaded/1048576).toFixed(1)+' / '+(manifest.bytes/1048576).toFixed(1)+' MB';};
  const worker=async()=>{while(next<manifest.parts.length){const index=next++,part=manifest.parts[index];buffers[index]=await fetchPart(new URL(part.file,manifestURL),part.bytes,signal,count=>{counts[index]=count;progress();});}};
  await Promise.all(Array.from({length:quality.value==='tablet'?1:2},worker));if(signal.aborted)throw new DOMException('Aborted','AbortError');
  const header=new DataView(buffers[0].buffer,buffers[0].byteOffset,buffers[0].byteLength);if(header.getUint32(0,true)!==0x46546c67||header.getUint32(4,true)!==2||header.getUint32(8,true)!==manifest.bytes)throw Error('模型内容不完整');
  modelObjectURL=URL.createObjectURL(new Blob(buffers,{type:'model/gltf-binary'}));buffers.fill(null);modelDownloadComplete=true;$('#progress').value=.75;$('#loadText').textContent='下载完成，正在解码模型与准备贴图…';return modelObjectURL;
}
function applyPreset(name){mode(true);if(name==='lamp'){model.cameraTarget='65.5m 2.505m -46.66m';model.cameraOrbit='180deg 90deg .6m';model.fieldOfView='35deg';}else{model.cameraTarget='68.566m -1.089m -47.072m';model.cameraOrbit='169.732deg 80.77deg 19.792m';model.fieldOfView='35deg';}model.jumpCameraToGoal();}
function completeLoad(){if(!model.loaded||!modelObjectURL||model.src!==modelObjectURL)return;releaseTimers();ready=true;failed=false;loading.hidden=true;error.hidden=true;retry.hidden=true;if(pendingView){const name=pendingView;pendingView=null;applyPreset(name);}$('#sizeNote').textContent=(quality.value==='tablet'?'流畅模式':'原画模式')+' · 单指旋转，双指平移，捏合缓慢缩放。';}
async function startLoad(force=false){
  mode(true);if(requested&&!force){loading.hidden=ready;return;}
  loadController?.abort();releaseTimers();const sequence=++loadSequence;loadController=new AbortController();const signal=loadController.signal;requested=true;ready=false;failed=false;modelDownloadComplete=false;retry.hidden=true;error.hidden=true;loading.hidden=false;$('#progress').value=0;$('#loadText').textContent='正在启动三维查看器…';
  model.removeAttribute('src');await new Promise(r=>setTimeout(r,0));if(modelObjectURL){URL.revokeObjectURL(modelObjectURL);modelObjectURL=null;}
  try{
    viewerModule??=import('./vendor/model-viewer.min.js');let startupTimer;let imported;try{imported=await Promise.race([viewerModule,new Promise((_,reject)=>{startupTimer=setTimeout(()=>reject(Error('查看器下载超时，请检查网络后重试。')),45000);})]);}finally{clearTimeout(startupTimer);}const {ModelViewerElement}=imported;if(sequence!==loadSequence)return;
    ModelViewerElement.dracoDecoderLocation=new URL('./vendor/draco/',import.meta.url).href;ModelViewerElement.modelCacheSize=0;ModelViewerElement.minimumRenderScale=.5;
    await customElements.whenDefined('model-viewer');const source=await loadSplitModel(signal);if(sequence!==loadSequence)return;model.loading='eager';model.reveal='auto';model.src=source;model.dismissPoster();
    decodeTimer=setTimeout(()=>{if(sequence===loadSequence&&!ready)loadError('模型已下载，但三维画面准备时间过长。请选择“流畅（平板推荐）”后点击重试。');},90000);
    loadPoll=setInterval(completeLoad,800);
  }catch(error){if(sequence!==loadSequence||signal.aborted)return;loadError(error.message||'模型未能载入，请重试。');}
}
$('#modelMode').onclick=()=>{if(ready){mode(true);return;}startLoad();};
retry.onclick=()=>startLoad(true);quality.onchange=()=>{if(requested||ready||failed)startLoad(true);};
model.addEventListener('progress',e=>{if(!modelDownloadComplete||!requested||ready)return;const n=e.detail.totalProgress;$('#progress').value=.75+.25*n;$('#loadText').textContent='下载完成，正在准备三维画面 '+Math.round(n*100)+'%';});
model.addEventListener('load',completeLoad);
model.addEventListener('error',e=>{if(!modelObjectURL||model.src!==modelObjectURL)return;loadError(e.detail?.type==='webglcontextlost'?'浏览器中断了三维渲染。请选择流畅模式，关闭其他占用内存的页面后重试。':'模型解析未完成。请选择流畅模式后重试。');});
window.addEventListener('pagehide',event=>{if(!event.persisted){loadController?.abort();if(modelObjectURL)URL.revokeObjectURL(modelObjectURL);}});
const surface=$('#controlSurface'),image=$('#preview');
let scale=1,offsetX=0,offsetY=0;
function paintImage(){const maxX=viewer.clientWidth*(scale-1)/2,maxY=viewer.clientHeight*(scale-1)/2;offsetX=Math.max(-maxX,Math.min(maxX,offsetX));offsetY=Math.max(-maxY,Math.min(maxY,offsetY));image.style.transform=`translate(${offsetX}px,${offsetY}px) scale(${scale})`;}
function panModel(dx,dy,state){const o=state.orbit,t=state.target,unit=2*o.radius*Math.tan(model.getFieldOfView()*Math.PI/360)/surface.clientHeight;const x=-dx*unit,y=dy*unit;const sx=Math.cos(o.theta),sz=-Math.sin(o.theta),ux=-Math.cos(o.phi)*Math.sin(o.theta),uy=Math.sin(o.phi),uz=-Math.cos(o.phi)*Math.cos(o.theta);t.x+=x*sx+y*ux;t.y+=y*uy;t.z+=x*sz+y*uz;model.cameraTarget=`${t.x}m ${t.y}m ${t.z}m`;}
function rotateModel(dx,dy,state){const o=state.orbit;o.theta-=dx*.0025;o.phi=Math.max(.02,Math.min(Math.PI-.02,o.phi-dy*.0025));model.cameraOrbit=`${o.theta}rad ${o.phi}rad ${o.radius}m`;}

function bindSurface(element,isModel){
  const points=new Map();let last=null,state=null,frame=0,hadMulti=false,pair=null;
  const sample=()=>{const values=[...points.values()];if(!values.length)return null;const count=Math.min(values.length,2),a=values[0],b=values[1];return {x:values.slice(0,count).reduce((s,p)=>s+p.x,0)/count,y:values.slice(0,count).reduce((s,p)=>s+p.y,0)/count,count,pan:count===2||a.pan,a,b,span:count===2?Math.hypot(a.x-b.x,a.y-b.y):0};};
  const currentState=()=>({orbit:{...model.getCameraOrbit()},target:{...model.getCameraTarget()}});
  element.addEventListener('pointerdown',e=>{if(isModel&&!ready)return;e.preventDefault();element.setPointerCapture(e.pointerId);points.set(e.pointerId,{x:e.clientX,y:e.clientY,pan:e.button===2||e.ctrlKey||e.shiftKey});if(points.size>1)hadMulti=true;last=sample();if(isModel)state=currentState();if(last.count===2)pair={start:last,started:performance.now(),intent:null,zoomSpan:0,zoomRadius:0,zoomScale:0,recent:last,recentTime:performance.now()};},{passive:false});
  element.addEventListener('pointermove',e=>{
    if(!points.has(e.pointerId))return;e.preventDefault();const old=points.get(e.pointerId);points.set(e.pointerId,{...old,x:e.clientX,y:e.clientY});if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;const next=sample();if(!next||!last)return;const dx=next.x-last.x,dy=next.y-last.y;
      if(next.count===last.count&&(!hadMulti||next.count===2)){
        if(next.count===2&&pair){
          const base=pair.start,ax=next.a.x-base.a.x,ay=next.a.y-base.a.y,bx=next.b.x-base.b.x,by=next.b.y-base.b.y;
          const ma=Math.hypot(ax,ay),mb=Math.hypot(bx,by),dot=ax*bx+ay*by,radial=Math.abs(next.span-base.span),travel=Math.hypot(next.x-base.x,next.y-base.y),threshold=Math.max(20,base.span*.1);

          if(pair.intent){
            const ref=pair.recent,rx=next.a.x-ref.a.x,ry=next.a.y-ref.a.y,sx=next.b.x-ref.b.x,sy=next.b.y-ref.b.y;
            const ra=Math.hypot(rx,ry),rb=Math.hypot(sx,sy),alignment=rx*sx+ry*sy,change=Math.abs(next.span-ref.span),translation=Math.hypot(next.x-ref.x,next.y-ref.y),elapsed=performance.now()-pair.recentTime;
            if(pair.intent==='pan'&&ra>=3&&rb>=3&&alignment<-.4*ra*rb&&change>Math.max(12,ref.span*.06)&&change>translation*1.5){pair.intent='zoom';pair.zoomSpan=next.span;pair.zoomRadius=isModel?state.orbit.radius:0;pair.zoomScale=scale;}
            else if(pair.intent==='zoom'&&elapsed>=100&&ra>=3&&rb>=3&&alignment>.5*ra*rb&&translation>10&&change<Math.max(8,ref.span*.025)){pair.intent='pan';pair.start=next;pair.started=performance.now();}
            if(elapsed>=160){pair.recent=next;pair.recentTime=performance.now();}
          }
          if(!pair.intent){
            const opposed=ma>=4&&mb>=4&&dot<-.25*ma*mb;
            const anchored=performance.now()-pair.started>250&&Math.min(ma,mb)<3&&radial>Math.max(35,base.span*.22);
            if(radial>threshold&&(opposed||anchored)&&radial>travel*1.4){pair.intent='zoom';pair.zoomSpan=next.span;pair.zoomRadius=isModel?state.orbit.radius:0;pair.zoomScale=scale;}
            else if(ma>=4&&mb>=4&&dot>.35*ma*mb&&travel>10)pair.intent='pan';
          }
          if(pair.intent==='zoom'&&next.span>0){
            if(isModel){const target=pair.zoomRadius*Math.pow(next.span/pair.zoomSpan,-.45),current=state.orbit.radius;state.orbit.radius=Math.max(.2,Math.min(500,current*Math.exp(Math.max(-.02,Math.min(.02,Math.log(target/current))))));const o=state.orbit;model.cameraOrbit=o.theta+'rad '+o.phi+'rad '+o.radius+'m';}
            else{const oldScale=scale,target=pair.zoomScale*Math.pow(next.span/pair.zoomSpan,.45);scale=Math.max(1,Math.min(6,scale*Math.exp(Math.max(-.02,Math.min(.02,Math.log(target/scale))))));const r=element.getBoundingClientRect(),cx=next.x-r.left-r.width/2,cy=next.y-r.top-r.height/2;offsetX=cx-(cx-offsetX)*scale/oldScale;offsetY=cy-(cy-offsetY)*scale/oldScale;}
          }
        }
        if(isModel){if(next.pan)panModel(dx,dy,state);else rotateModel(dx,dy,state);}else{offsetX+=dx;offsetY+=dy;paintImage();}
      }
      last=next;
    });
  },{passive:false});
  const end=e=>{if(!points.has(e.pointerId))return;points.delete(e.pointerId);if(!points.size)hadMulti=false;last=sample();if(points.size<2)pair=null;if(isModel&&points.size)state=currentState();};
  for(const type of ['pointerup','pointercancel','lostpointercapture'])element.addEventListener(type,end);
  for(const type of ['gesturestart','gesturechange','gestureend'])element.addEventListener(type,e=>e.preventDefault(),{passive:false});
  element.addEventListener('contextmenu',e=>e.preventDefault());let lastWheel=0;
  element.addEventListener('wheel',e=>{e.preventDefault();const now=performance.now();if(now-lastWheel<100)return;lastWheel=now;zoom(e.deltaY>0?1.01:1/1.01);},{passive:false});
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
fetch('assets/model-info.json').then(r=>r.ok?r.json():null).then(info=>{if(info)$('#sizeNote').textContent='单指旋转 · 双指平移 · 捏合缓慢缩放。';}).catch(()=>{});
$('#interior').onclick=()=>{if(!ready){pendingView='interior';startLoad();return;}applyPreset('interior');};

$('#lampView').onclick=()=>{if(!ready){pendingView='lamp';startLoad();return;}applyPreset('lamp');};
