/**
 * Tifo spec (tifos/<id>/tifo.json) — the parts the app reads. docs/TIFO_SPEC.md is the full
 * description; the analysis tools in tools/tifo/ read the rest.
 */
import type { Localized, StandSide } from '../spec/types';
import type { CrowdZone } from '../crowd/types';

export interface TifoPaletteEntry {
  id: string;
  /** Display colour for the re-simulation (what the flag/card really is, not how it looked at night). */
  color: string;
  /** How it looked in the source footage; the analysis tools use it. */
  observed?: string;
  /** Colour rule used to classify video samples; the entry without one is the fallback (no display). */
  match?: { hue?: [number, number]; minChroma?: number; maxChroma?: number; minL?: number; maxL?: number };
  note?: string;
}

export type TifoElementKind =
  | 'dropBanner' | 'handFlags' | 'frontBanner' | 'drape' | 'cards'
  /** the slogan cloth along the front of the stand that goes with the picture (the drop banner, the
   * flag mosaic): hung on the front edge, held up by the front rows. One element per piece when the
   * picture splits it; `slogan` is the whole line, `with` the picture's element id. */
  | 'manuela'
  /** a tarpaulin lying over empty seats (render.ts): strips of colour along seat columns of a block */
  | 'seatCover'
  /** long plastic strips passed down the stand over the fans' heads (effects.ts) */
  | 'streamers'
  /** hand flares: a burning core, its light and flicker (effects.ts) */
  | 'pyro'
  /** smoke rising off the stand, optionally lit by the element's flares (effects.ts) */
  | 'smoke'
  /** aerial shells launched from behind the stand, bursting over it (effects.ts) */
  | 'fireworks'
  | 'supporterDress' | 'other';

/** Where along the stand: between two entrances (vomitory numbers), inclusive. */
export interface TifoSpan { fromEntrance: string; toEntrance: string }

/** Where in a stand, for pyro and smoke: between two entrances, and/or in these blocks (seat-plan
 * section names: the side stands have few entrances the seat plan can place). */
export type TifoWhere = Partial<TifoSpan> & { blocks?: string[] };

/** One aerial shell: when it bursts (show clock), its colour (palette id; default: the element's
 * colours in turn) and its kind: `peony` (a sphere of streaking stars) or `crackle` (a cloud of
 * small twinkling sparks). */
export interface TifoShell { t: number; color?: string; style?: 'peony' | 'crackle' }

/** A place on the ground in the pitch frame (metres; +x north, +z east), measured from a solved
 * camera: a smoke pot or a flare thrown onto the pitch. `from` (show clock) is when it is first
 * seen burning; default the element's own ignition. */
export interface TifoGroundPoint {
  x: number;
  z: number;
  /** pyro: height above the pitch of this point (default `heldM`): flares fixed up on a wall or a rail, not held on the ground. */
  y?: number;
  from?: number;
  note?: string;
}

/** Source-video frames. Each list addresses stable seat IDs through `seats`, not vertex indices. */
export interface TifoFlashTrack {
  fps: number;
  seats: string[];
  frames: number[][];
}

