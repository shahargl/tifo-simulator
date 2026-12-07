/**
 * Fill a stadium from a CrowdProfile. Deterministic: the same profile and seed always seat the
 * same people in the same places, so a crowd can be regenerated instead of stored, and hand edits
 * can be kept as a small list of per-seat overrides on top.
 */
import { seatId, type SeatStore } from '../geometry/seatplan';
import type { CrowdProfile, CrowdZone, Fan, Weighted } from './types';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function profilePicker() {
  // A match has a few dozen distributions, not one per seat × attribute.
  // Scope to this generation so editing a profile in place still takes effect.
  const tables=new WeakMap<object,{entries:[string,number][];total:number}>();
  return function pick<T extends string>(w:Weighted<T>|Record<string,number>,r:number):T {
    let table=tables.get(w);
    if(!table){
      const entries=Object.entries(w).filter(([,v])=>Number(v)>0) as [string,number][];
      table={entries,total:entries.reduce((s,[,v])=>s+v,0)};tables.set(w,table);
    }
    let x=r*table.total;
    for(const [k,v] of table.entries)if((x-=v)<=0)return k as T;
    return table.entries[table.entries.length-1][0] as T;
  };
}
function gauss(r1: number, r2: number): number {
  return Math.sqrt(-2 * Math.log(Math.max(r1, 1e-9))) * Math.cos(2 * Math.PI * r2);
}

export function zoneMatches(z: CrowdZone, store: SeatStore, i: number): boolean {
  const m = z.match;
  const sec = store.sections[store.section[i]];
  if (m.stands && !m.stands.includes(store.stand[i])) return false;
  if (m.blocks && !m.blocks.includes(sec.name)) return false;
  if (m.gates && !m.gates.includes(sec.gate ?? '')) return false;
  if (m.rows) {
    const r = Number.parseInt(store.row[i], 10);
    if (!Number.isFinite(r) || r < m.rows[0] || r > m.rows[1]) return false;
  }
  return true;
}

export function generateCrowd(store: SeatStore, profile: CrowdProfile, seed = 1): Fan[] {
  const P = profile.people;
  const pick=profilePicker();
  const fans: Fan[] = [];
  for (let i = 0; i < store.count; i++) {
    const r = rng(hashStr(seatId(store, i)) ^ Math.imul(seed, 2654435761));
    // effective rules for this seat: base, then every matching zone in order
    const z = { ...profile.base };
    for (const zone of profile.zones) {
      if (!zoneMatches(zone, store, i)) continue;
      for (const k of ['occupancy', 'stance', 'outfits', 'motion', 'pose', 'energy'] as const)
        if (zone[k] !== undefined) (z as Record<string, unknown>)[k] = zone[k];
    }
    const present = r() < z.occupancy;
    const dark = r() < (P.skinDark ?? 0);
    const skin = dark ? 0.6 + r() * 0.4 : P.skin[0] + r() * (P.skin[1] - P.skin[0]);
    const hair = pick(P.hair, r());
    const motion = pick(z.motion, r());
    const pose = pick(z.pose, r());
    fans.push({
      seat: i,
      present,
      outfit: pick(z.outfits, r()),
      skin,
      hair,
      hairColor: pick(P.hairColors, r()),
      beard: r() < P.beard,
      hat: r() < P.hat ? pick(P.hatColors, r()) : null,
      pants: pick(P.pants, r()),
      height: P.height.mean + gauss(r(), r()) * P.height.sd,
      build: 0.92 + r() * 0.2,
      stance: pick(z.stance, r()),
      pose: motion === 'clap' ? 'clap' : pose,
      motion,
      energy: z.energy[0] + r() * (z.energy[1] - z.energy[0]),
      prop: 'none',
      propColor: '#ffffff',
    });
    // Sample merchandise AFTER all existing persona draws so the same seed
    // still yields the same seats, hats, colours, poses and match choreography.
    if (profile.id === 'hapoel-home') {
      const fan = fans[i];
      if (fan.hat === 'red' && r() < .72) fan.beanie = 'uhta';
      if (r() < (store.stand[i] === 'north' ? .21 : .10))
        fan.neckScarf = r() < .6 ? 'graffiti' : 'lyric';
    }
  }
  return fans;
}
