/**
 * Tifo spec (tifos/<id>/tifo.json) — the parts the app reads. docs/TIFO_SPEC.md is the full
 * description; the analysis tools in tools/tifo/ read the rest.
 */
import type { Localized, StandSide } from '../spec/types';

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
  /** long plastic strips passed down the stand over the fans' heads (effects.ts) */
  | 'streamers'
  /** hand flares: a burning core, its light and flicker (effects.ts) */
  | 'pyro'
  /** smoke rising off the stand, optionally lit by the element's flares (effects.ts) */
  | 'smoke'
  | 'other';

/** Where along the stand: between two entrances (vomitory numbers), inclusive. */
export interface TifoSpan { fromEntrance: string; toEntrance: string }

export interface TifoElement {
  id: string;
  kind: TifoElementKind;
  description?: string;
  text?: string;
  colors?: string[];
  /** Per-seat map for seat-based elements (handFlags, cards), relative to the tifo directory. */
  seatMap?: string;
  /** drape: cloths hung over the front of these vomitory portals (entrance numbers), below the number plate. */
  entrances?: string[];
  size?: { widthM?: number; heightM?: number };
  status: 'designed' | 'measured' | 'observed' | 'estimated';
  /** streamers: the rows they run over (front, back) and where along the stand. */
  rows?: [number, number];
  span?: TifoSpan;
  /** streamers: strip width, gap between strips, how high over the treads they're held, how far the
   * front end hangs down. Colours alternate in `colors` order. */
  strip?: { widthM: number; gapM?: number; heightM?: number; heldM?: number; hangM?: number };
  /** pyro: `count` flares spread evenly along one row, held `heldM` over the tread. */
  placement?: TifoSpan & { row: number; count: number; heldM?: number };
  /** smoke: which seats it rises from; forwardM sets the smoke pots down that far in front of them. */
  region?: TifoSpan & { rows: [number, number]; forwardM?: number };
  /** smoke: 0–1, how thick. */
  density?: number;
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
  elements: string[];
}

export interface TifoSpec {
  specVersion: string;
  id: string;
  title: Localized;
  stadium: string;
  stands: StandSide[];
  /** Stand cloth IDs whose usual mounting is visibly bare in this match's footage. */
  absentStandCloths?: string[];
  by?: string;
  match?: { competition?: string; home?: string; away?: string; score?: string; date?: string | null; kickoffLight?: string };
  summary?: string;
  palette: TifoPaletteEntry[];
  elements: TifoElement[];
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
  kind?: 'dropBanner' | 'frontBanner';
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
  solution?: { position: number[]; forward: number[]; up: number[]; vfovDeg: number; rmsPx: number };
}

export interface TifoIndexEntry {
  id: string;
  stadium: string;
  title: Localized;
  /** not listed in the menus (TifoPhase.hidden, TifoSpec.hidden) */
  hidden?: boolean;
}