export interface TifoElement {
  id: string;
  kind: TifoElementKind;
  /** Clothing worn by the people already present in this part of the ground. */
  dress?: {
    area: CrowdZone['match'];
    /** Also populate seats that were vacant in the base crowd profile (e.g. away-derby sector override). */
    fill?: boolean;
    /** Opt into loose standing groups; pitch-space z at viewer left and right (metres). */
    terraceZ?: [number, number];
    bucket: { color: string; share: number };
    shirts: { outfit: string; weight: number; glossy?: boolean; dark?: boolean }[];
  };
  /** Handheld display on top of a dress element, not a second cast.
   * Sheet: two side-by-side printed faces, relative to the tifo directory. */
  handPrint?: {
    sheet: string;
    share: number;
    /** First lift and last fully raised two-stick print, in show seconds. */
    raise?: [number, number];
    /** Ascending fractional terrace height, then share multipliers at left, centre, right. */
    bands?: [number, number, number, number][];
    /** Fill isolated gaps farther than this distance from a print, in metres. */
    fillRadiusM?: number;
  };
  description?: string;
  text?: string;
  colors?: string[];
  /** Per-seat map for seat-based elements (handFlags, cards), relative to the tifo directory. */
  seatMap?: string;
  /** drape: cloths hung over the front of these vomitory portals (entrance numbers), below the number plate. */
  entrances?: string[];
  size?: { widthM?: number; heightM?: number };
  status: 'designed' | 'measured' | 'observed' | 'estimated';
  /** The rigging that holds it, measured from footage: [x0,y0,z0, x1,y1,z1] per rope, pitch frame
   * (a cable, the lines hanging from it, its guys). Drawn as thin lines while the element is up. */
  ropes?: number[][];
  /** seatCover: the block(s) it lies in (seat-plan names; `name@lo-hi` rows, `name#lo-hi` seats) and the
   * strips that make it up, each a run of seat numbers `seats` in one colour. It follows the rake over
   * the seat backs, `liftM` above the tread (default 0.5). */
  cover?: { blocks: string[]; liftM?: number; strips: { seats: [number, number]; color: string; roughness?: number }[] };
  /** manuela: the whole slogan its pieces read together (`text` is this piece's part). */
  slogan?: string;
  /** manuela: the element it goes with, the picture it is the caption of. */
  with?: string;
  /** manuela: club cloths fixed to the stand (stadium.json standBanners ids) hanging behind it,
   * taken down while it is up. */
  covers?: string[];
  /** streamers: the rows they run over (front, back) and where along the stand. */
  rows?: [number, number];
  span?: TifoWhere;
  /** streamers: strip width, gap between strips, how high over the treads they're held, how far the
   * front end hangs down. Colours alternate in `colors` order unless proportional `bands` are given.
   * Optional `roughness`, `metalness`, and `crinkle` (0..1) tune glossy polyethylene plastic sheen & creases. */
  strip?: {
    widthM: number;
    gapM?: number;
    heightM?: number;
    heldM?: number;
    hangM?: number;
    bands?: { color: string; share: number }[];
    roughness?: number;
    metalness?: number;
    crinkle?: number;
  };
  /** pyro, smoke, streamers: the stand it is in (default: the tifo's first stand). */
  stand?: StandSide;
  /** pyro: `count` flares spread evenly along one row, held `heldM` over the tread; with `forwardM`,
   * thrown that far out in front of the row instead, burning `heldM` above the pitch. `sizeM`: the
   * glare's size (default 1.3; a white magnesium flare blows out a much larger patch of the picture),
   * its light scaled with it. With `points`, the flares lie at those measured places instead (row
   * and count are then not used), `heldM` above the ground. With `seats` (seat ids "block-row-seat"), one flare
   * sits on each of those seats in that order (an aisle, an edge of the block); `spreadS` makes them light one
   * after another over that many seconds. With `strobe`, they are flashes rather than flares: white points
   * that blink, each lit for `duty` (0..1) of a period of its own (between the two `periodS`), casting no light
   * on the smoke. `bloom` 0..1 widens and blows out the glare (0: a flare's pin-point; 1: a camera-flash burst);
   * flashes default to 1, flares to 0. `light` (default 1) scales the light a flare puts on the crowd and smoke around it: a
   * line of flares at full light blows the seats beside it out to the same white as the flares, so no dot stands out. */
  placement?: TifoWhere & { row?: number; count?: number; heldM?: number; forwardM?: number; sizeM?: number; points?: TifoGroundPoint[]; seats?: string[]; spreadS?: number; strobe?: { periodS: [number, number]; duty: number; track?: string }; bloom?: number; light?: number;
    /** A supporter, not a fixture. Optional indices into a traced outline select the groups of bearers. */
    handheld?: boolean; bearerMarks?: number[];
    /** Optional duration of each seated flare cue, measured from its own ignition. */
    burnS?: number;
  };
  /** smoke: which seats it rises from; forwardM sets the smoke pots down that far in front of them,
   * `ground` on the ground there (the track, the pitch) rather than at the seats' height. With
   * `points`, the pots stand on the ground at those measured places instead of on seats. */
  region?: TifoWhere & { rows?: [number, number]; forwardM?: number; ground?: boolean; points?: TifoGroundPoint[] };
  /** smoke: 0–1, the share of it that rolls out along the ground instead of rising (a smoke bomb's
   * heavy, low cloud); default 0. */
  hug?: number;
  /** smoke: 0–1, how thick. */
  density?: number;
  /** smoke: how large each puff grows and how wide a plume spreads, against a flare's (1): a few
   * smoke bombs filling the end of the bowl are puffs several times the size, not more of them. */
  scale?: number;
  /** smoke: the low share of the cloud (`hug`) rolls out toward the pitch at this speed (m/s),
   * slowing over `rollS` seconds (default 3): smoke bombs on the ground in front of a stand fill the
   * pitch, since the stand behind them blocks the other way. */
  rollMps?: number;
  rollS?: number;
  /** smoke: rise speed, m/s. */
  riseMps?: number;
  /** smoke: how high a plume climbs over its source before it spreads out (m, default 8–14 for a
   * flare's, 9–14 for a pot's); each plume takes 80–120% of it. */
  riseM?: number;
  /** smoke: the pyro elements whose light colours it; each of their flares also sends up a plume. */
  litBy?: string[];
  /** smoke: extra smoke pots in the region (default from density and area). */
  emitters?: number;
  /** smoke: how far a flare's light carries through it (m, default 3.2): a long row of flares under
   * thick smoke lights the whole cloud. */
  glowRadiusM?: number;
  /** smoke: wind, m/s, pitch frame. */
  wind?: [number, number, number];
  /** fireworks: the shells, and where they burst: `heightM` above the pitch, spread `alongM` (the
   * stand's lateral coordinate, pitch frame: z for an end stand), launched `behindM` behind its top
   * row; each bursts `radiusM` wide. */
  fireworks?: { shells: TifoShell[]; heightM: [number, number]; radiusM: [number, number]; alongM: [number, number]; behindM?: number };
  /** pyro, smoke: when it is lit, on the show clock (s of the source video). Only a tifo with a
   * `show` plays it; otherwise everything is shown lit. Banners and seat maps (handFlags, cards) with
   * a `from` or `to` are there only between the two during a show. */
  from?: number;
  /** When it leaves the picture, on the show clock: a video that dissolves from one display to the
   * next. Flares and smoke fade out over the dissolve (about a second either side of `to`). */
  to?: number;
  /** pyro, smoke: already burning when the show reaches `from` (the footage dissolves to it): it fades
   * in with the dissolve, smoke fully risen, instead of being lit then. */
  alreadyLit?: boolean;
  /** dropBanner: during the show the sheet moves to this second mesh (same vertices, e.g. a curtain
   * let down, tools/tifo/lower_banner.py), between `from` and `to` on the show clock. */
  moveTo?: { mesh: string; from: number; to: number };
}

