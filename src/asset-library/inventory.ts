// This module is loaded when the library opens. These are JSON metadata imports,
// never image imports: a photo's path is an offline reference, not a build asset.
import bank from '../../asset-sources/web/index.json';
import recipes from '../../tools/supporter-wear/shirts.json';
import shirts from '../../public/supporter-wear/shirts/manifest.json';
import accessories from '../../public/supporter-wear/accessories/sources.json';
import type {Asset, SourcePhoto} from './catalog';

interface BankImage {
  file: string; imageUrl: string; sourcePage: string; view: string;
  credit: string; rights: string; width: number; height: number; sha256: string;
}
interface BankItem {
  id: string; kind: string; name: string; affiliation: string; sport: string; notes: string;
  images: BankImage[]; additionalSources?: {id: string}[];
}
interface Recipe {
  id: string; front: {source: string}; back: {source: string} | null; weave?: {source: string};
}
interface InventorySources {
  categories: Record<string, BankItem[]>;
  recipes: {
    provenance: string;
    sources: Record<string, {file: string; sha256: string; provenance?: string}>;
    shirts: Recipe[];
  };
  shirts: {id: string; name: string; sleeveColor: string}[];
  accessories: {id: string; source: string; sha256: string}[];
  // [bank ID, curated ID]. Explicit design identifications only, not string similarity.
  sameDesign: readonly (readonly [string, string])[];
}
const sources: InventorySources = {
  categories: bank.categories, recipes, shirts: shirts.shirts, accessories: accessories.items,
  // gate45-rail/photographic-evidence.md identifies these away views as art
  // references for the long wordmark, NOT evidence of the same cloth or mount.
  sameDesign: [['ultras-hapoel-devil-wordmark', 'uh-long-devil-wordmark']],
};

