import {Frustum, Matrix4, Sphere, Vector3, type PerspectiveCamera} from 'three';
import type {Placement} from './identity';

export interface Candidate extends Placement {
  height: number;
  present: boolean;
  stance: 'stand' | 'sit';
  prop: 'none' | 'card' | 'scarf' | 'flag';
  /** Tifo sheet holder or other authored role the prototype cannot reproduce. */
  reserved?: boolean;
}

/**
 * Optional host integration: run on nearby section candidates when the camera or cast changes.
 * The host keeps all non-selected seats on its existing renderer. No GPU allocations here.
 */
export function selectHeroes(candidates: readonly Candidate[], camera: PerspectiveCamera, viewportHeight: number,
  previous: ReadonlySet<string> = new Set(), budget = 24, enterPx = 110): string[] {
  if (viewportHeight <= 0 || budget < 1) return [];
  camera.updateWorldMatrix(true,false);
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const center = new Vector3(), sphere = new Sphere();
  const focalPx = viewportHeight * camera.projectionMatrix.elements[5] / 2;
  const scores: {key:string; score:number}[] = [];
  for (const f of candidates) {
    if (!f.present || f.stance !== 'stand' || f.prop !== 'none' || f.reserved) continue;
    center.fromArray(f.position).y += f.height / 2;
    sphere.set(center,f.height * 0.6);
    if (!frustum.intersectsSphere(sphere)) continue;
    const depth = -center.applyMatrix4(camera.matrixWorldInverse).z;
    if (depth < camera.near) continue;
    const pixels = focalPx * f.height / depth;
    const keep = previous.has(f.key);
    if (pixels >= enterPx*(keep ? 0.8 : 1)) scores.push({key:f.key,score:pixels*(keep ? 1.12 : 1)});
  }
  scores.sort((a,b)=>b.score-a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return scores.slice(0,Math.floor(budget)).map(x=>x.key);
}
