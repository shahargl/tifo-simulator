/**
 * The crowd as data. A Fan is everything that makes one person look and move the way they do;
 * a CrowdProfile is the recipe that fills a stadium with them. Both are plain JSON-able objects, so
 * a crowd can be generated, saved, edited per seat, and driven by a tifo, without touching render code.
 */
import type { StandSide } from '../spec/types';
import type { StairMark } from '../geometry/stair-marks';

export type HairStyle = 'bald' | 'short' | 'long';
export type Stance = 'stand' | 'sit';
/** Arm positions; crowd/layer.ts (vertex shader, poseArm) holds the joint angles for each. */
export type Pose = 'rest' | 'armsUp' | 'flag' | 'card' | 'scarf' | 'clap' | 'fist' | 'phone';
/** How the fan moves over time. */
export type Motion = 'still' | 'sway' | 'jump' | 'bounce' | 'clap' | 'wave' | 'pump' | 'hold' | 'poleWave' | 'terraceWave' | 'doublePole';
export type PropKind = 'none' | 'flag' | 'card' | 'scarf';

export type NeckScarfKind =
  | 'graffiti'
  | 'lyric'
  | 'haifa-bars'
  | 'haifa-ultras'
  | 'mta-bars'
  | 'mta-ultras'
  | 'beitar-bars'
  | 'beitar-ultras'
  | 'hapoel-bars';

export interface Fan {
  /** Ticket index for seated/standing ticket holders. Stair-only extras use a render id after the last ticket. */
  seat: number;
  present: boolean;
  /** Outfit id from the wardrobe, or 'bare-torso' for the uncropped summer body. */
  outfit: string;
  /** 0 = lightest … 1 = darkest skin tone. */
  skin: number;
  hair: HairStyle;
  /** Hair colour id (crowd/palette.ts). */
  hairColor: string;
  beard: boolean;
  /** Hat colour id, or null for no hat. */
  hat: string | null;
  bucketHat?: boolean;
  glossyShirt?: boolean;
  /** Vary footing, heading and tempo within the ticket's standing space. */
  looseStance?: boolean;
  /** One active two-panel tifo print sheet; panel 0 is its left half. */
  flagPrint?: { sheet: string; panel: 0 | 1; raise?: [number, number] };
  /** Optional club/ultras merchandise, independent of choreographed hand props. */
  beanie?: 'uhta';
  neckScarf?: NeckScarfKind;
  pants: string;
  /** Body height in metres (1.75 is the mesh's own height). */
  height: number;
  /** Width multiplier, ~0.9 slim … 1.15 broad. */
  build: number;
  stance: Stance;
  pose: Pose;
  motion: Motion;
  /** 0..1, how strongly they move. */
  energy: number;
  prop: PropKind;
  /** Prepared printed matchday flag. Choreographed flags use propColor alone. */
  flagAsset?: string;
  /** Colour of the flag / card / scarf, as a CSS colour. */
  propColor: string;
  /** A choreographed hand flag authored in sRGB; older shows keep the historical GPU colour encoding. */
  srgbFlag?: boolean;
}

export type Weighted<T extends string> = Partial<Record<T, number>>;

/** Separate from the ticketed roster: a supporter on a physical step has no bookable seat. */
export interface StairSupporter { mark:StairMark; fan:Fan }

/** A rule of a profile: which seats it applies to, and what to change there. Later rules win. */
export interface CrowdZone {
  match: {
    stands?: StandSide[];
    /** Block names; `name@lo-hi` limits an entry to that block's numeric rows lo to hi, `name#lo-hi` to its seat numbers (e.g. "317#1-194"; both: "317@7-33#1-194"). */
    blocks?: string[];
    gates?: string[];
    /** Inclusive numeric row range. */
    rows?: [number, number];
  };
  /** Share of seats taken, 0..1. */
  occupancy?: number;
  stance?: Weighted<Stance>;
  outfits?: Record<string, number>;
  motion?: Weighted<Motion>;
  pose?: Weighted<Pose>;
  energy?: [number, number];
  note?: string;
}

export interface CrowdProfile {
  id: string;
  name: { en: string; he?: string };
  description?: string;
  /** Occupancy of usable stair positions, not seat occupancy or additional official capacity. */
  stairCrowd?: {platform:string; centralShare:number; outerShare:number; taperMetres:[number,number]};
  /** Optional match-day costume distribution; all distances are metres relative to the stage. */
  bareTorso?: {
    platform: string;
    peakShare: number;
    /** Full-density core, then the end of the taper. */
    lateral: [number, number];
    uphill: [number, number];
    pitchward: [number, number];
  };
  /** Who people are, stadium-wide. */
  people: {
    /** Skin tone sampled uniformly from this 0..1 range, then mixed with `skinDark` share. */
    skin: [number, number];
    skinDark?: number;
    hair: Weighted<HairStyle>;
    hairColors: Record<string, number>;
    beard: number;
    hat: number;
    hatColors: Record<string, number>;
    pants: Record<string, number>;
    height: { mean: number; sd: number };
  };
  /** Defaults for every seat, then zones in order. */
  base: Required<Omit<CrowdZone, 'match' | 'note'>>;
  zones: CrowdZone[];
  /** The visiting supporters' end, applied after the zones. Its outfits are the opponent's
   * (`clubs`, keyed by the club's name as a tifo's `match.away` gives it), or the zone's own when
   * the opponent is unknown or not listed. Home merchandise is never drawn there. */
  away?: CrowdZone & { clubs?: Record<string, { outfits: Record<string, number>; occupancy?: number; note?: string }> };
}
