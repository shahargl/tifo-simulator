/**
 * Fill a stadium from a CrowdProfile. Deterministic: the same profile and seed always seat the
 * same people in the same places, so a crowd can be regenerated instead of stored, and hand edits
 * can be kept as a small list of per-seat overrides on top.
 */
import { hash01, seatId, type SeatStore } from '../geometry/seatplan';
import type { StairMark } from '../geometry/stair-marks';
import { mulberry32 } from '../random';
import type { CrowdProfile, CrowdZone, Fan, StairSupporter, Weighted } from './types';
import { bareTorsoShare, type TerraceAnchor } from './capo-terrace';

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

/**
 * Is seat `i` in one of these blocks? An entry is a block name, optionally narrowed: `@lo-hi` keeps
 * that block's numeric rows lo to hi, `#lo-hi` its seat numbers lo to hi, both together in that order
 * ("317@7-33#1-194": rows 7 to 33, seats 1 to 194). A section seen only part-way, like the visitors'
 * end at a Maccabi home match, is named this way: its edge runs up the stand along a seat column.
 */
export function inBlocks(blocks: readonly string[], store: SeatStore, i: number): boolean {
  const name = store.sections[store.section[i]].name;
  for (const b of blocks) {
    const m = /^([^@#]+)(?:@(\d+)-(\d+))?(?:#(\d+)-(\d+))?$/.exec(b);
    if (!m || m[1] !== name) continue;
    if (m[2] !== undefined) {
      const r = Number.parseInt(store.row[i], 10);
      if (!Number.isFinite(r) || r < +m[2] || r > +m[3]) continue;
    }
    if (m[4] !== undefined) {
      const n = Number.parseInt(store.seat[i], 10);
      if (!Number.isFinite(n) || n < +m[4] || n > +m[5]) continue;
    }
    return true;
  }
  return false;
}

export function zoneMatches(z: CrowdZone, store: SeatStore, i: number): boolean {
  const m = z.match;
  const sec = store.sections[store.section[i]];
  if (m.stands && !m.stands.includes(store.stand[i])) return false;
  if (m.blocks && !inBlocks(m.blocks, store, i)) return false;
  if (m.gates && !m.gates.includes(sec.gate ?? '')) return false;
  if (m.rows) {
    const r = Number.parseInt(store.row[i], 10);
    if (!Number.isFinite(r) || r < m.rows[0] || r > m.rows[1]) return false;
  }
  return true;
}

/** Share the wardrobe/gesture rules, not a neighbouring fan's appearance or ticket. */
function personGenerator(store:SeatStore, profile:CrowdProfile, seed:number, anchor?:TerraceAnchor, awayClub?:string) {
  const P = profile.people;
  const away=profile.away, club=awayClub ? away?.clubs?.[awayClub] : undefined;
  const terrace=profile.bareTorso;
  const pick=profilePicker();
  return (i:number, renderId:number, key:string, x:number, zPos:number):Fan=>{
    const ticketSeed=hashStr(key) ^ Math.imul(seed, 2654435761);
    const r = mulberry32(ticketSeed);
    // effective rules for this seat: base, then every matching zone in order
    const z = { ...profile.base };
    for (const zone of profile.zones) {
      if (!zoneMatches(zone, store, i)) continue;
      for (const k of ['occupancy', 'stance', 'outfits', 'motion', 'pose', 'energy'] as const)
        if (zone[k] !== undefined) (z as Record<string, unknown>)[k] = zone[k];
    }
    const visiting=!!away && zoneMatches(away, store, i);
    if (visiting) {
      for (const k of ['occupancy', 'stance', 'outfits', 'motion', 'pose', 'energy'] as const)
        if (away[k] !== undefined) (z as Record<string, unknown>)[k] = away[k];
      if (club) { z.outfits = club.outfits; if (club.occupancy !== undefined) z.occupancy = club.occupancy; }
    }
    const present = r() < z.occupancy;
    const dark = r() < (P.skinDark ?? 0);
    const skin = dark ? 0.6 + r() * 0.4 : P.skin[0] + r() * (P.skin[1] - P.skin[0]);
    const hair = pick(P.hair, r());
    const motion = pick(z.motion, r());
    const pose = pick(z.pose, r());
    const fan:Fan={
      seat: renderId,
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
    };
    // Sample merchandise AFTER all existing persona draws so the same seed
    // still yields the same seats, hats, colours, poses and match choreography.
    if (visiting) {
      // the guests' end: no home colours on their heads
      if (fan.hat === 'red') fan.hat = 'black';
    } else if (profile.id === 'hapoel-home') {
      if (fan.hat === 'red' && r() < .72) fan.beanie = 'uhta';
      if (r() < (store.stand[i] === 'north' ? .21 : .10))
        fan.neckScarf = r() < .6 ? 'graffiti' : 'lyric';
    } else if (profile.id === 'maccabi-home') {
      const isHaifa = 'maccabi-haifa-home' in profile.base.outfits || 'green-tee' in profile.base.outfits;
      if (isHaifa) {
        if (r() < (store.stand[i] === 'north' ? .24 : .12))
          fan.neckScarf = r() < .58 ? 'haifa-bars' : 'haifa-ultras';
      } else {
        if (r() < (store.stand[i] === 'south' ? .24 : .12))
          fan.neckScarf = r() < .58 ? 'mta-bars' : 'mta-ultras';
      }
    } else if (profile.id === 'hapoel-away') {
      if (r() < (store.stand[i] === 'east' ? .22 : .11))
        fan.neckScarf = r() < .55 ? 'beitar-bars' : 'beitar-ultras';
    }
    if(!visiting && terrace && anchor?.id===terrace.platform && store.stand[i]===anchor.stand){
      const p=bareTorsoShare(terrace,anchor,x,zPos);
      // Separate ticket draw: changing merchandise or motion never reassigns this costume,
      // including when a historical display fills a previously empty seat.
      if(p>0 && mulberry32(ticketSeed ^ 0x74191bcd)()<p)fan.outfit='bare-torso';
    }
    return fan;
  };
}

export function generateCrowd(store: SeatStore, profile: CrowdProfile, seed = 1, anchor?:TerraceAnchor, awayClub?:string): Fan[] {
  const person=personGenerator(store,profile,seed,anchor,awayClub);
  return Array.from({length:store.count},(_,i)=>person(i,i,seatId(store,i),store.position[i*3],store.position[i*3+2]));
}

/** Recast on profile change only. Four-row pockets break up uniform dotted lines; lateral
 * distance is measured along the actual terrace, not the numerical order of block ids. */
export function generateStairCrowd(store:SeatStore,profile:CrowdProfile,marks:readonly StairMark[],
  seed=1,anchor?:TerraceAnchor):StairSupporter[] {
  const rule=profile.stairCrowd;
  if(!rule || !anchor || rule.platform!==anchor.id)return [];
  const person=personGenerator(store,profile,seed,anchor),result:StairSupporter[]=[];
  const [inner,outer]=rule.taperMetres;
  for(const [index,mark] of marks.entries()){
    const i=mark.nearSeat;
    if(store.stand[i]!==anchor.stand)continue;
    const [x,,z]=mark.position;
    const side=(x-anchor.front[0])*anchor.right[0]+(z-anchor.front[2])*anchor.right[1];
    const t=Math.max(0,Math.min(1,(Math.abs(side)-inner)/(outer-inner)));
    const mean=rule.centralShare+(rule.outerShare-rule.centralShare)*t*t*(3-2*t);
    const band=Math.floor(Number(store.row[i])/4);
    const pocket=(hash01(`stair-pocket:${Math.round(side/5)}:${band}`,seed)*2-1)*Math.min(.18,mean,1-mean);
    if(hash01(`stand:${mark.key}`,seed)>=mean+pocket)continue;
    const fan=person(i,store.count+index,`stair:${mark.key}`,x,z);
    if(fan.present)result.push({mark,fan:{...fan,stance:'stand'}});
  }
  return result;
}
