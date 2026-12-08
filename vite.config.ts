import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';

async function ogCard(root: string, dir: string, artwork: string[], title: string, destination: string) {
  const canvas = createCanvas(1200, 630);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#090d17';
  ctx.fillRect(0, 0, 1200, 630);
  ctx.fillStyle = '#19212d';
  ctx.fillRect(46, 65, 1108, 460);
  ctx.fillStyle = '#303945';
  ctx.fillRect(46, 65, 1108, 31);
  ctx.fillStyle = '#111923';
  ctx.fillRect(70, 96, 1060, 425);
  for (let row = 0; row < 20; row++) {
    const y = 116 + row * 19;
    ctx.fillStyle = row % 2 ? '#37343e' : '#292b34';
    ctx.fillRect(82, y, 1036, 14);
    for (let seat = 0; seat < 65; seat++) {
      const x = 89 + seat * 16;
      ctx.fillStyle = (seat * 7 + row * 13) % 9 < 6 ? '#96202b' : '#c9c4bd';
      ctx.fillRect(x, y + 3, 10, 7);
    }
  }
  for (const x of [247, 444, 641, 838]) {
    ctx.fillStyle = '#111720';
    ctx.fillRect(x, 355, 60, 165);
    ctx.fillStyle = '#ddd9d2';
    ctx.fillRect(x, 355, 60, 7);
    ctx.fillStyle = '#b7b7b3';
    ctx.font = 'bold 19px sans-serif';
    ctx.fillText(String(42 + Math.round((x - 247) / 197)), x + 17, 384);
  }
  ctx.fillStyle = '#bdc3c4';
  ctx.fillRect(48, 510, 1104, 8);
  ctx.fillStyle = '#24443b';
  ctx.fillRect(0, 519, 1200, 31);

  const drawArtwork = async (name: string, x: number, y: number, maxWidth: number, maxHeight: number) => {
    const image = await loadImage(path.join(root, 'tifos', dir, name));
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    ctx.shadowColor = '#050508';
    ctx.shadowBlur = 20;
    ctx.drawImage(image, x + (maxWidth - width) / 2, y + (maxHeight - height) / 2, width, height);
    ctx.shadowBlur = 0;
  };
  if (artwork.length > 1) {
    await drawArtwork(artwork[0], 95, 155, 425, 76);
    await drawArtwork(artwork[1], 680, 155, 425, 76);
    await drawArtwork(artwork[2], 135, 389, 930, 93);
  } else {
    const wide = artwork[0].includes('banner-');
    await drawArtwork(artwork[0], wide ? 104 : 265, wide ? 385 : 107, wide ? 992 : 670, wide ? 102 : 392);
  }
  ctx.fillStyle = '#10141e';
  ctx.fillRect(0, 550, 1200, 80);
  ctx.fillStyle = '#df2835';
  ctx.fillRect(0, 550, 1200, 5);
  ctx.fillStyle = '#f6f1e9';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText(title, 55, 601, 1090);
  fs.writeFileSync(destination, canvas.toBuffer('image/png'));
}

/**
 * Stadium data lives in /stadiums and is fetched at runtime. Dev serves the
 * project root as-is; for a build, copy only what the app loads (the spec and
 * its derived/ files), never the reference photos or raw captures.
 */
function stadiumData(): Plugin {
  return {
    name: 'stadium-data',
    apply: 'build',
    closeBundle() {
      const src = path.resolve(import.meta.dirname, 'stadiums');
      const out = path.resolve(import.meta.dirname, 'dist/stadiums');
      for (const id of fs.readdirSync(src)) {
        const spec = path.join(src, id, 'stadium.json');
        if (!fs.existsSync(spec)) continue;
        fs.mkdirSync(path.join(out, id, 'derived'), { recursive: true });
        fs.copyFileSync(spec, path.join(out, id, 'stadium.json'));
        const derived = path.join(src, id, 'derived');
        for (const f of fs.existsSync(derived) ? fs.readdirSync(derived) : []) fs.copyFileSync(path.join(derived, f), path.join(out, id, 'derived', f));
        const crowds = path.join(src, id, 'crowds');
        if (fs.existsSync(crowds)) fs.cpSync(crowds, path.join(out, id, 'crowds'), { recursive: true });
      }
    },
  };
}

/**
 * Tifos live in /tifos/<id>/. The app reads tifos/index.json (generated), each tifo.json and its
 * design/ files. media/ (source videos and photos) and analysis/ (frames, poses, samples) are
 * working material for tools/tifo and are never served in a build.
 */
function tifoIndex(root: string) {
  const dir = path.join(root, 'tifos');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((id) => fs.existsSync(path.join(dir, id, 'tifo.json')))
    .flatMap((id) => {
      const t = JSON.parse(fs.readFileSync(path.join(dir, id, 'tifo.json'), 'utf8'));
      // a directory with several displays (phases) lists each as "<dir>__<phase>" (src/tifo/types.ts)
      if (t.phases?.length)
        return t.phases.map((p: { id: string; title: unknown; hidden?: boolean }) => ({
          id: `${id}__${p.id}`, dir: id, stadium: t.stadium, title: p.title, ...((t.hidden || p.hidden) && { hidden: true }),
        }));
      return [{ id, dir: id, stadium: t.stadium, title: t.title, ...(t.hidden && { hidden: true }) }];
    });
}

