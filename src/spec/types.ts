/**
 * Stadium Spec v0.1 — the contract between stadium research and the simulator.
 *
 * One JSON file per stadium (`stadiums/<id>/stadium.json`). Everything the
 * renderer and the tifo engine need is in here; nothing about a specific
 * stadium is hard-coded in `src/`. See docs/STADIUM_SPEC.md for the prose
 * version, conventions, and how to add a stadium.
 *
 * Coordinate frame ("pitch frame"), shared by every field below:
 *   origin = centre spot at grass level, metres
 *   +X     = along the long axis toward the end named by `frame.plusX`
 *   +Z     = across the pitch toward the side named by `frame.plusZ`
 *            (+Z is +X rotated 90° clockwise seen from above)
 *   +Y     = up
 */

export type Vec2 = [number, number]; // [x, z] in the pitch frame
export type Vec3 = [number, number, number];
export type Localized = { en: string; he?: string; [lang: string]: string | undefined };

export type StandSide = 'west' | 'north' | 'east' | 'south';

export interface StadiumSpec {
  specVersion: '0.1';
  id: string;
  name: Localized;
  /** What the spec describes and when that was last true. */
  status: { describes: string; asOf: string };
  /** Artistic night calibration. Unspecified lights use the standard bowl wash. */
  nightLighting?: {
    hemisphere?: number;
    haze?: { color: string; density: number };
    wash?: Partial<Record<StandSide, { angleDeg: number; penumbra: number; intensity: number }>>;
  };
  location: {
    lat: number;
    lon: number;
    address: Localized;
    city: string;
    country: string;
    timezone: string;
  };
  frame: {
    /** Human name of the +X end, e.g. "north end (Gate 4/5)". */
    plusX: string;
    plusZ: string;
    /** Compass bearing of +X, degrees clockwise from true north. */
    plusXBearingDeg: number;
  };
  /** What each stand is called locally (Bloomfield: by its gates, e.g. "Gate 4–5"). */
  stands: Record<StandSide, { name: Localized; short: string; role: string }>;
  facts: {
    capacity: number;
    executiveSuites?: number;
    opened?: string;
    rebuilt?: string;
    architects?: string[];
    owner?: string;
    operator?: string;
    tenants?: { club: string; homeEnd?: StandSide; ultras?: string }[];
    costNIS?: number;
  };
  pitch: PitchSpec;
  seatPlan: SeatPlanSpec;
  profiles: ProfilesSpec;
  gates: GateSpec[];
  seating: SeatingSpec;
  envelope: EnvelopeSpec;
  structures: StructuresSpec;
  /** Crowd profiles for this stadium (crowd/types.ts CrowdProfile), relative to the stadium directory. */
  crowds?: { id: string; file: string; /** only this tenant's view lists it (src/tenant.ts) */ tenant?: string }[];
  /** Ordinary home-end hand flags when this crowd is present without a choreographed display. */
  matchdayFlags?: { crowd: string; designs: MatchdayFlagSpec[]; tenant?: string };
  /** The clubs that play here. Each has its own view of the stadium: its tifos, crowd profiles and club cloths
   * (src/tenant.ts). Without this list the stadium has a single, unnamed tenant and nothing is filtered. */
  tenants?: TenantSpec[];
  fanZones: FanZoneSpec[];
  /** Camera presets for this stadium. Without them the app uses Bloomfield's presets (src/main.ts). */
  views?: ViewSpec[];
  references: {
    sources: SourceRef[];
    photos: PhotoRef[];
  };
  /**
   * Provenance for individual values, keyed by JSON pointer into this file
   * (e.g. "/profiles" or "/seatPlan/calibration/stairMargin"). Anything not listed inherits the
   * nearest listed ancestor. `scripts/check-spec.ts` turns this into the
   * "what is still estimated" report.
   */
  provenance: Record<string, Provenance>;
}

export interface ViewSpec {
  id: string;
  label: string;
  pos: Vec3;
  target: Vec3;
  fov?: number;
  /** 'interior': a spectator's view, kept inside the stadium (render/scene.ts setNavMode). */
  nav?: 'free' | 'interior';
}

export interface MatchdayFlagSpec {
  asset: string;
  /** Physical dimensions in metres; seats are representative holders, not historical ticket claims. */
  width: number;
  height: number;
  pole: number;
  seats: string[];
}

