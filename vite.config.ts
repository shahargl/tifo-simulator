import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Stadium data lives in /stadiums and is fetched at runtime. Dev serves the
 * project root as-is; for a build, copy only what the app loads (the spec and
 * its derived/ files), never the reference photos or raw captures.
 */
function stadiumData(): Plugin {
  return {
    name: 'stadium-data',
    apply: 'build',
    writeBundle({ dir }) {
      if (!dir) throw new Error('Missing stadium output directory');
      const src = path.resolve(import.meta.dirname, 'stadiums');
      const out = path.join(dir, 'stadiums');
      for (const id of fs.readdirSync(src)) {
        const spec = path.join(src, id, 'stadium.json');
        if (!fs.existsSync(spec)) continue;
        fs.mkdirSync(path.join(out, id, 'derived'), { recursive: true });
        fs.copyFileSync(spec, path.join(out, id, 'stadium.json'));
        const derived = path.join(src, id, 'derived');
        for (const f of fs.existsSync(derived) ? fs.readdirSync(derived) : []) {
          if (f === 'seats3d.json') continue; // offline camera solving, not the runtime seat plan
          fs.copyFileSync(path.join(derived, f), path.join(out, id, 'derived', f));
        }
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
          id: `${id}__${p.id}`, dir: id, stadium: t.stadium, ...(t.tenant && { tenant: t.tenant }), title: p.title, ...((t.hidden || p.hidden) && { hidden: true }),
        }));
      return [{ id, dir: id, stadium: t.stadium, ...(t.tenant && { tenant: t.tenant }), title: t.title, ...(t.hidden && { hidden: true }) }];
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
    writeBundle({ dir }) {
      if (!dir) throw new Error('Missing tifo output directory');
      const out = path.join(dir, 'tifos');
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

/**
 * GitHub Pages has no rewrites: its 404 page is the app, so a shared /s/... view link still opens.
 * For PR previews served under /pr/<N>/, GitHub Pages still serves the root /404.html on deep
 * links (/pr/<N>/s/...); bounce those into /pr/<N>/ so the PR's own bundle loads and restores the
 * path via src/base-path.ts.
 */
const PR_404_REDIRECT = `<script>!function(){var m=/^(\\/pr\\/[^/]+)(\\/.*)$/.exec(location.pathname);if(m&&m[2]!=="/"&&m[2]!=="/index.html"){try{sessionStorage.setItem("__pr_redirect",m[2]+location.search+location.hash)}catch(e){}location.replace(m[1]+"/")}}();</script>`;

function spaFallback(): Plugin {
  return {
    name: 'spa-fallback',
    apply: 'build',
    writeBundle({ dir }) {
      if (!dir) throw new Error('Missing Pages output directory');
      const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
      const fallback = (process.env.BASE_PATH ?? '/') === '/'
        ? html.replace('<head>', `<head>\n    ${PR_404_REDIRECT}`)
        : html;
      fs.writeFileSync(path.join(dir, '404.html'), fallback);
    },
  };
}

export default defineConfig({
  // served from the root of tifo.shahar.blog; under a /<repo>/ path build with BASE_PATH=/<repo>/ (src/base-path.ts)
  base: process.env.BASE_PATH ?? '/',
  server: { port: 5173, host: '127.0.0.1' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  plugins: [stadiumData(), tifoData(), spaFallback()],
});
