// Verify native gallery integration on a running simulator; optionally capture the comparison.
// BASE=http://127.0.0.1:5173 node scripts/check-asset-gallery.mjs [output.png]
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const base = process.env.BASE ?? 'http://127.0.0.1:5173';
const id = 'uh-against-the-scum-red';
const bank=JSON.parse(await readFile('asset-sources/web/index.json','utf8'));
const json=async path=>(await fetch(new URL(path,base))).json();
const [wardrobe,archive,wear]=await Promise.all(['/supporter-wear/shirts/manifest.json','/asset-library/catalog.json','/supporter-wear/accessories/sources.json'].map(json));
const shirts=wardrobe.shirts,accessories=wear.items;
const cloth=archive.assets.filter(a=>['flag','banner'].includes(a.kind)||(a.kind==='shirt'&&a.texture));
const ref=bank.categories.backpack[0]; // research photo, no 3D backpack pipeline
const deep = new URL('/s/bloomfield/tifos/gate-4-5-streamers?light=night', base);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({width: 1280, height: 900});
  const errors = [], req = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => req.push(new URL(r.url()).pathname));
  const ready = () => page.waitForFunction(() => window.__ready === true, {timeout: 120000});
  const loaded = () => page.waitForFunction(() =>
    document.querySelector('#asset-library').open &&
    document.querySelectorAll('#asset-comparison img').length === 2 &&
    Array.from(document.querySelectorAll('#asset-comparison img')).every(i => i.naturalWidth));
  const model = async asset => {
    await page.waitForSelector(`#asset-stage canvas[data-asset="${asset}"]`,{visible:true,timeout:30000});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  };
  const snap=()=>page.$('#asset-stage canvas').then(c=>c.screenshot({encoding:'base64',type:'png'}));
  const difference=(one,two)=>page.evaluate(async(a,b)=>{
    const pix=async s=>{const im=new Image();im.src='data:image/png;base64,'+s;await im.decode();
      const cv=document.createElement('canvas');cv.width=128;cv.height=64;const ctx=cv.getContext('2d');
      ctx.drawImage(im,0,0,128,64);return ctx.getImageData(0,0,128,64).data;};
    const [x,y]=await Promise.all([pix(a),pix(b)]);let changed=0;
    for(let i=0;i<x.length;i+=4)if(Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2])>30)changed++;
    return changed;
  },one,two);
  await page.goto(deep.href);
  await ready();
  assert.ok(!req.includes('/asset-library/catalog.json'), 'Normal simulator should not load assets eagerly');
  assert.ok(!req.some(path=>path.includes('/asset-sources/web/')), 'Reference bank was loaded at stadium boot');
  await page.click('#open-assets');
  await page.waitForSelector('[data-asset="hapo-hell-2019"]');
  await page.click('[data-asset="hapo-hell-2019"]');
  await model('hapo-hell-2019');
  const banner=await snap();
  assert.ok(!req.some(path=>path.startsWith('/asset-sources/web/') && /\.(png|jpe?g|webp)$/i.test(path)),'Opened 3D model loaded original photos');
  if(process.argv[2])await (await page.$('#asset-library')).screenshot({path:process.argv[2]});
  const stadiumFrame=await page.evaluate(()=>window.stadium.stage.renderer.info.render.frame);
  const box=await (await page.$('#asset-stage canvas')).boundingBox();
  await page.mouse.move(box.x+box.width*.55,box.y+box.height*.52);await page.mouse.down();
  await page.mouse.move(box.x+box.width*.66,box.y+box.height*.58,{steps:5});await page.mouse.up();
  assert.ok(await difference(banner,await snap())>80,'drag did not orbit the actual object');
  await page.click('[data-move="back"]');
  assert.ok(await difference(banner,await snap())>150,'banner reverse is indistinguishable from printed face');
  await page.click('[data-move="reset"]');
  await page.$eval('#asset-wind',e=>{e.value='90';e.dispatchEvent(new Event('input',{bubbles:true}));});
  const windy=await snap();
  await page.evaluate(()=>new Promise(r=>{let n=0;function frame(){if(++n===12)r();else requestAnimationFrame(frame);}frame();}));
  assert.ok(await difference(windy,await snap())>18,'cloth did not move in the wind');
  await page.click('[data-move="in"]');await page.click('#asset-copy');
  assert.equal(await page.evaluate(()=>window.stadium.stage.renderer.info.render.frame),stadiumFrame,'stadium is rendering underneath the inspector');
  assert.equal(Number(new URL(page.url()).searchParams.get('assetPose').split(',')[3]),.9);
  const saved=page.url();
  await page.click('[data-asset="hapoel-red-athlete-flag"]');
  await model('hapoel-red-athlete-flag');
  assert.equal(new URL(page.url()).searchParams.has('assetPose'),false);
  await page.click(`[data-asset="${id}"]`);
  await model(id);
  const shirt=await snap();await page.click('[data-move="back"]');
  assert.ok(await difference(shirt,await snap())>100,'shirt does not turn over');
  assert.equal(await page.$eval('#asset-wind-label',el=>el.hidden),true);
  await page.click('#asset-view-source');
  await loaded();
  assert.equal(new URL(page.url()).searchParams.get('asset'), id);
  assert.equal(new URL(page.url()).pathname, deep.pathname);
  assert.equal(new URL(page.url()).searchParams.get('light'), 'night');
  assert.match(await page.$eval('#asset-size', el => el.textContent), /116 × 74/);
  await page.select('#asset-zoom', '1');
  assert.deepEqual(await page.$$eval('#asset-comparison img', els => els.map(el => el.getBoundingClientRect().width)), [217, 116]);
  await page.click('#asset-texture summary');
  await page.waitForFunction(() => document.querySelector('#asset-template img')?.naturalWidth === 512);
  await page.click('#asset-texture summary');
  await page.select('#asset-zoom', '0');
  const shared = page.url();
  const listings=()=>page.$$eval('#asset-list button',rows=>rows.map(b=>b.dataset.asset));
  const prepared=await listings();
  assert.deepEqual([...prepared].sort(),[...new Set([...shirts,...cloth,...accessories].map(a=>a.id))].sort());
  for(const asset of prepared){
    await page.click(`#asset-list [data-asset="${asset}"]`);
    if(await page.$eval('#asset-model',e=>e.hidden))await page.click('#asset-view-model');
    await model(asset);
  }
  await page.select('#asset-kind','hat');
  const beanie='uh-archive-2007-2008-uhta-beanie';
  assert.deepEqual(await listings(),[beanie]);await model(beanie);
  const knit=await snap();
  await page.select('#asset-kind','scarf');
  await model('uh-shop-graffiti');const graffiti=await snap();
  await page.click('#asset-list [data-asset="uh-shop-no-money"]');await model('uh-shop-no-money');
  assert.ok(await difference(graffiti,await snap())>30,'Different scarves display the same texture');
  assert.ok(await difference(knit,graffiti)>150,'Beanie and scarf models look identical');
  await page.select('#asset-kind','');
  const before=page.url();
  const rect=()=>page.$eval('#asset-library',el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height];});
  const originalRect=await rect();
  // Search must not start loading a different model on every keystroke or
  // shrink and recenter the inspector, even when there are zero hits.
  await page.type('#asset-search',ref.name);
  assert.deepEqual(await listings(),[]);
  assert.match(await page.$eval('#asset-match-count',e=>e.textContent),/No matching 3D models/);
  assert.equal(page.url(),before);assert.deepEqual(await rect(),originalRect);
  await model('uh-shop-no-money');
  const readyShirt=bank.categories.shirt.find(a=>a.id==='uh-shop-graffiti-red');
  const photo=readyShirt.images[0];
  await page.$eval('#asset-search',el=>{el.value='';el.dispatchEvent(new Event('input'));});
  await page.type('#asset-search',readyShirt.id);await page.keyboard.press('Enter');await model(readyShirt.id);
  const publisherOrigin=new URL(photo.imageUrl).origin;
  await page.setRequestInterception(true);
  page.on('request',r=>new URL(r.url()).origin===publisherOrigin ? r.abort() : r.continue());
  await page.click('#asset-view-source');
  assert.equal(await page.$eval('#asset-photos a',a=>a.href),photo.imageUrl);
  assert.equal(await page.$eval('#asset-photos a:nth-of-type(2)',a=>a.href),new URL(photo.sourcePage).href);
  assert.ok((await page.$eval('#asset-photos figcaption',e=>e.textContent)).includes(photo.credit));
  const local=await page.$eval('#asset-photos figure:first-child img',e=>e.getAttribute('src')).catch(()=>null);
  if(local?.startsWith('/asset-sources/web/')){
    await page.waitForFunction(w=>document.querySelector('#asset-photos img')?.naturalWidth===w,{},photo.width);
  }else{
    await page.waitForFunction(()=>document.querySelector('#asset-photos .al-stage')?.textContent==='Image unavailable');
    assert.ok(!req.some(path=>path.startsWith('/asset-sources/web/')&&/\.(png|jpe?g)$/i.test(path)),'Production requested an unpublished bank path');
  }
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#asset-library').open && !new URL(location.href).searchParams.has('asset'));
  await page.waitForFunction(previous=>window.stadium.stage.renderer.info.render.frame>previous,{},stadiumFrame);
  assert.equal(new URL(page.url()).pathname, deep.pathname);
  const oldReference=new URL(deep);oldReference.searchParams.set('asset',ref.id);oldReference.searchParams.set('assetView','source');
  await page.goto(oldReference.href);await page.waitForFunction(()=>document.querySelector('#asset-status').textContent.includes('no 3D model yet'));
  assert.equal(await page.$eval('#asset-detail',el=>el.hidden),true);
  assert.ok(!(await listings()).includes(ref.id));assert.equal(await page.$('#asset-photos img'),null);
  const aliasURL=new URL(deep);aliasURL.searchParams.set('asset','uh-archive-2009-2010-ten-years-shirt');
  aliasURL.searchParams.set('assetPose','1,1.2,0.8,0');
  await page.goto(aliasURL.href);await model('uh-ten-years-black');await ready();
  assert.equal(new URL(page.url()).searchParams.get('asset'),'uh-ten-years-black');
  assert.equal(new URL(page.url()).searchParams.get('assetPose'),'1,1.2,0.8,0');
  await page.setViewport({width: 390, height: 844});
  await page.goto(shared);
  await loaded();
  await ready();
  assert.ok(await page.$eval('#asset-library', el => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1));
  await page.goto(saved);await model('hapo-hell-2019');await ready();
  assert.equal(await page.$eval('#asset-wind',e=>e.value),'90');
  assert.ok(await page.$eval('#asset-library',el=>el.scrollWidth<=el.clientWidth+1));
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.querySelector('#asset-stage canvas')&&!new URL(location.href).searchParams.has('assetPose'));
  await page.setViewport({width:844,height:390,hasTouch:true,deviceScaleFactor:1});
  await page.goto(deep.href);await ready();
  await page.click('#dock button:nth-child(2)');
  await page.click('#dock-sheet ::-p-text(Asset library)');
  await model('hapo-hell-2019');
  assert.deepEqual(errors, []);
  console.log(`Passed: all ${prepared.length} listed items rendered in 3D; no photo-only entries, stable search/layout, source credits, alias links, pose/wind, teardown and mobile links.`);
} finally {
  await browser.close();
}
