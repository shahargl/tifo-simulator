#!/usr/bin/env node
// Turns a captured vivenu seat map into the stadium's seat plan in the pitch frame.
//
// usage: node scripts/build-seatmap.mjs <stadiumDir>
//   reads  <stadiumDir>/reference/vivenu/event_map.json
//          <stadiumDir>/stadium.json  (seatPlan.calibration)
//   writes <stadiumDir>/derived/seatplan.json
//
// Seat map transform (verified against the vivenu-rendered SVG, exact match):
//   abs = section.xy + group.xy + R(group.rotation°) · (row.xy + seat.xy)
// Calibration maps seat-map units → pitch-frame metres using the pitch lines
// drawn in the map's background image (see stadium.json → seatPlan.calibration).
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('usage: build-seatmap.mjs <stadiumDir>');
const spec = JSON.parse(fs.readFileSync(path.join(dir, 'stadium.json'), 'utf8'));
const cal = spec.seatPlan.calibration;
const raw = JSON.parse(fs.readFileSync(path.join(dir, 'reference', 'vivenu', 'event_map.json'), 'utf8'));
const sm = raw.seatMap;
const catName = Object.fromEntries(sm.categories.map((c) => [c._id, c.name]));

// map units → metres. Goal lines at x = goalLinePx, touchlines at y = touchLinePx (background px).
const u2px = 1 / cal.unitsPerBackgroundPx;
const [gx0, gx1] = cal.goalLinesPx;
const [ty0, ty1] = cal.touchLinesPx;
const sx = spec.pitch.length / (gx1 - gx0);
const sz = spec.pitch.width / (ty1 - ty0);
const cxp = (gx0 + gx1) / 2;
const czp = (ty0 + ty1) / 2;
// +X must point to frame.plusX, +Z to frame.plusZ. cal.flipX / flipZ handle maps drawn the other way round.
const toX = (ux) => (cal.flipX ? -1 : 1) * (ux * u2px - cxp) * sx;
const toZ = (uy) => (cal.flipZ ? -1 : 1) * (uy * u2px - czp) * sz;
const r2 = (v) => Math.round(v * 100) / 100;