function tifoData(): Plugin {
  return {
    name: 'tifo-data',
    configureServer(server) {
      server.middlewares.use('/tifos/index.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(tifoIndex(import.meta.dirname)));
      });
    },
    closeBundle() {
      const out = path.resolve(import.meta.dirname, 'dist/tifos');
      const list = tifoIndex(import.meta.dirname);
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(list));
      for (const id of new Set(list.map((t) => t.dir))) {
        const src = path.resolve(import.meta.dirname, 'tifos', id);
        fs.mkdirSync(path.join(out, id), { recursive: true });
        fs.copyFileSync(path.join(src, 'tifo.json'), path.join(out, id, 'tifo.json'));
        if (fs.existsSync(path.join(src, 'design'))) fs.cpSync(path.join(src, 'design'), path.join(out, id, 'design'), { recursive: true });
        // the solved camera poses are tiny and give the "View from the video camera" preset
        const poses = path.join(src, 'analysis');
        for (const stem of fs.existsSync(poses) ? fs.readdirSync(poses) : []) {
          const pd = path.join(poses, stem, 'poses');
          if (fs.existsSync(pd)) fs.cpSync(pd, path.join(out, id, 'analysis', stem, 'poses'), { recursive: true });
        }
      }
    },
  };
}

function ogPreviews(): Plugin {
  return {
    name: 'og-previews',
    apply: 'build',
    async closeBundle() {
      const out = path.resolve(import.meta.dirname, 'dist');
      const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
      const entities: Record<string, string> = {
        '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;', "'": '&#39;',
      };
      const escape = (value: string) => value.replace(/[&"<>']/g, (c) => entities[c]);
      const publicURL = (path: string) => new URL(
        `${process.env.BASE_PATH ?? '/'}${path.slice(1)}`,
        process.env.OG_ORIGIN ?? 'https://tifo.shahar.blog',
      ).href;
      for (const entry of tifoIndex(import.meta.dirname)) {
        const spec = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'tifos', entry.dir, 'tifo.json'), 'utf8'));
        const phase = spec.phases?.find((p: { id: string }) => entry.id === `${entry.dir}__${p.id}`);
        const element = spec.elements?.find((e: { id: string; artwork?: string }) =>
          e.artwork && (!phase || phase.elements.includes(e.id)));
        if (!element?.artwork || !fs.existsSync(path.join(import.meta.dirname, 'tifos', entry.dir, element.artwork)))
          throw new Error(`Missing Open Graph artwork for ${entry.id}`);
        const title = (entry.title as { en?: string }).en ?? entry.id;
        const route = `/s/${entry.stadium}/tifos/${entry.id}/`;
        const artwork = entry.id === '2026-27-r09-vs-maccabi-haifa'
          ? ['design/banner-adom.png', 'design/banner-lavan.png', 'design/banner-balagan.png']
          : [element.artwork];
        for (const asset of artwork) {
          if (!fs.existsSync(path.join(import.meta.dirname, 'tifos', entry.dir, asset)))
            throw new Error(`Missing Open Graph artwork ${asset} for ${entry.id}`);
        }
        const image = `/og/${entry.id}.png`;
        const card = path.join(out, image.slice(1));
        fs.mkdirSync(path.dirname(card), { recursive: true });
        await ogCard(import.meta.dirname, entry.dir, artwork, title, card);
        const tags = [
          ['property', 'og:type', 'website'],
          ['property', 'og:title', `${title} — Tifo Simulator`],
          ['property', 'og:description', `Explore ${title} in the 3D tifo simulator.`],
          ['property', 'og:url', publicURL(route)],
          ['property', 'og:image', publicURL(image)],
          ['property', 'og:image:type', 'image/png'],
          ['property', 'og:image:width', '1200'],
          ['property', 'og:image:height', '630'],
          ['property', 'og:image:alt', `${title} artwork in the stadium stand`],
          ['name', 'twitter:card', 'summary_large_image'],
        ].map(([kind, name, value]) => `<meta ${kind}="${name}" content="${escape(value)}">`).join('\n    ');
        const page = html.replace('</head>', `    ${tags}\n  </head>`);
        const destination = path.join(out, route.slice(1), 'index.html');
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, page);
      }
    },
  };
}

/** GitHub Pages has no rewrites: its 404 page is the app, so a shared /s/... view link still opens. */
function spaFallback(): Plugin {
  return {
    name: 'spa-fallback',
    apply: 'build',
    closeBundle() {
      const out = path.resolve(import.meta.dirname, 'dist');
      if (fs.existsSync(path.join(out, 'index.html'))) fs.copyFileSync(path.join(out, 'index.html'), path.join(out, '404.html'));
    },
  };
}

export default defineConfig({
  // served from the root of tifo.shahar.blog; under a /<repo>/ path build with BASE_PATH=/<repo>/ (src/base-path.ts)
  base: process.env.BASE_PATH ?? '/',
  server: { port: 5173, host: '127.0.0.1' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  plugins: [stadiumData(), tifoData(), spaFallback(), ogPreviews()],
});
