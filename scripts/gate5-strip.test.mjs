// node --test scripts/gate5-strip.test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, Raycaster, Vector3} from 'three';

const root = new URL('../', import.meta.url);
const dir = new URL('tifos/2026-27-gate5-acab-rebuild/', root);
const json = url => JSON.parse(readFileSync(url));
const spec = json(new URL('tifo.json', dir));
const strip = spec.elements.find(e => e.id === 'strip');
const mesh = json(new URL(strip.mesh, dir));
const pos = new Float32BufferAttribute(mesh.positions, 3);
const arena = json(new URL('stadiums/bloomfield/stadium.json', root));
const seats = json(new URL('stadiums/bloomfield/derived/seats3d.json', root));
const geometry = new BufferGeometry().setAttribute('position', pos).setIndex(mesh.indices);
const cloth = new Mesh(geometry, new MeshBasicMaterial()); // front faces only

test('actual strip spans the five panels on the pitch side of the fence', () => {
  const rail = arena.structures.supporterFences.find(f => f.id === 'gate45-front-fence').top;
  for (let i = 0; i < pos.count; ++i) {
    const z = pos.getZ(i), i1 = rail.findIndex(p => p[2] >= z);
    assert.ok(i1 > 0);
    const [a, b] = rail.slice(i1 - 1, i1 + 1);
    const railX = a[0] + (b[0] - a[0]) * (z - a[2]) / (b[2] - a[2]);
    assert.ok(Math.abs((railX - pos.getX(i)) - 0.4) < 0.001, 'cloth intersects or falls behind the steel');
  }
  geometry.computeBoundingBox();
  const {min, max} = geometry.boundingBox;
  assert.ok(Math.abs(min.z + 19.6) < 0.001 && Math.abs(max.z - 17.4) < 0.001);
  assert.equal(min.y, 1); assert.equal(max.y, 2.5);
});

test('both pitch cameras see cloth before first-row torsos, but goal before cloth', () => {
  const preset = json(new URL(spec.analysis.poses[0], dir)).solution.position;
  for (const eye of [new Vector3(...preset), new Vector3(29, 3.8, -15)]) {
    const rayTo = target => new Raycaster(eye, target.clone().sub(eye).normalize());
    let tested = 0;
    for (const [i, id] of seats.ids.entries()) {
      if (seats.stand[i] !== 'north' || id.split('-')[1] !== '1') continue;
      const body = new Vector3().fromArray(seats.position, 3*i);
      if (body.z < -17 || body.z > 15) continue; // well inside both hems from these two angles
      body.x -= 0.55; body.y += 1; // pitch-facing side, not just the seat centre
      const [hit] = rayTo(body).intersectObject(cloth);
      assert.ok(hit && hit.distance + 0.15 < eye.distanceTo(body), `body on ${id} in front of fabric`);
      tested++;
    }
    assert.ok(tested > 35);
    const bar = new Vector3(arena.pitch.length/2, arena.structures.goals.height, 0);
    const [behindGoal] = rayTo(bar).intersectObject(cloth);
    assert.ok(behindGoal && behindGoal.distance > eye.distanceTo(bar), 'goal must still occlude the strip');
  }
});

test('native texture is opaque with one large centered twelve-letter wordmark', async () => {
  const image = await loadImage(fileURLToPath(new URL(strip.artwork, dir)));
  const {width: w, height: h} = image;
  const ctx = createCanvas(w,h).getContext('2d');
  ctx.drawImage(image, 0, 0);
  const {data} = ctx.getImageData(0,0,w,h);
  const cols = new Set(), rows = new Set();
  for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
    const i = 4*(y*w+x);
    assert.equal(data[i+3], 255, 'cloth has a hole');
    if (y > h*0.09 && y < h*0.89 && data[i+1] > 165) { cols.add(x); rows.add(y); }
  }
  const x0 = Math.min(...cols), x1 = Math.max(...cols);
  assert.ok(Math.abs((x0+x1)/2 - (w-1)/2) < 2);
  assert.ok(x1-x0 > w*0.37 && x1-x0 < w*0.41);
  assert.ok(Math.max(...rows)-Math.min(...rows) > h*0.70);
  assert.equal([...cols].filter(x => !cols.has(x-1)).length, 12);
});
