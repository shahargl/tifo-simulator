import * as T from 'three';
import {buildNeckScarfGeometry} from '../crowd/accessories';
import {buildFanGeometry, PART} from '../crowd/body';
import type {Asset} from './catalog';

type WearAtlas = {
  texture: string;
  size: [number, number];
  items: {id: string; atlasRect: [number, number, number, number]; usage: string}[];
};
const directory = `${import.meta.env.BASE_URL}supporter-wear/accessories/`;

/** Isolate the native crowd crown, retaining its hem-to-crown sphere UVs.
 * Compact the vertices so orbit/fit uses the hat bounds, not the whole fan. */
function beanieGeometry() {
  const body = buildFanGeometry(1);
  const parts = body.getAttribute('aPart');
  body.setIndex(Array.from(body.getIndex()!.array).filter(i => parts.getX(i) === PART.hat));
  for (const key of Object.keys(body.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') body.deleteAttribute(key);
  }
  const hat = body.toNonIndexed();
  body.dispose();
  return hat;
}

export async function accessoryModel(asset: Asset) {
  const beanie = asset.wearable === 'beanie';
  if (!beanie && asset.wearable !== 'scarf') throw Error('This item has no prepared accessory.');
  const response = await fetch(directory + 'sources.json');
  if (!response.ok) throw Error('Could not load the stadium accessory index.');
  const atlas: WearAtlas = await response.json();
  const item = atlas.items.find(entry => entry.id === asset.id);
  if (!item) throw Error('No stadium accessory texture for this item.');

  const map = await new T.TextureLoader().loadAsync(directory + atlas.texture);
  const [x, y, w, h] = item.atlasRect, [width, height] = atlas.size;
  // sources.json measures from the top left; Three's texture V starts at the bottom.
  // Match hatAlbedo/scarfAlbedo in crowd/layer: inset the band edges, and shift
  // the full-width knit by 1/4 turn so the archive shield faces +Z, not +X.
  const inset = beanie ? .003 : .004;
  map.offset.set(x / width + (beanie ? .25 : .001), 1 - (y + h) / height + inset);
  map.repeat.set(w / width - (beanie ? 0 : .002), h / height - 2 * inset);
  if (beanie) map.wrapS = T.RepeatWrapping;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;

  const geometry = beanie ? beanieGeometry() : buildNeckScarfGeometry();
  const material = new T.MeshStandardMaterial({map, roughness: .82, side: T.DoubleSide});
  const object = new T.Mesh(geometry, material);
  object.name = asset.name;
  return {object, caption: beanie
    ? 'Stadium beanie with the archive’s red rib knit and embroidered UHTA shield.'
    : `Stadium neck scarf. ${item.usage}`, dispose() {
    geometry.dispose(); material.dispose(); map.dispose();
  }};
}