interface Group {
  item: BankItem;
  photos: SourcePhoto[];
  wearable?: {id: string; type: NonNullable<Asset['wearable']>; name?: string; color?: string};
  curated?: Asset;
}
const bankPrefix = 'asset-sources/web/';
function requireThat(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(`Invalid inventory: ${reason}`);
}
function unique<T extends {id: string}>(rows: readonly T[], label: string) {
  const map = new Map<string, T>();
  for (const row of rows) {
    requireThat(row.id.trim(), `empty ${label} ID`);
    requireThat(!map.has(row.id), `duplicate ${label} ID: ${row.id}`);
    map.set(row.id, row);
  }
  return map;
}
function publisherUrl(value: string) {
  const url = new URL(value);
  requireThat(url.protocol === 'https:' || url.protocol === 'http:', `invalid publisher URL: ${value}`);
  return value; // Preserve the publisher's exact spelling, query and escaping.
}
function photo(image: BankImage): SourcePhoto {
  requireThat(!/[\\:#?%]/.test(image.file) && image.file.split('/').every(part => part && part !== '.' && part !== '..'),
    `unsafe bank-relative path: ${image.file}`);
  requireThat(/^[a-f0-9]{64}$/.test(image.sha256) && [image.width, image.height].every(n => Number.isSafeInteger(n) && n > 0) &&
    [image.view, image.credit, image.rights].every(value => value.trim()), `invalid photo metadata: ${image.file}`);
  return {path: image.file, url: publisherUrl(image.imageUrl), page: publisherUrl(image.sourcePage),
    view: image.view, width: image.width, height: image.height, credit: image.credit, rights: image.rights};
}

/** Identity precedence: active curated ID, active wearable ID, then bank ID.
 * The alias map contains only alternate IDs; every value is a final asset ID.
 * Keep the curated order (including the existing default/deep links), then
 * append remaining entries in the reviewed reference index's order. */
export function extendCatalog(curated: readonly Asset[], input: InventorySources = sources): {assets: Asset[]; aliases: Map<string, string>} {
  const byId = new Map<string, Group>();
  const groups: Group[] = [];
  function bind(id: string, group: Group) {
    requireThat(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id), `invalid source ID: ${id}`);
    requireThat(!byId.has(id) || byId.get(id) === group, `ambiguous source ID: ${id}`);
    byId.set(id, group);
  }
  for (const [kind, items] of Object.entries(input.categories)) {
    for (const item of items) {
      requireThat(item.kind.replaceAll(' ', '-') === kind && item.images.length, `invalid category or missing photos: ${item.id}`);
      requireThat(!byId.has(item.id), `duplicate bank ID: ${item.id}`);
      const group: Group = {item, photos: item.images.map(photo)};
      groups.push(group);
      bind(item.id, group);
      for (const source of item.additionalSources ?? []) bind(source.id, group);
    }
  }
  for (const [bankId, curatedId] of input.sameDesign) {
    const group = byId.get(bankId);
    requireThat(group, `unknown design reference: ${bankId}`);
    bind(curatedId, group);
  }

  // Never identify a garment from its name, a shared shop URL, or a photo
  // alone (one match photograph can contain multiple different designs).
  function fromSource(id: string, path: string, sha256: string) {
    const group = byId.get(id);
    requireThat(group && group.item.images.some(i => i.file === path && i.sha256 === sha256), `unverified source for ${id}: ${path}`);
    return group;
  }
  function wear(group: Group, wearable: NonNullable<Group['wearable']>) {
    requireThat(!group.wearable, `duplicate wearable for ${group.item.id}`);
    bind(wearable.id, group);
    group.wearable = wearable;
  }
  const shirtRecipes = unique(input.recipes.shirts, 'recipe');
  for (const shirt of unique(input.shirts, 'shirt').values()) {
    const recipe = shirtRecipes.get(shirt.id);
    requireThat(recipe, `no recipe for ${shirt.id}`);
    let group: Group | undefined;
    for (const panel of [recipe.front, recipe.back, recipe.weave]) {
      if (!panel) continue;
      const source = input.recipes.sources[panel.source];
      requireThat(source, `unknown shirt source: ${panel.source}`);
      const manifest = source.provenance ?? input.recipes.provenance;
      requireThat(manifest.startsWith(bankPrefix) && manifest.endsWith('/manifest.json'), `unexpected manifest: ${manifest}`);
      const path = manifest.slice(bankPrefix.length, -'manifest.json'.length) + source.file;
      const next = fromSource(source.file.split('/')[0], path, source.sha256);
      requireThat(next.item.kind === 'shirt' && (!group || group === next), `mixed garment sources for ${shirt.id}`);
      group = next;
    }
    requireThat(group, `no photo sources for ${shirt.id}`);
    wear(group, {id: shirt.id, type: 'shirt', name: shirt.name, color: shirt.sleeveColor});
  }
  for (const item of unique(input.accessories, 'accessory').values()) {
    requireThat(item.source.startsWith(bankPrefix), `invalid accessory source: ${item.source}`);
    const group = fromSource(item.id, item.source.slice(bankPrefix.length), item.sha256);
    const kind = group.item.kind;
    requireThat(kind === 'hat' || kind === 'scarf', `unknown accessory kind: ${kind}`);
    wear(group, {id: item.id, type: kind === 'hat' ? 'beanie' : 'scarf'});
  }

  const assets: Asset[] = [];
  for (const asset of unique(curated, 'curated').values()) {
    const group = byId.get(asset.id);
    if (!group) { assets.push({...asset}); continue; }
    requireThat(!group.curated && group.item.kind.replaceAll(' ', '-') === asset.kind, `conflicting curated asset: ${asset.id}`);
    group.curated = asset;
    assets.push({...asset, photos: group.photos, ...(group.wearable && {wearable: group.wearable.type})});
  }
  for (const {curated: existing, item, photos, wearable} of groups) {
    if (existing) continue;
    const first = photos[0];
    assets.push({
      id: wearable?.id ?? item.id, name: wearable?.name ?? item.name, kind: item.kind.replaceAll(' ', '-'),
      collection: wearable ? 'wearable' : 'reference', ...(wearable && {wearable: wearable.type}),
      // These dimensions/view describe the source, not a fictitious rectification.
      side: first.view, width: first.width, height: first.height, baseColor: wearable?.color ?? '',
      notes: item.notes, provenance: `${item.affiliation} · ${item.sport}`, photos,
    });
  }
  const aliases = new Map<string, string>();
  for (const [id, group] of byId) {
    const canonical = group.curated?.id ?? group.wearable?.id ?? group.item.id;
    if (id !== canonical) aliases.set(id, canonical);
  }
  return {assets, aliases};
}