const sections = [];
let total = 0;
for (const layer of sm.layers) {
  for (const s of layer.sections) {
    if ((cal.excludeSections ?? []).includes(String(s.name))) continue;
    const polygon = (s.coordinates ?? []).map((p) => [r2(toX(s.x + p.x)), r2(toZ(s.y + p.y))]);
    const groups = [];
    for (const g of s.groups ?? []) {
      const a = ((g.rotation ?? 0) * Math.PI) / 180;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const rows = [];
      for (const r of g.rows ?? []) {
        const seats = [];
        for (const q of r.seats ?? []) {
          const lx = (r.x ?? 0) + (q.x ?? 0);
          const ly = (r.y ?? 0) + (q.y ?? 0);
          const ux = s.x + g.x + lx * ca - ly * sa;
          const uy = s.y + g.y + lx * sa + ly * ca;
          seats.push([String(q.seatName ?? ''), r2(toX(ux)), r2(toZ(uy)), catName[q.categoryId] ?? null]);
        }
        total += seats.length;
        rows.push({ name: String(r.name ?? ''), seats });
      }
      // direction rows run in (row +x) and toward the back (row +y), as unit vectors in the pitch frame
      const along = [ca * sx * (cal.flipX ? -1 : 1), sa * sz * (cal.flipZ ? -1 : 1)];
      const back = [-sa * sx * (cal.flipX ? -1 : 1), ca * sz * (cal.flipZ ? -1 : 1)];
      const n = (v) => {
        const l = Math.hypot(v[0], v[1]);
        return [r2(v[0] / l * 1000) / 1000, r2(v[1] / l * 1000) / 1000];
      };
      groups.push({ name: String(g.name ?? ''), rowAxis: n(along), depthAxis: n(back), rowSpacingM: r2(g.rowSpacing * u2px * Math.sqrt(sx * sz)), rows });
    }
    sections.push({ name: String(s.name), gate: s.gate ?? null, category: catName[s.categoryId] ?? null, polygon, groups });
  }
}
// ─── respacing ───────────────────────────────────────────────────────────
// The seat map draws dots packed tighter than real seats (≈0.37–0.46 m) while
// its block outlines and rows are to scale. Spread each row's seats linearly
// so they fill the row's chord across the block outline, keeping order and
// relative gaps (internal stairways), leaving `stairMargin` at each end, and
// never exceeding `maxSeatPitch`.
const stairMargin = cal.stairMargin ?? 0.55;
const maxPitch = cal.maxSeatPitch ?? 0.56;
function chordAt(poly, p, a) {
  const ts = [];
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    const ex = x2 - x1, ez = z2 - z1;
    const den = a[0] * ez - a[1] * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((x1 - p[0]) * ez - (z1 - p[1]) * ex) / den;
    const u = ((x1 - p[0]) * a[1] - (z1 - p[1]) * a[0]) / den;
    if (u >= 0 && u <= 1) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  for (let i = 0; i + 1 < ts.length; i++) if (ts[i] <= 0 && 0 <= ts[i + 1]) return [ts[i], ts[i + 1]];
  return null;
}
// Rows drawn squashed (row-to-row distance below minRowDepth) are spread back
// out along the group's depth axis, anchored at the front row — only when the
// spread rows stay clear of the next block's seats (the stretch is capped to the room available).
const squashedBelow = cal.squashedRowDepth ?? 0.55; // detect
const minRowDepth = cal.repairRowDepth ?? 0.75; // repair to
let depthFixed = 0;
for (const s of sections) {
  for (const g of s.groups) {
    const rows = g.rows.filter((r) => /^\d+$/.test(r.name) && r.seats.length).sort((a, b) => +a.name - +b.name);
    if (rows.length < 2) continue;
    const cen = (r) => [r.seats.reduce((a, q) => a + q[1], 0) / r.seats.length, r.seats.reduce((a, q) => a + q[2], 0) / r.seats.length];
    const c0 = cen(rows[0]), c1 = cen(rows[rows.length - 1]);
    const span = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]);
    const nRows = +rows[rows.length - 1].name - +rows[0].name;
    if (span / nRows >= squashedBelow || span < 1e-3) continue;
    const back = [(c1[0] - c0[0]) / span, (c1[1] - c0[1]) / span];
    let k = (minRowDepth * nRows) / span;
    // Never stretch into another block: stop 0.6 m short of the nearest foreign seat behind us.
    const lat = [-back[1], back[0]];
    let l0 = Infinity, l1 = -Infinity;
    for (const r of rows) for (const q of r.seats) {
      const l = (q[1] - c0[0]) * lat[0] + (q[2] - c0[1]) * lat[1];
      l0 = Math.min(l0, l); l1 = Math.max(l1, l);
    }
    let room = Infinity;
    for (const o of sections) {
      if (o === s) continue;
      for (const og of o.groups) for (const orow of og.rows) for (const q of orow.seats) {
        const d = (q[1] - c0[0]) * back[0] + (q[2] - c0[1]) * back[1];
        const l = (q[1] - c0[0]) * lat[0] + (q[2] - c0[1]) * lat[1];
        if (d > 0 && l >= l0 - 0.3 && l <= l1 + 0.3) room = Math.min(room, d);
      }
    }
    k = Math.min(k, (room - 0.6) / span);
    if (k <= 1.02) {
      if (process.env.DEBUG) console.log(`  depth-fix skipped ${s.name}/${g.name}: no room behind (${room.toFixed(2)} m)`);
      continue;
    }
    const moved = rows.map((r) => r.seats.map((q) => {
      const d = (q[1] - c0[0]) * back[0] + (q[2] - c0[1]) * back[1];
      return [q[1] + back[0] * d * (k - 1), q[2] + back[1] * d * (k - 1)];
    }));
    // The outline was drawn squashed too: stretch it the same way (only behind the front row).
    if (!s._stretched) {
      s.polygon = s.polygon.map(([x, z]) => {
        const d = (x - c0[0]) * back[0] + (z - c0[1]) * back[1];
        return d > 0 ? [r2(x + back[0] * d * (k - 1)), r2(z + back[1] * d * (k - 1))] : [x, z];
      });
      s._stretched = true;
    }
    rows.forEach((r, i) => r.seats.forEach((q, j) => { q[1] = r2(moved[i][j][0]); q[2] = r2(moved[i][j][1]); }));
    depthFixed++;
    if (process.env.DEBUG) console.log(`  depth-fix ${s.name}/${g.name}: ${(span / nRows).toFixed(2)} m/row × ${nRows} → ${minRowDepth}`);
  }
}
let respaced = 0;
const pitches = [];
for (const s of sections) {
  if (s.polygon.length < 3) continue;
  const byRow = new Map();
  for (const g of s.groups) for (const r of g.rows) {
    if (!byRow.has(r.name)) byRow.set(r.name, { axis: g.rowAxis, seats: [] });
    byRow.get(r.name).seats.push(...r.seats);
  }
  for (const { axis, seats } of byRow.values()) {
    if (seats.length < 2) continue;
    const cx = seats.reduce((a, q) => a + q[1], 0) / seats.length;
    const cz = seats.reduce((a, q) => a + q[2], 0) / seats.length;
    const proj = seats.map((q) => (q[1] - cx) * axis[0] + (q[2] - cz) * axis[1]);
    const lo = Math.min(...proj), hi = Math.max(...proj);
    const ch = chordAt(s.polygon, [cx, cz], axis);
    if (!ch || hi - lo < 1e-6) continue;
    const a0 = ch[0] + stairMargin, a1 = ch[1] - stairMargin;
    const drawnPitch = (hi - lo) / (seats.length - 1);
    let k = (a1 - a0) / (hi - lo);
    k = Math.min(k, maxPitch / drawnPitch);
    if (!(k > 1)) { pitches.push(drawnPitch); continue; }
    // keep the row centred on the middle of the drawn span, clamped into the chord
    let mid = (lo + hi) / 2;
    const half = ((hi - lo) * k) / 2;
    mid = Math.min(Math.max(mid, a0 + half), a1 - half);
    seats.forEach((q, i) => {
      const t = mid + (proj[i] - (lo + hi) / 2) * k;
      const off = t - proj[i];
      q[1] = r2(q[1] + axis[0] * off);
      q[2] = r2(q[2] + axis[1] * off);
    });
    pitches.push(drawnPitch * k);
    respaced++;
  }
}
pitches.sort((a, b) => a - b);

