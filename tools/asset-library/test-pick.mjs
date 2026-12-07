// Offline UI → real importer regression. Run: node tools/asset-library/test-pick.mjs
// CHROME can point at a local Chromium executable. All imports live in a temporary directory.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const python = path.resolve(here, '../.venv/bin/python');
const tmp = await mkdtemp(path.join(os.tmpdir(), 'test-picker-'));
const local = path.join(tmp, 'tools/asset-library'), image = path.join(tmp, 'sample with exif.jpg');
let server, browser, stopped, page;
const errors=[];
try {
  await mkdir(local, {recursive: true});
  for (const f of ['pick.py','asset.py']) await cp(path.join(here, f), path.join(local, f));
  // EXIF 6 would rotate the original JPEG 90° in a browser. Coordinates must stay 1100 × 680.
  execFileSync(python, ['-c', `
import cv2,numpy as np,struct,sys
from pathlib import Path
im=np.full((680,1100,3),(30,70,165),np.uint8)
cv2.rectangle(im,(340,220),(620,410),(10,210,90),-1)
ok,buf=cv2.imencode('.jpg',im)
exif=b'Exif\\0\\0II*\\0'+struct.pack('<IH',8,1)+struct.pack('<HHIHHI',0x112,3,1,6,0,0)
j=buf.tobytes()
j=j[:2]+b'\\xff\\xe1'+struct.pack('>H',2+len(exif))+exif+j[2:]
Path(sys.argv[1]).write_bytes(j)
assert cv2.imdecode(np.frombuffer(j,'u1'),cv2.IMREAD_COLOR).shape[:2]==(1100,680)
`, image]);
  server = spawn(python, ['-B','pick.py',image,'--no-browser','--kind','banner','--id','test-banner',
    '--name','Two words','--notes=-- dash and "quotes"'], {cwd: local, stdio: ['ignore','pipe','inherit']});
  stopped = once(server, 'exit');
  const [line] = await once(createInterface({input: server.stdout}), 'line');
  const url = line.match(/http:\/\/127\.0\.0\.1:\d+\/\S+\/$/)[0];
  browser = await puppeteer.launch({executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true});
  page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', e=>errors.push(e.message));
  await page.setViewport({width:1280,height:950,deviceScaleFactor:2});
  await page.goto(url);
  await page.waitForFunction(()=>document.querySelector('#source').textContent.includes('1100 × 680'));
  const text = sel=>page.$eval(sel, e=>e.textContent);
  const disabled = sel=>page.$eval(sel, e=>e.disabled);
  const pick = async ([x,y])=>{
    const [u,v] = await page.evaluate(([x,y])=>{
      const box=document.querySelector('#view'), stage=document.querySelector('#stage');
      const w=stage.getBoundingClientRect().width,h=stage.getBoundingClientRect().height;
      box.scrollLeft=(x+.5)*w/1100-box.clientWidth/2;box.scrollTop=(y+.5)*h/680-box.clientHeight/2;
      const r=stage.getBoundingClientRect();
      return [r.left+(x+.5)*w/1100,r.top+(y+.5)*h/680];
    },[x,y]);
    await page.mouse.click(u,v);
  };
  assert.deepEqual(await page.$$eval('#kind option', opts=>opts.map(o=>o.value).sort()),
    ['banner','flag','hat','scarf','shirt']);
  const quad=[[344,224],[613,245],[600,402],[356,385]], swatch=[989,621];
  // Exercise fit, zoom, non-zero scroll, undo and reset, then recover the selection.
  await pick(quad[0]); await page.click('#actual'); await page.click('#plus');
  await pick(quad[1]); await page.click('#undo'); await pick(quad[1]);
  await pick(quad[2]);await pick(quad[3]);await pick(swatch);
  await page.click('#reset');assert(await disabled('#save'));await page.click('#undo');
  assert.equal(await disabled('#save'),false);
  await page.waitForFunction(()=>document.querySelector('#preview').naturalWidth>0);
  await page.click('#ref');await pick([814,530]);assert(await disabled('#save'));
  await pick([332,211]);
  const recipePath=path.join(tmp,'asset-sources/test-banner/recipe.json');
  assert.equal(await disabled('#save'),false,await text('#details'));
  await page.select('#extract', 'ink');
  await page.type('#provenance', 'Fixture source');
  await page.type('#rights', 'Fixture rights');
  assert(await page.$eval('#form', f=>f.reportValidity()),'Metadata form must be valid');
  await page.click('#save');await page.waitForFunction(()=>/^(Imported|Import failed|Could not)/.test(document.querySelector('#result').textContent));
  assert.match(await text('#result'),/^Imported test-banner\./);
  const recipe=JSON.parse(await readFile(recipePath));
  assert.deepEqual(recipe.quad,quad);assert.deepEqual(recipe.swatch,swatch);
  assert.deepEqual(recipe.reference,[332,211,815,531]);assert.equal(recipe.notes,'-- dash and "quotes"');
  assert.equal(recipe.extraction,'ink');assert.equal(recipe.provenance,'Fixture source');assert.equal(recipe.rights,'Fixture rights');
  const {assets:[asset]}=JSON.parse(await readFile(path.join(tmp,'public/asset-library/catalog.json')));
  assert((await text('#color')).startsWith(asset.baseColor));assert.equal(asset.kind,'banner');
  assert.deepEqual(asset.sourceSize,[1100,680]);
  await page.click('#save');await page.waitForFunction(()=>document.querySelector('#result').textContent.includes('already exists'));
  assert.deepEqual(JSON.parse(await readFile(recipePath)),recipe);
  await page.click('#ref');await pick([360,250]);await pick([480,365]);
  assert(await disabled('#save'),'A reference that clips the artwork cannot be imported');
  await page.click('#clear');await page.select('#kind','scarf');
  await page.locator('#id').fill('test-scarf');
  await page.click('#save');await page.waitForFunction(()=>document.querySelector('#result').textContent.startsWith('Imported test-scarf.'));
  const second=JSON.parse(await readFile(path.join(tmp,'asset-sources/test-scarf/recipe.json')));
  assert.equal(second.kind,'scarf');assert.deepEqual(second.reference,[344,224,614,403]);
  execFileSync(python,['asset.py','check'],{cwd:local});
  assert.deepEqual(errors,[]);
  console.log('Passed: EXIF raster, fit/zoom/scroll picks, undo/reset, preview, swatch, reference, real import, duplicate ID and reproducibility.');
} catch (error) {
  if(page) console.error(await page.evaluate(()=>['prompt','details','result'].map(i=>document.getElementById(i)?.textContent)), errors);
  throw error;
} finally {
  if(browser) await browser.close();
  if(server && server.exitCode===null){server.kill();await stopped}
  await rm(tmp,{recursive:true,force:true});
}
