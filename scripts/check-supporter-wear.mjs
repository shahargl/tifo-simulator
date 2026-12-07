#!/usr/bin/env node
// Exercise the default home match, native rig promotion and final framebuffer.
// Run with the main simulator running. Optional SHOT=/path/to.png saves the clean frame.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const route = new URL('/s/bloomfield/views/supporters?crowd=hapoel-home&ui=0&t=7', process.env.BASE ?? 'http://127.0.0.1:5173');
const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const {shirts} = await json('../public/supporter-wear/shirts/manifest.json');
const {cols, rows} = await json('../src/crowd/generated/wardrobe.json');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform==='darwin'?['--use-angle=metal']:[])],
});
try {
  const page = await browser.newPage(), requests = [], errors = [];
  await page.setViewport({width:1280,height:800,deviceScaleFactor:1});
  page.on('request',req=>requests.push(req.url()));
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.evaluateOnNewDocument(()=>{
    // Let RAF and real network time run, but keep fan motion and exposure identical between frames.
    Object.defineProperty(performance,'now',{value:()=>0,configurable:true});
  });
  await page.goto(route.href,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__ready &&
    window.stadium?.crowd.group.children.some(m=>m.visible && m.count && m.geometry?.attributes.aWeight),{timeout:60000});
  await page.waitForNetworkIdle({idleTime:400});
  const facts=await page.evaluate(ids=>{
    const {crowd,stage,store,cameraBounds}=window.stadium, all=crowd.fans(), bySlot=all.filter(f=>f.present);
    const seen={}, wearers={}, samples=[];
    for (const f of bySlot) if (ids.includes(f.outfit)) wearers[f.outfit]=(wearers[f.outfit]??0)+1;
    for (const m of crowd.group.children.filter(m=>m.visible && m.count && m.geometry?.attributes.aWeight)) {
      for(let j=0;j<m.count;j++) {
        const f=bySlot[Math.floor(m.geometry.attributes.aFan.getX(j))];
        if(!f || !ids.includes(f.outfit) || f.height<=0)continue;
        const s=f.seat, p=stage.camera.position.clone().fromArray(store.position,3*s);
        p.y+=f.height*.73;
        const d=p.distanceTo(stage.camera.position); p.project(stage.camera);
        if(d>8 || Math.abs(p.x)>.95 || Math.abs(p.y)>.95 || Math.abs(p.z)>1) continue;
        seen[f.outfit]=(seen[f.outfit]??0)+1; samples.push([store.sections[store.section[s]].name,store.row[s],store.seat[s],f.outfit]);
      }
    }
    return {wearers,seen,samples:samples.slice(0,12),solid:cameraBounds.solid(stage.camera.position),
      pose:[...stage.camera.position.toArray(),stage.camera.fov]};
  },shirts.map(s=>s.id));
  console.log(route.href,JSON.stringify(facts));
  assert.equal(facts.solid,false);
  assert.deepEqual(Object.keys(facts.wearers).sort(),shirts.map(s=>s.id).sort());
  assert.ok(facts.seen['uh-against-the-scum-red'] && Object.keys(facts.seen).length>=2,'No view of the actual shirts on close-up native bodies');
  const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await frames();
  const shot=async()=>Buffer.from(await page.screenshot({type:'png'}));
  const before=await shot();
  if(process.env.SHOT)await writeFile(process.env.SHOT,before);
  // Flatten ONLY the artwork to each garment's sleeve fabric colour. A render that ignores
  // the atlas (e.g. kit erased on LOD promotion) would leave the final pixels unchanged.
  await page.evaluate(({shirts,cols,rows})=>{
    const {crowd}=window.stadium;
    const shader={uniforms:{},vertexShader:'',fragmentShader:''};
    crowd.group.getObjectByName('crowd-near').material.onBeforeCompile(shader);
    const atlas=shader.uniforms.uAtlas.value;
    // Works with either the baked Image texture or the fallback's canvas.
    const canvas=document.createElement('canvas');
    canvas.width=atlas.image.width;canvas.height=atlas.image.height;
    const ctx=canvas.getContext('2d'), w=canvas.width/cols, h=canvas.height/rows;
    ctx.drawImage(atlas.image,0,0);
    const used=new Set();
    for(const {id,sleeveColor} of shirts) {
      const cell=atlas.userData.tiles[id];
      if(!cell || cell.count!==1 || used.has(cell.first)) throw Error(`Missing or overlapping artwork tile: ${id}`);
      used.add(cell.first);
      ctx.fillStyle=sleeveColor;
      ctx.fillRect(cell.first%cols*w,Math.floor(cell.first/cols)*h,w,h);
    }
    atlas.image=canvas;
    atlas.needsUpdate=true;
  },{shirts,cols,rows});
  await frames();
  const changed=await page.evaluate(async(a,b)=>{
    const pixels=async encoded=>{
      const im=new Image(); im.src='data:image/png;base64,'+encoded; await im.decode();
      const canvas=document.createElement('canvas');canvas.width=im.width;canvas.height=im.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(im,0,0);
      return ctx.getImageData(0,0,im.width,im.height).data;
    };
    const [x,y]=await Promise.all([pixels(a),pixels(b)]);
    let n=0; for(let i=0;i<x.length;i+=4) if(Math.max(...[0,1,2].map(c=>Math.abs(x[i+c]-y[i+c])))>20)n++;
    return n;
  },before.toString('base64'),(await shot()).toString('base64'));
  console.log(`Visible shirt-art pixels changed: ${changed}`);
  assert.ok(changed>180,'No measurable shirt prints in the shared stadium frame');
  assert.ok(!requests.some(url=>url.includes('/asset-sources/')),'The renderer downloaded authoring photos');
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
