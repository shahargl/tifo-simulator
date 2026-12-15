import {Matrix4, type PerspectiveCamera} from 'three';

/** Decide after navigation, so keyboard motion, orbit damping and clamping still work. */
export function framePolicy(camera: PerspectiveCamera, powerSaving: boolean) {
  const projection = new Matrix4(), pose = new Matrix4();
  let renderedAt = -Infinity, revision = -1;
  return (now: number, version: number, animated: boolean, active: boolean) => {
    camera.updateMatrix();
    const moved = !pose.equals(camera.matrix) || !projection.equals(camera.projectionMatrix);
    if (!moved && version === revision && !active) {
      // Only empty, settled views can stop completely. Pausing a show never freezes fans.
      if (!animated) return false;
      if (powerSaving && now - renderedAt < 1000 / 30 - 1) return false;
    }
    pose.copy(camera.matrix);
    projection.copy(camera.projectionMatrix);
    renderedAt = now;
    revision = version;
    return true;
  };
}
