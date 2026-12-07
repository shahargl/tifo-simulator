// Verify the actual GLBs + GPU renderer. Start `npm run dev` in this directory first.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import puppeteer from 'puppeteer-core';

const base = process.env.BASE ?? 'http://127.0.0.1:5185/';
const out = resolve(import.meta.dirname,'artifacts');
await mkdir(out,{recursive:true});
const browser = await puppeteer.launch({
  executablePath:process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless:true, args: ['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='darwin'?['--use-angle=metal']:[])],
});
try {
  const page = await browser.newPage(), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{ if (m.type()==='error' && !m.text().includes('favicon')) errors.push(m.text()); });
  await page.setViewport({width:1152,height:720,deviceScaleFactor:1});
  await page.goto(`${base}?t=7&view=front&seed=5`,{waitUntil:'load'});
  await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.ready==='true' ||
    document.querySelector('#status')?.textContent?.startsWith('Supporter lab:'), {timeout:90000});
  assert.equal(await page.$eval('#status',e=>e.textContent),'');
  const frame = () => page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  async function timing() {
    return page.evaluate(async () => {
      const times=[]; let last;
      for (let i=0;i<50;i++) {
        const now=await new Promise(r=>requestAnimationFrame(r));
        if (i>=10) times.push(now-last);
        last=now;
      }
      times.sort((a,b)=>a-b);
      return {p50ms:+times[20].toFixed(1),p95ms:+times[38].toFixed(1),label:document.querySelector('#metrics').textContent};
    });
  }
  async function capture(name) {
    await frame();
    const tag=await page.addStyleTag({content:'aside{visibility:hidden}'});
    const bytes=await page.screenshot({path:resolve(out,`${name}.jpg`),type:'jpeg',quality:90});
    await tag.evaluate(e=>e.remove());
    return Buffer.from(bytes);
  }
  const hero=await capture('supporters-front');
  const heroTime=await timing();
  await page.click('#compare');
  assert.notDeepEqual(await capture('original-front'),hero);
  const originalTime=await timing();
  console.log('Same frontal view, paused, 1152×720, headless browser (comparison only):',{heroTime,originalTime});
  await page.click('#compare');
  await page.click('#chant');
  assert.notDeepEqual(await capture('supporters-chant'),hero);
  await page.click('#chant');
  await page.select('#camera','seat');
  const seat=await capture('supporters-seat');
  await page.select('#camera','next');
  assert.notDeepEqual(await capture('supporters-next-seat'),seat);
  await page.click('#seed');
  await page.waitForFunction(()=>document.querySelector('#metrics').textContent.includes('seed 6'));
  await page.click('#crowd');
  assert.equal(await page.$eval('#crowd',e=>e.getAttribute('aria-pressed')),'true');
  await page.select('#camera','seat'); await capture('supporters-match');
  await page.click('#crowd');
  await page.setViewport({width:390,height:844,deviceScaleFactor:1});
  await page.select('#camera','wide');
  await frame();
  assert.ok(await page.$eval('aside',e=>e.scrollWidth<=e.clientWidth));
  await page.click('#pause');
  assert.equal(await page.$eval('#pause',e=>e.getAttribute('aria-pressed')),'false');
  // The comparison never textures the scene; orbit should reveal parallax and drop the photo.
  await page.setViewport({width:1152,height:720,deviceScaleFactor:1});
  await page.goto(`${base}?t=7`,{waitUntil:'load'});
  await page.waitForFunction(()=>document.querySelector('#view').dataset.ready==='true',{timeout:90000});
  assert.equal(await page.$eval('#camera',e=>e.value),'photo');
  assert.equal(await page.$eval('#crowd',e=>e.getAttribute('aria-pressed')),'true');
  const rect=await page.$eval('#view',e=>{const b=e.getBoundingClientRect();return {w:b.width,h:b.height};});
  assert.ok(Math.abs(rect.w/rect.h-2048/932)<.005);
  const first=await capture('reference-view');
  await page.$eval('#reference-file',e=>{
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="932"><rect width="100%" height="100%" fill="purple"/></svg>';
    const dt=new DataTransfer();dt.items.add(new File([svg],'test.svg',{type:'image/svg+xml'}));e.files=dt.files;
    e.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(()=>!document.querySelector('#source-image').hidden);
  assert.equal(await page.$eval('#wipe',e=>e.value),'50');
  await page.mouse.move(420,285);await page.mouse.down();await page.mouse.move(495,295,{steps:5});await page.mouse.up();
  assert.equal(await page.$eval('#source-image',e=>e.hidden),true);
  assert.notDeepEqual(await capture('reference-parallax'),first);
  await page.click('#reset-shot');
  assert.deepEqual(await capture('reference-reset'),first);
  await page.select('#camera','front');
  await page.select('#camera','photo');
  assert.deepEqual(await capture('reference-restored'),first);
  assert.deepEqual(errors,[]);
  console.log('Passed: GLBs, body A/B, chant, adjacent seats, reseed, full crowd, mobile, photo framing, local wipe, parallax, exact reset and return. Captures:',out);
} finally { await browser.close(); }
