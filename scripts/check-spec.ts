/**
 * Stadium spec checker: consistency errors + "what is still estimated" report.
 *
 *   npm run spec:check                 # every stadium under stadiums/
 *   npm run spec:check -- bloomfield   # one stadium
 *
 * Exits non-zero on errors (broken references, impossible values). Warnings and
 * the provenance report never fail the run: they are the to-do list for research.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { StadiumSpec, StandSide } from '../src/spec/types';
import { buildSeatStore, rowHeight, type SeatPlanFile } from '../src/geometry/seatplan';
import { detectVomitories } from '../src/geometry/vomitories';
import { capoFrame } from '../src/geometry/capo-platform';
import { fenceRun, type FenceRun } from '../src/geometry/supporter-fence';
import {flagHolders} from '../src/crowd/matchday-flags';
import type {CrowdProfile} from '../src/crowd/types';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const only = process.argv[2];
const ids = only ? [only] : fs.readdirSync(path.join(root, 'stadiums')).filter((d) => fs.existsSync(path.join(root, 'stadiums', d, 'stadium.json')));

let failed = false;
for (const id of ids) failed = check(id) || failed;
process.exit(failed ? 1 : 0);

function check(id: string): boolean {
  const dir = path.join(root, 'stadiums', id);
  const spec = JSON.parse(fs.readFileSync(path.join(dir, 'stadium.json'), 'utf8')) as StadiumSpec;
  const errors: string[] = [];
  const lighting = spec.nightLighting;
  if (lighting) {
    if (lighting.hemisphere !== undefined && !(lighting.hemisphere >= 0)) errors.push('nightLighting: invalid hemisphere');
    if (lighting.haze && (!(lighting.haze.density >= 0) || !/^#[0-9a-f]{6}$/i.test(lighting.haze.color)))
      errors.push('nightLighting: invalid haze');
    for (const [side, light] of Object.entries(lighting.wash ?? {})) {
      if (!Object.hasOwn(spec.stands, side) || !(light.angleDeg > 0 && light.angleDeg <= 90) ||
        !(light.penumbra >= 0 && light.penumbra <= 1) || !(light.intensity >= 0)) errors.push(`nightLighting: invalid ${side} wash`);
    }
  }
  {
    // tenants (src/tenant.ts): one default, a crowd each, and every tag names a tenant that exists
    const ts = spec.tenants ?? [], tid = new Set(ts.map((t) => t.id));
    if (ts.length && ts.filter((t) => t.default).length !== 1) errors.push('tenants: exactly one must be `default`');
    for (const t of ts) if (!spec.crowds?.some((c) => c.id === t.crowd && c.tenant === t.id)) errors.push(`tenant ${t.id}: crowd "${t.crowd}" missing or tagged for another tenant`);
    const tagged: [string, string | undefined][] = [
      ...(spec.crowds ?? []).map((c): [string, string | undefined] => [`crowd ${c.id}`, c.tenant]),
      ...(spec.structures.standBanners ?? []).map((b): [string, string | undefined] => [`cloth ${b.id}`, b.tenant]),
      ...(spec.structures.capoPlatforms ?? []).map((p): [string, string | undefined] => [`capo platform ${p.id}`, p.tenant]),
      ['matchdayFlags', spec.matchdayFlags?.tenant],
    ];
    for (const [what, tag] of tagged) if (tag && !tid.has(tag)) errors.push(`${what}: unknown tenant "${tag}"`);
  }
  const warns: string[] = [];
  const out: string[] = [];
  const say = (s = '') => out.push(s);

  say(`━━ ${spec.name.en} (${id}) — spec v${spec.specVersion}, describes ${spec.status.describes} as of ${spec.status.asOf}`);

  // ── seat plan ──
  const planPath = path.join(dir, spec.seatPlan.file);
  if (!fs.existsSync(planPath)) {
    errors.push(`seat plan missing: ${spec.seatPlan.file} — run: ${spec.seatPlan.build}`);
    return report();
  }
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8')) as SeatPlanFile;
  const store = buildSeatStore(spec, plan);
  const sectionNames = new Set(store.sections.map((s) => s.name));
  const perSection = new Map<string, number>();
  for (let i = 0; i < store.count; i++) {
    const n = store.sections[store.section[i]].name;
    perSection.set(n, (perSection.get(n) ?? 0) + 1);
  }
  const perStand = new Map<StandSide, number>();
  for (let i = 0; i < store.count; i++) perStand.set(store.stand[i] as StandSide, (perStand.get(store.stand[i] as StandSide) ?? 0) + 1);
  say(`seats in plan     ${store.count.toLocaleString()} across ${store.sections.length} blocks (published capacity ${spec.facts.capacity.toLocaleString()}, Δ ${fmtDelta(store.count - spec.facts.capacity)})`);
  say(`by stand          ${(['north', 'east', 'south', 'west'] as StandSide[]).map((s) => `${spec.stands[s].name.en} ${(perStand.get(s) ?? 0).toLocaleString()}`).join(' · ')}`);
  const rowless = store.warnings.filter((w) => w.includes('has no row number'));
  if (rowless.length) warns.push(`seat plan: ${rowless.length} groups without numeric rows (boxes / media) — heights borrowed from neighbours`);
  for (const w of store.warnings) if (!w.includes('has no row number')) warns.push(`seat plan: ${w}`);
  const unknownStand = store.sections.filter((_, k) => !store.sectionStand[k]);
  if (unknownStand.length) errors.push(`blocks with no stand (add their gate to seatPlan.standOfGate): ${unknownStand.map((s) => s.name).join(', ')}`);
  const gateless = store.sections.filter((s) => !s.gate);
  const unplaced = gateless.filter((s) => !spec.seatPlan.standOfSection?.[s.name]);
  if (unplaced.length) errors.push(`blocks with no gate fall back to west (add them to seatPlan.standOfSection): ${unplaced.map((s) => s.name).join(', ')}`);
  if (gateless.length > unplaced.length) warns.push(`seat plan: blocks with no gate, placed by seatPlan.standOfSection: ${gateless.filter((s) => !unplaced.includes(s)).map((s) => s.name).join(', ')}`);

  // ── gates: published counts vs the seat plan ──
  say('');
  say('gate   published   seat plan        Δ   blocks');
  let pubTotal = 0;
  let planTotal = 0;
  let unpublished = 0;
  const covered = new Map<string, string>();
  const planGateSeats = new Map<string, number>();
  for (let i = 0; i < store.count; i++) {
    const g = store.sections[store.section[i]].gate ?? '';
    planGateSeats.set(g, (planGateSeats.get(g) ?? 0) + 1);
  }
  for (const g of spec.gates) {
    const missing = g.blocks.filter((b) => !sectionNames.has(b));
    if (missing.length) warns.push(`gate ${g.id}: published blocks not in the seat plan: ${missing.join(', ')}`);
    for (const pgate of g.planGates) {
      if (covered.has(pgate)) errors.push(`seat-plan gate "${pgate}" claimed by gates ${covered.get(pgate)} and ${g.id}`);
      covered.set(pgate, g.id);
      if (!planGateSeats.has(pgate)) warns.push(`gate ${g.id}: seat plan has no gate labelled "${pgate}"`);
    }
    const n = g.planGates.reduce((a, pgate) => a + (planGateSeats.get(pgate) ?? 0), 0);
    if (g.split) {
      const sum = Object.values(g.split).reduce((a, b) => a + b, 0);
      if (sum !== g.seats) errors.push(`gate ${g.id}: split sums to ${sum}, not ${g.seats}`);
    }
    const pub = g.seats;
    if (pub !== undefined) {
      pubTotal += pub;
      planTotal += n;
    } else unpublished += n;
    say(`${g.id.padEnd(6)} ${(pub === undefined ? '—' : String(pub)).padStart(9)} ${String(n).padStart(11)} ${(pub === undefined ? '—' : fmtDelta(n - pub)).padStart(8)}   ${g.blocks.join(' ')}`);
  }
  say(`${'total'.padEnd(6)} ${String(pubTotal).padStart(9)} ${String(planTotal).padStart(11)} ${fmtDelta(planTotal - pubTotal).padStart(8)}${unpublished ? `   (+ ${unpublished.toLocaleString()} seats in gates with no published count)` : ''}`);
  const orphan = [...planGateSeats.keys()].filter((g) => g && !covered.has(g));
  if (orphan.length) errors.push(`seat-plan gates not covered by any published gate: ${orphan.map((g) => `"${g}"`).join(', ')}`);

  // ── fan zones ──
  for (const f of spec.fanZones) {
    const missing = f.blocks.filter((b) => !sectionNames.has(b));
    if (missing.length) errors.push(`fan zone ${f.id}: unknown blocks ${missing.join(', ')}`);
    const n = f.blocks.reduce((a, b) => a + (perSection.get(b) ?? 0), 0);
    say(`fan zone ${f.id.padEnd(18)} ${String(n).padStart(6)} seats in ${f.blocks.join(' ')}`);
  }

  // ── rake profiles: every row has a height, heights rise with row number ──
  const rows = new Map<string, Set<string>>();
  for (let i = 0; i < store.count; i++) {
    const k = `${store.sections[store.section[i]].name}|${store.stand[i]}`;
    if (!rows.has(k)) rows.set(k, new Set());
    rows.get(k)!.add(store.row[i]);
  }
  let nonMono = 0;
  for (const [k, set] of rows) {
    const [sec, stand] = k.split('|');
    const nums = [...set].map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    let prev = -Infinity;
    for (const r of nums) {
      const y = rowHeight(spec, sec, stand as StandSide, String(r));
      if (y === null) {
        errors.push(`no height for block ${sec} row ${r}`);
        continue;
      }
      if (y < prev - 1e-6) nonMono++;
      prev = y;
    }
  }
  if (nonMono) warns.push(`${nonMono} rows sit lower than the row in front of them — check profiles`);
  let yMax = 0;
  for (let i = 0; i < store.count; i++) yMax = Math.max(yMax, store.position[i * 3 + 1]);
  say(`highest tread     ${yMax.toFixed(1)} m`);

  // ── vomitories (detected from the seat plan) and what sits on them ──
  const voms = detectVomitories(spec, store);
  const byStandV = new Map<string, string[]>();
  for (const v of voms) byStandV.set(spec.stands[v.stand as StandSide].name.en, [...(byStandV.get(spec.stands[v.stand as StandSide].name.en) ?? []), v.entrance]);
  say(`vomitories        ${voms.length}: ${[...byStandV].map(([st, e]) => `${st} ${e.join(',')}`).join(' · ')}`);
  for (const st of spec.structures.stages ?? []) {
    const hit = voms.filter((v) => v.entrance === st.entrance);
    if (!hit.length) errors.push(`stage ${st.id}: no vomitory with entrance ${st.entrance}`);
    else {
      const v = hit.sort((a, b) => Math.hypot(a.mouth[0] - st.near[0], a.mouth[2] - st.near[1]) - Math.hypot(b.mouth[0] - st.near[0], b.mouth[2] - st.near[1]))[0];
      say(`stage ${st.id}  on vomitory ${v.entrance} (${spec.stands[v.stand as StandSide].name.en}, rows ${v.rows.join('–')}, roof ${v.roofY.toFixed(1)} m)`);
    }
  }
  const platforms = new Set((spec.structures.stages ?? []).map(s=>s.id));
  for (const p of spec.structures.capoPlatforms ?? []) {
    try { capoFrame(p,voms); platforms.add(p.id); say(`capo platform     ${p.id} between ${p.between.join(' and ')}`); }
    catch(e) { errors.push(String(e)); }
  }
  for(const entry of spec.crowds??[]){
    try {
      const {bareTorso,stairCrowd}=JSON.parse(fs.readFileSync(path.join(dir,entry.file),'utf8')) as CrowdProfile;
      if(stairCrowd){
        if(!spec.structures.capoPlatforms?.some(p=>p.id===stairCrowd.platform))
          errors.push(`${entry.id}: unknown stair crowd platform ${stairCrowd.platform}`);
        const range=stairCrowd.taperMetres;
        if(!Array.isArray(range) || range.length!==2 || !range.every(Number.isFinite) || range[0]<0 || range[1]<=range[0])
          errors.push(`${entry.id}: invalid stair crowd lateral distances`);
        if(![stairCrowd.centralShare,stairCrowd.outerShare].every(v=>Number.isFinite(v) && v>=0 && v<=1))
          errors.push(`${entry.id}: invalid stair occupancy`);
      }
      if(!bareTorso)continue;
      if(!spec.structures.capoPlatforms?.some(p=>p.id===bareTorso.platform))errors.push(`${entry.id}: unknown bare-torso platform ${bareTorso.platform}`);
      if(!Number.isFinite(bareTorso.peakShare) || bareTorso.peakShare<0 || bareTorso.peakShare>1)errors.push(`${entry.id}: invalid bare-torso peak share`);
      for(const field of ['lateral','pitchward','uphill'] as const){
        const range=bareTorso[field];
        if(!Array.isArray(range) || range.length!==2 || !range.every(Number.isFinite) || range[0]<0 || range[1]<=range[0])
          errors.push(`${entry.id}: invalid bare-torso ${field} taper (expected metres: 0 <= core < end)`);
      }
    }catch(e){errors.push(`${entry.file}: ${e}`);}
  }
  const fences=new Map<string,FenceRun>();
  for(const f of spec.structures.supporterFences ?? []) {
    try {
      if(fences.has(f.id)) throw Error('duplicate fence ID');
      fences.set(f.id,fenceRun(f.top));
    } catch(e) {errors.push(`${f.id}: ${e}`);}
  }
  for (const b of spec.structures.standBanners ?? []) {
    if ('stage' in b.mount && !platforms.has(b.mount.stage)) errors.push(`${b.id}: unknown stage mount`);
    if ('entrance' in b.mount) {
      const {entrance,width,offset=0}=b.mount;
      const portal=voms.filter(v=>v.entrance===entrance).sort((a,b)=>(b.rows[1]-b.rows[0])-(a.rows[1]-a.rows[0]))[0];
      if(!portal || !(width>0 && 2*Math.abs(offset)+width<=portal.width+.45))errors.push(`${b.id}: invalid portal rail mount`);
    }
    if ('wall' in b.mount) {
      const {toward,width,belowLip}=b.mount.wall;
      if(![...toward,width,belowLip].every(Number.isFinite) || !(Math.hypot(...toward)>0 && width>0 && belowLip>0))
        errors.push(`${b.id}: invalid rear wall mount`);
    }
    if ('fence' in b.mount) {
      const {fence,span:[l,r],drop}=b.mount, run=fences.get(fence);
      if(!run || !(0<=l && l<r && r<=run.length) || !(drop>0 && drop<Math.min(run.at(l).y,run.at(r).y)))
        errors.push(`${b.id}: unknown fence, invalid tie points or hem below ground`);
    }
    if ('fascia' in b.mount) {
      const [[lx,ly,lz],[rx,ry,rz]]=b.mount.fascia, drop=b.mount.drop;
      if(![lx,ly,lz,rx,ry,rz].every(Number.isFinite) || !(Math.hypot(rx-lx,rz-lz)>0) || (drop!==undefined && !(drop>0 && Number.isFinite(drop))))
        errors.push(`${b.id}: invalid fascia mount`);
    }
    const meta=path.join(root,'public','asset-library',b.asset,'mount.json');
    if (!fs.existsSync(meta)) errors.push(`${b.id}: no mount descriptor for ${b.asset}`);
    else {
      const art=JSON.parse(fs.readFileSync(meta,'utf8'));
      if (art.id!==b.asset || !fs.existsSync(path.join(root,'public',art.artwork))) errors.push(`${b.id}: missing banner artwork`);
    }
    say(`rail banner        ${b.asset} (${b.placement})`);
  }
  if(spec.matchdayFlags){
    const {crowd,designs}=spec.matchdayFlags;
    if(!spec.crowds?.some(c=>c.id===crowd))errors.push(`matchday flags: unknown crowd ${crowd}`);
    try {flagHolders(designs,store);}catch(e){errors.push(String(e));}
    const catalog=JSON.parse(fs.readFileSync(path.join(root,'public/asset-library/catalog.json'),'utf8'));
    for(const f of designs){
      const art=catalog.assets.find((a:{id:string})=>a.id===f.asset);
      const descriptor=path.join(root,'public/asset-library',f.asset,'mount.json');
      if(art?.kind!=='flag'||!fs.existsSync(descriptor)||JSON.parse(fs.readFileSync(descriptor,'utf8')).artwork!==art.artwork||
        !fs.existsSync(path.join(root,'public',art.artwork)))errors.push(`matchday flag ${f.asset}: no matching prepared flag print`);
      say(`matchday flag      ${f.asset} (${f.seats.length} holder(s))`);
    }
  }
  const outlineless = store.sections.filter((s) => s.polygon.length < 3).map((s) => s.name);
  if (outlineless.length) warns.push(`blocks with no outline in the seat map (terraces wrap their seats instead): ${outlineless.join(', ')}`);

  // ── envelope & structures sanity ──
  const env = spec.envelope;
  if (env.outline.length < 8) errors.push('envelope.outline needs at least 8 points');
  let outside = 0;
  for (let i = 0; i < store.count; i += 7) if (!inPoly(store.position[i * 3], store.position[i * 3 + 2], env.outline)) outside++;
  if (outside) errors.push(`${outside * 7} (approx) seats lie outside envelope.outline — frame or calibration is off`);
  for (const a of spec.structures.arches) {
    for (const end of [a.from, a.to]) {
      const near = spec.structures.pylons.some((p) => Math.hypot(p.at[0] - end[0], p.at[1] - end[1]) < p.diameter);
      if (!near) warns.push(`arch ${a.id}: end [${end}] does not land on a pylon`);
    }
  }

  // ── references ──
  for (const p of spec.references.photos) if (!fs.existsSync(path.join(dir, 'reference', p.file))) warns.push(`photo listed but not on disk: ${p.file}`);
  const srcIds = new Set(spec.references.sources.map((s) => s.id));
  for (const [ptr, pv] of Object.entries(spec.provenance)) {
    for (const s of pv.sources ?? []) if (!srcIds.has(s)) errors.push(`provenance ${ptr}: unknown source "${s}"`);
    if (resolvePointer(spec, ptr) === undefined) errors.push(`provenance key does not resolve: ${ptr}`);
  }

  // ── provenance report ──
  say('');
  say('provenance (anything unlisted inherits its nearest listed parent)');
  const order = ['assumed', 'estimated', 'derived', 'verified'] as const;
  for (const st of order) {
    const items = Object.entries(spec.provenance).filter(([, p]) => p.status === st);
    if (!items.length) continue;
    say(`  ${st.toUpperCase()} (${items.length})`);
    for (const [ptr, p] of items) say(`    ${ptr.padEnd(40)} ${p.note ? p.note.slice(0, 120) : ''}`);
  }
  return report();

  function report(): boolean {
    console.log(out.join('\n'));
    for (const w of warns) console.log(`  ⚠ ${w}`);
    for (const e of errors) console.log(`  ✖ ${e}`);
    console.log(errors.length ? `✖ ${errors.length} error(s)\n` : `✔ no errors (${warns.length} warning(s))\n`);
    return errors.length > 0;
  }
}

function fmtDelta(d: number): string {
  return d === 0 ? '0' : d > 0 ? `+${d.toLocaleString()}` : d.toLocaleString();
}

function inPoly(x: number, z: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function resolvePointer(obj: unknown, ptr: string): unknown {
  let cur: unknown = obj;
  for (const raw of ptr.split('/').slice(1)) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}
