// Draws the five banners and the strip of the ACAB rebuild (tifos/2026-27-gate5-acab-rebuild) as artwork.
// Usage: node scripts/draw-acab.mjs <tifo-dir> [--strip-only]   (writes into analysis/redraw/)
// A REDRAW, not an extraction. The layout is read from a visiting end's video (another stadium): five
// cloths side by side, alternating red and white grounds with the opposite colour for the letter:
// A (white on red), C (red on white), the club's crest (on red), A (red on white), B (white on red);
// below them a red strip with a white edge and the group's name. Here the crest is Hapoel's (the
// repo's own `club-fc-red-crest-flag` artwork) and the strip says ULTRAS HAPOEL. The typeface is Arial
// Black / Helvetica Bold, close to the lettering but not the cloths' own.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
const crestFile = path.resolve('public/asset-library/club-fc-red-crest-flag/artwork-950e1c604357b347.png');
const crest = 'data:image/png;base64,' + fs.readFileSync(crestFile).toString('base64');
const PX_PER_M = 80;
const PANEL_W = 7.0, PANEL_H = 6.6, GAP = 0.5, STRIP_W = 37.0, STRIP_H = 1.5;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
});
try {
  const page = await browser.newPage();
  const res = await page.evaluate(async ({ PX_PER_M, PANEL_W, PANEL_H, GAP, STRIP_W, STRIP_H, crest }) => {
    const RED = '#c8102e', WHITE = '#f3efe8', DARK = '#7d0a1c';
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = crest; });
    const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
    // cloth: the fill, long vertical folds (light and dark), a little grain
    const cloth = (g, x, y, w, h, base) => {
      g.fillStyle = base; g.fillRect(x, y, w, h);
      for (let i = 0; i < 26; i++) {
        const fx = x + rnd() * w, fw = 10 + rnd() * 40;
        const gr = g.createLinearGradient(fx, 0, fx + fw, 0);
        const a = 0.05 + rnd() * 0.08, c = rnd() < 0.5 ? '0,0,0' : '255,255,255';
        gr.addColorStop(0, `rgba(${c},0)`); gr.addColorStop(0.5, `rgba(${c},${a})`); gr.addColorStop(1, `rgba(${c},0)`);
        g.fillStyle = gr; g.fillRect(fx, y, fw, h);
      }
    };
    const W = Math.round((5 * PANEL_W + 4 * GAP) * PX_PER_M), H = Math.round(PANEL_H * PX_PER_M);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const letters = [
      { t: 'A', bg: RED, fg: WHITE }, { t: 'C', bg: WHITE, fg: RED }, { crest: true, bg: RED },
      { t: 'A', bg: WHITE, fg: RED }, { t: 'B', bg: RED, fg: WHITE },
    ];
    letters.forEach((p, k) => {
      const x = Math.round(k * (PANEL_W + GAP) * PX_PER_M), w = Math.round(PANEL_W * PX_PER_M);
      // each cloth hangs a little differently: its bottom edge is lifted a few centimetres
      const lift = [0.25, 0.1, 0.0, 0.2, 0.05][k] * PX_PER_M;
      g.save();
      g.beginPath(); g.rect(x, 0, w, H - lift); g.clip();
      cloth(g, x, 0, w, H, p.bg);
      // a trim in the other colour, 12 cm in from the edge
      const tr = 0.12 * PX_PER_M;
      g.strokeStyle = p.crest ? WHITE : p.fg; g.lineWidth = tr * 0.6;
      g.strokeRect(x + tr, tr, w - 2 * tr, H - lift - 2 * tr);
      if (p.crest) {
        // the crest cloth: the repo's red flag with the roundel, cropped to the panel
        const sx = 95, sw = 500, sy = 10, sh = 414;
        const s = Math.min(w / sw, (H - lift) / sh);
        const dx = x + (w - sw * s) / 2, dy = (H - lift - sh * s) / 2;
        // the photo's own red, so the cloth and the cropped flag meet without a seam: the crop fades out at its edges
        const tmp = document.createElement('canvas'); tmp.width = sw * s; tmp.height = sh * s;
        const t = tmp.getContext('2d');
        t.drawImage(img, sx, sy, sw, sh, 0, 0, tmp.width, tmp.height);
        const px = t.getImageData(6, 6, 1, 1).data;
        g.fillStyle = `rgb(${px[0]},${px[1]},${px[2]})`; g.fillRect(x, 0, w, H);
        g.drawImage(tmp, dx, dy);
      } else {
        g.fillStyle = p.fg;
        g.font = `900 ${H * 0.98}px "Arial Black", "Helvetica Neue", Helvetica, Arial, sans-serif`;
        g.textAlign = 'center'; g.textBaseline = 'alphabetic';
        g.lineJoin = 'round'; g.lineWidth = 5; g.strokeStyle = p.fg;
        const base = (H - lift) * 0.9;
        g.fillText(p.t, x + w / 2, base); g.strokeText(p.t, x + w / 2, base);
      }
      // a shade down the cloth, darker at the bottom
      const sh = g.createLinearGradient(0, 0, 0, H);
      sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.18)');
      g.fillStyle = sh; g.fillRect(x, 0, w, H);
      g.restore();
    });
    const banners = c.toDataURL('image/png');
    // Thin hems leave room for tall white capitals to read from the opposite stand.
    const SW = Math.round(STRIP_W * PX_PER_M), SH = Math.round(STRIP_H * PX_PER_M);
    const s = document.createElement('canvas'); s.width = SW; s.height = SH;
    const q = s.getContext('2d');
    cloth(q, 0, 0, SW, SH, RED);
    q.fillStyle = WHITE; q.fillRect(0, SH * 0.92, SW, SH * 0.08);
    q.fillRect(0, 0, SW, SH * 0.045);
    const name = 'ULTRAS HAPOEL';
    q.font = `900 ${SH}px "Arial Black", "Helvetica Neue", Helvetica, Arial, sans-serif`;
    q.letterSpacing = `${SH * 0.03}px`;
    q.textBaseline = 'alphabetic';
    const m = q.measureText(name);
    // Size and centre the painted ink, not the font's invisible line box.
    q.save();
    q.translate(SW / 2, SH * (0.045 + 0.92) / 2);
    q.scale(SW * 0.39 / (m.actualBoundingBoxLeft + m.actualBoundingBoxRight),
      SH * 0.73 / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent));
    q.fillText(name, (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2,
      (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    q.restore();
    const sh2 = q.createLinearGradient(0, 0, 0, SH); sh2.addColorStop(0, 'rgba(0,0,0,0)'); sh2.addColorStop(1, 'rgba(0,0,0,0.15)');
    q.fillStyle = sh2; q.fillRect(0, 0, SW, SH);
    return { banners, strip: s.toDataURL('image/png'), W, H, SW, SH };
  }, { PX_PER_M, PANEL_W, PANEL_H, GAP, STRIP_W, STRIP_H, crest });
  const out = path.join(dir, 'analysis', 'redraw');
  fs.mkdirSync(out, { recursive: true });
  if (!process.argv.includes('--strip-only')) fs.writeFileSync(path.join(out, 'acab.png'), Buffer.from(res.banners.split(',')[1], 'base64'));
  fs.writeFileSync(path.join(out, 'strip.png'), Buffer.from(res.strip.split(',')[1], 'base64'));
  console.log(`acab.png ${res.W}x${res.H} px = ${(res.W / PX_PER_M).toFixed(1)} x ${(res.H / PX_PER_M).toFixed(1)} m; strip.png ${res.SW}x${res.SH} px = ${(res.SW / PX_PER_M).toFixed(1)} x ${(res.SH / PX_PER_M).toFixed(1)} m`);
} finally {
  await browser.close();
}
