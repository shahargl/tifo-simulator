import { defineConfig, loadEnv, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Stadium data lives in /stadiums and is fetched at runtime. Dev serves the
 * project root as-is; for a build, copy only what the app loads (the spec and
 * its derived/ files), never the reference photos or raw captures.
 */
function stadiumIndex(root: string) {
  const src = path.join(root, 'stadiums');
  if (!fs.existsSync(src)) return [];
  return fs
    .readdirSync(src)
    .sort()
    .filter((id) => fs.existsSync(path.join(src, id, 'stadium.json')))
    .map((id) => {
      const spec = JSON.parse(fs.readFileSync(path.join(src, id, 'stadium.json'), 'utf8'));
      const posterFile = path.join(src, id, 'derived', 'poster.webp');
      const turntableFile = path.join(src, id, 'derived', 'turntable.webp');
      let seats: number | undefined;
      const planFile = path.join(src, id, 'derived', 'seatplan.json');
      if (fs.existsSync(planFile)) {
        try {
          const head = fs.readFileSync(planFile, 'utf8').slice(0, 512);
          const m = /"totalSeats"\s*:\s*(\d+)/.exec(head);
          if (m) seats = Number(m[1]);
        } catch {
          /* ignore */
        }
      }
      const defaultCrowd = spec.crowds?.[0]?.id;
      return {
        id,
        name: spec.name,
        city: spec.location?.city ?? '',
        capacity: spec.facts?.capacity ?? seats ?? 0,
        ...(seats ? { seats } : {}),
        ...(defaultCrowd ? { defaultCrowd } : {}),
        ...(spec.tenants?.length
          ? {
              tenants: spec.tenants.map((t: { id: string; name: unknown; club?: string }) => ({
                id: t.id,
                name: t.name,
                ...(t.club ? { club: t.club } : {}),
              })),
            }
          : {}),
        ...(fs.existsSync(posterFile) ? { poster: `/stadiums/${id}/derived/poster.webp` } : {}),
        ...(fs.existsSync(turntableFile) ? { turntable: `/stadiums/${id}/derived/turntable.webp` } : {}),
      };
    });
}

function stadiumData(): Plugin {
  return {
    name: 'stadium-data',
    configureServer(server) {
      server.middlewares.use('/stadiums/index.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(stadiumIndex(import.meta.dirname)));
      });
    },
    writeBundle({ dir }) {
      if (!dir) throw new Error('Missing stadium output directory');
      const src = path.resolve(import.meta.dirname, 'stadiums');
      const out = path.join(dir, 'stadiums');
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(stadiumIndex(import.meta.dirname)));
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

function inferClub(t: {
  id: string;
  tenant?: string;
  crowd?: string;
  by?: string;
  match?: { home?: string; away?: string };
}) {
  if (t.crowd?.includes('away') && t.match?.away) return t.match.away;
  if (t.tenant === 'maccabi') return 'Maccabi Tel Aviv';
  if (/maccabi tel aviv/i.test(t.by ?? '')) return 'Maccabi Tel Aviv';
  if (/ultras hapoel/i.test(t.by ?? '')) return 'Hapoel Tel Aviv';
  return t.match?.home ?? 'Unknown';
}

function inferSeason(dir: string) {
  const m = /^(\d{4})-(\d{2})-/.exec(dir);
  return m ? `${m[1]}/${m[2]}` : undefined;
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
    .sort()
    .filter((id) => fs.existsSync(path.join(dir, id, 'tifo.json')))
    .flatMap((id) => {
      const t = JSON.parse(fs.readFileSync(path.join(dir, id, 'tifo.json'), 'utf8'));
      const elementsById = new Map<string, { kind: string }>(
        (t.elements ?? []).map((e: { id: string; kind: string }) => [e.id, e]),
      );
      const season = inferSeason(id);
      const club = inferClub(t);
      const match = t.match
        ? {
            ...(t.match.competition ? { competition: t.match.competition } : {}),
            ...(t.match.home ? { home: t.match.home } : {}),
            ...(t.match.away ? { away: t.match.away } : {}),
            ...(t.match.score ? { score: t.match.score } : {}),
            ...(t.match.date !== undefined ? { date: t.match.date } : {}),
            ...(t.match.kickoffLight ? { kickoffLight: t.match.kickoffLight } : {}),
          }
        : undefined;
      const hypothetical = /hypothetical/i.test(t.match?.competition ?? '') || undefined;
      const posterFor = (phase?: string) => {
        if (phase) {
          const pf = path.join(dir, id, 'design', `poster-${phase}.webp`);
          if (fs.existsSync(pf)) return `/tifos/${id}/design/poster-${phase}.webp`;
        }
        const f = path.join(dir, id, 'design', 'poster.webp');
        return fs.existsSync(f) ? `/tifos/${id}/design/poster.webp` : undefined;
      };
      const previewFor = (phase?: string) => {
        if (phase) {
          const pf = path.join(dir, id, 'design', `preview-${phase}.mp4`);
          if (fs.existsSync(pf)) return `/tifos/${id}/design/preview-${phase}.mp4`;
        }
        const f = path.join(dir, id, 'design', 'preview.mp4');
        return fs.existsSync(f) ? `/tifos/${id}/design/preview.mp4` : undefined;
      };
      const base = {
        dir: id,
        stadium: t.stadium,
        ...(t.tenant && { tenant: t.tenant }),
        ...(t.by && { by: t.by }),
        club,
        ...(season && { season }),
        ...(match && { match }),
        ...(t.show && { hasShow: true }),
        ...(hypothetical && { hypothetical: true }),
      };
      // a directory with several displays (phases) lists each as "<dir>__<phase>" (src/tifo/types.ts)
      if (t.phases?.length)
        return t.phases.map(
          (p: { id: string; title: unknown; when?: string; stands?: string[]; elements?: string[]; hidden?: boolean }) => {
            const kinds = Array.from(
              new Set((p.elements ?? []).map((eid) => elementsById.get(eid)?.kind).filter(Boolean)),
            );
            const poster = posterFor(p.id);
            const preview = previewFor(p.id);
            return {
              ...base,
              id: `${id}__${p.id}`,
              title: p.title,
              stands: p.stands ?? t.stands,
              kinds,
              ...(p.when && { when: p.when }),
              ...(poster && { poster }),
              ...(preview && { preview }),
              ...((t.hidden || p.hidden) && { hidden: true }),
            };
          },
        );
      const kinds = Array.from(new Set((t.elements ?? []).map((e: { kind: string }) => e.kind)));
      const poster = posterFor();
      const preview = previewFor();
      return [
        {
          ...base,
          id,
          title: t.title,
          stands: t.stands,
          kinds,
          ...(poster && { poster }),
          ...(preview && { preview }),
          ...(t.hidden && { hidden: true }),
        },
      ];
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

function studioDevApi(): Plugin {
  return {
    name: 'studio-dev-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/studio/chat', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        // Re-read .env / .env.local on request so adding OPENAI_API_KEY never requires restarting Vite
        const env = loadEnv('development', import.meta.dirname, '');
        const devHeaderKey = typeof req.headers['x-openai-key'] === 'string' ? req.headers['x-openai-key'].trim() : '';
        const apiKey = devHeaderKey || env.OPENAI_API_KEY || process.env.OPENAI_API_KEY || '';
        if (!apiKey) {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'OPENAI_API_KEY is not configured', code: 'MISSING_API_KEY' }));
          return;
        }
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (body?.mode === 'reel') {
            const { directReel } = await server.ssrLoadModule('/src/studio/server/reel-handler.ts');
            const edit = await directReel(body, apiKey, env.OPENAI_MODEL || undefined);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(edit));
            return;
          }
          const mod = await server.ssrLoadModule('/src/studio/server/chat-handler.ts');
          const result = await mod.handleStudioChat(body, {
            apiKey,
            model: env.OPENAI_MODEL || process.env.OPENAI_MODEL,
          });
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'AI request failed' }));
        }
      });
    },
  };
}

export default defineConfig({
  // served from the root of tifo.shahar.blog; under a /<repo>/ path build with BASE_PATH=/<repo>/ (src/base-path.ts)
  base: process.env.BASE_PATH ?? '/',
  server: { port: 5173, host: '127.0.0.1' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  plugins: [stadiumData(), tifoData(), studioDevApi(), spaFallback()],
});
