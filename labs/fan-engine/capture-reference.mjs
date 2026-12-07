// Capture the model alone. The comparison never includes a reference overlay.
// npm run capture -- old 'view=seat&crowd=1&seed=6&t=7'
import puppeteer from 'puppeteer-core';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';

const [label='candidate',params='cam=photo&ui=0'] = process.argv.slice(2);
if (!/^[\w-]+$/.test(label)) throw Error('Use an alphanumeric capture label');
const out = path.join(import.meta.dirname,'artifacts','comparison');
await mkdir(out,{recursive:true});
const browser = await puppeteer.launch({
  executablePath:process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless:true,args:['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='darwin'?['--use-angle=metal']:[])],
});
try {
  const page=await browser.newPage();
  const errors=[];
  const record=m=>{errors.push(m);console.error(m);};
  page.on('pageerror',e=>record(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('favicon')) record(m.text());});
  await page.setViewport({width:2048,height:932,deviceScaleFactor:1});
  const native=new URLSearchParams(params).has('cam');
  await page.goto(`${process.env.BASE ?? `http://127.0.0.1:${native?5173:5185}`}/?${params}`,{waitUntil:'load'});
  await page.waitForFunction((native)=>{const d=document.querySelector('#view')?.dataset;
    return native?d?.photoReady==='true'&&window.__ready:d?.ready==='true';},{timeout:90000},native);
  await page.addStyleTag({content:'aside,#loading,#status,#comparison,#source-image,#photo-overlay{display:none!important}'});
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const dest=path.join(out,`${label}.png`);
  if(errors.length)throw Error(errors.join('\n'));
  await page.screenshot({path:dest});
  const report=await page.$eval('#view',e=>e.dataset.blocking);
  if (report) console.log(report);
  console.log(dest);
} finally { await browser.close(); }
