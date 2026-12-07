/**
 * Export every seat's 3D position (pitch frame, metres) for the Python tifo tools.
 *
 *   npx tsx scripts/export-seats.ts [stadium=bloomfield]
 *
 * Writes stadiums/<id>/derived/seats3d.json:
 *   { stadium, count, ids: ["314-12-7", …], stand: ["north", …],
 *     position: [x0,y0,z0, x1,…]  (tread height, cm-rounded), facing: [fx0,fz0, …],
 *     obstacles: [{ id, kind: 'stage', footprint: [[x,z]×4], top }] }
 * The order is the app's SeatStore order, so per-seat arrays built from it (tifo colour maps)
 * index straight into the renderer's seat instances.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { StadiumSpec } from '../src/spec/types';
import { buildSeatStore, seatId, type SeatPlanFile } from '../src/geometry/seatplan';
import { detectVomitories } from '../src/geometry/vomitories';
import { capoFrame } from '../src/geometry/capo-platform';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const id = process.argv[2] ?? 'bloomfield';
const dir = path.join(root, 'stadiums', id);
const spec = JSON.parse(fs.readFileSync(path.join(dir, 'stadium.json'), 'utf8')) as StadiumSpec;
const plan = JSON.parse(fs.readFileSync(path.join(dir, spec.seatPlan.file), 'utf8')) as SeatPlanFile;
const store = buildSeatStore(spec, plan);

const r2 = (v: number) => Math.round(v * 100) / 100;

// Things in the stands that a banner draped over the crowd has to clear: the capo stage(s).
const voms = detectVomitories(spec, store);
const obstacles = (spec.structures.stages ?? []).flatMap((st) => {
  const cands = voms.filter((v) => v.entrance === st.entrance);
  const v = cands.sort((a, b) => Math.hypot(a.mouth[0] - st.near[0], a.mouth[2] - st.near[1]) - Math.hypot(b.mouth[0] - st.near[0], b.mouth[2] - st.near[1]))[0];
  if (!v) return [];
  const [fx, fz] = v.facing;
  const half = v.width / 2 + 0.45;
  const corners = [v.mouth, v.back].flatMap((p) => [
    [r2(p[0] - fz * half), r2(p[2] + fx * half)],
    [r2(p[0] + fz * half), r2(p[2] - fx * half)],
  ]);
  return [{ id: st.id, kind: 'stage', footprint: corners, top: r2(v.roofY + st.railHeight) }];
});
for (const stage of spec.structures.capoPlatforms ?? []) {
  const c=capoFrame(stage,voms);
  obstacles.push({id:stage.id,kind:'stage',footprint:c.footprint.map(p=>p.map(r2)),top:r2(c.top)});
}

const out = {
  stadium: id,
  count: store.count,
  ids: Array.from({ length: store.count }, (_, i) => seatId(store, i)),
  stand: store.stand,
  position: Array.from(store.position, r2),
  facing: Array.from(store.facing, r2),
  obstacles,
};
const file = path.join(dir, 'derived', 'seats3d.json');
fs.writeFileSync(file, JSON.stringify(out));
console.log(`${store.count} seats → ${path.relative(root, file)} (${(fs.statSync(file).size / 1e6).toFixed(1)} MB)`);
