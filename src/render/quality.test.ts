import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import { QUALITIES, qualitySettings, readQuality } from './quality';
import { StageAO } from './quality-ao';
import { pitchLights } from './quality-lights';
import { stageShadowUpdates } from './quality-shadows';

test('a valid quality link overrides storage, including explicit auto', () => {
  const blocked = () => { throw Error('storage blocked'); };
  for (const q of QUALITIES) {
    assert.equal(readQuality(`?cam=pitch&quality=${q}`, blocked), q);
    assert.equal(readQuality(`?quality=${q}`, () => 'high'), q);
    assert.equal(readQuality('', () => q), q);
  }
  assert.equal(readQuality('?quality=bad', () => 'performance'), 'performance');
  assert.equal(readQuality('', () => 'unknown'), 'auto');
  assert.equal(readQuality('', blocked), 'auto');
  assert.equal(readQuality('', () => null), 'auto');
});

test('Ultra keeps the original renderer budgets; Auto scales AO independently of colour', () => {
  for (const coarse of [true, false]) {
    const baseline = coarse ? 1.5 : 2;
    assert.deepEqual(qualitySettings('ultra', 3, coarse), {
      pixelRatio: baseline, msaa: 4, aoScale: 1, aoSamples: 16, denoiseSamples: 16, sunSize: 4096, spotSize: 2048,
    });
    const auto = qualitySettings('auto', 3, coarse);
    assert.equal(auto.pixelRatio, baseline);
    assert.equal(auto.pixelRatio * auto.aoScale, 1);
    const fast = qualitySettings('performance', 3, coarse);
    assert.equal(fast.pixelRatio, 1);
    assert.ok(fast.aoScale < 1 && fast.msaa < auto.msaa && fast.aoSamples < auto.aoSamples);
  }
  assert.equal(qualitySettings('high', 2, false).aoScale, .75);
  assert.equal(qualitySettings('auto', 1, false).aoScale, 1);
});

test('only GTAO shading and denoise buffers shrink, even after rotation', () => {
  const pass = new StageAO(new T.Scene(), new T.PerspectiveCamera(), 1, 1);
  const gb = (pass as StageAO & { normalRenderTarget: T.WebGLRenderTarget }).normalRenderTarget;
  pass.scale = qualitySettings('auto', 3, true).aoScale;
  for (const [w, h] of [[585, 1266], [1266, 585], [1, 1]]) {
    pass.setSize(w, h);
    assert.equal(gb.depthTexture, pass.depthTexture);
    assert.deepEqual([gb.width, gb.height], [w, h]);
    const size = [Math.round(w / 1.5), Math.round(h / 1.5)];
    for (const rt of [pass.gtaoRenderTarget, pass.pdRenderTarget]) assert.deepEqual([rt.width, rt.height], size);
    for (const m of [pass.gtaoMaterial, pass.pdMaterial]) assert.deepEqual(m.uniforms.resolution.value.toArray(), size);
  }
  pass.dispose();
});

test('night lighting preserves intensity, weighted position and aim, and baseline shadow anchors', () => {
  const rigs = Array.from({ length: 13 }, (_, i) => ({
    pos: new T.Vector3(i * 5, 32, -40), target: new T.Vector3(i, 0, 3),
  }));
  const original = pitchLights(rigs, 'ultra', 2048);
  assert.equal(original.length, 7);
  assert.deepEqual(original.map(s => s.castShadow), [true, false, false, true, false, false, true]);
  // SpotLight starts at DEFAULT_UP, so the original pair averaging has a one-metre lift.
  assert.deepEqual(original[0].position.toArray(), [2.5, 33, -40]);
  assert.equal(original[6].intensity, 4200);
  const moment = (lights: T.SpotLight[], aim: boolean) => lights.reduce(
    (sum, s) => sum.addScaledVector(aim ? s.target.position : s.position, s.intensity), new T.Vector3());
  for (const quality of QUALITIES) {
    const lights = pitchLights(rigs, quality, quality === 'performance' ? 1024 : 2048);
    assert.equal(lights.length, quality === 'performance' ? 4 : quality === 'auto' ? 6 : 7);
    assert.equal(lights.reduce((sum, s) => sum + s.intensity, 0), rigs.length * 4200);
    for (const aim of [false, true]) assert.ok(moment(lights, aim).distanceTo(moment(original, aim)) < 1e-6);
    const anchors = lights.filter(s => s.castShadow);
    assert.equal(anchors.length, quality === 'performance' ? 1 : quality === 'auto' ? 2 : 3);
    anchors.forEach((s, i) => assert.deepEqual(s.position, original[3 * i].position));
  }
});

test('fixed shadows survive orbits but not seat repacks, light changes or hidden casters', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(), sun = new T.DirectionalLight();
  const seats = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial(), 2);
  seats.castShadow = sun.castShadow = true;
  const stand = new T.Group().add(seats);
  scene.add(stand, sun, sun.target);
  const updates = stageShadowUpdates(scene);
  function frame() {
    scene.updateMatrixWorld();
    return updates.needed(camera);
  }
  assert.ok(frame());
  camera.position.x += 4;
  assert.equal(frame(), false);
  for (const change of [
    () => stand.position.y++,
    () => seats.instanceMatrix.needsUpdate = true,
    () => seats.count--,
    () => seats.geometry.attributes.position.needsUpdate = true,
    () => sun.position.x++,
    () => sun.target.position.z++,
    () => sun.visible = false,
    () => stand.visible = false,
    () => stand.visible = true,
    () => stand.remove(seats),
    updates.invalidate,
  ]) {
    change();
    assert.ok(frame());
    assert.equal(frame(), false);
  }
});

test('animated cloth, skinned actors and dynamic strip geometry force live shadows until hidden', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera();
  const cloth = new T.Mesh(new T.PlaneGeometry());
  cloth.customDepthMaterial = new T.MeshDepthMaterial();
  const strips = new T.Mesh(new T.PlaneGeometry());
  const position = strips.geometry.getAttribute('position');
  assert.ok(position instanceof T.BufferAttribute);
  position.setUsage(T.DynamicDrawUsage);
  const updates = stageShadowUpdates(scene);
  for (const caster of [cloth, strips, new T.SkinnedMesh(new T.BoxGeometry())]) {
    caster.castShadow = true;
    scene.add(caster);
    assert.ok(updates.needed(camera));
    assert.ok(updates.needed(camera));
    caster.visible = false;
    assert.ok(updates.needed(camera));
    assert.equal(updates.needed(camera), false);
  }
});