/** A tifo that plays: it rests at `rest` (seconds of the source video), and Play runs the show
 * clock from `playFrom` to `end` at real speed, then holds there. Elements already lit by
 * `playFrom` ignite when Play starts. */
export interface TifoShow {
  rest: number;
  playFrom?: number;
  end: number;
  /** A show of several displays: one button per part, each starting the show at its `t`. */
  chapters?: TifoChapter[];
  note?: string;
}

export interface TifoChapter {
  t: number;
  title: Localized;
  /** The footage dissolves into this part over this many seconds from `t`: the app crossfades the
   * whole picture the same way, and elements whose from / to is `t` switch at once under it. */
  dissolveS?: number;
  /** The part's video camera (a pose file): watching from the video camera, the view cuts to it. */
  pose?: string;
}

/** One display of several in the same tifo directory (e.g. a pre-match choreo and an in-match pyro
 * show). Each phase is listed as its own entry, `<dir>__<phase>`, and shows only its elements. */
export interface TifoPhase {
  id: string;
  title: Localized;
  when?: string;
  /** Left out of the menus (still opens from a direct link): a display that isn't ready to show. */
  hidden?: boolean;
  /** The stands this display covers, when it differs from the tifo's `stands` (a display in one end, another across the whole bowl). */
  stands?: StandSide[];
  elements: string[];
}

export interface TifoSpec {
  specVersion: string;
  id: string;
  title: Localized;
  stadium: string;
  /** The club whose view of the stadium lists this tifo (stadium.json `tenants` id). Absent = the default tenant,
   * so every tifo written before tenants stays where it was. Applies to every phase. */
  tenant?: string;
  stands: StandSide[];
  /** Stand cloth IDs whose usual mounting is visibly bare in this match's footage. */
  absentStandCloths?: string[];
  by?: string;
  /** Crowd profile (stadium.json `crowds` id) this display is shown with, e.g. a Maccabi home match's
   * `maccabi-home`. Opening the tifo switches to it unless the crowd was chosen by hand or by `?crowd=`;
   * a tifo with none (or no tifo) goes back to the stadium's default crowd. Applies to every phase. */
  crowd?: string;
  match?: { competition?: string; home?: string; away?: string; score?: string; date?: string | null; kickoffLight?: string };
  summary?: string;
  palette: TifoPaletteEntry[];
  elements: TifoElement[];
  /** How the app draws parts of this display. `smoke: "volume"` draws all its smoke as one lit
   * volume (src/tifo/smoke-volume.ts) instead of billboard puffs; default "puffs". */
  render?: {
    smoke?: 'puffs' | 'volume';
    /** Exposure scale in all light modes (default 1). */
    exposure?: number;
    /** Night-only exposure override and gain on this tifo's fabric. Day/golden keep their normal lighting. */
    night?: { exposure?: number; bannerGain?: number; exposureCues?: [seconds:number, scale:number][] };
    /** Interpret mapped hand-flag colours as sRGB inks rather than legacy crowd colours. */
    srgbFlags?: boolean;
    /** Mapped holders carry large folded terrace flags and swing them with their neighbours. */
    terraceFlags?: boolean;
    /** Hand flags are drawn as a checkerboard: two palette ids, squares across and along the cloth. The seat map's colour says which colour takes the corner square. `shirts` maps a palette id to a wardrobe outfit: that block's fans mostly (`shirtShare` %, default 80) wear it, so blocks of one colour read from afar. `holdShare` (%, default all) is how many fans hold a flag; above `upperT` (normalised height within the stand, 0..1) it is `holdShareUpper`: the upper tiers wave far fewer. */
    /** Blocks (seat-map section names) that keep the crowd's own fans through the display instead of joining it: the visiting end. */
    keepBlocks?: string[];
    /** Blocks forced vacant (present: false) for match-specific security separation buffers (הפרדה). */
    emptyBlocks?: string[];
    flagPattern?: { colors: [string, string]; cols: number; rows: number; shirts?: Record<string, string>; shirtShare?: number; holdShare?: number; upperT?: number; holdShareUpper?: number;
      /** Stands whose blocks are solid squares of one colour: `blockColors` (block name → palette id) where read, else the seat map's; `blockShirtShare` % of a block wear it (default 92), `blockHoldShare` % hold a flag (25; `blockHoldShareUpper` above `upperT`, 15). */
      blockStands?: StandSide[]; blockColors?: Record<string, string>; /** seats (inBlocks entries: `name@lo-hi` rows) that wear the other of `colors` than their block: a tier of two row bands. */ blockInvert?: string[]; blockShirtShare?: number; blockHoldShare?: number; blockHoldShareUpper?: number };
  };
  phases?: TifoPhase[];
  show?: TifoShow;
  /** Left out of the menus (still opens from a direct link), with all its phases. */
  hidden?: boolean;
  /** poses[0] is the default video camera; phasePoses names one per phase. */
  analysis?: { poses?: string[]; phasePoses?: Record<string, string> };
}

