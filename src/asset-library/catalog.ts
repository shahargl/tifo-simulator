export const kinds = ['shirt', 'hat', 'scarf', 'flag', 'banner'] as const;

export interface SourcePhoto {
  path:string; url:string; page:string; credit:string; rights:string; view:string; width:number; height:number;
}
export interface Asset {
  id: string;
  name: string;
  kind: string; // Keep future catalog kinds browsable without a simulator release.
  side: string;
  method?: 'photo-rectified'|'standard-artwork';
  hoist?: 'left'|'right';
  baseColor: string;
  artwork?: string;
  reference?: string;
  texture?: string;
  width: number;
  height: number;
  notes: string;
  provenance?: string;
  rights?: string;
  collection?: 'reference'|'wearable';
  wearable?: 'shirt'|'beanie'|'scarf';
  photos?: SourcePhoto[];
}

/** Source-bank photos are evidence, not UV maps — in particular a flag
 * photographed in a crowd must not become a 3D flag with the crowd on it. */
export function hasModel(a:Asset):boolean {
  if(a.collection==='reference')return false;
  return !!a.wearable || ((a.kind==='banner'||a.kind==='flag')&&!!a.artwork) ||
    (a.kind==='shirt'&&!!a.texture);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function libraryPath(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith('/asset-library/')) return false;
  const url = new URL(value, 'https://catalog.invalid');
  return url.origin === 'https://catalog.invalid' && url.pathname.startsWith('/asset-library/');
}

function isAsset(value: unknown): value is Asset {
  if (!isRecord(value)) return false;
  return [value.id, value.name, value.kind, value.side, value.baseColor].every(s => typeof s === 'string' && s.trim()) &&
    typeof value.notes === 'string' && [value.width, value.height].every(n => typeof n === 'number' && Number.isSafeInteger(n) && n > 0) &&
    libraryPath(value.artwork) && libraryPath(value.reference) && (value.texture === undefined || libraryPath(value.texture));
}

export function readCatalog(data: unknown): Asset[] {
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.assets) || !data.assets.every(isAsset)) {
    throw new Error('Unsupported or invalid asset catalog.');
  }
  const assets = data.assets;
  if (new Set(assets.map(a => a.id)).size !== assets.length) throw new Error('Duplicate asset ID.');
  return assets;
}
