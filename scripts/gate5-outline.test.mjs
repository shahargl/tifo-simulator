// node --test scripts/gate5-outline.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial,
  PerspectiveCamera, Raycaster, Vector3} from 'three';

const root = new URL('../', import.meta.url);
const json = p => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const dir = 'tifos/2026-27-gate5-acab-rebuild/';
const spec = json(dir + 'tifo.json');
const pose = json(dir + spec.analysis.poses[0]).solution;
const sides = Object.fromEntries(['left','right','top'].map(side => {
  const matches = spec.elements.filter(e => e.id === 'flares-' + side);
  assert.equal(matches.length, 1);
  const [el] = matches;
  assert.equal(el.kind, 'pyro');
  assert.ok(!el.placement.seats);
  assert.ok(el.placement.points.every(p=>p.from+0.6<=1), 'edge should light in a single opening beat');
  return [side, el.placement.points.map(({x,y,z}) => new Vector3(x,y,z))];
}));
const camera = new PerspectiveCamera(pose.vfovDeg,16/9,0.1,1000);
camera.position.fromArray(pose.position);
camera.up.fromArray(pose.up);
camera.lookAt(camera.position.clone().add(new Vector3(...pose.forward)));
camera.updateMatrixWorld();
// Crop a full 16:9 image about its centre just as in the marked 1888 x 602 screenshot.
const uv = p => {
  const v = p.clone().project(camera);
  return [512*(1+v.x), 512*602/1888 - 288*v.y];
};
const lengths = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
const close = (a,b,tol,msg) => assert.ok(lengths(a,b) <= tol, `${msg}: ${a} vs ${b}`);

test('the actual replay has the reproducible three-sided outline and its original fitted camera', () => {
  execFileSync('python3',['tools/tifo/gate5_outline.py','--check'],{cwd:fileURLToPath(root)});
  assert.deepEqual(pose.position, [-57.81,10.99,-15.88]);
  assert.deepEqual(pose.forward, [0.99692,-0.00953,0.07789]);
  assert.equal(pose.vfovDeg, 26.58);
  const v = Object.fromEntries(Object.entries(sides).map(([k,a]) => [k,a.map(uv)]));
  // The reviewer drew the blue top on the wall; its centre must be LOWER, on the audience.
  close(v.top[0], [27,75], 6, 'rear left');
  close(v.top.at(-1), [982,90], 8, 'rear right');
  assert.ok(v.top.filter(([x])=> x>360 && x<750).every(([,y])=> y>95 && y<103));
  assert.ok(!spec.elements.some(e=>e.id==='flares-bottom'||e.litBy?.includes('flares-bottom')));
  for (const [x,y] of v.left) assert.ok(Math.abs(x-(27+(y-78)*117/151)) < 8);
  assert.ok(Math.max(...v.right.map(([x])=>x)) > 1011, 'right edge bends out and back');
  for (const [x,y] of v.right) {
    const mark = y < 145 ? 982+(y-92)*37/53 : 1019-(y-145)*54/89;
    assert.ok(Math.abs(x-mark)<9, `right edge beside marked aisle: ${x}, ${y}`);
  }
  const run=[...v.left.toReversed(),...v.top,...v.right.toReversed()];
  for(let i=1;i<run.length;i++){
    const d=lengths(run[i-1],run[i]);assert.ok(d>8&&d<13,`dot gap ${d}px`);
  }
});

test('rear depth and elevation track crowd rows, not the facade crown', () => {
  const seats = json('stadiums/bloomfield/derived/seats3d.json');
  const back = seats.ids.flatMap((id,i) => /^31[2-8]-3[3-7]-/.test(id)
    ? [new Vector3().fromArray(seats.position,3*i)] : []);
  for (const p of sides.top) {
    const nominalTread = p.clone().add(new Vector3(1.2,-2.45,0));
    const nearest = back.reduce((a,b)=>a.distanceToSquared(nominalTread)<b.distanceToSquared(nominalTread)?a:b);
    assert.ok(nearest.distanceTo(nominalTread) < 2.1, 'too far from a real back row, even across aisles');
    assert.ok(nearest.x-p.x > 0.4, 'behind the crowd instead of in front of the last row');
    assert.ok(p.y-nearest.y > 2.3 && p.y-nearest.y < 2.9, 'wrong height above audience');
  }
  assert.ok(Math.max(...sides.top.map(p=>p.x))-Math.min(...sides.top.map(p=>p.x))>13);
});

test('rear dots clear the scoreboard from two cameras', () => {
  const fabric = ['banners','strip'].map(id => {
    const el = spec.elements.find(e => e.id === id);
    const {positions,indices} = json(dir + el.mesh);
    const g = new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute(positions,3));
    g.setIndex(indices);
    return new Mesh(g,new MeshBasicMaterial({side:DoubleSide}));
  });
  const screen = json('stadiums/bloomfield/stadium.json').structures.screens.find(s=>s.id==='north-screen');
  const normal = new Vector3(screen.facing[0],0,screen.facing[1]).normalize();
  const across = new Vector3(normal.z,0,-normal.x), centre = new Vector3(...screen.at);
  const other = json('tifos/2025-26-r01-baim-litrof/analysis/youtube-8vND3kSn0Wk/poses/t0133.00.json').solution;
  for (const position of [pose.position,other.position]) {
    const eye = new Vector3(...position);
    const behind = new Vector3(64,5,0);
    const control = new Raycaster(eye,behind.clone().sub(eye).normalize(),0.1,eye.distanceTo(behind));
    assert.ok(control.intersectObjects(fabric).length, 'control ray must actually hit the cloth');
    let tested = 0;
    for (const p of sides.top) {
      const dir = p.clone().sub(eye).normalize();
      const t = centre.clone().sub(eye).dot(normal)/dir.dot(normal);
      const offset = eye.clone().addScaledVector(dir,t).sub(centre);
      if (Math.abs(offset.dot(across))>screen.width/2 || Math.abs(offset.y)>screen.height/2) continue;
      assert.ok(t-eye.distanceTo(p)>1,'scoreboard clips a rear core');
      tested++;
    }
    assert.ok(tested>=8, 'actually exercised the scoreboard sightline');
  }
});
