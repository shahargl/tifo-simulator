#!/usr/bin/env node
// Fetches the buildings, pitches and stadium ways around a point from the main OSM API and
// writes them in the shape of an Overpass `out geom;` dump, which scripts/osm-to-frame.mjs reads.
// Use it when the Overpass servers are unavailable.
//
// usage: node scripts/fetch-osm.mjs <stadiumDir> <lat> <lon> [radiusMetres=400]
//   writes <stadiumDir>/reference/osm_<id>.json
//
// Data © OpenStreetMap contributors, ODbL 1.0.
import fs from 'node:fs';
import path from 'node:path';

const [dir, latS, lonS, radiusS = '400'] = process.argv.slice(2);
if (!dir || !latS || !lonS) {
  console.error('usage: fetch-osm.mjs <stadiumDir> <lat> <lon> [radiusMetres]');
  process.exit(1);
}
const lat = Number(latS), lon = Number(lonS), radius = Number(radiusS);
const mLat = 110540, mLon = 111320 * Math.cos((lat * Math.PI) / 180);
const dLat = radius / mLat, dLon = radius / mLon;
const bbox = [lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((v) => v.toFixed(5)).join(',');
const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${bbox}`;
const r = await fetch(url, { headers: { 'User-Agent': 'tifo-simulator research' } });
if (!r.ok) throw new Error(`${r.status} ${url}`);
const raw = await r.json();

const nodes = new Map(raw.elements.filter((e) => e.type === 'node').map((e) => [e.id, e]));
const near = (n) => Math.hypot((n.lat - lat) * mLat, (n.lon - lon) * mLon) <= radius;
const elements = [];
for (const w of raw.elements) {
  if (w.type !== 'way') continue;
  const t = w.tags ?? {};
  if (!(t.building || /^(pitch|stadium)$/.test(t.leisure ?? ''))) continue;
  // the bbox can cut a way; keep only ways whose every node came back
  if (!w.nodes.every((id) => nodes.has(id))) continue;
  const geometry = w.nodes.map((id) => ({ lat: nodes.get(id).lat, lon: nodes.get(id).lon }));
  if (!geometry.some(near)) continue;
  elements.push({ type: 'way', id: w.id, nodes: w.nodes, geometry, tags: t });
}
const out = path.join(dir, 'reference', `osm_${path.basename(path.resolve(dir))}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({
  version: 0.6,
  generator: `scripts/fetch-osm.mjs (${url})`,
  osm3s: { timestamp_osm_base: new Date().toISOString(), copyright: 'The data included in this document is from www.openstreetmap.org. The data is made available under ODbL.' },
  elements,
}));
console.log(`${elements.length} ways (${elements.filter((e) => e.tags.building).length} buildings) → ${out}`);