export interface Provenance {
  /**
   * verified  = stated by a primary/authoritative source
   * derived   = computed from verified data (e.g. measured off OSM geometry)
   * estimated = read off photos / engineering judgement — replace when possible
   * assumed   = placeholder with no evidence; must be replaced
   */
  status: 'verified' | 'derived' | 'estimated' | 'assumed';
  sources?: string[];
  note?: string;
}

export interface SourceRef {
  id: string;
  title: string;
  url: string;
  retrieved: string;
  license?: string;
}

export interface PhotoRef {
  file: string; // relative to stadiums/<id>/reference/
  shows: string;
  viewpoint?: string;
  date?: string;
  license: string;
  url: string;
}

export interface PitchSpec {
  length: number; // touchline length (goal line to goal line)
  width: number;
  /** Full grassed area incl. run-off. */
  grass: { length: number; width: number };
  surface: string;
  mowing: { pattern: 'transverse-stripes' | 'longitudinal-stripes' | 'checker'; stripes: number };
  lineWidth: number;
}

/**
 * Where the seats come from. Seats are not invented: they are the official
 * seat map (every seat's block, entrance, row, number and plan position),
 * built into `derived/seatplan.json` by the scripts named in `build`.
 */
export interface SeatPlanSpec {
  source: 'vivenu';
  file: string;
  build: string;
  calibration: {
    unitsPerBackgroundPx: number;
    goalLinesPx: Vec2;
    touchLinesPx: Vec2;
    flipX: boolean;
    flipZ: boolean;
    excludeSections?: string[];
    squashedRowDepth?: number;
    repairRowDepth?: number;
    stairMargin?: number;
    maxSeatPitch?: number;
  };
  /**
   * Vomitory detection (see src/geometry/vomitories.ts): a gap of minGap–maxGap metres between
   * neighbouring seats of the same row, for at least minRows rows starting at one of
   * tierStartRows, is a tunnel mouth.
   */
  vomitories?: { minGap?: number; maxGap?: number; minRows?: number; tierStartRows?: number[] };
  rowNumbering: string;
  seatNumbering: string;
  /** Which stand each gate belongs to (seat map sections carry a gate). */
  standOfGate: Record<string, StandSide>;
  /** Per-block exceptions to `standOfGate`, for blocks with no gate or a gate on another side. */
  standOfSection?: Record<string, StandSide>;
}

/** One straight run of rows: tread height y = y0 + (row - rows[0]) * riser. */
export interface RowRun {
  rows: Vec2;
  y0: number;
  riser: number;
}

export interface ProfilesSpec {
  stands: Record<StandSide, RowRun[]>;
  sectionOverrides: (RowRun & { sections: string[]; note?: string })[];
}

export interface GateSpec {
  id: string;
  entrances: string;
  stand: StandSide;
  /** Blocks as published (may name blocks the seat plan splits or renames). */
  blocks: string[];
  /** Gate labels in the seat plan that this published gate covers (e.g. "1/VIP" → ["1", "VIP", "עיתונאים"]). */
  planGates: string[];
  /**
   * Published seat count for this gate (e.g. from the club or Wikipedia), when one is published.
   * Informational: the seats themselves come from `seatPlan`, and
   * `npm run spec:check` reports how far the two disagree.
   */
  seats?: number;
  /** Optional published breakdown of `seats` by ticket category (names as published). */
  split?: Record<string, number>;
  use: string;
}

export interface SeatingSpec {
  seatSize: { width: number; backHeight: number; depth: number };
  palette: { id: string; name: string; hex: string }[];
  pattern: SeatPatternSpec;
}

export interface SeatPatternSpec {
  type: 'stochastic-gradient';
  seed: number;
  /**
   * Gradient over normalised height within each stand (0 = lowest seat, 1 =
   * highest). Weights are relative probabilities of each palette id.
   */
  stops: { t: number; weights: Record<string, number> }[];
}

