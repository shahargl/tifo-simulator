// Native video preset, without overlays or image files. Run against an existing Vite server.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import {mkdir} from 'node:fs/promises';

const acab = '2026-27-gate5-acab-rebuild', historic = '2025-26-r01-baim-litrof';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
try {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (/Shader Error|VALIDATE_STATUS/.test(m.text())) errors.push(m.text()); });
  await page.setViewport({ width: 1276, height: 718 });
  await page.evaluateOnNewDocument(()=>{window.ms=0;performance.now=()=>window.ms});
  await page.goto(`${process.env.BASE ?? 'http://127.0.0.1:5173'}/s/bloomfield/tifos/${acab}?cam=video&light=night&ui=0`);
  await page.waitForFunction(() => window.__ready, { timeout: 120000 });
  await page.keyboard.press('Escape'); // restore the real controls removed by clean view
  await page.addStyleTag({content:'#panel,#show-bar,#view-dial{visibility:hidden!important}'});
  const samples = await page.evaluate(() => {
    const view = document.querySelector('#view'), cv = document.createElement('canvas');
    cv.width = view.width; cv.height = view.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(view, 0, 0);
    // Broad regions in the 16:9 video preset: grass away from the board, the five sheets,
    // spectators beside the pitch (not the red flag field), and open sky.
    function sample(x, y, w, h, quantile = .5, redInk = false) {
      const { data } = ctx.getImageData(x * cv.width, y * cv.height, w * cv.width, h * cv.height);
      const samples = [];
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i+1], b = data[i+2];
        if (redInk && r <= 3 * Math.max(g, b)) continue; // omit white flags, seats and most skin
        samples.push(redInk ? r : .2126 * r + .7152 * g + .0722 * b);
      }
      return Math.round(samples.sort((a,b) => a-b)[Math.floor(samples.length * quantile)]);
    }
    return {
      turf: sample(.23,.76,.30,.19), bannerWhites: sample(.375,.526,.354,.094,.9),
      redFlagChannel: sample(.21,.42,.68,.07,.5,true),
      spectators: sample(.007,.63,.072,.07), sky: sample(.3,.09,.45,.13),
    };
  });
  assert(samples.turf > 90 && samples.turf < 175, `floodlit grass: ${samples.turf}`);
  assert(samples.bannerWhites > 130, `white lettering: ${samples.bannerWhites}`);
  assert(samples.redFlagChannel > 45, `red flag ink was crushed: ${samples.redFlagChannel}`);
  assert(samples.spectators < 75 && samples.sky < 10, `crowd and sky: ${JSON.stringify(samples)}`);

  const state = () => page.evaluate(() => {
    const { stage, crowd } = window.stadium;
    const sheet = stage.scene.getObjectByName('tifo-banners') ?? stage.scene.getObjectByName('tifo-figure');
    return [stage.renderer.toneMappingExposure, sheet?.material.color.r ?? null,
      crowd.fans().some(f => f.prop === 'flag' && f.srgbFlag)];
  });
  const light = mode => page.evaluate(m => document.querySelector(`[data-light="${m}"]`).click(), mode);
  const show = id => page.evaluate(id => window.stadium.applyTifo(id), id);
  assert.deepEqual(await state(), [.85 * .55, 1.4, true]);
  await light('day'); assert.deepEqual(await state(), [.5, 1, true]);
  await light('golden'); assert.deepEqual(await state(), [.75, 1, true]);
  await light('night'); assert.deepEqual(await state(), [.85 * .55, 1.4, true]);
  const sceneState=()=>page.evaluate(()=>{
    const scene=window.stadium.stage.scene;
    const m=scene.getObjectByName('tifo-flares-left'),t=m.material.uniforms.uShow.value;
    return {t,lit:[...m.geometry.getAttribute('aIgnite').array].filter(x=>x<=t).length,
      bottom:!!(scene.getObjectByName('tifo-flares-bottom')||scene.getObjectByName('in-hand-flares-bottom'))};
  });
  const capture=async name=>{if(process.env.OUT){await mkdir(process.env.OUT,{recursive:true});await page.screenshot({path:`${process.env.OUT}/${name}.png`});}};
  const opening=await sceneState();assert.equal(opening.t,0);assert.equal(opening.bottom,false);
  await capture('opening');await page.$eval('#tifo-play',el=>el.click());
  for(const time of [3,12]){
    await page.evaluate(async t=>{
      while(window.ms<t*1000){window.ms+=125;await new Promise(r=>requestAnimationFrame(r));}
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    },time);
    const s=await sceneState();assert.equal(s.t,time);assert.ok(s.lit>opening.lit);assert.equal(s.bottom,false);
    await capture(String(time));
  }
  assert.deepEqual(await state(), [.85 * .65,1.4,true]);
  await show(historic); assert.deepEqual(await state(), [.85, 1, false]);
  await light('day'); await show(acab); assert.deepEqual(await state(), [.5, 1, true]);
  await light('night'); assert.deepEqual(await state(), [.85 * .55, 1.4, true]);
  await show(''); assert.deepEqual(await state(), [.85, null, false]);
  assert.deepEqual(errors, []);
  console.log('ACAB native pixels (0–255):', samples, '— historical show, clear and light-mode restoration passed.');
} finally {
  await browser.close();
}
