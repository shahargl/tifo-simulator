// Native stadium regression; optionally save the rear-wall camera view.
// node scripts/check-stand-ensigns.mjs [bulgaria.png]
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const base=(process.env.BASE??'http://127.0.0.1:5173').replace(/\/$/,'');
const bg='north-bulgarian-flag';
const browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist','--use-angle=metal']});
try {
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:1280,height:720,deviceScaleFactor:1});
  async function visit(query){
    await page.goto(`${base}/s/bloomfield/views/pitch?${query}&ui=0`);
    await page.waitForFunction(()=>window.__ready && getComputedStyle(document.getElementById('loading')).opacity==='0',{timeout:120000});
  }
  const inspect=id=>page.evaluate(id=>{
    const {scene,camera}=window.stadium.stage, copies=scene.getObjectsByProperty('name',id);
    if(copies.length!==1)throw Error(`${id}: ${copies.length} copies`);
    const m=copies[0],p=m.geometry.attributes.position, last=m.geometry.parameters.widthSegments;
    const pt=i=>m.position.clone().fromBufferAttribute(p,i);
    const l=pt(0),r=pt(last),centre=l.clone().lerp(r,.5);
    const screen=centre.clone().project(camera);
    let visible=m.visible;
    m.traverseAncestors(o=>{visible&&=o.visible;});
    return {visible, uuid:m.uuid, map:[m.material.map.image.naturalWidth,m.material.map.image.naturalHeight],
      centre:centre.toArray(), width:r.distanceTo(l), projected:screen.toArray(), readable:r.project(camera).x>l.project(camera).x};
  },id);
  const inFrame=f=>f.readable && f.projected.slice(0,2).every(v=>Math.abs(v)<.8) && Math.abs(f.projected[2])<1;
  await visit('pose=52,11,-20,85,17,-36.5,25');
  const b=await inspect(bg);
  assert(b.visible && inFrame(b));assert.deepEqual(b.map,[320,192]);
  assert(Math.abs(b.width-1.5)<.01 && b.centre[0]>82 && Math.abs(b.centre[2]+35.5)<.4);
  const portalIsClear=()=>page.evaluate(()=>!window.stadium.stage.scene.getObjectByName('north-israeli-flag'));
  assert(await portalIsClear());
  if(process.argv[2])await page.screenshot({path:process.argv[2]});
  await page.evaluate(async()=>{await window.stadium.applyCrowd('none');await window.stadium.applyTifo('gate-4-5-streamers');});
  const next=await inspect(bg);assert(next.visible && next.uuid===b.uuid,'fixed wall cloth disappeared or was rebuilt');
  assert(await portalIsClear());
  await page.evaluate(()=>window.stadium.applyTifo('2025-26-r01-baim-litrof'));
  assert(await portalIsClear() && (await inspect(bg)).visible);
  await page.evaluate(()=>window.stadium.applyTifo(''));
  assert(await portalIsClear());
  await page.keyboard.press('Escape');
  await page.evaluate(()=>document.querySelector('#open-assets').click());
  const sel='#asset-list [data-asset="national-bulgaria"]';
  await page.waitForSelector(sel);
  assert.equal(await page.$('#asset-list [data-asset="national-israel"]'),null);
  await page.$eval(sel,b=>b.click());
  await page.waitForSelector('#asset-stage canvas[data-asset="national-bulgaria"]');
  await page.$eval('#asset-view-source',b=>b.click());
  await page.waitForFunction(()=>document.querySelector('#asset-comparison img')?.naturalWidth);
  assert.equal(await page.$$eval('#asset-comparison img',els=>els.length),1);
  assert.match(await page.$eval('#asset-comparison',el=>el.textContent),/National flag artwork/);
  assert.deepEqual(errors,[]);
  console.log('Passed: Bulgarian flag and library entry intact, portal 46 clear across tifo swaps, removed flag absent from gallery.');
} finally {await browser.close();}