// ─── columnar output + facing ─────────────────────────────────────────────
// Facing: from a group's highest-numbered row toward its lowest (= downhill,
// toward the pitch); falls back to "toward the pitch rectangle".
const cols = { section: [], group: [], row: [], seat: [], x: [], z: [], fx: [], fz: [] };
const halfL = spec.pitch.length / 2, halfW = spec.pitch.width / 2;
sections.forEach((s, si) => {
  for (const g of s.groups) {
    const numbered = g.rows.filter((r) => /^\d+$/.test(r.name) && r.seats.length);
    let f = null;
    if (numbered.length >= 2) {
      const lo = numbered.reduce((a, r) => (+r.name < +a.name ? r : a));
      const hi = numbered.reduce((a, r) => (+r.name > +a.name ? r : a));
      const c = (r) => [r.seats.reduce((a, q) => a + q[1], 0) / r.seats.length, r.seats.reduce((a, q) => a + q[2], 0) / r.seats.length];
      const [x0, z0] = c(hi), [x1, z1] = c(lo);
      const l = Math.hypot(x1 - x0, z1 - z0);
      if (l > 0.5) f = [(x1 - x0) / l, (z1 - z0) / l];
    }
    for (const r of g.rows) for (const q of r.seats) {
      let [fx, fz] = f ?? [0, 0];
      if (!f) {
        const tx = Math.max(-halfL, Math.min(halfL, q[1])) - q[1];
        const tz = Math.max(-halfW, Math.min(halfW, q[2])) - q[2];
        const l = Math.hypot(tx, tz) || 1;
        fx = tx / l; fz = tz / l;
      }
      cols.section.push(si); cols.group.push(g.name); cols.row.push(r.name); cols.seat.push(q[0]);
      cols.x.push(q[1]); cols.z.push(q[2]); cols.fx.push(r2(fx * 100) / 100); cols.fz.push(r2(fz * 100) / 100);
    }
  }
});

const out = {
  generatedBy: 'scripts/build-seatmap.mjs',
  source: 'vivenu seat map ' + raw.seatMapId + ' (event map updated ' + raw.updatedAt + ')',
  frame: 'pitch frame, metres (+X ' + spec.frame.plusX + ', +Z ' + spec.frame.plusZ + ')',
  scale: { xMetresPerPx: r2(sx * 1000) / 1000, zMetresPerPx: r2(sz * 1000) / 1000 },
  respacing: { groupsDepthFixed: depthFixed, squashedBelow, repairRowDepth: minRowDepth, excluded: cal.excludeSections ?? [], rowsRespaced: respaced, stairMargin, maxSeatPitch: maxPitch, medianSeatPitch: r2(pitches[pitches.length >> 1] * 1000) / 1000 },
  totalSeats: total,
  sections: sections.map((s) => ({ name: s.name, gate: s.gate, category: s.category, polygon: s.polygon })),
  seats: cols,
};
fs.mkdirSync(path.join(dir, 'derived'), { recursive: true });
fs.writeFileSync(path.join(dir, 'derived', 'seatplan.json'), JSON.stringify(out));
console.log(`${sections.length} sections, ${total} seats → ${path.join(dir, 'derived', 'seatplan.json')}`);
console.log(`depth-fixed ${depthFixed} groups; respaced ${respaced} rows, median seat pitch ${out.respacing.medianSeatPitch} m`);
console.log(`scale: ${sx.toFixed(4)} m/px along X, ${sz.toFixed(4)} m/px along Z (aspect error ${(100 * (sx / sz - 1)).toFixed(1)}%)`);
