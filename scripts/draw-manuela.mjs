// Draws the "STITCHED INTO MEMORY" manuela (tifos/2026-27-maccabi-stitched-into-memory) as artwork.
// Usage: node scripts/draw-manuela.mjs <out.png>   (writes the PNG and prints the cloth's size in metres)
// A REDRAW, not an extraction: the cloth is never seen whole (every photo cuts it at "MEMO", and the
// start is out of frame in most). The layout follows the photos (dark band, heavy white letters with a
// dark outline and grey shading, a yellow-and-blue checkered post at the start, between the words and
// at the end); the typeface is Arial Black, which is close but not the banner's own.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const out = process.argv[2];
const PX_PER_M = 40; // 2.5 cm per pixel
const H_M = 3.3, CAP_M = 2.3, POST_M = 2.4, GAP_M = 0.5;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
});
try {
  const page = await browser.newPage();
  const res = await page.evaluate(({ PX_PER_M, H_M, CAP_M, POST_M, GAP_M }) => {
    const words = ['STITCHED', 'INTO', 'MEMORY'];
    const em = CAP_M / 0.716 * PX_PER_M; // Arial Black cap height is 0.716 em
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = `900 ${em}px "Rockwell Extra Bold", Rockwell, "Arial Black", Arial, sans-serif`;
    const widths = words.map((w) => probe.measureText(w).width * 1.0 + w.length * 0.05 * em);
    const post = POST_M * PX_PER_M, gap = GAP_M * PX_PER_M;
    const total = post + gap + widths.reduce((a, w) => a + w + gap + post + gap, 0);
    const W = Math.ceil(total), H = Math.round(H_M * PX_PER_M);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    // the dark cloth, with a little unevenness
    g.fillStyle = '#26262a'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 1400; i++) {
      g.fillStyle = `rgba(${i % 2 ? '0,0,0' : '70,70,78'},0.05)`;
      g.fillRect(Math.random() * W, Math.random() * H, 20 + Math.random() * 140, 2 + Math.random() * 6);
    }
    const checker = (x) => {
      const n = 4, rows = 6, cw = post / n, ch = H / rows;
      for (let r = 0; r < rows; r++) for (let k = 0; k < n; k++) {
        g.fillStyle = (r + k) % 2 ? '#f2c318' : '#1f4c9e';
        g.fillRect(x + k * cw, r * ch, cw + 0.5, ch + 0.5);
      }
    };
    let x = 0;
    checker(x); x += post + gap;
    words.forEach((w, i) => {
      g.font = `900 ${em}px "Rockwell Extra Bold", Rockwell, "Arial Black", Arial, sans-serif`;
      g.textBaseline = 'alphabetic'; g.textAlign = 'left';
      const base = H / 2 + CAP_M * PX_PER_M / 2;
      g.lineJoin = 'round';
      // letter by letter, so the tracking is even
      let lx = x;
      for (const ch of w) {
        const cw = g.measureText(ch).width;
        g.lineWidth = em * 0.09; g.strokeStyle = '#0c0c0e'; g.strokeText(ch, lx, base);
        const grad = g.createLinearGradient(0, base - CAP_M * PX_PER_M, 0, base);
        grad.addColorStop(0, '#f4f4f1'); grad.addColorStop(0.55, '#dcdcd8'); grad.addColorStop(1, '#a9a9a8');
        g.fillStyle = grad; g.fillText(ch, lx, base);
        lx += cw + 0.05 * em;
      }
      x += widths[i] + gap;
      checker(x); x += post + gap;
    });
    return { url: c.toDataURL('image/png'), W, H, widthM: W / PX_PER_M, heightM: H / PX_PER_M };
  }, { PX_PER_M, H_M, CAP_M, POST_M, GAP_M });
  fs.writeFileSync(out, Buffer.from(res.url.split(',')[1], 'base64'));
  console.log(JSON.stringify({ widthM: +res.widthM.toFixed(2), heightM: +res.heightM.toFixed(2), px: [res.W, res.H] }));
} finally {
  await browser.close();
}
