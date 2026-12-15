import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PerspectiveCamera} from 'three';
import {framePolicy} from './frame-policy';

test('static cameras sleep until navigation, a scene edit or a lens change', () => {
  const camera = new PerspectiveCamera();
  const render = framePolicy(camera, false);
  assert(render(0, 0, false, false));
  assert(!render(1000, 0, false, false));
  assert(render(1001, 1, false, false));
  camera.position.y++;
  assert(render(1002, 1, false, false));
  camera.fov++;
  camera.updateProjectionMatrix();
  assert(render(1003, 1, false, false));
  assert(!render(1004, 1, false, false));
  assert(render(1005, 1, true, false));
  assert(render(1006, 1, true, false));
});

test('performance mode paces idle cheering but never active playback or camera motion', () => {
  const camera = new PerspectiveCamera();
  const render = framePolicy(camera, true);
  assert(render(0, 1, true, false));
  assert(!render(16, 1, true, false));
  assert(render(33, 1, true, false));
  assert(render(35, 1, true, true));
  camera.rotation.y++;
  assert(render(36, 1, true, false));
});
