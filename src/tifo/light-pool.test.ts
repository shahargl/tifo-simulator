import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createTifoLightPool, tifoLightBudget, type LogicalPointLight } from './light-pool';

const make = (x: number, intensity: number, color = '#ff3010', distance = 32): LogicalPointLight => ({
  position: new THREE.Vector3(x, 8, -40),
  color: new THREE.Color(color),
  intensity,
  distance,
});

test('light pool is exact when active sources fit inside the budget', () => {
  const sources = [make(-10, 0), make(0, 45, '#ff2010', 32), make(10, 90, '#ffcf7a', 90), make(20, 0)];
  const pool = createTifoLightPool(sources, tifoLightBudget('auto'));
  assert.equal(pool.lights.length, 4);
  pool.sync();
  assert.equal(pool.lights[0].position.x, 0);
  assert.equal(pool.lights[0].intensity, 45);
  assert.equal(pool.lights[0].distance, 32);
  assert.equal(pool.lights[1].position.x, 10);
  assert.equal(pool.lights[1].intensity, 90);
  assert.equal(pool.lights[1].distance, 90);
  assert.equal(pool.lights[2].intensity, 0);
  assert.equal(pool.lights[3].intensity, 0);
});

test('light pool clusters closest active sources while preserving flux and centroid', () => {
  const sources = [
    make(-15, 40, '#ff2010', 32),
    make(-11, 60, '#ff2010', 32),
    make(0, 50, '#ff5020', 32),
    make(12, 30, '#ff2010', 32),
    make(15, 70, '#ffcf7a', 90),
  ];
  const pool = createTifoLightPool(sources, 3);
  pool.sync();
  const totalIntensity = pool.lights.reduce((s, l) => s + l.intensity, 0);
  const expectedIntensity = sources.reduce((s, l) => s + l.intensity, 0);
  assert.ok(Math.abs(totalIntensity - expectedIntensity) < 1e-6);

  const moment = (items: { position: THREE.Vector3; intensity: number }[]) =>
    items.reduce((acc, l) => acc.addScaledVector(l.position, l.intensity), new THREE.Vector3());
  assert.ok(moment(pool.lights).distanceTo(moment(sources)) < 1e-5);
  assert.equal(Math.max(...pool.lights.map((l) => l.distance)), 90);
});

test('ultra keeps all source point lights unmerged', () => {
  const sources = Array.from({ length: 14 }, (_, i) => make(i * 3, 40));
  const pool = createTifoLightPool(sources, tifoLightBudget('ultra'));
  assert.equal(pool.lights.length, 14);
});
