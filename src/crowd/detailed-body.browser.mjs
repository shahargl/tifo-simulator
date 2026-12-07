// Standalone real WebGL2 regression. No stadium server, synthetic geometry or
// screenshot baseline needed. Run: node src/crowd/detailed-body.browser.mjs
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const root=fileURLToPath(new URL('../..',import.meta.url));
const cacheDir=await mkdtemp(join(tmpdir(),'native-crowd-vite-'));
const server=await createServer({root,configFile:false,cacheDir,logLevel:'error',server:{host:'127.0.0.1',port:0},
  optimizeDeps:{include:['three','three/addons/loaders/GLTFLoader.js','three/addons/utils/BufferGeometryUtils.js']},
  plugins:[{name:'native-crowd-fixture',configureServer(s){
    s.middlewares.use('/pose-fixture',(_,res)=>{
      res.setHeader('Content-Type','text/html');res.end('<link rel="icon" href="data:,"><body style="margin:0"><script type="module" src="/native-crowd-fixture.js"></script>');
    });
  },resolveId(id){if(id==='/native-crowd-fixture.js')return id;},
  load(id){if(id==='/native-crowd-fixture.js')return `
    import * as T from 'three';
    import {buildCrowd,DETAILED_BUDGET} from '/src/crowd/layer.ts';
    window.fixture={T,buildCrowd,DETAILED_BUDGET};`;}}]});
