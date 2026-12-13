// Draws the vertical "MACCABI 1906" banner of the "STITCHED INTO MEMORY" display (tifos/2026-27-maccabi-stitched-into-memory).
// Usage: node scripts/draw-maccabi-details.mjs <banner1906.png>   (prints its size in metres)
// A REDRAW: the yellow cloth stands at the east side of the south end beside the display; the photos show
// it small and at an angle, so the lettering (MACCABI over 1906) and the blue edge bands are read roughly.
// The film strip of portraits is NOT drawn here: tools/tifo/film_strip.py builds it from broadcast crops.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const [bannerOut] = process.argv.slice(2);
const PPM = 40;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
});
try {
  const page = await browser.newPage();
  const res = await page.evaluate(({ PPM }) => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    // ── the side banner: 1.4 x 3.6 m, yellow, MACCABI over 1906 ──
    const BW = Math.round(1.4 * PPM), BH = Math.round(3.6 * PPM);
    const b = document.createElement('canvas'); b.width = BW; b.height = BH;
    const q = b.getContext('2d');
    q.fillStyle = '#f2c318'; q.fillRect(0, 0, BW, BH);
    q.fillStyle = '#1f4c9e'; q.fillRect(0, 0, BW, 5); q.fillRect(0, BH - 5, BW, 5);
    q.fillStyle = '#16346b'; q.textAlign = 'center';
    q.font = `900 ${BW * 0.2}px "Arial Black", Arial, sans-serif`;
    q.save(); q.translate(BW * 0.28, BH / 2); q.rotate(-Math.PI / 2); q.fillText('MACCABI', 0, 0); q.restore();
    q.font = `900 ${BW * 0.42}px "Arial Black", Arial, sans-serif`;
    q.save(); q.translate(BW * 0.72, BH / 2); q.rotate(-Math.PI / 2); q.fillText('1906', 0, 0); q.restore();
    return { b: { url: b.toDataURL('image/png'), W: BW, H: BH } };
  }, { PPM });
  fs.writeFileSync(bannerOut, Buffer.from(res.b.url.split(',')[1], 'base64'));
  console.log(JSON.stringify({ banner: { widthM: res.b.W / PPM, heightM: res.b.H / PPM } }));
} finally {
  await browser.close();
}
