import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const up = new THREE.Vector3(0, 1, 0);

/** One cylinder profile for a run of rails, posts or fence bars. */
export class TubeRun {
  private readonly unit: THREE.CylinderGeometry;
  private readonly transforms: THREE.Matrix4[] = [];

  constructor(segments: number, openEnded = false) {
    this.unit = new THREE.CylinderGeometry(1, 1, 1, segments, 1, openEnded);
  }

  get length() { return this.transforms.length; }

  add(a: THREE.Vector3, b: THREE.Vector3, radius: number) {
    const axis = b.clone().sub(a);
    const scale = new THREE.Vector3(radius, axis.length(), radius);
    const rotation = new THREE.Quaternion().setFromUnitVectors(up, axis.normalize());
    this.transforms.push(new THREE.Matrix4().compose(a.clone().lerp(b, 0.5), rotation, scale));
  }

  /** Terrace clearance checks need the actual world-space triangles. */
  merged() {
    return mergeGeometries(this.transforms.map(m => new THREE.BufferGeometry().copy(this.unit).applyMatrix4(m)))!;
  }

  instanced(material: THREE.Material) {
    const mesh = new THREE.InstancedMesh(this.unit, material, this.length);
    this.transforms.forEach((m, i) => mesh.setMatrixAt(i, m));
    return mesh;
  }
}
