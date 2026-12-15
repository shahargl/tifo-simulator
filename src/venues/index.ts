import type { Group, InstancedMesh, Raycaster } from 'three';
import type { TerraceAnchor } from '../crowd/capo-terrace';
import type { Fan, StairSupporter } from '../crowd/types';
import type { SeatStore } from '../geometry/seatplan';
import type { StairMark } from '../geometry/stair-marks';
import type { createPhotoCamera, PhotoCamera } from '../match-day/camera';
import type { buildTerraces } from '../render/stands';
import type { StadiumSpec } from '../spec/types';
import type { TifoView } from '../tifo/render';

export type CameraPreset = NonNullable<StadiumSpec['views']>[number];

/** Optional exceptions to stadium.json. State belonging to a scene is created per mount. */
export interface Venue {
  defaultViews?: CameraPreset[];
  extraViews?(spec: StadiumSpec, anchors: TerraceAnchor[], aspect: number): CameraPreset[];
  terraces?: typeof buildTerraces;
  collectStairs?: boolean;
  signage?(): { group: Group; setCrowd(id: string): void };
  stairs?(cast: {
    crowd: string; display?: string; marks: StairMark[]; roster: Fan[]; firstId: number; supporters: StairSupporter[];
  }): StairSupporter[] | undefined;
  drumline?: { platform: string; crowd: string };
  clubScreens?: boolean;
  videoDistance?(ray: Raycaster, pick: InstancedMesh, terraces: Group): number | undefined;
  photo?(...args: Parameters<typeof createPhotoCamera>): Promise<PhotoCamera>;
  /** Direct-link-only reconstruction, independent of the tifo directory index. */
  standalone?: {
    id: string;
    loading: string;
    description: string;
    error: string;
    load(store: SeatStore, signal: AbortSignal): Promise<TifoView>;
  };
}

// Stadium discovery is data-driven. Only venues with custom behaviour need an entry here.
const adapters = new Map<string, () => Promise<Venue>>([
  ['bloomfield', () => import('./bloomfield').then(m => m.bloomfield)],
  ['teddy', () => import('./teddy').then(m => m.teddy)],
]);

export async function venueFor(id: string): Promise<Venue> {
  return adapters.get(id)?.() ?? {};
}

const defaults: CameraPreset[] = [
  { id: 'aerial', label: 'Aerial', pos: [-175, 125, 195], target: [0, 6, 0] },
  { id: 'pitch', label: 'Centre circle', pos: [0, 1.7, 0], target: [60, 9, 0], fov: 60, nav: 'interior' },
  { id: 'top', label: 'Plan', pos: [0, 330, 0.01], target: [0, 0, 0], fov: 40 },
];

export function venueCameras(venue: Venue, spec: StadiumSpec, anchors: TerraceAnchor[], aspect: number) {
  const views = spec.views?.length ? spec.views : venue.defaultViews ?? defaults;
  return [...views, ...(venue.extraViews?.(spec, anchors, aspect) ?? [])];
}
