import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {clothModel} from './preview-cloth';
import {hasModel, type Asset} from './catalog';

type Model={object:T.Object3D; caption:string; dispose():void; deform?(seconds:number,wind:number):void};
export type AssetViewer=ReturnType<typeof createAssetViewer>;
const home=[-.13,1.44,1,0] as const; // yaw, polar angle, distance / fitted distance, wind
const clamp=T.MathUtils.clamp;

/** Owns one context across item changes. Still objects render on demand only. */
export function createAssetViewer(panel:HTMLElement){
  const el=<E extends HTMLElement=HTMLElement>(s:string)=>panel.querySelector<E>(s)!;
  const host=el('#asset-stage'),note=el('#asset-model-note'),status=el('#asset-model-status');
  const input=el<HTMLInputElement>('#asset-wind'),toolbar=el<HTMLFieldSetElement>('#asset-model-tools');
  const events=new AbortController(),listener={signal:events.signal};
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setClearColor(0,0);renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
  const canvas=renderer.domElement;
  canvas.tabIndex=0;canvas.setAttribute('role','img');
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(33,1,.005,150);
  scene.add(new T.HemisphereLight('#fcf6ef','#a7acbb',1.8));
  for(const [x,y,z,colour,intensity] of [[-3,4,4,'#fff5ed',1.8],[3,2,-3,'#c7deff',1.25]] as const){
    const light=new T.DirectionalLight(colour,intensity);light.position.set(x,y,z);scene.add(light);
  }
  const pivot=new T.Group();scene.add(pivot);
  const control=new OrbitControls(camera,canvas);control.enablePan=false;control.enableDamping=false;
  control.minPolarAngle=.08;control.maxPolarAngle=Math.PI-.08;control.rotateSpeed=.82;
  const bounds=new T.Vector3(),spherical=new T.Spherical(),eye=new T.Vector3();
  let model:Model|undefined,firstFrame:Asset|undefined,epoch=0,dead=false,lost=false,fit=1,raf=0,wind=0,time=0,last=0;
  let width=0,height=0;
  function stopDrawing(){
    if(raf)cancelAnimationFrame(raf);
    raf=0;
  }
  function render(stamp:number){
    if(dead||lost||document.hidden||!model||!width||!height)return;
    if(model.deform&&wind&&control.enabled){
      time+=last?clamp((stamp-last)/1000,0,.06):0;model.deform(time,wind);
    }
    last=stamp;renderer.render(scene,camera);
    if(firstFrame){
      canvas.dataset.asset=firstFrame.id;
      canvas.setAttribute('aria-label',`3D preview of ${firstFrame.name}. Use arrow keys to rotate, plus and minus to zoom.`);
      note.textContent=model.caption;toolbar.disabled=false;control.enabled=true;status.hidden=true;
      firstFrame=undefined;
    }
    if(model.deform&&wind&&control.enabled)draw();
  }
  function draw(){
    if(dead||lost||document.hidden||!model||raf)return;
    raf=requestAnimationFrame(stamp=>{raf=0;render(stamp);});
  }
  function drawNow(){
    stopDrawing();render(performance.now());
  }
  function setPose(yaw:number,polar:number,zoom:number){
    eye.setFromSpherical(spherical.set(fit*clamp(zoom,.24,3.8),clamp(polar,.08,Math.PI-.08),yaw));
    camera.position.copy(control.target).add(eye);camera.lookAt(control.target);control.update();draw();
  }
  function applyWind(n:number){
    wind=model?.deform?clamp(n,0,1):0;input.value=String(Math.round(wind*100));
    el('output').textContent=`${input.value}%`;
    last=0;model?.deform?.(time,wind);draw();
  }
  function updateViewport(){
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h||(w===width&&h===height))return false;
    width=w;height=h;
    camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);
    return true;
  }
  function fitToViewport(){
    fit=bounds.z*.5+1.12*Math.max(bounds.y,bounds.x/camera.aspect)/(2*Math.tan(T.MathUtils.degToRad(camera.fov/2)));
    control.minDistance=.24*fit;control.maxDistance=3.8*fit;
  }
  function size(){
    if(!updateViewport()||!model)return;
    const zoom=control.getDistance()/fit;
    fitToViewport();setPose(control.getAzimuthalAngle(),control.getPolarAngle(),zoom);
    // ResizeObserver runs after rAF and before paint. setSize clears the WebGL
    // buffer; waiting for another rAF here would present a transparent frame.
    drawNow();
  }
  function move(action:string){
    if(!model||!control.enabled)return;
    const a=control.getAzimuthalAngle(),p=control.getPolarAngle(),z=control.getDistance()/fit;
    if(action==='front'||action==='back')setPose(action==='front'?0:Math.PI,Math.PI/2,z);
    else if(action==='in'||action==='out')setPose(a,p,z*(action==='in'?.8:1.25));
    else if(action==='reset'){applyWind(0);setPose(home[0],home[1],1);}
    else if(action==='left'||action==='right')setPose(a+(action==='left'?-.26:.26),p,z);
    else if(action==='up'||action==='down')setPose(a,p+(action==='up'?-.2:.2),z);
  }
  control.addEventListener('change',draw);
  toolbar.addEventListener('click',e=>{const action=(e.target as Element).closest<HTMLElement>('[data-move]')?.dataset.move;if(action)move(action);},listener);
  canvas.addEventListener('keydown',e=>{
    const action:Record<string,string>={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down','+':'in','=':'in','-':'out',Home:'reset'};
    if(action[e.key]){e.preventDefault();move(action[e.key]);}
  },listener);
  input.addEventListener('input',()=>applyWind(Number(input.value)/100),listener);
  const observer=new ResizeObserver(size);observer.observe(host);
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;status.hidden=false;status.textContent='3D paused. You can still inspect the source images.';},listener);
  canvas.addEventListener('webglcontextrestored',()=>{lost=false;status.hidden=!!model&&control.enabled;drawNow();},listener);
  document.addEventListener('visibilitychange',()=>{last=0;draw();},listener);
  host.prepend(canvas);
  function clear(){
    stopDrawing();last=0;time=0;wind=0;firstFrame=undefined;
    if(model){pivot.remove(model.object);model.dispose();model=undefined;}
    delete canvas.dataset.asset;
    canvas.removeAttribute('aria-label');
  }
  return {
    async show(asset:Asset,pose:string|null){
      // Freeze the previous presentation, but retain it for resize/context
      // redraws until the replacement's texture and geometry are both ready.
      const request=++epoch;stopDrawing();firstFrame=undefined;control.enabled=false;toolbar.disabled=true;
      status.hidden=false;status.textContent='Loading simulated asset…';note.textContent='';
      el('#asset-preview-retry').hidden=true;
      const cloth=asset.kind==='flag'||asset.kind==='banner';
      el('#asset-wind-label').hidden=!cloth;
      try{
        if(!hasModel(asset))throw Error('This item has no prepared model.');
        let next:Model;
        if(asset.wearable==='beanie'||asset.wearable==='scarf')next=await (await import('./preview-accessory')).accessoryModel(asset);
        else if(asset.kind==='shirt')next=await (await import('./preview-shirt')).shirtModel(asset);
        else if(cloth)next=await clothModel(asset);
        else throw Error('This item has no prepared model.');
        if(dead||request!==epoch){next.dispose();return;}
        clear();model=next;pivot.position.set(0,0,0);pivot.add(next.object);pivot.updateMatrixWorld(true);
        const box=new T.Box3().setFromObject(next.object);box.getSize(bounds);
        box.getCenter(pivot.position).negate();updateViewport();fitToViewport();
        const fields=pose?.split(',');const v=fields?.length===4&&fields.every(f=>f.trim()&&Number.isFinite(Number(f)))?fields.map(Number):home;
        setPose(v[0],v[1],v[2]);applyWind(v[3]);firstFrame=asset;drawNow();
      }catch{
        if(dead||request!==epoch)return;
        clear();renderer.clear();
        status.textContent='This model could not be loaded. Retry the preview or open Source & artwork.';
        el('#asset-preview-retry').hidden=false;
      }
    },
    snapshot(){
      if(!model||!control.enabled)return null;
      return [control.getAzimuthalAngle(),control.getPolarAngle(),control.getDistance()/fit,wind].map(n=>Number(n.toFixed(4))).join(',');
    },
    dispose(){
      dead=true;epoch++;clear();events.abort();observer.disconnect();control.dispose();
      renderer.dispose();renderer.forceContextLoss();canvas.remove();
    },
  };
}
