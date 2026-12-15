import * as THREE from 'three';
import type { Quality } from '../render/quality';

/** A logical flare/firework light proxy before pooling into real Three.js PointLights. */
export interface LogicalPointLight {
  position: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  distance: number;
}

/**
 * Forward shading compiles every scene PointLight into every lit fragment shader.
 * Bounding the tifo pool keeps shader variants small and consistent across displays
 * (avoiding per-tifo cold recompiles) while preserving total flux and placement.
 */
export function tifoLightBudget(quality: Quality): number {
  if (quality === 'ultra') return Infinity;
  if (quality === 'high') return 5;
  if (quality === 'performance') return 2;
  return 4;
}

interface Slot {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
  distance: number;
}

export function createTifoLightPool(sources: readonly LogicalPointLight[], budget: number) {
  const poolSize = Math.min(sources.length, Math.max(0, budget));
  const lights: THREE.PointLight[] = Array.from({ length: poolSize }, () => new THREE.PointLight(0xffffff, 0, 32, 2));
  const scratch: Slot[] = Array.from({ length: sources.length }, () => ({
    x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, intensity: 0, distance: 32,
  }));

  function sync() {
    let count = 0;
    for (let i = 0; i < sources.length; i++) {
      const s = sources[i];
      if (s.intensity <= 1e-3) continue;
      const d = scratch[count++];
      d.x = s.position.x;
      d.y = s.position.y;
      d.z = s.position.z;
      d.r = s.color.r;
      d.g = s.color.g;
      d.b = s.color.b;
      d.intensity = s.intensity;
      d.distance = s.distance;
    }

    // Greedily merge the closest pair, preserving total intensity and weighted centroid/colour.
    while (count > poolSize && poolSize > 0) {
      let best = Infinity;
      let a = 0;
      let b = 1;
      for (let i = 0; i < count; i++) {
        const si = scratch[i];
        for (let j = i + 1; j < count; j++) {
          const sj = scratch[j];
          const dx = si.x - sj.x;
          const dy = si.y - sj.y;
          const dz = si.z - sj.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < best) {
            best = d2;
            a = i;
            b = j;
          }
        }
      }
      const left = scratch[a];
      const right = scratch[b];
      const total = left.intensity + right.intensity;
      const w = right.intensity / total;
      left.x += (right.x - left.x) * w;
      left.y += (right.y - left.y) * w;
      left.z += (right.z - left.z) * w;
      left.r += (right.r - left.r) * w;
      left.g += (right.g - left.g) * w;
      left.b += (right.b - left.b) * w;
      left.intensity = total;
      if (right.distance > left.distance) left.distance = right.distance;
      // Shift left to keep deterministic order without allocating.
      const moved = scratch[b];
      for (let k = b; k < count - 1; k++) scratch[k] = scratch[k + 1];
      scratch[count - 1] = moved;
      count--;
    }

    for (let i = 0; i < poolSize; i++) {
      const light = lights[i];
      if (i < count) {
        const s = scratch[i];
        light.position.set(s.x, s.y, s.z);
        light.color.setRGB(s.r, s.g, s.b);
        light.intensity = s.intensity;
        light.distance = s.distance;
      } else {
        light.intensity = 0;
      }
    }
  }

  return { lights, sync };
}