/** "<dir>__<phase>" → [dir, phase]. Two underscores: a tifo id is a URL slug ([a-z0-9_-]). */
export const PHASE_SEP = '__';
export function splitTifoId(id: string): [string, string | null] {
  const k = id.indexOf(PHASE_SEP);
  return k < 0 ? [id, null] : [id.slice(0, k), id.slice(k + PHASE_SEP.length)];
}

/** design/seats.json, written by tools/tifo/sample_seats.py --design (or by a designer). */
export interface TifoSeatDesign {
  source?: string;
  palette: Record<string, string>;
  /** seat id (as seatId() prints it) → palette id */
  seats: Record<string, string>;
  /** element id → seat ids it covers (no reading there; the element is what shows) */
  covered?: Record<string, string[]>;
}

/** design/<element>.mesh.json, written by tools/tifo/extract_banner.py. Pitch frame, metres. */
export interface TifoBannerMesh {
  element: string;
  kind?: 'dropBanner' | 'frontBanner' | 'manuela';
  texture: string;
  size?: { widthM: number; lengthM: number; bottomY: number; topY: number };
  positions: number[];
  uvs: number[];
  /** Sheet coordinates in metres (across, up the sheet) per vertex. */
  st?: number[];
  /** Per vertex: 1 where the fans hold the sheet, 0 where it hangs free. */
  support?: number[];
  /** Rigging, [x0,y0,z0, x1,y1,z1] per rope. */
  ropes?: number[][];
  indices: number[];
  texelM?: number;
  /** Cloth below this height is gathered out of sight there (a curtain let down behind the front
   * rail, tools/tifo/lower_banner.py): drawn held on that line. */
  clipY?: number;
}

/** analysis/<stem>/poses/<frame>.json — only the solved camera is used here. */
export interface TifoPose {
  frame: string;
  size: [number, number];
  solution?: { position: number[]; forward: number[]; up: number[]; vfovDeg: number; rmsPx?: number };
}

export interface TifoIndexMatch {
  competition?: string;
  home?: string;
  away?: string;
  score?: string;
  date?: string | null;
  kickoffLight?: 'day' | 'golden' | 'night';
}

export interface TifoIndexEntry {
  id: string;
  dir?: string;
  stadium: string;
  /** the club whose view lists it (TifoSpec.tenant); absent = the stadium's default tenant */
  tenant?: string;
  title: Localized;
  by?: string;
  club?: string;
  season?: string;
  stands?: StandSide[];
  kinds?: TifoElementKind[];
  hasShow?: boolean;
  poster?: string;
  preview?: string;
  when?: string;
  match?: TifoIndexMatch;
  hypothetical?: boolean;
  /** not listed in the menus (TifoPhase.hidden, TifoSpec.hidden) */
  hidden?: boolean;
}

export interface StadiumIndexEntry {
  id: string;
  name: Localized;
  city: string;
  capacity: number;
  seats?: number;
  defaultCrowd?: string;
  tenants?: { id: string; name: Localized; club?: string }[];
  poster?: string;
  turntable?: string;
}
