import puppeteer from 'puppeteer-core';
// Debug helper: node scripts/probe.mjs <url> <out.png> [js-to-evaluate-before-shot]
const [url, out, js] = process.argv.slice(2);
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--enable-gpu','--ignore-gpu-blocklist','--use-angle=metal'] });
const p = await b.newPage(); await p.setViewport({ width: 1200, height: 700 });
p.on('pageerror', e => console.log('[pageerror]', e.message));
await p.goto(url); await p.waitForFunction('window.__ready===true', { timeout: 120000 });
if (js) console.log(await p.evaluate(js));
await new Promise(r => setTimeout(r, 500));
await p.screenshot({ path: out }); await b.close();
