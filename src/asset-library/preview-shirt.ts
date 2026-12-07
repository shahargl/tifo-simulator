import * as THREE from 'three';
import wardrobe from '../crowd/generated/wardrobe.json';
import {isSupporterShirt} from '../crowd/supporter-shirts';
import type {Asset} from './catalog';

// On this fitted tee, a ray through the chest at y=1.30 meets z=-.072
// and +.146. Centre the wrap on the cloth, not the skeleton's z=0:
// otherwise the front discs get stretched wide and the rear fists pinched.
const TEE = {rig: 5, printAxisZ: .036};

/** Keep only the actual shirt, including the separately tagged collar and cuffs.
 * Compact the vertices too: the viewer frames the garment, not the whole person. */
function shirtSurface(source: THREE.BufferGeometry) {
  const {position, normal, uv, aPart} = source.attributes;
  const vertices: number[] = [], normals: number[] = [], uvs: number[] = [], trim: number[] = [], indices: number[] = [];
  const remap = new Int32Array(position.count).fill(-1);
  for (let i = 0; i < position.count; i++) {
    const part = aPart.getX(i);
    if (part !== 1 && part !== 12) continue; // SOURCE_PART.Shirt / Trim
    remap[i] = trim.length;
    vertices.push(position.getX(i), position.getY(i), position.getZ(i));
    normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
    uvs.push(uv.getX(i), uv.getY(i));
    trim.push(part === 12 ? 1 : 0);
  }
  const index = source.getIndex()!;
  for (let i = 0; i < index.count; i++) {
    const j = remap[index.getX(i)];
    if (j >= 0) indices.push(j);
  }
  if (!indices.length) throw Error('The prepared supporter has no shirt geometry.');
  const g = new THREE.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aTrim', new THREE.Uint8BufferAttribute(trim, 1));
  return g;
}

function releaseMap(texture: THREE.Texture) {
  texture.dispose();
  if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) texture.image.close();
}

async function loadGarment() {
  const {loadBakedBody} = await import('../crowd/baked-bodies');
  const body = await loadBakedBody(TEE.rig);
  let retained: THREE.Texture | undefined;
  try {
    const geometry = shirtSurface(body.geometry);
    retained = body.maps.Shirt;
    return {geometry, fabric: retained};
  } finally {
    body.geometry.dispose();
    for (const texture of Object.values(body.maps)) if (texture !== retained) releaseMap(texture);
  }
}

function shirtMaterial(wrap: THREE.Texture, fabric: THREE.Texture, sleeve: THREE.Color) {
  const material = new THREE.MeshStandardMaterial({map: wrap, roughness: .96, side: THREE.DoubleSide});
  material.onBeforeCompile = shader => {
    shader.uniforms.uFabric = {value: fabric};
    shader.uniforms.uSleeve = {value: sleeve};
    shader.vertexShader = `attribute float aTrim; varying float vTrim; varying vec3 vRest;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vTrim = aTrim;');
    // The fitted mesh UVs are *only* for its baked fabric shading. The stadium
    // detail shader projects the kit cylindrically from bind-space position.
    // Use the full-resolution pre-atlas tile with the same seam-safe gradients.
    shader.fragmentShader = `varying float vTrim; varying vec3 vRest; uniform sampler2D uFabric; uniform vec3 uSleeve;\n${shader.fragmentShader}`
      .replace('#include <map_fragment>', `
        vec2 kitUv = vec2(.5 + atan(vRest.x, vRest.z - ${TEE.printAxisZ}) / 6.2831853, clamp((vRest.y - .86) / .64, .015, .985));
        vec2 dx = dFdx(kitUv), dy = dFdy(kitUv);
        dx.x -= round(dx.x); dy.x -= round(dy.x);
        vec3 print = textureGrad(map, kitUv, dx, dy).rgb;
        vec3 cloth = mix(print, uSleeve, smoothstep(.15, .23, abs(vRest.x)));
        diffuseColor.rgb *= (gl_FrontFacing ? cloth : uSleeve * .7)
          * (vTrim > .5 ? vec3(.83) : texture2D(uFabric, vMapUv).rgb);
      `);
  };
  return material;
}

export async function shirtModel(asset: Asset): Promise<{object: THREE.Object3D; dispose(): void; caption: string}> {
  const worn = isSupporterShirt(asset.id);
  const path = worn ? `/supporter-wear/shirts/${asset.id}.png` : asset.texture;
  if (!path) throw Error('This shirt has no wearable wrap or catalog texture template.');
  const sleeve = new THREE.Color();
  if (worn) {
    const cell = wardrobe.tiles[asset.id as keyof typeof wardrobe.tiles];
    if (!cell) throw Error('This shirt has no stadium wardrobe entry.');
    sleeve.fromArray(wardrobe.sleeves, cell.first * 4); // linear RGB in the baked wardrobe
  } else sleeve.set(asset.baseColor);

  const wrap = await new THREE.TextureLoader().loadAsync(path).catch(() => {
    throw Error(`Could not load the ${worn ? 'stadium shirt wrap' : 'catalog shirt template'} for ${asset.name}.`);
  });
  wrap.colorSpace = THREE.SRGBColorSpace;
  wrap.wrapS = THREE.RepeatWrapping;
  wrap.anisotropy = 4;
  const {geometry, fabric} = await loadGarment().catch(cause => {
    wrap.dispose();
    throw Error('Could not load the fitted stadium shirt geometry.', {cause});
  });
  const material = shirtMaterial(wrap, fabric, sleeve);
  const object = new THREE.Mesh(geometry, material);
  object.name = asset.name;
  const caption = !worn ? 'Catalog template on the stadium shirt mesh; not a verified match-day outfit.'
    : asset.id === 'uh-against-the-scum-red' ? 'Stadium shirt with its shop-sourced chest print and crossed fists below the back collar.'
    : 'The stadium wardrobe wrap on a fitted supporter shirt.';
  let disposed = false;
  return {object, caption, dispose() {
    if (disposed) return;
    disposed = true;
    geometry.dispose(); material.dispose(); wrap.dispose(); releaseMap(fabric);
  }};
}
