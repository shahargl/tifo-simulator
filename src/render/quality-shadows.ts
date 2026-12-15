import * as THREE from 'three';

/**
 * The stage uses fixed, non-camera-fitted PCF maps. A camera orbit doesn't move
 * them, but seat repacking, late banners, light changes and animation can.
 * Called from Scene.onBeforeRender, after Three updates the world matrices.
 */
export function stageShadowUpdates(scene: THREE.Scene) {
  // Compare exact values in traversal order (including object identity), not a
  // lossy hash. Reuse the snapshot, and drop references to removed objects.
  const previous: unknown[] = [];
  let cursor = 0, dirty = true, dynamic = false;
  function track(value: unknown) {
    if (previous[cursor] !== value) dirty = true;
    previous[cursor++] = value;
  }
  function matrix(o: THREE.Object3D) {
    for (const value of o.matrixWorld.elements) track(value);
  }
  function visit(o: THREE.Object3D) {
    if (dynamic || !o.castShadow) return;
    track(o);
    track(o.layers.mask);
    matrix(o);
    if (o instanceof THREE.DirectionalLight || o instanceof THREE.SpotLight) {
      matrix(o.target);
      if (o instanceof THREE.SpotLight) {
        track(o.angle);
        track(o.distance);
      }
      return;
    }
    // Never infer stillness from a transform for shader-deformed cloth,
    // skinned drummers, morphs, or other non-standard depth draws.
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.SkinnedMesh || o instanceof THREE.BatchedMesh ||
        o.customDepthMaterial || o.morphTargetInfluences || o.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow) {
      dynamic = true;
      return;
    }
    const m = o.material;
    const g = o.geometry;
    const p = g.attributes.position;
    if (Array.isArray(m) || m.alphaTest || m.alphaHash || m.displacementMap || m.clipShadows ||
        !(p instanceof THREE.BufferAttribute) || p.usage !== THREE.StaticDrawUsage) {
      dynamic = true;
      return;
    }
    track(m.visible);
    track(m.side);
    track(m.shadowSide);
    track(g);
    track(g.drawRange.start);
    track(g.drawRange.count);
    track(p);
    track(p.version);
    track(g.index);
    track(g.index?.version);
    if (o instanceof THREE.InstancedMesh) {
      track(o.count);
      track(o.instanceMatrix);
      track(o.instanceMatrix.version);
      if (o.morphTexture) dynamic = true;
    }
  }
  return {
    invalidate() { previous.length = 0; },
    needed(camera: THREE.Camera) {
      cursor = 0;
      dirty = dynamic = false;
      track(camera.layers.mask);
      scene.traverseVisible(visit);
      track(dynamic); // redraw once when the last animation is removed
      if (previous.length !== cursor) dirty = true;
      previous.length = cursor;
      return dirty || dynamic;
    },
  };
}
