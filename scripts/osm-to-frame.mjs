#!/usr/bin/env node
// Converts a raw Overpass dump around a stadium into the stadium's pitch frame.
//
// Pitch frame (shared by every stadium spec):
//   origin = centre spot at grass level
//   +X     = along the pitch's long axis, toward the end the spec calls `frame.plusX`
//   +Z     = across the pitch, toward the side the spec calls `frame.plusZ`
//   +Y     = up; metres
//
// usage: node scripts/osm-to-frame.mjs <stadiumDir> <pitchWayId> <stadiumWayId> <plusXBearingHint>
// e.g.   node scripts/osm-to-frame.mjs stadiums/bloomfield 852310281 1019033128 16
//
// Data © OpenStreetMap contributors, ODbL 1.0.

import fs from 'node:fs';
import path from 'node:path';

const [dir, pitchId, stadiumId, bearingHint] = process.argv.slice(2);
if (!dir || !pitchId || !stadiumId) {
  console.error('usage: osm-to-frame.mjs <stadiumDir> <pitchWayId> <stadiumWayId> [plusXBearingHintDeg]');
  process.exit(1);
}
const raw = JSON.parse(fs.readFileSync(path.join(dir, 'reference', `osm_${path.basename(path.resolve(dir))}.json`), 'utf8'));
const byId = new Map(raw.elements.map((e) => [e.id, e]));

const pitchWay = byId.get(Number(pitchId));
const stadiumWay = byId.get(Number(stadiumId));
if (!pitchWay?.geometry || !stadiumWay?.geometry) throw new Error('pitch or stadium way missing geometry');

// Local tangent plane (east, north) in metres around the pitch centre.
const pg = pitchWay.geometry.slice(0, -1);
const lat0 = pg.reduce((s, p) => s + p.lat, 0) / pg.length;
const lon0 = pg.reduce((s, p) => s + p.lon, 0) / pg.length;
const mLat = 111132.92 - 559.82 * Math.cos(2 * lat0 * Math.PI / 180) + 1.175 * Math.cos(4 * lat0 * Math.PI / 180);
const mLon = 111412.84 * Math.cos(lat0 * Math.PI / 180) - 93.5 * Math.cos(3 * lat0 * Math.PI / 180);
const en = (p) => [(p.lon - lon0) * mLon, (p.lat - lat0) * mLat];

// Long axis = mean direction of the two long edges.
const P = pg.map(en);
const edges = P.map((a, i) => {
  const b = P[(i + 1) % P.length];
  return { a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1]) };
});
const longEdges = [...edges].sort((x, y) => y.len - x.len).slice(0, 2);
const shortEdges = [...edges].sort((x, y) => x.len - y.len).slice(0, 2);
let bearings = longEdges.map(({ a, b }) => (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI);
// Fold both onto the hint hemisphere.
const hint = Number(bearingHint ?? 0);
const fold = (d) => {
  let x = ((d % 360) + 360) % 360;
  if (Math.abs(((x - hint + 540) % 360) - 180) > 90) x = (x + 180) % 360;
  return x;
};
bearings = bearings.map(fold);
const bearing = (bearings[0] + bearings[1]) / 2; // degrees clockwise from true north for +X
const br = (bearing * Math.PI) / 180;
const ux = [Math.sin(br), Math.cos(br)]; // +X in (east, north)
const uz = [Math.cos(br), -Math.sin(br)]; // +Z = +X rotated 90° clockwise (seen from above)
const toFrame = ([e, n]) => [e * ux[0] + n * ux[1], e * uz[0] + n * uz[1]];
const r1 = (v) => Math.round(v * 10) / 10;

const outline = stadiumWay.geometry.slice(0, -1).map((p) => toFrame(en(p)).map(r1));
const grass = P.map((p) => toFrame(p).map(r1));

const context = [];
for (const e of raw.elements) {
  if (e.type !== 'way' || !e.geometry || !e.tags?.building) continue;
  const pts = e.geometry.slice(0, -1).map((p) => toFrame(en(p)).map(r1));
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  if (Math.hypot(cx, cz) < 110) continue; // the stadium itself
  const h = e.tags.height ? Number(e.tags.height) : e.tags['building:levels'] ? Number(e.tags['building:levels']) * 3.3 : null;
  context.push({ osmId: e.id, footprint: pts, height: h ? r1(h) : null, heightSource: h ? 'osm' : 'default' });
}

const out = {
  generatedBy: 'scripts/osm-to-frame.mjs',
  license: 'Data © OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright',
  osm: { pitchWay: Number(pitchId), stadiumWay: Number(stadiumId) },
  pitchCentre: { lat: +lat0.toFixed(7), lon: +lon0.toFixed(7) },
  plusXBearingDeg: +bearing.toFixed(2),
  grassRect: { length: r1((longEdges[0].len + longEdges[1].len) / 2), width: r1((shortEdges[0].len + shortEdges[1].len) / 2), corners: grass },
  stadiumOutline: outline,
  contextBuildings: context,
};
fs.mkdirSync(path.join(dir, 'derived'), { recursive: true });
fs.writeFileSync(path.join(dir, 'derived', 'osm-frame.json'), JSON.stringify(out, null, 1));
const xs = outline.map((p) => p[0]);
const zs = outline.map((p) => p[1]);
console.log(`+X bearing ${bearing.toFixed(2)}°, grass ${out.grassRect.length}×${out.grassRect.width} m`);
console.log(`outline X ${Math.min(...xs)}..${Math.max(...xs)}  Z ${Math.min(...zs)}..${Math.max(...zs)}  (${outline.length} pts)`);
console.log(`${context.length} context buildings`);
