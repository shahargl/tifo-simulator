// BASE may also point to a local production preview. Optional argument saves the None view.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist','--use-angle=metal']});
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
    await page.click(`[data-flag-asset="${asset}"]`);
    await page.waitForSelector(`#asset-stage canvas[data-asset="${asset}"]`,{visible:true});
    assert.equal(new URL(page.url()).searchParams.get('asset'),asset);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('#asset-library').open);
  }
  for(const id of ['2025-26-r01-baim-litrof','gate-4-5-streamers']){
    await page.evaluate(id=>window.stadium.applyTifo(id),id);
    const show=await state();assert(show.flags.every(([,n])=>n===0));assert.equal(show.holders.length,0);
    assert.deepEqual(show.banners,ordinary.banners);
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
  if(process.argv[2]){
    await page.waitForFunction(()=>Number(getComputedStyle(document.getElementById('loading')).opacity)===0);
    await page.screenshot({path:process.argv[2]});
  }
  await page.setViewport({width:850,height:390,isMobile:true,hasTouch:true});
  await page.goto(`${base}/s/bloomfield/views/gate45-base`);await ready();
  await page.click('#dock button');
  const openFlag=await page.waitForFunction(()=>[...document.querySelectorAll('#dock-sheet button')].find(b=>b.textContent.startsWith('Inspect:')));
  await openFlag.asElement().click();
  await page.waitForSelector(`#asset-stage canvas[data-asset="${ordinary.flags[0][0]}"]`,{visible:true});
  assert.deepEqual(errors,[]);
  console.log(`Passed: ${ordinary.holders.length} occupied flag seats, ${ordinary.flags.length} real designs; None, both tifo types, empty crowd, asset links and reload.`);
}finally{await browser.close();}
