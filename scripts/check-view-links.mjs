// Run with the main simulator running. BASE can also point to a production preview.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const origin = new URL(process.env.BASE || 'http://127.0.0.1:5173').origin;
const tifo = '2025-26-r01-baim-litrof';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--enable-gpu','--ignore-gpu-blocklist', ...(process.platform==='darwin'?['--use-angle=metal']:[])],
});
try {
  const page = await browser.newPage(), errors=[];
  page.setDefaultTimeout(75000);
  page.on('pageerror', e=>errors.push(String(e)));
  await page.setViewport({width:1152,height:720,deviceScaleFactor:1});
  const open = async path => {
    await page.goto(new URL(path, origin).href,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__ready);
    await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('#loading')).opacity)===0);
  };
  const select = (attr,value) => page.waitForSelector(`[data-${attr}="${value}"].on`);
  const eye = () => page.evaluate(()=>[...window.stadium.stage.camera.position.toArray(),
    ...window.stadium.stage.controls.target.toArray(),window.stadium.stage.camera.fov]);
  // Capture what was sent to the clipboard, or check the actual manual-copy input on denial.
  const copy = async (denied=false) => {
    await page.evaluate(fail=>{
      window.copied='';
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{
        if(fail) throw Error('Clipboard unavailable'); window.copied=text;
      }}});
    },denied);
    await page.click('#share-view');
    return new URL(await page.evaluate(()=>window.copied || document.getElementById('share-url').value));
  };

  await open('/?cam=photo&ui=0');
  const clip={x:390,y:200,width:430,height:240};
  const expected=Buffer.from(await page.screenshot({clip}));
  await open('/s/bloomfield/views/photo?ui=0');
  assert.equal(await page.$('#panel'),null);
  assert.ok(expected.equals(Buffer.from(await page.screenshot({clip}))), 'legacy and nested shot must render the same pixels');

  await open(`/s/bloomfield/tifos/${tifo}?light=night&mode=gate`);
  await select('tifo',tifo); await select('light','night'); await select('mode','gate');
  assert.equal((await copy()).searchParams.get('cam'),null,'bare tifo route uses its video camera');
  await page.click('[data-crowd="none"]'); await select('crowd','none');
  await page.mouse.move(800,390);await page.mouse.down();await page.mouse.move(860,410,{steps:5});await page.mouse.up();
  await page.waitForFunction(()=>location.search.includes('pose=')&&location.search.includes('crowd=none'));
  const shared=await copy(true);
  assert.equal(shared.pathname,`/s/bloomfield/tifos/${tifo}`); assert.ok(shared.searchParams.get('pose'));
  const pose=shared.searchParams.get('pose').split(',').map(Number);
  await open(shared.href);
  await select('tifo',tifo);await select('light','night');await select('mode','gate');await select('crowd','none');
  assert.ok((await eye()).every((n,i)=>Math.abs(n-pose[i])<.015),'shared orbit after fresh load');
  assert.equal(await page.evaluate(()=>window.stadium.crowd.fans().length),0);

  await page.click('[data-cam="photo"]');await select('cam','photo');
  await page.click('#photo-play');await page.waitForFunction(()=>document.querySelector('#photo-play').textContent==='Pause');
  const playing=await copy();
  assert.equal(playing.searchParams.get('cam'),'photo');assert.equal(playing.searchParams.get('play'),'1');
  await open(playing.href);
  await select('cam','photo');assert.equal(await page.$eval('#photo-play',b=>b.textContent),'Pause');
  await page.click('#photo-play');await page.click('#share-clean');
  const clean=await copy();assert.equal(clean.searchParams.get('ui'),'0');assert.ok(Number(clean.searchParams.get('t'))>=7);
  assert.equal(clean.searchParams.has('play'),false);
  await page.click('[data-cam="north"]');await select('tifo',tifo);await select('light','night');
  await open(clean.href);assert.equal(await page.$('#panel'),null);
  assert.ok(await page.$('#view[data-photo-ready="true"]'));
  await page.keyboard.press('Escape');
  await select('tifo',tifo);await select('cam','photo');await select('light','night');
  assert.ok(!new URL(page.url()).searchParams.has('ui'),'restoring the panel should make the URL editable again');
  assert.deepEqual(errors,[]);
  console.log('Verified identical screenshot framing, nested tifo, restored custom orbit, empty crowd, photo playback, clean links and clipboard fallback.');
} finally { await browser.close(); }
