// BASE may also point to a local production preview. Optional argument saves the None view.
import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';
const browser=await launchBrowser();
try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(/Shader Error|VALIDATE_STATUS|flag .* omitted/i.test(m.text()))errors.push(m.text());});
  await page.setViewport({width:1440,height:820});
  const base=(process.env.BASE??'http://127.0.0.1:5173').replace(/\/$/,'');
  await page.goto(`${base}/s/bloomfield/views/gate45-base`);
  const ready=()=>page.waitForFunction(()=>window.__ready,{timeout:90000});await ready();
  const state=()=>page.evaluate(()=>{
    const w=window.stadium,scene=w.stage.scene;
    return {
      flags:w.spec.matchdayFlags.designs.map(f=>[f.asset,scene.getObjectByName(`crowd-matchday-flag:${f.asset}`)?.count]),
      expected:w.spec.matchdayFlags.designs.map(f=>[f.asset,f.seats.length]),
      banners:w.spec.structures.standBanners.map(f=>scene.getObjectByName(f.id)).map(m=>[m.uuid,m.parent.visible&&m.visible]),
      holders:w.crowd.fans().filter(f=>f.flagAsset).map(f=>[f.seat,f.flagAsset]),
      plain:scene.getObjectByName('crowd-flags').count,
      none:document.querySelector('[data-tifo=""]')?.classList.contains('on')
    };
  });
  const ordinary=await state();
  assert(ordinary.none);assert.deepEqual(ordinary.flags,ordinary.expected);assert.equal(ordinary.plain,0);
  assert(ordinary.holders.length>0&&ordinary.banners.every(([,visible])=>visible));
  for(const [asset] of ordinary.flags){
    await page.click('#open-assets');
    await page.waitForSelector(`#asset-list button[data-asset="${asset}"]`);
    await page.click(`#asset-list button[data-asset="${asset}"]`);
    await page.waitForSelector(`#asset-stage canvas[data-asset="${asset}"]`,{visible:true});
    assert.equal(new URL(page.url()).searchParams.get('asset'),asset);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('#asset-library').open);
  }
  for(const id of ['2025-26-r01-baim-litrof','gate-4-5-streamers']){
    await page.evaluate(id=>window.stadium.applyTifo(id),id);
    const show=await state();assert(show.flags.every(([,n])=>n===0));assert.equal(show.holders.length,0);
    const covered=id==='2025-26-r01-baim-litrof' ? ['north-100-anti','north-ussishkin'] : [];
    const ids=await page.evaluate(()=>window.stadium.spec.structures.standBanners.map(f=>f.id));
    assert.deepEqual(show.banners,ordinary.banners.map(([uuid],i)=>[uuid,!covered.includes(ids[i])]));
    await page.click('[data-tifo=""]');const restored=await state();assert.deepEqual(restored,ordinary);
  }
  await page.evaluate(()=>window.stadium.applyTifo('missing-home-display'));
  assert.deepEqual(await state(),ordinary,'an unavailable display must restore the ordinary flags');
  await page.click('[data-crowd="none"]');
  const empty=await state();assert(empty.flags.every(([,n])=>n===0));assert.deepEqual(empty.banners,ordinary.banners);
  const view=new URL(`${base}/s/bloomfield/views/gate45-base`);
  view.searchParams.set('ui','0');
  if(process.env.POSE)view.searchParams.set('pose',process.env.POSE);
  await page.goto(view.href);await ready();
  assert.deepEqual((await state()).holders,ordinary.holders);
  const historical=await browser.newPage();
  try {
    await historical.goto(`${base}/s/bloomfield/tifos/2026-27-gate5-acab-rebuild`);
    await historical.waitForFunction(()=>window.__ready,{timeout:90000});
    const loadedPrints=()=>historical.evaluate(()=>window.stadium.spec.matchdayFlags.designs.map(({asset})=>
      performance.getEntriesByType('resource').some(r=>r.name.includes(`/asset-library/${asset}/`)&&!r.name.endsWith('mount.json'))));
    assert((await loadedPrints()).every(v=>!v),'historical display downloaded ordinary flags');
    await historical.evaluate(()=>window.stadium.applyTifo(''));
    assert((await loadedPrints()).every(Boolean),'returning to None must load the deferred designs');
    assert.deepEqual(await historical.evaluate(()=>window.stadium.crowd.fans().filter(f=>f.flagAsset).map(f=>[f.seat,f.flagAsset])),ordinary.holders);
  } finally {await historical.close();}
  if(process.argv[2]){
    await page.waitForFunction(()=>Number(getComputedStyle(document.getElementById('loading')).opacity)===0);
    await page.screenshot({path:process.argv[2]});
  }
  await page.setViewport({width:850,height:390,isMobile:true,hasTouch:true});
  await page.goto(`${base}/s/bloomfield/views/gate45-base`);await ready();
  await page.click('#dock button:nth-child(2)');
  const openFlag=await page.waitForFunction(()=>[...document.querySelectorAll('#dock-sheet button')].find(b=>b.textContent.startsWith('Asset library')));
  await openFlag.asElement().click();
  await page.waitForSelector(`#asset-list button[data-asset="${ordinary.flags[0][0]}"]`);
  await page.$eval(`#asset-list button[data-asset="${ordinary.flags[0][0]}"]`,b=>b.click());
  await page.waitForSelector(`#asset-stage canvas[data-asset="${ordinary.flags[0][0]}"]`,{visible:true});
  assert.deepEqual(errors,[]);
  console.log(`Passed: ${ordinary.holders.length} occupied flag seats, ${ordinary.flags.length} real designs; None, both tifo types, empty crowd, asset links and reload.`);
}finally{await browser.close();}
