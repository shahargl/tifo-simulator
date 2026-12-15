// node --import tsx scripts/generate-gate5-interior.mjs [--check]
// Rebuild only the adaptation's extra estimated interior layer. No video input:
// in particular the measured seat track is neither read nor written here.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {PerspectiveCamera, Vector3} from 'three';
import {buildSeatStore, hash01, seatId} from '../src/geometry/seatplan.ts';
import {castLightBearers} from '../src/tifo/replay-bearers.ts';

const root = new URL('../', import.meta.url);
const dir = new URL('tifos/2026-27-gate5-acab-rebuild/', root);
const path = new URL('tifo.json', dir);
const read = url => readFileSync(url, 'utf8');
const json = url => JSON.parse(read(url));
const text = read(path), spec = JSON.parse(text);
const id = 'flashes-interior-estimated';
const element = spec.elements.find(e => e.id === id);
const store = buildSeatStore(...['stadium.json','derived/seatplan.json'].map(p =>
  json(new URL(`stadiums/${spec.stadium}/${p}`, root))));

// Match the native order: cast flags and principal handhelds first.
const tickets = Array.from({length: store.count}, (_, i) => seatId(store, i));
const canonical=new Map(tickets.map((ticket,i)=>[ticket,i])); // same ticket resolution as the runtime
const principal = {...spec, elements: spec.elements.filter(e => e !== element)};
const flags = json(new URL(spec.elements.find(e=>e.kind==='handFlags').seatMap,dir)).seats;
const reserved = new Set(tickets.flatMap((id,i)=>Object.hasOwn(flags,id)?[i]:[]));
const {parts} = castLightBearers(store, principal, undefined, reserved);
for (const part of parts) for (const i of part.seats) reserved.add(i);
const requested = new Set(principal.elements.flatMap(e => e.placement?.seats ?? []));
// A reserved flag can push a guide bearer *down* a row. Leave several more
// pixels of clearance than a core needs around those projected outline seats.
const pose = json(new URL(spec.analysis.poses[0],dir)).solution;
const cam = new PerspectiveCamera(pose.vfovDeg,16/9,.1,1000);
cam.position.fromArray(pose.position); cam.up.fromArray(pose.up);
cam.lookAt(new Vector3().fromArray(pose.forward).add(cam.position)); cam.updateMatrixWorld();
const project = v => {
  v.project(cam);
  return [512*v.x,288*v.y]; // pixel deltas in the 1024-wide locked review view
};
const handProjection = i => project(new Vector3(store.position[3*i],store.position[3*i+1]+1.95,store.position[3*i+2]));
const border = parts.filter(p=>p.element.placement?.points).flatMap(p=>p.seats.map(handProjection));
const guide=id=>spec.elements.find(e=>e.id===`flares-${id}`).placement.points.map(q=>project(new Vector3(q.x,q.y,q.z)));
const polygon=[...guide('left'),...guide('right'),...guide('top').reverse()];
const inside=(x,y)=>polygon.reduce((hit,[a,b],j)=>{
  const [c,d]=polygon[(j+1)%polygon.length];
  return (b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a?!hit:hit;
},false);
const cloth= json(new URL(spec.elements.find(e=>e.id==='banners').mesh,dir)).positions;
const corners=Array.from({length:cloth.length/3},(_,i)=>project(new Vector3().fromArray(cloth,i*3)));
const xs=corners.map(v=>v[0]),ys=corners.map(v=>v[1]);
const box=[Math.min(...xs)-5,Math.max(...xs)+5,Math.min(...ys)-5,Math.max(...ys)+5];
const pool = [];
for (let i = 0; i < tickets.length; i++) {
  const ticket = tickets[i], z = store.position[3*i+2], row = Number(store.row[i]);
  if (canonical.get(ticket)!==i || reserved.has(i) || requested.has(ticket) || store.stand[i] !== 'north') continue;
  const [x,y] = handProjection(i);
  if (!inside(x,y) || (x>=box[0]&&x<=box[1]&&y>=box[2]&&y<=box[3]) ||
      border.some(([a,b])=>Math.hypot(a-x,b-y)<17)) continue;
  pool.push({ticket, z, row, cell:`${Math.floor(x/32)},${Math.floor(y/22)}`,rank: hash01(ticket, 57031)});
}
pool.sort((a,b) => a.rank - b.rank || a.ticket.localeCompare(b.ticket));
// Deal seats across projected patches. A big central block cannot consume the
// wing/lower-row share just because more physical tickets are available there.
const measured=principal.elements.find(e=>e.id==='flashes').placement.seats.length;
const target=2*(measured+300)-measured;
const used=new Map();
for(const s of pool){s.round=used.get(s.cell)??0;used.set(s.cell,s.round+1);}
const chosen=pool.sort((a,b)=>a.round-b.round||a.rank-b.rank).slice(0,target);
assert.equal(chosen.length,target,'not enough unoccupied interior hands');

// Bake a sparse 20 Hz cue track. Loose traveling pockets shorten the wait
// between flashes as they cross each row, but each hand has its own phase,
// pulse width and next beat. No random-on-update state, global blink, or
// uniformly lit floor. Start already in phase; thin out after the main display.
const fps = 20;
const frames = Array.from({length: Math.ceil(spec.show.end * fps)}, () => []);
// Nearby hands tend to join together, without a synchronized switch or hard
// row boundaries. Rank the starts so the FIRST pulses span exactly 2.6 s.
const order=chosen.map(s=>({ticket:s.ticket,score:.6*hash01(s.cell,739)+.4*hash01(s.ticket,64)}))
  .sort((a,b)=>a.score-b.score);
const starts=new Map(order.map(({ticket},i)=>[ticket,Math.round(fps*(element.from+2.6*i/(order.length-1)))]));
for (const [index, {ticket, z, row}] of chosen.entries()) {
  const random = seed => hash01(ticket, seed);
  const begin = starts.get(ticket);
  const end = Math.floor((element.to - 2.5*random(2))*fps);
  let frame = begin;
  for (let beat = 0; frame < end; beat++) {
    const time = frame / fps;
    const width = 3 + Math.floor(3*random(4 + 2*beat));
    for (let n = Math.max(frame, begin); n < Math.min(frame+width, end); n++) frames[n].push(index);
    const sweep = Math.sin(time*1.6 - z*.18 + row*.32) + .55*Math.sin(time*.91 + z*.24);
    const interval = .95 + .34*random(5 + 2*beat) - .22*sweep;
    frame += Math.round(fps*interval);
  }
}
const seats = chosen.map(s => s.ticket);
const track = {source: 'Estimated Gate 5 adaptation only; generated by scripts/generate-gate5-interior.mjs. No measured video samples.', fps, seats, frames};
const check = process.argv.includes('--check');
const trackPath = new URL(element.placement.strobe.track, dir);
if (check) {
  assert.deepEqual(element.placement.seats, seats, 'stale estimated cast');
  assert.deepEqual(json(trackPath), track, 'stale estimated track');
} else {
  // The spec is shared with independent outline/flag work. Replace only this
  // one string array; never pretty-print the entire document.
  const marker = `"id": "${id}"`;
  const start = text.indexOf(marker);
  assert.ok(start !== -1 && start === text.lastIndexOf(marker));
  const before = text.slice(0,start);
  const after = text.slice(start).replace(/("seats": )\[[\s"\d,-]*\]/, (_, key) => {
    const lines = [];
    for (let i=0; i<seats.length; i+=8) lines.push('          '+seats.slice(i,i+8).map(s=>JSON.stringify(s)).join(', '));
    return `${key}[\n${lines.join(',\n')}\n        ]`;
  });
  const updated = before + after;
  element.placement.seats = seats;
  assert.deepEqual(JSON.parse(updated), spec, 'surgical spec rewrite touched other data');
  writeFileSync(trackPath, JSON.stringify(track)+'\n');
  if (updated !== text) {
    assert.equal(read(path), text, 'spec changed during generation; retry');
    writeFileSync(path, updated);
  }
}
console.log(`${id}: ${seats.length} native hands, ${frames.length} show frames @ ${fps} fps`);
