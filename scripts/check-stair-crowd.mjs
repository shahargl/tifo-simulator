// Native Gate 4–5 camera. Set BASE to a dev/preview origin, and SHOT_DIR to save the matching frames.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import puppeteer from 'puppeteer-core';

const view=new URL('/s/bloomfield/views/pitch?crowd=hapoel-home&ui=0&t=7&pose=35,8,-11,75,9,-4,30',process.env.BASE??'http://127.0.0.1:5173');
const browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='darwin'?['--use-angle=metal']:[])]});
try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  page.on('console',m=>{if(/Shader Error|VALIDATE_STATUS/.test(m.text()))errors.push(m.text());});
  await page.setViewport({width:1440,height:900,deviceScaleFactor:1});
  await page.goto(view.href);
  await page.waitForFunction(()=>window.__ready && window.stadium?.crowd.stairFans().length>0,{timeout:60000});
  const initial=await page.evaluate(()=>{
    const {crowd,store,seats}=window.stadium;
    // A one-ticket inspection/edit can force CrowdLayer to repack all instances.
    // The independent stair roster must survive and must never appear in fans().
    const stairs=crowd.stairFans(),i=crowd.fans().findIndex(f=>f.present && store.stand[f.seat]==='south'),old=crowd.fans()[i];
    crowd.updateFan(i,{...old,present:false});crowd.commit();
    if(crowd.fans()[i].present || crowd.stairFans()!==stairs)throw Error('Stale cast after ticket update');
    crowd.updateFan(i,old);crowd.commit();
    return {stairs:crowd.stairFans().map(s=>s.mark.key),tickets:crowd.fans().length,chairs:seats.pick.count,store:store.count};
  });
  assert.equal(initial.tickets,initial.store);assert.equal(initial.chairs,initial.store);
  await page.evaluate(()=>window.stadium.applyTifo('2025-26-r01-baim-litrof'));
  const historical=await page.evaluate(()=>{
    const {crowd,store}=window.stadium;
    return {stairs:crowd.stairFans().map(s=>s.mark.key),flags:crowd.fans().filter(f=>f.prop==='flag').length,
      invalid:crowd.stairFans().some(s=>s.fan.prop!=='none' || s.fan.seat<store.count)};
  });
  assert.deepEqual(historical.stairs,initial.stairs);assert.ok(historical.flags>0 && !historical.invalid);
  await page.evaluate(()=>window.stadium.applyCrowd('none'));
  assert.equal(await page.evaluate(()=>window.stadium.crowd.stairFans().length),0);
  await page.evaluate(async()=>{await window.stadium.applyTifo('');await window.stadium.applyCrowd('hapoel-home');});
  assert.deepEqual(await page.evaluate(()=>window.stadium.crowd.stairFans().map(s=>s.mark.key)),initial.stairs);
  // Keep the drummers, flags, ticketed crowd, lighting and camera at exactly the same instant.
  await page.waitForFunction(()=>!document.querySelector('#loading')?.checkVisibility({opacityProperty:true}));
  const shown=await page.evaluate(()=>{
    const {crowd,stage,cameraBounds}=window.stadium;
    if(cameraBounds.solid(stage.camera.position))throw Error('Stair view inside structure');
    stage.renderer.setAnimationLoop(null);
    crowd.update(7,stage.camera,stage.renderer.domElement.height);stage.composer.render();
    const detailed=crowd.group.children.filter(m=>m.visible && m.geometry?.hasAttribute('aWeight')).reduce((n,m)=>n+m.count,0);
    if(detailed>80)throw Error(`Stair fans added a second detail budget: ${detailed}`);
    return crowd.fans().filter(f=>f.present).length;
  });
  const after=await page.screenshot();
  const visible=await page.evaluate(firstStair=>{
    const {crowd,stage}=window.stadium;
    let bodies=0;
    for(const mesh of crowd.group.children){
      if(!mesh.isInstancedMesh||!mesh.count)continue;
      const a=mesh.geometry.attributes.aFan,m=mesh.instanceMatrix;
      for(let k=0;k<mesh.count;k++)if(Math.floor(a.getX(k))>=firstStair){
        if(!mesh.name.includes('scarf') && !mesh.name.includes('scarves'))bodies++;
        m.array[16*k+13]=-1000;
      }
      m.clearUpdateRanges();m.needsUpdate=true;
    }
    stage.composer.render();return bodies;
  },shown);
  const before=await page.screenshot();
  async function pixels(bytes){
    const im=await loadImage(Buffer.from(bytes)),ctx=createCanvas(im.width,im.height).getContext('2d');
    ctx.drawImage(im,0,0);return ctx.getImageData(0,0,im.width,im.height).data;
  }
  const [a,b]=await Promise.all([pixels(after),pixels(before)]);
  let changed=0;for(let i=0;i<a.length;i+=4)if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>54)changed++;
  assert.ok(visible>15 && changed>1000,`Stair people not visible in native camera: ${visible} bodies; ${changed} pixels`);
  assert.deepEqual(errors,[]);
  if(process.env.SHOT_DIR)await Promise.all([['before',before],['after',after]].map(([name,data])=>writeFile(join(process.env.SHOT_DIR,`gate45-stairs-${name}.png`),data)));
  console.log({view:view.href,stairs:initial.stairs.length,tickets:initial.tickets,submittedStairBodies:visible,changedPixels:changed,flags:historical.flags});
}finally{await browser.close();}
