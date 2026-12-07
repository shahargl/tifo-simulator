/** Pure, seat-keyed recipes. No dependency on Three, Bloomfield, or array order. */
export interface Placement {
  /** Opaque persistent identity, not a render slot or a ticket label. */
  key: string;
  position: readonly [number, number, number];
  /** Pitch-facing unit vector in XZ. */
  facing: readonly [number, number];
  /** A local pocket of neighbours. `toward` is +1 toward the fan's left. */
  pocket: string;
  toward: 1 | -1;
}

export interface Appearance {
  height: number;
  build: number;
  shirt: string;
  skin: string;
  hair: string;
  pants: string;
}

export type Cue = 'watch' | 'chant';
export interface Supporter extends Placement, Appearance {
  /** Automatic swatches can use the GLB's native complexion. Explicit host
   * colours (including neutral white for instanced tinting) are left alone. */
  automaticTints?: Partial<Pick<Appearance,'skin'|'hair'>>;
  model: number;
  phase: number;
  pocketPhase: number;
  leadsConversation: boolean;
  wearHat: boolean;
  wearScarf?: boolean;
  shirtPrint: boolean;
  restStyle: 'loose' | 'bentArm' | 'handsAhead' | 'folded' | 'behind' | 'pocket';
  responseLag: number;
  energy: number;
  lean: number;
  gesture: 'clap' | 'fist' | 'both' | 'nod';
}

function random(key: string, seed: number, channel: string) {
  let h = (2166136261 ^ seed) >>> 0;
  for (const c of `${key}\0${channel}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const pick = <T>(a: readonly T[], n: number): T => a[Math.floor(n * a.length)];

export function generateSupporter(seat: Placement, seed = 5, look: Partial<Appearance> = {}): Supporter {
  const u = (channel: string) => random(seat.key, seed, channel);
  const skin=pick(['#eac2a3', '#dbae90', '#ca9877', '#b48667', '#a07050', '#855e49'], u('skin'));
  const hair=pick(['#231d19', '#372a24', '#49362b', '#574234', '#81776a'], u('hair'));
  return {
    ...seat,
    model: Math.floor(u('model') * 65536),
    height: 1.54 + u('height') * 0.37,
    build: 0.88 + u('build') * 0.28,
    // Keep the away/black identifiers used by the baseline adapter. Most of the
    // home end wears red, but not identical new shirts from the same dye lot.
    shirt: pick(['#a71929', '#921b25', '#b52129', '#bf2932', '#811b29', '#ba3137',
      '#a31921', '#eee9df', '#eee9df', '#272525', '#26242a'], u('kit')),
    skin, hair,
    automaticTints:{skin:look.skin===undefined?skin:undefined,hair:look.hair===undefined?hair:undefined},
    pants: pick(['#2c3037', '#354453', '#48423d', '#26272a'], u('pants')),
    ...look,
    phase: u('phase') * 2 * Math.PI,
    pocketPhase: random(seat.pocket, seed, 'chant') * 2 * Math.PI,
    leadsConversation: (random(seat.pocket,seed,'speaker') < 0.5) === (seat.toward === 1),
    wearHat: u('hat') < 0.065,
    wearScarf: u('scarf') < .14,
    shirtPrint: u('print') < 0.50,
    restStyle: pick(['loose','bentArm','handsAhead','folded','behind','pocket','pocket'] as const,u('rest')),
    responseLag: u('delay') * 0.17,
    energy: 0.52 + u('energy') * 0.48,
    lean: (u('lean') - 0.5) * 0.09,
    gesture: pick(['clap', 'fist', 'both', 'nod'] as const, u('gesture')),
  };
}

/** Cast-time measures, independent of array order. Angles in radians, offsets in metres. */
export function stanceFor(f: Supporter) {
  const u = (name: string) => random(f.key, f.model, name);
  const loaded = u('weight') < .5 ? 1 : -1;
  return {
    loaded,
    pelvisShift: loaded * (.022 + .028 * u('shift')),
    crouch: .014 + .03 * u('knees'),
    stagger: .045 + .105 * u('stagger'),
    spread: (u('stanceWidth') - .44) * .10,
    bodyYaw: (u('bearing') - .5) * .82 + (u('halfturned') < .27 ? f.toward*.39 : 0),
    hipYaw: (u('hips') - .5) * .16,
    pitch: -.011 + .214 * u('stoop'),
    depth: .93 + .14 * u('depth'),
    armBias: u('arms') - .5,
    headWidth: .947 + .106*u('headWidth'),
    headLength: .963 + .076*u('headLength'),
  };
}

export function generateRow(places: readonly Placement[], seed = 5): Supporter[] {
  const ids = new Set<string>();
  return places.map(p => {
    if (!p.key || ids.has(p.key)) throw new Error(`Missing or duplicate supporter key: ${p.key}`);
    ids.add(p.key);
    return generateSupporter(p, seed);
  });
}

/** Evaluated at show time, not integrated from the previous frame: pause/seek is exact. */
export function sampleMotion(f: Supporter, seconds: number, cue: Cue) {
  const beat = (seconds - f.responseLag) * 5.7 + f.pocketPhase;
  const breath = Math.sin(seconds * 1.45 + f.phase);
  const look = Math.max(0, Math.sin((seconds - (f.leadsConversation ? 0 : 0.6)) * 0.47 + f.pocketPhase) - 0.25);
  const excitement = cue === 'chant' ? f.energy : 0;
  const chat = look * (cue === 'watch' ? 1 : 0);
  return {
    beat: (1 + Math.sin(beat)) * 0.5,
    breath, excitement, chat,
    headYaw: f.toward * look * 0.90 * (1 - excitement) + 0.09 * Math.sin(seconds * 0.48 + f.phase),
    torsoYaw: f.toward * look * 0.32 * (1 - excitement),
    roll: f.lean - f.toward * chat * .085 + 0.008 * breath + 0.04 * excitement * Math.sin(beat * 0.5),
    nod: 0.028 * breath + 0.11 * excitement * Math.sin(beat) +
      (f.leadsConversation ? 0 : chat * 0.085 * Math.sin(seconds * 4.1 + f.phase)),
  };
}