export interface EnvelopeSpec {
  /** Outermost plan outline of the facade (the "girdle"), pitch frame. */
  outline: Vec2[];
  outlineSource: string;
  /**
   * A roof over the whole bowl that also forms the facade (src/render/roof.ts). When set, it is
   * drawn instead of the open-bowl facade that the fields below describe (src/render/shell.ts).
   */
  roof?: RoofSpec;
  /** The raised concourse deck the roof stands on, with its stairs down to the plaza. */
  plinth?: PlinthSpec;
  soffitHeight?: number;
  soffitInset?: number;
  girdleHeight?: { ends: number; sides: number; zigzag: number };
  crownHeight?: { ends: number; sides: number };
  /** Minimum gap between the last row and the inner face of the crown. */
  crownClearance?: number;
  colonnade?: { spacing: number; diameter: number; inset: number };
  balcony?: { height: number; depth: number };
  groundFloorInset?: number;
  colors: { skin: string; soffit: string; columns: string; glazing: string; /** Inner wall behind the last rows; default the white wave of Bloomfield. */ interior?: string };
}

/**
 * A ring roof lofted through closed plan loops, from the opening over the pitch out to the foot of
 * the facade. Heights are given at the middle of each side and blend round the corners.
 */
export interface RoofSpec {
  /**
   * Loops from the inner edge outward, each further out than the one before in every direction.
   * The last one is the facade foot (or, with `belly`, its widest girth); the glazed ground floor
   * runs under it down to the ground.
   */
  loops: RoofLoop[];
  /** The roof is translucent from loops[0] out to loops[translucentTo] (0: no translucent band). */
  translucentTo: number;
  /** Thickness where the solid roof starts (behind the translucent band), the fascia seen from the pitch. */
  edgeDepth: number;
  /**
   * Underside: from the fascia back to a rear wall this far behind the last row, `clearance` above
   * it. With `fall`, it drops no more than that from the fascia, and the rear wall is taller instead.
   */
  underside: { behindLastRow: number; clearance: number; fall?: number };
  /** A building front on the rear wall of these sides: `color` panels with glazed floors, metres below the underside. */
  rearWall?: { sides: StandSide[]; color: string; glazing: [number, number][] };
  /** Radial trusses under the roof, from the inner edge back to the rear wall, deepest at the wall; `rings` lattice trusses run round between the catwalk and the wall. */
  trusses: { spacing: number; depth: number; rings?: number };
  /**
   * Floodlights on the catwalk that runs round loops[catwalk.loop]. With `depth`, the catwalk is a
   * lattice girder that deep, its lamps along the top chord; without, a walkway and rail.
   */
  catwalk: { loop: number; lights: number; depth?: number };
  /**
   * Below the last loop the shell curls back under itself: a rounded belly `tuck` metres in and
   * down to `soffit`, over a glazed concourse `glazingSetback` further in, standing on the plinth.
   * Without it the facade drops straight from the last loop to the ground.
   */
  belly?: { soffit: Record<StandSide, number>; tuck: number; glazingSetback: number };
  /**
   * Columns under the belly, evenly spaced round the facade (or along the `sides` named), each a
   * trunk that forks into a V.
   */
  columns?: { count: number; trunk: number; spread: number; diameter: number; sides?: StandSide[] };
  /** Diamond shingles of the cladding, metres across and up the surface. */
  shingles?: { width: number; height: number };
  /** Lettering on the shell, centred on the ray at `bearing` (degrees from +X toward +Z) at height `y`. */
  signs?: { lines: { text: string; height: number }[]; gap: number; bearing: number; y: number; color: string }[];
  /** Lettering on a panel on the rear wall above the last row, facing the bowl, on the ray at `bearing`. */
  wallSigns?: { lines: { text: string; height: number }[]; gap: number; bearing: number; y: number; color: string; panel: { color: string; width: number; height: number } }[];
  /** Glazed slits in the shell, round from one bearing to the other at height `y`. */
  ribbons?: { from: number; to: number; y: number; height: number }[];
  /** Lit at night (and the facade, less, at golden hour): the facade uplight and the underside wash. */
  lighting?: { facade: string; underside?: string };
  /** `translucent` is the band lit through from below; `translucentTop` how it looks from above (default the same). */
  colors: { cladding: string; underside: string; translucent: string; translucentTop?: string; trusses: string };
}

