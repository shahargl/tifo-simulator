#!/usr/bin/env node
// Capture an offline copy of a web page and everything it loads over the network.
// usage: node scripts/capture-page.mjs <url> <outDir> [--headful] [--wait=ms]
//
// Saves: page.html (final DOM), screenshot.png, every response body under
// responses/ (named by sequence + url path), and index.json describing each.
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith('--') && /^https?:/.test(a));
const outDir = args.find((a) => !a.startsWith('--') && !/^https?:/.test(a));
const headful = args.includes('--headful');
const wait = Number((args.find((a) => a.startsWith('--wait=')) ?? '--wait=15000').split('=')[1]);
if (!url || !outDir) {
  console.error('usage: capture-page.mjs <url> <outDir> [--headful] [--wait=ms]');
  process.exit(1);
}
const respDir = path.join(outDir, 'responses');
fs.mkdirSync(respDir, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: headful ? false : 'new',
  args: ['--window-size=1600,1100', '--lang=he-IL'],
  defaultViewport: { width: 1600, height: 1100 },
  userDataDir: path.join(outDir, '.chrome-profile'),
});
const page = await browser.newPage();
const index = [];
let seq = 0;
page.on('response', async (res) => {
  const req = res.request();
  const type = req.resourceType();
  if (['media', 'font'].includes(type)) return;
  try {
    const buf = await res.buffer();
    const u = new URL(res.url());
    const ct = res.headers()['content-type'] ?? '';
    const ext = ct.includes('json') ? '.json' : ct.includes('svg') ? '.svg' : ct.includes('html') ? '.html' : ct.includes('javascript') ? '.js' : ct.includes('css') ? '.css' : ct.includes('png') ? '.png' : ct.includes('jpeg') ? '.jpg' : ct.includes('webp') ? '.webp' : ct.includes('xml') ? '.xml' : '.bin';
    const name = `${String(++seq).padStart(4, '0')}_${(u.hostname + u.pathname).replace(/[^\w.-]+/g, '_').slice(0, 120)}${ext}`;
    fs.writeFileSync(path.join(respDir, name), buf);
    index.push({ seq, name, url: res.url(), status: res.status(), type, method: req.method(), contentType: ct, bytes: buf.length, postData: req.postData()?.slice(0, 2000) });
  } catch {
    /* redirects / preflights have no body */
  }
});

await page.goto(url, { waitUntil: 'networkidle2', timeout: 90000 }).catch((e) => console.error('goto:', e.message));
await new Promise((r) => setTimeout(r, wait));
fs.writeFileSync(path.join(outDir, 'page.html'), await page.content());
await page.screenshot({ path: path.join(outDir, 'screenshot.png'), fullPage: false });
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 1));
console.log(`final url: ${page.url()}`);
console.log(`title: ${await page.title()}`);
console.log(`${index.length} responses saved`);
for (const r of index.filter((r) => /json|svg|xml/.test(r.contentType)).sort((a, b) => b.bytes - a.bytes).slice(0, 25))
  console.log(String(r.bytes).padStart(9), r.status, r.method, r.url.slice(0, 140));
await browser.close();