let browser;
try {
  await server.listen();
  browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless:true,args:['--enable-gpu','--ignore-gpu-blocklist','--use-angle=metal']});
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(msg.type()==='error'|| /unavailable; keeping/.test(msg.text())){
    errors.push(msg.text());console.error(msg.text());
  }});
  const fetched=new Set();
  page.on('request',req=>{
    const path=new URL(req.url()).pathname;
    if(path.endsWith('.rigpack')||path.endsWith('.glb'))fetched.add(path);
  });
  await page.goto(server.resolvedUrls.local[0]+'pose-fixture');
  await page.waitForFunction(()=>window.fixture);
  const result=await page.evaluate(async(accessoryPreview)=>{
    const {T,buildCrowd,DETAILED_BUDGET}=window.fixture;
    const check=(v,m)=>{if(!v)throw Error(m);};
    const variants=[
      ['rest','still','none'],['flag','wave','flag'],['card','hold','card'],['scarf','hold','scarf'],
      ['armsUp','hold','none'],['clap','clap','none'],['fist','pump','none'],['phone','sway','none'],
    ];
    const count=232,position=new Float32Array(count*3),facing=new Float32Array(count*2);
    const roster=Array.from({length:count},(_,i)=>{
      position[i*3]=(i%12-5.5)*.8;
      position[i*3+2]=(i<116?-1:1)*(2.2+Math.floor((i%116)/12)*.8);
      facing[i*2+1]=1;
      const [pose,motion,prop]=variants[i%8];
      return {seat:i,present:true,pose,motion,prop,height:1.75,build:1,energy:.8,
        propColor:'#ffb120',stance:i%3===0?'sit':'stand',skin:.25,hair:i%3===0?'long':'short',
        hairColor:'brown',beard:false,hat:i%11===0?'red':null,pants:'jeans',outfit:i%4===0?'red-hoodie':'hapoel-home'};
    });
    const crowd=buildCrowd({count,position,facing});
    const scene=new T.Scene(),camera=new T.PerspectiveCamera(88,1,.05,1100);
    const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(520,520);
    document.body.append(renderer.domElement);
    scene.background=new T.Color('#dde8ef');
    scene.add(crowd.group,new T.HemisphereLight(0xfff7ee,0x596a76,2));
    const sun=new T.DirectionalLight(0xfff3dd,2.1);sun.position.set(1,3,2);scene.add(sun);
    const batches=crowd.group.children.filter(o=>o.name.startsWith('crowd-detailed-'));
    const getSlots=o=>Array.from(o.geometry.getAttribute('aFan').array.slice(0,o.count),Math.floor);
    const slots=()=>batches.flatMap(getSlots);
    const draw=(s=1)=>{crowd.update(s,camera);renderer.render(scene,camera);};
    const near=crowd.group.getObjectByName('crowd-near'),far=crowd.group.getObjectByName('crowd-far');
    crowd.setFans(roster);
    camera.position.set(0,200,0);draw();
    check(far.count===count && !slots().length,'wide view still uses original far bodies');
    camera.position.set(0,1.3,0);camera.lookAt(0,1,-1);draw();
    crowd.setFans([]);camera.position.y=200;draw();
    for(let i=0;i<400 && !batches[0].geometry.getAttribute('aRig');i++){await new Promise(r=>setTimeout(r,25));draw();}
    check(!near.count && !far.count && !slots().length,'async completion resurrected a stale cast');
    crowd.setFans(roster);camera.position.y=1.3;draw();
    for(let i=0;i<400 && !slots().length;i++){await new Promise(r=>setTimeout(r,25));draw();}
    const first=slots();
    check(first.length===DETAILED_BUDGET,`expected ${DETAILED_BUDGET} detailed seats; got ${first.length}`);
    check(first.every(i=>i<116),'front-facing view only');
    check(near.count+far.count+first.length===count,'exactly one body per fan');
    check(new Set(first.map(i=>roster[i].pose)).size===8,'no pose filtered out');
    check(first.some(i=>roster[i].stance==='sit'),'seated fans promoted');
    check(batches.every(b=>b.count>0),'all six shared sources drawn');
    const sourceTriangles=[];
    for(const b of batches){
      const g=b.geometry,w=g.getAttribute('aWeight'),bones=g.getAttribute('aRig'),p=g.getAttribute('position');
      const live=new Set(),part=g.getAttribute('aPart'),parts=new Set(part.array);let blended=0;
      const closest=[Infinity,Infinity];
      for(let i=0;i<p.count;i++){
        let sum=0;
        for(let j=0;j<4;j++){const v=w.getComponent(i,j);sum+=v;if(v>0)live.add(bones.getComponent(i,j));}
        if(part.getX(i)===0) for(const [which,side] of [[0,1],[1,-1]]) {
          if(![0,1,2,3].some(j=>bones.getComponent(i,j)===(side===1?3:5) && w.getComponent(i,j)>.7))continue;
          closest[which]=Math.min(closest[which],Math.hypot(p.getX(i)-side*.255,p.getY(i)-.84,p.getZ(i)-.025));
        }
        check(Math.abs(sum-1)<.00001,'non-normalized weights');
        if(w.getY(i)>.04)blended++;
      }
      check(blended>200 && live.size===10,'authored smooth weights, both arms and both seated legs');
      check(closest.every(m=>m<.027),`actual left/right palm misses its prop grip: ${closest}`);
      check([0,1,3,4,5,6,12,13].every(k=>parts.has(k)),'original face, eye, hair and outfit components');
      sourceTriangles.push(g.index.count/3);
    }
    for(const prop of ['flags','cards','scarves']){
      const o=crowd.group.getObjectByName('crowd-'+prop),a=o.geometry.getAttribute('aFan');
      for(let i=0;i<o.count;i++){const slot=a.getX(i);check((slot%1!==0)===first.includes(Math.floor(slot)),'hand/prop LOD mismatch');}
    }
    camera.lookAt(0,1.3,1);draw();
    check(slots().every(i=>i>=116) && slots().length===DETAILED_BUDGET,'rotate without translating refreshes selection');
    // Close-up: one moving fan at a known depth; render colour AND the actual
    // AO normal stand-in at identical poses. Compare readback, not just draw counts.
    const id=1;position.set([0,0,0],3*id);camera.fov=39;camera.updateProjectionMatrix();
    camera.position.set(0,1.20,3.8);camera.lookAt(0,1.1,0);
    crowd.setFans([{...roster[id]}]);
    const read=()=>{const gl=renderer.getContext(),pix=new Uint8Array(520*520*4);gl.readPixels(0,0,520,520,gl.RGBA,gl.UNSIGNED_BYTE,pix);return pix;};
    const changed=(a,b)=>{let n=0;for(let i=0;i<a.length;i+=4)if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>30)n++;return n;};
    const drawAO=()=>{
      const orig=crowd.aoStandIns.map(([mesh,mat])=>{const m=mesh.material;mesh.material=mat;return m;});
      renderer.render(scene,camera);const pix=read();
      crowd.aoStandIns.forEach(([mesh],i)=>mesh.material=orig[i]);return pix;
    };
    // Same physical camera, three native LOD selections. Check actual RGB
    // readback, not just the roster: the forehead badge and BOTH scarf photos
    // must visibly change pixels even if this supporter is waving a flag.
    const wearChecks=[];
    const basic={...roster[id],hat:'red',stance:'stand'};
    const worn=crowd.group.getObjectByName('crowd-neck-scarves');
    for (const [lod,view] of [['detailed',camera],['near',new T.Vector3(0,0,20)],['far',new T.Vector3(0,0,80)]]) {
      const renderFan=(fan)=>{
        crowd.updateFan(0,fan);crowd.commit();crowd.update(.31,view);
        renderer.render(scene,camera);return read();
      };
      const plain=renderFan(basic);
      const hat=renderFan({...basic,beanie:'uhta'});
      const scarf=renderFan({...basic,beanie:'uhta',neckScarf:'graffiti'});
      const lyric=renderFan({...basic,beanie:'uhta',neckScarf:'lyric'});
      const diff=[changed(plain,hat),changed(hat,scarf),changed(scarf,lyric)];
      check(diff[0]>25 && diff[1]>120 && diff[2]>85,`invisible ${lod} wear: ${diff}`);
      check(worn.count===1 && crowd.group.getObjectByName('crowd-flags').count===1,'worn scarf displaced hand flag');
      renderFan(basic);check(!worn.count,'stale wearable on undressed fan');
      wearChecks.push({lod,hatPixels:diff[0],scarfPixels:diff[1],distinctPrintPixels:diff[2]});
    }
    // Simulate an unavailable public image in the real renderer. Generic hats
    // and stripes still draw, and the historical overhead scarf obeys its tint.
    const loadTexture=T.TextureLoader.prototype.load;
    T.TextureLoader.prototype.load=function(url,...args){
      if(url.endsWith('/accessories/wear.jpg')) {args[2]?.(new Error('fixture: missing wear image'));return new T.Texture();}
      return loadTexture.call(this,url,...args);
    };
    let fallback;
    try {fallback=buildCrowd({count,position,facing});}finally{T.TextureLoader.prototype.load=loadTexture;}
    crowd.group.visible=false;scene.add(fallback.group);
    const fallbackFrame=(fan)=>{
      fallback.setFans([fan]);fallback.update(.31,new T.Vector3(0,0,20));renderer.render(scene,camera);return read();
    };
    const fallbackPlain=fallbackFrame(basic), fallbackHat=fallbackFrame({...basic,beanie:'uhta'});
    const fallbackScarf=fallbackFrame({...basic,neckScarf:'lyric'});
    check(changed(fallbackPlain,fallbackHat)===0 && changed(fallbackPlain,fallbackScarf)>120,'missing hat/scarf fallback');
    check(changed(fallbackScarf,fallbackFrame({...basic,neckScarf:'graffiti'}))===0,'absent texture must not sample a print');
    const held={...basic,prop:'scarf',pose:'scarf',motion:'hold',propColor:'#ff0000'};
    check(changed(fallbackFrame(held),fallbackFrame({...held,propColor:'#0000ff'}))>150,'authored scarf tint lost');
    scene.remove(fallback.group);fallback.dispose();crowd.group.visible=true;
    const frames=[];
    for(const [pose,motion,prop] of variants){
      const fan={...roster[id],pose,motion,prop};crowd.updateFan(0,fan);crowd.commit();draw(.11);
      const color=read(),ao=drawAO();
      crowd.updateFan(0,{...fan,stance:'sit'});crowd.commit();draw(.11);
      const sit=changed(color,read()),sitAO=changed(ao,drawAO());
      check(sit>1600 && sitAO>1600,`missing seated ${pose} geometry or AO: ${sit}/${sitAO}`);
      if(prop!=='none'){
        crowd.updateFan(0,{...fan,stance:'stand'});crowd.commit();draw(.65);
        check(changed(color,read())>300 && changed(ao,drawAO())>300,`static ${prop} hold`);
      }
      frames.push({pose,sit,sitAO});
    }
    // Gallery for optional manual inspection; real poses/seated fans, including both view directions.
    const gallery=Array.from({length:8},(_,i)=>({...roster[i],stance:i>=4?'sit':'stand',...Object.fromEntries(
      ['pose','motion','prop'].map((key,j)=>[key,variants[i%4][j]]))}));
    for(let i=0;i<8;i++){position.set([(i%4-1.5)*1.32,i>=4?1.38:0,i>=4?-1.8:0],i*3);}
    crowd.setFans(gallery);camera.position.set(.13,2.17,6.65);camera.lookAt(0,1.72,-.45);camera.fov=34;
    camera.updateProjectionMatrix();renderer.setSize(850,610);camera.aspect=850/610;camera.updateProjectionMatrix();draw(.37);
    if(accessoryPreview) {
      position.set([-.27,0,0],0);position.set([.27,0,0],3);
      crowd.setFans([0,1].map(i=>({...roster[i],pose:'rest',motion:'still',stance:'stand',prop:'none',
        hair:'short',hat:i?'black':'red',beanie:i?undefined:'uhta',neckScarf:i?'lyric':'graffiti'})));
      camera.position.set(0,1.42,2.1);camera.lookAt(0,1.36,0);camera.fov=27;camera.updateProjectionMatrix();draw(.1);
    }
    return {budget:first.length,sourceTriangles,frames,wearChecks,galleryTriangles:renderer.info.render.triangles};
  },!!process.env.ACCESSORY_SHOT);
  if(process.env.ACCESSORY_SHOT)await (await page.$('canvas')).screenshot({path:process.env.ACCESSORY_SHOT});
  if(process.env.SHOT)await (await page.$('canvas')).screenshot({path:process.env.SHOT});
  assert.equal(fetched.size,6);
  assert.ok([...fetched].every(p=>p.endsWith('.rigpack')),'source rigs were fitted in the browser');
  assert.deepEqual(errors.filter(s=>!s.includes('favicon')),[]);
  console.log(JSON.stringify(result,null,2));
}finally{
  await browser?.close();await server.close();await rm(cacheDir,{recursive:true,force:true});
}
