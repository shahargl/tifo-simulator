// Isolated GPU projection regression. Does not start or edit the lab's preview.
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import puppeteer from 'puppeteer-core';
const root=resolve(import.meta.dirname,'..');
const server=await createServer({root,configFile:false,logLevel:'error',
  cacheDir:resolve(import.meta.dirname,'scratch/vite-cache'),server:{host:'127.0.0.1',port:0}});
let browser;
try {
  await server.listen();
  browser=await puppeteer.launch({
    executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless:true,args:['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='darwin'?['--use-angle=metal']:[])],
  });
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror', e=>errors.push(String(e)));
  page.on('console', m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto(`${server.resolvedUrls.local[0]}calibration/check-render.html`);
  await page.waitForFunction(()=>window.outcome,{timeout:30000});
  const result=await page.evaluate(()=>window.outcome);
  assert.deepEqual(errors,[]);
  assert.ok(!result.error,result.error);
  console.log('WebGL marker reprojection residuals at 2048×932 (pixels):',result.residuals);
} finally {
  await browser?.close();
  await server.close();
}
