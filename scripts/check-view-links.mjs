// Run with the main simulator running. BASE can also point to a production preview.
import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';

const origin = new URL(process.env.BASE || 'http://127.0.0.1:5173').origin;
const tifo = '2025-26-r01-baim-litrof';
const browser = await launchBrowser();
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
  const expected=await eye();
  await open('/s/bloomfield/views/photo?ui=0');
  assert.equal(await page.$('#panel'),null);
  assert.deepEqual(await eye(),expected,'legacy and nested links use the same camera despite animated supporters');
  await page.keyboard.press('Escape');
  await select('cam','north'); // retired panorama links now open From 4–5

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

  await page.click('[data-cam="north"]');
  // Camera bounds can add a pose to the preset. It must survive a clean-link round trip.
  await page.waitForFunction(()=>new URL(location.href).searchParams.get('cam')==='north');
  await page.$eval('#share-clean',el=>{el.checked=true;});
  const clean=await copy();assert.equal(clean.searchParams.get('ui'),'0');
  const north=await eye();
  await open(clean.href);assert.equal(await page.$('#panel'),null);
  assert.ok((await eye()).every((n,i)=>Math.abs(n-north[i])<.015),'clean link restored a different camera');
  await page.keyboard.press('Escape');
  await select('tifo',tifo);await select('cam','north');await select('light','night');
  assert.ok(!new URL(page.url()).searchParams.has('ui'),'restoring the panel should make the URL editable again');
  assert.deepEqual(errors,[]);
  console.log('Verified legacy framing, nested tifo, restored custom orbit, empty crowd, clean links and clipboard fallback.');
} finally { await browser.close(); }
