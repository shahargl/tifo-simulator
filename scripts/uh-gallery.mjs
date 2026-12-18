#!/usr/bin/env node
/**
 * Ultras Hapoel Gallery3 scraper & tifo-ingestion helper.
 *
 * Inspects https://www.ultrashapoel.com/gallery/index.php/football (or any album URL/slug),
 * extracts structured match metadata + captions + photo URLs, downloads reference stills to a
 * local scratch directory (outside git), and prints a draft tifo.json skeleton ready for 3D rebuild.
 *
 * Usage:
 *   node scripts/uh-gallery.mjs list [--page=1]
 *   node scripts/uh-gallery.mjs fetch <album-url-or-slug> [--out=/tmp/uh-gallery/<slug>] [--no-download]
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://www.ultrashapoel.com';
const FOOTBALL_INDEX = `${BASE}/gallery/index.php/football`;

const CLUB_SLUGS = {
  'maccabi-netanya': { en: 'Maccabi Netanya', he: 'מכבי נתניה', awayStadium: 'netanya' },
  'maccabi-haifa': { en: 'Maccabi Haifa', he: 'מכבי חיפה', awayStadium: 'sammy-ofer' },
  'maccabi-tel-aviv': { en: 'Maccabi Tel Aviv', he: 'מכבי תל אביב', awayStadium: 'bloomfield' },
  'beitar-jerusalem': { en: 'Beitar Jerusalem', he: 'בית״ר ירושלים', awayStadium: 'teddy' },
  'hapoel-jerusalem': { en: 'Hapoel Jerusalem', he: 'הפועל ירושלים', awayStadium: 'teddy' },
  'hapoel-haifa': { en: 'Hapoel Haifa', he: 'הפועל חיפה', awayStadium: 'sammy-ofer' },
  'hapoel-beer-sheva': { en: "Hapoel Be'er Sheva", he: 'הפועל באר שבע', awayStadium: 'turner' },
  'bnei-sakhnin': { en: 'Bnei Sakhnin', he: 'בני סכנין', awayStadium: 'doha' },
  'ashdod': { en: 'FC Ashdod', he: 'מ.ס. אשדוד', awayStadium: 'yud-alef' },
  'ms-ashdod': { en: 'FC Ashdod', he: 'מ.ס. אשדוד', awayStadium: 'yud-alef' },
  'kiryat-shmona': { en: 'Ironi Kiryat Shmona', he: 'עירוני קריית שמונה', awayStadium: 'kiryat-shmona' },
  'hapoel-petah-tikva': { en: 'Hapoel Petah Tikva', he: 'הפועל פתח תקווה', awayStadium: 'hamoshava' },
  'maccabi-petah-tikva': { en: 'Maccabi Petah Tikva', he: 'מכבי פתח תקווה', awayStadium: 'hamoshava' },
  'bnei-reineh': { en: 'Maccabi Bnei Reineh', he: 'מכבי בני ריינה', awayStadium: 'green' },
  'ironi-tiberias': { en: 'Ironi Tiberias', he: 'עירוני טבריה', awayStadium: 'green' },
  'hapoel-hadera': { en: 'Hapoel Hadera', he: 'הפועל חדרה', awayStadium: 'netanya' },
  'hapoel-katamon': { en: 'Hapoel Jerusalem', he: 'הפועל ירושלים', awayStadium: 'teddy' },
};

function decodeHtml(str) {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html) {
  return decodeHtml(html.replace(/<[^>]+>/g, ' '));
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'tifo-simulator-gallery-ingestor/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

function parseMatchFromSlugAndMeta(slug, titleHe, descriptionHe) {
  // e.g. regel-26-27-m12-maccabi-netanya-home-5-1
  // or   regel-25-26-m01-beitar-jerusalem-home-2-1
  const seasonMatch =
    slug.match(/(\d{2})-(\d{2})/) ||
    descriptionHe.match(/עונת\s*(\d{2})[/-](\d{2})/);
  const season = seasonMatch ? `20${seasonMatch[1]}-${seasonMatch[2]}` : null;
  const seasonSlash = seasonMatch ? `20${seasonMatch[1]}/${seasonMatch[2]}` : null;

  const roundMatch =
    slug.match(/-m(\d{1,2})(?:-|$)/i) ||
    descriptionHe.match(/מחזור\s*(\d{1,2})/);
  const round = roundMatch ? Number(roundMatch[1]) : null;

  const isAway = /(?:^|-)away(?:-|$)/i.test(slug) || /\bחוץ\b/.test(descriptionHe);
  const isHome = /(?:^|-)home(?:-|$)/i.test(slug) || !isAway;

  // Score from slug trailing digits (e.g. -5-1) or description (e.g. 1:5)
  const slugScore = slug.match(/-(\d+)-(\d+)$/);
  const descScore = descriptionHe.match(/(\d+)\s*:\s*(\d+)/);
  // In Hebrew RTL descriptions ("1:5"), Hapoel's score is on the right or left depending on order;
  // slug "-home-5-1" always puts home first, away second.
  const score = slugScore
    ? `${slugScore[1]}:${slugScore[2]}`
    : descScore
      ? `${descScore[1]}:${descScore[2]}`
      : null;

  // Identify opponent from slug
  let opponentKey = null;
  for (const key of Object.keys(CLUB_SLUGS).sort((a, b) => b.length - a.length)) {
    if (slug.includes(key)) {
      opponentKey = key;
      break;
    }
  }
  const opponent = opponentKey ? CLUB_SLUGS[opponentKey] : null;

  // Fallback opponent slug between round and home/away
  const fallbackOppSlug =
    opponentKey ||
    slug
      .replace(/^regel-\d{2}-\d{2}-(?:m\d+-)?/, '')
      .replace(/-(?:home|away)(?:-\d+-\d+)?$/, '')
      .replace(/-\d+-\d+$/, '');

  const home = isHome ? 'Hapoel Tel Aviv' : opponent?.en ?? fallbackOppSlug;
  const away = isHome ? opponent?.en ?? fallbackOppSlug : 'Hapoel Tel Aviv';
  const stadium = isHome ? 'bloomfield' : opponent?.awayStadium ?? 'unknown';

  const roundTag = round != null ? `r${String(round).padStart(2, '0')}` : 'match';
  const suggestedTifoId = [
    season ?? '2026-27',
    roundTag,
    isHome ? `vs-${fallbackOppSlug}` : `away-${fallbackOppSlug}`,
  ].join('-');

  const competition = seasonSlash
    ? `Ligat Ha'Al ${seasonSlash}${round != null ? `, round ${round}` : ''}`
    : `Ligat Ha'Al${round != null ? `, round ${round}` : ''}`;

  return {
    slug,
    titleHe,
    descriptionHe,
    season,
    round,
    isHome,
    home,
    away,
    score,
    stadium,
    competition,
    suggestedTifoId,
  };
}

function existingTifoDirs() {
  const dir = path.resolve('tifos');
  if (!fs.existsSync(dir)) return new Set();
  return new Set(fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'tifo.json'))));
}

async function listAlbums(page = 1) {
  const url = page > 1 ? `${FOOTBALL_INDEX}?page=${page}` : FOOTBALL_INDEX;
  const html = await fetchText(url);
  const albums = [];
  const itemRe = /<li[^>]*class="[^"]*g-album[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = itemRe.exec(html))) {
    const block = m[1];
    const hrefM = block.match(/href="(\/gallery\/index\.php\/football\/([^"?#]+))"/i);
    if (!hrefM) continue;
    const albumUrl = `${BASE}${hrefM[1]}`;
    const slug = decodeURIComponent(hrefM[2]);
    const h2M = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const titleHe = h2M ? stripTags(h2M[1]) : slug;
    const thumbM = block.match(/<img[^>]*src="([^"]+)"/i);
    const thumb = thumbM ? (thumbM[1].startsWith('http') ? thumbM[1] : `${BASE}${thumbM[1]}`) : null;
    const meta = parseMatchFromSlugAndMeta(slug, titleHe, '');
    albums.push({ ...meta, url: albumUrl, thumb });
  }

  const existing = existingTifoDirs();
  console.log(`Found ${albums.length} albums on ${url}\n`);
  for (const a of albums) {
    const hasMatch =
      existing.has(a.suggestedTifoId) ||
      [...existing].some((id) => a.season && a.round != null && id.startsWith(`${a.season}-r${String(a.round).padStart(2, '0')}`));
    const badge = hasMatch ? '[IN MUSEUM]' : '[NEW]      ';
    console.log(`${badge} ${a.suggestedTifoId.padEnd(36)} | ${a.titleHe} | ${a.score ?? '?'} | ${a.url}`);
  }
}

function parseAlbumPage(html) {
  const h1M = html.match(/<div id="g-info"[\s\S]*?<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const descM = html.match(/<div class="g-description"[^>]*>([\s\S]*?)<\/div>/i);
  const titleHe = h1M ? stripTags(h1M[1]) : '';
  const descriptionHe = descM ? stripTags(descM[1]) : '';

  const photos = [];
  const liRe = /<li[^>]*class="[^"]*g-photo[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = liRe.exec(html))) {
    const block = m[1];
    const pageM = block.match(/<a[^>]*href="([^"]+)"[^>]*>/i);
    const imgM = block.match(/<img[^>]*src="([^"]+)"/i);
    const altM = block.match(/<img[^>]*alt="([^"]*)"/i);
    const capM = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    if (!imgM) continue;
    const thumbPath = imgM[1];
    // Gallery3 stores full-size resized JPEGs under /var/resizes/ mirroring /var/thumbs/
    const resizePath = thumbPath.replace('/var/thumbs/', '/var/resizes/');
    const resizeUrl = resizePath.startsWith('http') ? resizePath : `${BASE}${resizePath}`;
    const pageUrl = pageM ? (pageM[1].startsWith('http') ? pageM[1] : `${BASE}${pageM[1]}`) : null;
    const caption = capM ? stripTags(capM[1]) : altM ? decodeHtml(altM[1]) : '';
    photos.push({ index: photos.length + 1, caption, resizeUrl, pageUrl });
  }

  // Check if there is a next page link (?page=N)
  const nextM = html.match(/<a[^>]*href="([^"]*\?page=(\d+))"[^>]*class="[^"]*g-button[^"]*"[^>]*>[\s\S]*?next/i)
    || html.match(/<li class="g-next"[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"/i);
  const nextUrl = nextM ? (nextM[1].startsWith('http') ? nextM[1] : `${BASE}${nextM[1]}`) : null;

  return { titleHe, descriptionHe, photos, nextUrl };
}

async function fetchAlbum(input, outDirArg, download) {
  const albumUrl = input.startsWith('http') ? input : `${FOOTBALL_INDEX}/${input.replace(/^\/+/, '')}`;
  const slug = decodeURIComponent(new URL(albumUrl).pathname.split('/').filter(Boolean).pop() || 'album');

  let titleHe = '';
  let descriptionHe = '';
  const photos = [];
  const seenUrls = new Set();
  let pageUrl = albumUrl;
  const visited = new Set();

  while (pageUrl && !visited.has(pageUrl)) {
    visited.add(pageUrl);
    const html = await fetchText(pageUrl);
    const parsed = parseAlbumPage(html);
    if (!titleHe && parsed.titleHe) titleHe = parsed.titleHe;
    if (!descriptionHe && parsed.descriptionHe) descriptionHe = parsed.descriptionHe;
    let addedOnPage = 0;
    for (const p of parsed.photos) {
      const key = p.resizeUrl.split('?')[0];
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      photos.push({ ...p, index: photos.length + 1 });
      addedOnPage++;
    }
    pageUrl = addedOnPage > 0 ? parsed.nextUrl : null;
  }

  const meta = parseMatchFromSlugAndMeta(slug, titleHe, descriptionHe);
  const outDir = path.resolve(outDirArg || `/tmp/uh-gallery/${slug}`);
  fs.mkdirSync(outDir, { recursive: true });

  let exifDate = null;
  if (download) {
    for (const p of photos) {
      const ext = path.extname(new URL(p.resizeUrl).pathname) || '.jpg';
      const fileName = `${String(p.index).padStart(2, '0')}${ext}`;
      const dest = path.join(outDir, fileName);
      p.localFile = dest;
      if (!fs.existsSync(dest)) {
        const res = await fetch(p.resizeUrl, {
          headers: { 'User-Agent': 'tifo-simulator-gallery-ingestor/1.0' },
        });
        if (!res.ok) {
          console.warn(`  ! Failed ${p.index}: HTTP ${res.status} (${p.resizeUrl})`);
          continue;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(dest, buf);
      }
      if (!exifDate && fs.existsSync(dest) && /\.jpe?g$/i.test(dest)) {
        const raw = fs.readFileSync(dest).subarray(0, 65536).toString('latin1');
        const dm = raw.match(/(202\d):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/);
        if (dm) exifDate = { date: `${dm[1]}-${dm[2]}-${dm[3]}`, raw: dm[0], file: fileName };
      }
    }
  }

  const tifoDraft = {
    specVersion: '0.2',
    id: meta.suggestedTifoId,
    title: { he: meta.titleHe, en: `${meta.home} vs ${meta.away}` },
    stadium: meta.stadium,
    stands: ['north'],
    by: 'Ultras Hapoel',
    match: {
      competition: meta.competition,
      home: meta.home,
      away: meta.away,
      ...(meta.score ? { score: meta.score } : {}),
      date: exifDate?.date ?? null,
      dateNote: exifDate
        ? `From Ultras Hapoel gallery (${meta.descriptionHe || slug}) and EXIF timestamp on ${exifDate.file} (${exifDate.raw}).`
        : `From Ultras Hapoel gallery (${meta.descriptionHe || slug}). Exact match date not listed on the gallery page.`,
      kickoffLight: 'night',
    },
    summary: '',
    palette: [
      { id: 'red', color: '#dc1420', note: 'Hapoel red' },
      { id: 'white', color: '#f3f3f5', note: 'White' },
      { id: 'dark', color: '#1c1a1d', note: 'Bare crowd / gaps' },
    ],
    elements: [],
    sources: {
      photos: photos.map((p) => ({
        url: p.resizeUrl,
        pageUrl: p.pageUrl,
        caption: p.caption || undefined,
        credit: 'Ultras Hapoel Gallery',
      })),
      galleryUrl: albumUrl,
    },
  };

  const manifest = { albumUrl, fetchedAt: new Date().toISOString(), meta, photoCount: photos.length, photos, tifoDraft };
  const manifestPath = path.join(outDir, 'album.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  console.log(`Album:       ${meta.titleHe}`);
  console.log(`Description: ${meta.descriptionHe || '(none)'}`);
  console.log(`Match:       ${meta.home} vs ${meta.away} (${meta.score ?? '?'}) — ${meta.competition}`);
  console.log(`Stadium:     ${meta.stadium}`);
  console.log(`Suggested:   tifos/${meta.suggestedTifoId}/tifo.json`);
  console.log(`Photos:      ${photos.length} saved to ${outDir}`);
  console.log(`Manifest:    ${manifestPath}`);
  for (const p of photos) {
    console.log(`  [${String(p.index).padStart(2, '0')}] ${p.caption || '(no caption)'} → ${p.localFile ?? p.resizeUrl}`);
  }
}

const [cmd, ...rest] = process.argv.slice(2);
const flagVal = (name) => rest.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

if (cmd === 'list') {
  const page = Number(flagVal('page') || '1');
  await listAlbums(page);
} else if (cmd === 'fetch') {
  const target = rest.find((a) => !a.startsWith('--'));
  if (!target) {
    console.error('Usage: node scripts/uh-gallery.mjs fetch <album-url-or-slug> [--out=<dir>] [--no-download]');
    process.exit(1);
  }
  await fetchAlbum(target, flagVal('out'), !rest.includes('--no-download'));
} else {
  console.log('Usage:');
  console.log('  node scripts/uh-gallery.mjs list [--page=1]');
  console.log('  node scripts/uh-gallery.mjs fetch <album-url-or-slug> [--out=/tmp/uh-gallery/<slug>] [--no-download]');
  process.exit(cmd ? 1 : 0);
}