/** A raised deck round the stadium, walled where the plaza lies below it, banked where the ground meets it. */
export interface PlinthSpec {
  /** Plan of the deck, pitch frame, counter-clockwise or clockwise. */
  outline: Vec2[];
  /** Deck level above the pitch. */
  height: number;
  /** Edges (i: outline[i] → outline[i+1]) where the ground rises to the deck: a slope this wide instead of a wall. */
  banks?: { edges: number[]; width: number };
  /** Edges with a glazed shopfront in the wall, this high from the plaza. */
  shopfronts?: { edges: number[]; height: number };
  /** Straight stairs from the deck down to the plaza over a plan rectangle; `down` is the way they descend. */
  stairs: { id: string; x: Vec2; z: Vec2; down: '+x' | '-x' | '+z' | '-z'; flights: number; lanes: number }[];
  /** Glass boxes on the deck (lift and stair heads). */
  pavilions?: { at: Vec2; size: Vec2; height: number }[];
  colors: { wall: string; deck: string; glass: string; rails: string };
}

export interface RoofLoop {
  /** A rounded rectangle; radius is per corner [+X+Z, −X+Z, −X−Z, +X−Z] or one for all. */
  rect?: { x: Vec2; z: Vec2; radius: number | [number, number, number, number] };
  /** Use envelope.outline as this loop's plan, `inset` metres in toward the centre spot. */
  outline?: true;
  inset?: number | Record<StandSide, number>;
  /** Height at the middle of each side; corners blend between the two sides. */
  height: Record<StandSide, number>;
  /** Extra height at the middle of a side, falling to nothing toward its corners (an arched edge). */
  arch?: Partial<Record<StandSide, number>>;
}

export interface StructuresSpec {
  pylons: { id: string; at: Vec2; diameter: number; height: number }[];
  arches: ArchSpec[];
  canopies: CanopySpec[];
  /** Glazed hospitality levels built into a stand (e.g. behind the front rows, under an upper tier). */
  lounges?: LoungeSpec[];
  /** Passages through the seating, e.g. the players' tunnel. */
  tunnels?: TunnelSpec[];
  /** Platforms built on a vomitory roof, e.g. the ultras' capo stage. */
  stages?: StageSpec[];
  /** Free-standing decks on the gangway (not an entrance roof). */
  capoPlatforms?: CapoPlatformSpec[];
  /** Top tube, in order from pitch-viewer's left to right. Includes bare bays. */
  supporterFences?: { id: string; top: Vec3[] }[];
  /** Club cloth fixed to the stadium, independent of crowd or display selection. */
  standBanners?: StandBannerSpec[];
  screens: ScreenSpec[];
  /** Advertiser LED screens standing in front of a stand (render/sponsor-screen.ts). */
  sponsorScreens?: SponsorScreenSpec[];
  /** `words` repeat along the LED boards; without them the boards carry Bloomfield's text. */
  boards: { height: number; offset: number; lightNorthEnd?: boolean; words?: string[] };
  dugouts: DugoutSpec[];
  galleries?: GallerySpec[];
  pressDesks?: PressDeskSpec;
  goals: { width: number; height: number; depth: number };
}

export interface ArchSpec {
  id: string;
  side: StandSide;
  /** Plan line of the arch: the bottom chord runs from `from` to `to`. */
  from: Vec2;
  to: Vec2;
  springHeight: number;
  /** Height of the bottom chord over the flat middle section. */
  crownHeight: number;
  /** Length of the flat middle section. */
  flatLength: number;
  depth: number;
  width: number;
  panel: number;
  floodlights: number;
}

export interface CanopySpec {
  id: string;
  side: StandSide;
  x: Vec2; // extent along X
  z: Vec2; // extent along Z (front edge first)
  height: Vec2; // height at front, back
  depth: number;
  /** Roof sheet colour; default white. */
  color?: string;
}

export interface LoungeSpec {
  id: string;
  x: Vec2; // extent along X
  z: Vec2; // front edge (pitch side) first, then back
  /** Walkway level in front of the glazing. */
  floor: number;
  /** Roof level (usually the walkway in front of the tier above). */
  top: number;
  /** Distance from the front edge back to the glass. */
  glazingSetback: number;
  /** Height of the solid band at the top of the façade, over the walkway; the glass is below it. */
  fascia?: number;
}

