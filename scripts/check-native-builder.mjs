// Real pointer/keyboard interactions in the shipped simulator, not a separate editor fixture.
// BASE=<vite or preview origin> SHOT_DIR=<existing directory> node scripts/check-native-builder.mjs
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {unzipSync} from 'three/addons/libs/fflate.module.js';
import puppeteer from 'puppeteer-core';

const base=process.env.BASE??'http://127.0.0.1:5196', id='2025-26-r03-vs-beitar';
const browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='darwin'?['--use-angle=metal']:[])]});
const downloads=await mkdtemp(join(tmpdir(),'native-builder-'));
const page=await browser.newPage(), errors=[];
page.on('pageerror',e=>errors.push(e.message));
const ready=()=>page.waitForFunction(()=>window.__ready && !document.querySelector('#loading')?.checkVisibility({opacityProperty:true}),{timeout:90000});
const click=s=>page.click(s), r=k=>`[data-remix="${k}"]`, text=s=>page.$eval(s,e=>e.textContent);
const shot=async n=>{if(process.env.SHOT_DIR)await page.screenshot({path:join(process.env.SHOT_DIR,`native-builder-${n}.jpg`),quality:92});};
const input=async(sel,v)=>page.$eval(sel,(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));},v);
const height=()=>page.evaluate(()=>{
  // The actual measured mesh changes shape at the paused show instant.
  const p=window.stadium.stage.scene.getObjectByName('tifo-devil').geometry.getAttribute('position');
  let max=-Infinity;for(let i=0;i<p.count;i++)max=Math.max(max,p.getY(i));return max;
});
try {
  await page.setViewport({width:1440,height:900,deviceScaleFactor:1});
  await page.goto(`${base}/s/bloomfield/tifos/${id}?light=night&t=40`);await ready();
  await page.evaluate(()=>{window.originalScene=window.stadium.stage.scene;window.originalEye=window.stadium.stage.camera.position.toArray()});
  const before=await height();
  await click('#remix-tifo');await page.waitForSelector(r('panel'));
  assert.ok(page.url().includes(`/build/${id}`));
  assert.ok(await page.evaluate(()=>window.originalScene===window.stadium.stage.scene &&
    window.stadium.stage.camera.position.toArray().every((n,i)=>Math.abs(n-window.originalEye[i])<.001)));
  assert.equal(await page.$$eval('[data-remix-part]',els=>els.length),9);
  await input(r('from'),'45');assert.ok(await page.$eval(r('apply'),e=>e.disabled));
  await input(r('from'),'32');await input(r('to'),'41');await click(r('apply'));
  const edited=await height();assert.ok(edited<before-.5,`Curtain did not lower: ${before} → ${edited}`);
  await click(r('original'));assert.equal(await height(),before);
  await click(r('remix'));assert.equal(await height(),edited);
  await click(r('undo'));assert.equal(await height(),before);await click(r('redo'));
  await click(r('watch'));await page.waitForFunction(()=>document.querySelector('[data-remix="transport"]').dataset.playing==='true');
  await click(r('transport'));assert.equal(await page.$eval(r('transport'),e=>e.getAttribute('aria-label')),'Play preview');
  await input(r('seek'),'32.5');await page.waitForFunction(()=>document.querySelector('[data-remix="seek"]').valueAsNumber===32.5);
  await shot('remix');
  await page.waitForFunction(()=>Number(new URL(location.href).searchParams.get('t'))===32.5);
  await page.reload();await ready();assert.equal(await page.$eval(r('from'),e=>e.value),'32');
  await click(r('close'));assert.ok(page.url().includes(`/tifos/${id}`));
  await click('#create-tifo');await page.waitForSelector('#paint-map');
  await click('[data-scope="block"]');await click('[data-material="flag"]');
  await page.$eval('#paint-map',e=>e.focus());await page.keyboard.press('Enter');
  assert.ok(await page.$$eval('#paint-map [data-kind="flag"]',els=>els.length>1));
  const actualFlags=await page.$$eval('#paint-map [data-kind="flag"]',els=>els.every(e=>
    window.stadium.crowd.fans()[Number(e.dataset.seatIndex)]?.prop==='flag'));
  assert.equal(actualFlags,true);
  await page.keyboard.press('ArrowUp');await click('[data-scope="row"]');await click('[data-material="card"]');await click('[data-color="#f5f2eb"]');
  await page.$eval('#paint-map',e=>e.focus());await page.keyboard.press('Enter');
  for(let n=0;n<6;n++){await page.keyboard.press('ArrowUp');await page.keyboard.press('Enter');}
  const cards=await page.$$eval('#paint-map [data-kind="card"]',els=>els.map(e=>Number(e.dataset.seatIndex)));
  assert.ok(cards.length>0);
  assert.ok(await page.evaluate(ids=>ids.every(i=>window.stadium.crowd.fans()[i].prop==='card'),cards));
  await shot('compose');
  await click('#paint-editor [data-action="undo"]');assert.ok(await page.$$eval('#paint-map [data-kind="card"]',e=>e.length)<cards.length);
  const action=s=>`#paint-editor [data-action="${s}"]:not([hidden] *)`;
  await click(action('redo'));await click(action('clear'));
  assert.ok(await page.evaluate(ids=>ids.every(i=>window.stadium.crowd.fans()[i].prop==='none'),cards),'clearing the map must also clear the real 3D cast');
  await click(action('undo'));
  const eye=()=>page.evaluate(()=>window.stadium.stage.camera.position.toArray());
  const home=await eye();await click(action('opposite'));assert.notDeepEqual(await eye(),home);
  await click(action('map'));assert.ok((await eye()).every((n,i)=>Math.abs(n-home[i])<1e-8));
  // Click an actual chair centre outside the floating dock, not a component callback.
  await click('[data-scope="brush"]');
  const point=await page.evaluate(()=>{
    const {seats:{pick},store,stage:{camera}}=window.stadium, m=camera.matrixWorld.clone(), p=camera.position.clone();
    pick.geometry.computeBoundingSphere();
    for(let i=0;i<store.count;i++){
      if(store.sections[store.section[i]].name!=='316')continue;
      pick.getMatrixAt(i,m);p.copy(pick.geometry.boundingSphere.center).applyMatrix4(m).project(camera);
      const x=(p.x+1)*innerWidth/2,y=(1-p.y)*innerHeight/2;
      if (document.elementFromPoint(x,y)?.id==='view') return {x,y};
    }
    throw Error('Could not see a ticket outside the map');
  });
  await page.mouse.click(point.x,point.y);await page.waitForFunction(()=>document.querySelector('#paint-location').textContent.includes('White card') &&
    document.querySelector('#paint-location').textContent.includes('316'));
  await click(action('undo'));
  await page.reload();await ready();
  assert.equal(await page.$$eval('#paint-map [data-kind="card"]',e=>e.length),cards.length);
  await page.setViewport({width:390,height:844,deviceScaleFactor:1,isMobile:true,hasTouch:true});
  await ready();await click(action('sheet'));await page.waitForSelector('#paint-editor[data-view="sheet"]');
  assert.match(await text('#paint-sheet-content'),/גוש/);
  await page.select('#paint-language','en');assert.match(await text('#paint-sheet-content'),/Materials to distribute/);
  await page.select('#paint-language','he');
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#rotate')).display==='none');
  await shot('match-day');
  const cdp=await page.createCDPSession();await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await click(action('export'));await page.waitForFunction(()=>document.querySelector('#paint-status').textContent.startsWith('Replay downloaded.'));
  const zipPath=join(downloads,'original-gate-45.zip');
  let zip;for(let i=0;i<100&&!zip;i++){try{zip=unzipSync(await readFile(zipPath));}catch{await new Promise(r=>setTimeout(r,40));}}
  assert.deepEqual(JSON.parse(new TextDecoder().decode(zip['original-gate-45/tifo.json'])).elements.map(e=>e.kind),['cards','handFlags']);
  await page.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));await page.emulateMediaType('print');
  assert.equal(await page.$eval('#paint-print',e=>e.dir),'rtl');
  assert.equal(await page.$eval('#paint-print',e=>getComputedStyle(e).display!=='none'),true);
  assert.deepEqual(errors,[]);
  console.log({source:id,originalHeight:before,remixHeight:edited,cards:cards.length,cameraRetained:true,localRecovery:true,print:'Hebrew'});
} finally {await browser.close();await rm(downloads,{recursive:true,force:true});}
