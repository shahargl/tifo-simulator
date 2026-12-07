// Render the actual multi-material skinned GLBs in Three.js; no stadium app
// or public/ files are involved. Also exercise skinning, not just joint names.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=(()=>{try{return require('playwright-core')}catch{return require('./.source/tools/node_modules/playwright-core')}})();
const three=dirname(dirname(fileURLToPath(import.meta.resolve('three'))));
const assets=fileURLToPath(new URL('../assets/',import.meta.url));
const slugs=process.argv.slice(2);
if(!slugs.length) slugs.push('supporter','supporter-02','supporter-03','supporter-04','supporter-05','supporter-06');
if(!slugs.every(s=>/^supporter(?:-0[2-6])?$/.test(s)))throw new Error('Bad asset slug');
const W=slugs.length*172,H=690;
const pageSource=`<!doctype html><meta charset="utf-8"><style>*{margin:0}canvas{display:block}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
const names=${JSON.stringify(slugs)};
try {
 const r=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,alpha:false});
 r.setSize(${W},${H});r.setClearColor(0xe4e2dc);r.outputColorSpace=T.SRGBColorSpace;
 r.toneMapping=T.NoToneMapping;document.body.appendChild(r.domElement);
 const loader=new GLTFLoader();
 const scenes=await Promise.all(names.map(async name=>{
   const root=(await loader.loadAsync('/assets/'+name+'.glb')).scene;
   root.updateMatrixWorld(true);
   const arm=root.getObjectByName('LeftUpperArm');
   const skin=[];root.traverse(m=>{if(m.isSkinnedMesh)skin.push(m)});
   let best=null, weight=0;
   for(const m of skin){
     const joint=m.skeleton.bones.findIndex(b=>b.name==='LeftHand');
     const js=m.geometry.attributes.skinIndex,ws=m.geometry.attributes.skinWeight,p=m.geometry.attributes.position;
     for(let i=0;i<p.count;i++){
       for(let j=0;j<4;j++) if(js.getComponent(i,j)===joint && ws.getComponent(i,j)>weight){
          best={m,i};weight=ws.getComponent(i,j);
       }
     }
   }
   if(!best||weight<.9)throw Error('Missing weighted hand: '+name);
   const pos=new T.Vector3().fromBufferAttribute(best.m.geometry.attributes.position,best.i);
   const rest=best.m.applyBoneTransform(best.i,pos.clone());
   if(rest.distanceTo(pos)>.00001)throw Error('Invalid inverse binds: '+name);
   arm.rotation.z=1.2;root.updateMatrixWorld(true);
   const moved=best.m.applyBoneTransform(best.i,pos.clone());
   if(moved.distanceTo(rest)<.24)throw Error('Hand does not follow shoulder: '+name);
   arm.rotation.z=0;root.updateMatrixWorld(true);
   const sc=new T.Scene();sc.add(root);
   sc.add(new T.HemisphereLight(0xfff9ec,0xb5c6ce,1.8));
   const key=new T.DirectionalLight(0xfff0df,2.1); key.position.set(1.7,3,2.5);sc.add(key);
   const back=new T.DirectionalLight(0xfffaf0,1.4);back.position.set(-1.5,3,-2);sc.add(back);
   return sc;
 }));
 r.setScissorTest(true);
 for(let row=0;row<2;row++)for(let i=0;i<names.length;i++){
   const vw=172,vh=${H}/2; r.setViewport(i*vw,row*vh,vw,vh);r.setScissor(i*vw,row*vh,vw,vh);
   const aspect=vw/vh,zoom=.99;
   const cam=new T.OrthographicCamera(-zoom*aspect,zoom*aspect,zoom,-zoom,.1,15);
   cam.position.set(row?.9:-.85,1.27,row?4.4:-4.4); cam.lookAt(0,.92,0);
   r.render(scenes[i],cam);
 }
 window.done=true;
} catch(e) {window.failed=String(e.stack||e)}
</script>`;
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost'),p=url.pathname;
    if(p==='/') {res.setHeader('content-type','text/html');res.end(pageSource);return}
    if(!/^\/(?:three\/(?:build|examples\/jsm)\/[\w./-]+\.js|assets\/supporter(?:-0[2-6])?\.glb)$/.test(p)) {res.writeHead(404);res.end();return}
    const file=p.startsWith('/three/')?join(three,p.slice(7)):join(assets,p.slice(8));
    res.setHeader('content-type',p.endsWith('.js')?'application/javascript':'model/gltf-binary');
    res.end(await readFile(file));
  }catch{res.writeHead(404);res.end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:W,height:H},deviceScaleFactor:1});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>window.done||window.failed,{},{timeout:45000});
  const failure=await page.evaluate(()=>window.failed);
  if(failure) throw new Error(failure);
  const output=slugs.length===6?join(assets,'supporters-preview.jpg'):fileURLToPath(new URL('./.source/preview.jpg',import.meta.url));
  await page.screenshot({path:output,quality:90});
  console.log('Three.js rest-pose and raised-arm deformation passed:',slugs.join(', '),output);
}finally{await browser?.close();server.close()}
