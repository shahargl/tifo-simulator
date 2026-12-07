// Native stadium regression. Run with npm run dev; set SHOT=/absolute/path.png for a clean matchday frame.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import puppeteer from 'puppeteer-core';
const origin=process.env.BASE??'http://127.0.0.1:5173';
const view=new URL('/s/bloomfield/views/drumline?crowd=hapoel-home&ui=0',origin);
const browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='darwin'?['--use-angle=metal']:[])]});
try{
  const page=await browser.newPage(),errors=[];
  const record=msg=>{errors.push(msg);console.error(msg);};
  page.on('pageerror',e=>record(e.message));
  page.on('console',m=>{if(/Shader Error|VALIDATE_STATUS|Keeping the posed stadium supporter/.test(m.text()))record(m.text());});
  await page.setViewport({width:1440,height:900,deviceScaleFactor:1});
  await page.goto(view.href);
  const ready=()=>page.waitForFunction(()=>{
    const s=window.stadium, pocket=s?.stage.scene.getObjectByName('ultras-hapoel-capo-drumline');
    return window.__ready && pocket?.visible && pocket.getObjectByName('Terrace percussion')?.visible &&
      pocket.getObjectByName('Ticketed percussionist')?.geometry.attributes.aArmT &&
      s.crowd.group.getObjectByName('crowd-summer')?.count>0;
  },{timeout:60000});
  await ready();
  const state=()=>page.evaluate(()=>{
    const s=window.stadium, group=s.stage.scene.getObjectByName('ultras-hapoel-capo-drumline');
    const members=group.getObjectByName('Terrace percussion').children;
    return {seats:members.map(o=>o.userData.seat),hidden:members.every(o=>!s.crowd.fans()[o.userData.seat].present),
      beats:members.map(o=>o.getObjectByName('Left mallet').position.y),
      inFrame:members.map(o=>{const p=o.position.clone();p.y+=1;p.project(s.stage.camera);return Math.abs(p.x)<1 && Math.abs(p.y)<1 && Math.abs(p.z)<1;}),
      bare:s.crowd.fans().filter(f=>f.present && f.outfit==='bare-torso').length};
  });
  const before=await state();
  assert.ok(before.seats.length===2 && new Set(before.seats).size===before.seats.length && before.hidden,'one replacement per observed drum');
  assert.ok(before.bare && before.inFrame.every(Boolean),'real shirtless cast and all drummers in the lens');
  await page.waitForFunction(beats=>window.stadium.stage.scene.getObjectByName('Terrace percussion').children
    .some((o,i)=>Math.abs(o.getObjectByName('Left mallet').position.y-beats[i])>.015),{},before.beats);
  await page.evaluate(()=>window.stadium.applyCrowd('none'));
  const empty=await page.evaluate(()=>({fans:window.stadium.crowd.fans().length,
    drummers:window.stadium.stage.scene.getObjectByName('Terrace percussion').children.length}));
  assert.deepEqual(empty,{fans:0,drummers:0});
  await page.evaluate(()=>window.stadium.applyCrowd('hapoel-home'));await ready();
  const restored=await state();assert.deepEqual(restored.seats,before.seats);assert.equal(restored.bare,before.bare);
  await page.evaluate(()=>window.stadium.applyTifo('2025-26-r01-baim-litrof'));
  const historical=await page.evaluate(()=>{
    const s=window.stadium,fans=s.crowd.fans();
    return {historicalFlags:fans.filter(f=>f.present && f.prop==='flag' && !f.flagAsset).length,
      leakedFlags:fans.filter(f=>f.flagAsset).length,
      roleConflict:s.stage.scene.getObjectByName('Terrace percussion').children.some(o=>{
        const f=fans[o.userData.seat];return f.prop!=='none'||f.motion==='hold';
      })};
  });
  assert.ok(historical.historicalFlags>0 && !historical.leakedFlags && !historical.roleConflict);
  await page.evaluate(()=>window.stadium.applyTifo(''));await ready();
  // A ticket in the frustum can still be completely hidden behind the next row.
  // Hold the real frame and mask each instrument independently to measure what the viewer sees.
  await page.evaluate(()=>{
    const {stage,cameraBounds}=window.stadium;
    if(cameraBounds.solid(stage.camera.position))throw Error('Drummer camera is inside a solid');
    stage.renderer.setAnimationLoop(null);stage.composer.render();
  });
  const shown=await page.screenshot();
  const pixels=async encoded=>{
    const image=await loadImage(Buffer.from(encoded)),ctx=createCanvas(image.width,image.height).getContext('2d');
    ctx.drawImage(image,0,0);return ctx.getImageData(0,0,image.width,image.height).data;
  };
  const original=await pixels(shown),drumPixels=[];
  for(let k=0;k<before.seats.length;k++){
    await page.evaluate(k=>{
      const {stage}=window.stadium,players=stage.scene.getObjectByName('Terrace percussion').children;
      players.forEach((p,i)=>{p.getObjectByName('Double-headed terrace drum').visible=i!==k;});stage.composer.render();
    },k);
    const hidden=await pixels(await page.screenshot());let changed=0;
    for(let i=0;i<hidden.length;i+=4)if(Math.abs(hidden[i]-original[i])+Math.abs(hidden[i+1]-original[i+1])+Math.abs(hidden[i+2]-original[i+2])>36)changed++;
    drumPixels.push(changed);
  }
  assert.ok(drumPixels.every(n=>n>300),`Drum shells/heads not visible: ${drumPixels}`);
  if(process.env.SHOT)await writeFile(process.env.SHOT,shown);
  assert.deepEqual(errors,[]);
  console.log({view:view.href,drummers:before.seats.length,drumPixels,shirtlessInRoster:before.bare,historical});
}finally{await browser.close();}
