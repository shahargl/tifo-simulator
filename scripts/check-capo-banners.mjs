// Native stadium + optional screenshot. BASE may include a hosting subpath.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist','--use-angle=metal']});
try {
  const page=await browser.newPage();
  await page.setViewport({width:1280,height:800});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const base=(process.env.BASE??'http://127.0.0.1:5173').replace(/\/$/,'');
  await page.goto(`${base}/s/bloomfield/views/capo?crowd=none`);
  const ready=()=>page.waitForFunction(()=>window.__ready,{timeout:90000});
  await ready();
  const railIds=['north-long-wordmark','north-100-anti','north-ussishkin','north-yaldei-hasatan'];
  const inspect=()=>page.evaluate(ids=>{
    const world=window.stadium,scene=world.stage.scene;
    const fixed=scene.getObjectByName('fixed-stand-banners');
    const capo=fixed.getObjectByName('capo-twin-crest'),arms=fixed.getObjectByName('capo-crossed-arms');
    const fence=fixed.getObjectByName('gate45-front-fence');
    const panels=ids.map(id=>{
      const m=fixed.getObjectByName(id), print=m.material.map.image;
      const pos=m.geometry.attributes.position, last=m.geometry.parameters.widthSegments;
      const p=i=>m.position.clone().fromBufferAttribute(pos,i);
      return {id:m.uuid, map:print.currentSrc, visible:m.parent===fixed && fixed.visible && m.visible,
        width:print.naturalWidth,height:print.naturalHeight,z:[p(0).z,p(last).z],
        screen:[p(0).project(world.stage.camera).x,p(last).project(world.stage.camera).x]};
    });
    const images=[capo,arms].map(m=>[m.material.map.image.naturalWidth,m.material.map.image.naturalHeight]);
    const middleZ=m=>m.geometry.attributes.position.getZ(Math.floor(m.geometry.parameters.widthSegments/2));
    return {images,geometry:capo.geometry.uuid,panels,sharedFence:fence.isInstancedMesh && fence.visible,
      midpoint:world.vomitories.filter(v=>['44','45'].includes(v.entrance)).reduce((acc,v)=>acc+v.mouth[2]/2,0),
      crestZ:middleZ(capo),armsZ:middleZ(arms),
      copies:scene.getObjectsByProperty('name','capo-twin-crest').length};
  },railIds);
  const before=await inspect();
  assert.deepEqual(before.images,[[464,336],[271,286]]);
  assert.equal(before.copies,1);assert(before.sharedFence);
  assert(before.panels.every(p=>p.visible && p.width>120 && p.height>25));
  assert.equal(new Set(before.panels.map(p=>p.map)).size,4);
  before.panels.forEach((p,i)=>{
    assert(p.z[0]<p.z[1]); if(i)assert(before.panels[i-1].z[1]<p.z[0]);
  });
  assert(before.panels[3].z[0]-before.panels[2].z[1]>0.75,'exposed access bay before Kids of the Devil');
  assert(before.armsZ<before.midpoint && before.crestZ>before.midpoint && before.crestZ-before.armsZ<1.6);
  assert(await page.evaluate(()=>!window.stadium.stage.scene.getObjectByName('ultras-hapoel-capo-leaders').visible));
  await page.click('#light [data-light="night"]');
  await page.evaluate(async()=>{await window.stadium.applyCrowd('hapoel-home');await window.stadium.applyTifo('gate-4-5-streamers');});
  const dressed=await inspect();
  assert.deepEqual(dressed.panels.map(p=>[p.id,p.visible]),before.panels.map(p=>[p.id,p.visible]));
  await page.evaluate(async()=>{await window.stadium.applyTifo('');window.stadium.cam('gate45-base');});
  const after=await inspect();assert.equal(after.geometry,before.geometry);
  assert.deepEqual(after.panels.map(p=>p.id),before.panels.map(p=>p.id));
  await page.goto(`${base}/s/bloomfield/views/gate45-base?ui=0`);
  await ready();
  const fromPitch=(await inspect()).panels;
  assert.deepEqual(fromPitch.map(p=>p.screen),after.panels.map(p=>p.screen),'deep link restored a different camera');
  assert(fromPitch.every((p,i)=>p.visible && p.screen[1]>p.screen[0] && (!i||fromPitch[i-1].screen[1]<p.screen[0])));
  assert(fromPitch[0].screen[1]>-.98 && fromPitch[3].screen[1]<1,'match camera crops the arrowed banners');
  await page.waitForFunction(()=>window.stadium.stage.scene.getObjectByName('ultras-hapoel-capo-leaders')?.children[0]?.children.length===2);
  if(process.argv[2]) {
    await page.waitForFunction(()=>Number(getComputedStyle(document.getElementById('loading')).opacity)===0);
    await page.screenshot({path:process.argv[2]});
  }
  // The user's second reference is from the opposite touchline, not a
  // mirrored image. The cloth faces and their world-space order must survive.
  await page.goto(`${base}/s/bloomfield/views/gate45-base?pose=26,10,-43,59,3.8,4,36&ui=0`);
  await ready();
  const opposite=(await inspect()).panels;
  assert(opposite.every((p,i)=>p.visible && p.screen[1]>p.screen[0] && (!i||opposite[i-1].screen[1]<p.screen[0])));
  assert(Math.abs(opposite[0].screen[0]-fromPitch[0].screen[0])>.05);
  if(process.argv[3]){
    await page.waitForFunction(()=>Number(getComputedStyle(document.getElementById('loading')).opacity)===0);
    await page.screenshot({path:process.argv[3]});
  }
  assert.deepEqual(errors,[]);
  console.log('Passed: four real prints on the default shared fence, pitch-facing sequence & access bay, capo pair between 44 and 45, deep link, crowd/tifo/light swaps.');
} finally {await browser.close();}