/** A block built over the back of a stand on columns, e.g. TV and commentary positions. */
export interface GallerySpec {
  id: string;
  x: Vec2;
  z: Vec2; // front face (pitch side) first, then back
  /** Underside and roof heights. */
  bottom: number;
  top: number;
  /** The window band, in metres above the underside: from, to. */
  windows: Vec2;
  /** Positions along X of the columns under the front edge. */
  columns?: number[];
  /** Where the columns stand. */
  columnFoot?: number;
}

/** Desks in front of every row of the named blocks (a press tribune). */
export interface PressDeskSpec {
  blocks: string[];
  height: number;
  depth: number;
}

export interface DugoutSpec {
  centreX: number;
  length: number;
  /** Front edge (pitch side). */
  z: number;
  /** Built into the front of the stand under the first rows: depth back into it and roof height.
   * Without it, an acrylic shell standing on the touchline. */
  builtIn?: { depth: number; height: number };
}

export interface TunnelSpec {
  id: string;
  x: Vec2;
  z: Vec2; // mouth (pitch side) first
  height: number;
  opening: { width: number; height: number };
}

export interface StageSpec {
  id: string;
  /** Entrance number of the vomitory it sits on (as detected from the seat plan). */
  entrance: string;
  /** Approximate plan position, to pick between vomitories with the same entrance. */
  near: Vec2;
  railHeight: number;
  /** Banner hung on the front wall above the mouth. */
  banner?: { text: string; color: string; background: string };
  note?: string;
}

/** One club's own view of a stadium. Items tagged `tenant: <id>` (crowds, club cloths, the capo platform, matchday
 * flags, tifos) appear only there; untagged items are shared. */
export interface TenantSpec {
  id: string;
  /** Shown beside the other tenants' names in the panel */
  name: { en: string; he?: string };
  /** The club's name as the scoreboard and tifo `match.home` spell it */
  club: string;
  /** The view a link without `?tenant=` opens (exactly one) */
  default?: boolean;
  /** Crowd profile (stadium.json `crowds` id) used when nothing else is chosen */
  crowd: string;
  /** Shows the stadium-wide Hapoel supporter-wear archive (asset library, front-row camera). Default false. */
  archive?: boolean;
}

export interface StandBannerSpec {
  id: string;
  /** only this tenant's view mounts it */
  tenant?: string;
  asset: string;
  /** Width on an existing stage front, centred between its side rails, or two
   * fixed top tie points (left/right as viewed from the pitch) in pitch frame. */
  mount: { stage: string; width: number; offset?: number } | { rail: [Vec3, Vec3] }
    /** Existing top tube over the main, numbered portal, without additional posts. */
    | { entrance: string; width: number; offset?: number }
    /** A small cloth fixed to the inside of the actual rear wall. The ray from
     * the centre spot through `toward` selects a facet; dimensions in metres. */
    | { wall: { toward: Vec2; belowLip: number; width: number } }
    /** Metres along a shared fence; physical drop is independent of photographic foreshortening. */
    | { fence: string; span: [number, number]; drop: number }
    /** Top edge along an elevated concrete tier fascia (left/right as viewed from the pitch), without ground posts. */
    | { fascia: [Vec3, Vec3]; drop?: number };
  placement: 'observed' | 'estimated';
  note: string;
}

export interface CapoPlatformSpec {
  id: string;
  /** only this tenant's view builds it */
  tenant?: string;
  between: [string, string];
  stand: StandSide;
  /** Distance from the line of portal mouths towards the pitch (metres). */
  frontOffset: number;
  width: number;
  depth: number;
  deckAboveGangway: number;
  railHeight: number;
}

export interface ScreenSpec {
  id: string;
  at: Vec3; // centre of the screen face
  facing: Vec2; // direction the face points, in plan
  width: number;
  height: number;
  /** Hung from the roof on hangers instead of standing on legs on the stand. */
  hung?: boolean;
}

export interface SponsorScreenSpec {
  id: string;
  at: Vec3; // centre of the lit face
  facing: Vec2; // direction the face points, in plan
  width: number;
  height: number;
  /** A panel above the face with the stadium's name: one line of text per entry. */
  header?: { height: number; lines: string[] };
  /** A concrete block this deep behind the frame, so the screen sits on the wall instead of floating in front of it. */
  backM?: number;
}

export interface FanZoneSpec {
  id: string;
  name: string;
  gate: string;
  blocks: string[];
  color: string;
  note: string;
}
