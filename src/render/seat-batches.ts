import * as THREE from 'three';
import type { SeatStore } from '../geometry/seatplan';

export interface SeatLayer {
  /** Draw batches, with ticket-indexed reads for the inspector and clearance checks. */
  mesh: THREE.Group & Pick<THREE.InstancedMesh, 'geometry' | 'getColorAt'>;
  /** Every ticket, including those hidden behind standing fans. Never drawn. */
  pick: THREE.InstancedMesh;
  setColor(i: number, c: THREE.Color): void;
  commit(): void;
  setHidden(hide: (i: number) => boolean): void;
}

// A few hundred seats per full cell; Three culls each independently for
// the main camera, shadow passes and the overhead camera-bounds survey.
const CELL = 18;

export function buildSeatBatches(store: SeatStore, geometry: THREE.BufferGeometry, material: THREE.Material): SeatLayer {
  // Keep one canonical transform and colour per ticket on the picking mesh.
  // Only the draw meshes are packed, so a click never needs remapping.
  const pick = new THREE.InstancedMesh(geometry, material, store.count);
  pick.name = 'seat-picking';
  pick.visible = false;
  // `geometry` exposes the chair template for clearance checks. The group
  // itself contributes no chair at the origin to Box3.setFromObject().
  const mesh = Object.assign(new THREE.Group(), {
    geometry, boundingBox: new THREE.Box3(), getColorAt: pick.getColorAt.bind(pick),
  });
  mesh.name = 'seats';
  const cells = new Map<string, number[]>();
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const scale = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < store.count; i++) {
    position.fromArray(store.position, i * 3);
    rotation.setFromAxisAngle(up, Math.atan2(store.facing[i * 2], store.facing[i * 2 + 1]));
    pick.setMatrixAt(i, matrix.compose(position, rotation, scale));
    const key = `${Math.floor(position.x / CELL)}:${Math.floor(position.z / CELL)}`;
    let ids = cells.get(key);
    if (!ids) {
      ids = [];
      cells.set(key, ids);
    }
    ids.push(i);
  }
  pick.computeBoundingSphere();

  const hidden = new Uint8Array(store.count);
  const batches = Array.from(cells.values(), ids => {
    const draw = new THREE.InstancedMesh(geometry, material, ids.length);
    draw.castShadow = draw.receiveShadow = true;
    mesh.add(draw);
    return { ids, draw, colorsChanged: false, visibilityChanged: false };
  });
  const byTicket: (typeof batches)[number][] = new Array(store.count);

  function pack(batch: (typeof batches)[number], transforms: boolean) {
    const { ids, draw } = batch;
    let slot = 0;
    for (const i of ids) {
      if (hidden[i]) continue;
      if (transforms) draw.setMatrixAt(slot, pick.getMatrixAt(i, matrix));
      draw.setColorAt(slot++, pick.getColorAt(i, color));
    }
    draw.count = slot;
    draw.visible = slot > 0;
    if (transforms) draw.instanceMatrix.needsUpdate = true;
    draw.instanceColor!.needsUpdate = true;
    batch.colorsChanged = batch.visibilityChanged = false;
  }

  for (const batch of batches) {
    for (const i of batch.ids) byTicket[i] = batch;
    pack(batch, true);
    // A full cell's bounds cover every subsequent subset, even after a
    // completely hidden cell reappears. Never recalculate them from a subset.
    batch.draw.computeBoundingBox();
    batch.draw.computeBoundingSphere();
  }

  return {
    mesh,
    pick,
    setColor(i, c) {
      pick.setColorAt(i, c);
      if (!hidden[i]) byTicket[i].colorsChanged = true;
    },
    commit() {
      for (const batch of batches) if (batch.colorsChanged) pack(batch, false);
    },
    setHidden(hide) {
      for (let i = 0; i < store.count; i++) {
        const h = hide(i) ? 1 : 0;
        if (h === hidden[i]) continue;
        hidden[i] = h;
        byTicket[i].visibilityChanged = true;
      }
      for (const batch of batches) if (batch.visibilityChanged) pack(batch, true);
    },
  };
}
