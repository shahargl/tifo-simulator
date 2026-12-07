import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import spec from '../../stadiums/bloomfield/stadium.json';
import plan from '../../stadiums/bloomfield/derived/seatplan.json';
import type {StadiumSpec} from '../../src/spec/types';
import type {SeatPlanFile} from '../../src/geometry/seatplan';
import {sampleGate} from './bloomfield';
import {referenceCamera,referenceRay,projectReferencePoint} from './reference-camera';
import {photoCast} from './photo-cast';
import {referenceTreads} from './photo-treads';
import {photoCascade} from './photo-cascade';

test('full-resolution match lens: inverse and independent penalty-area spot',()=>{
  const eye=new Vector3(...referenceCamera.position);
  for(const [x,y] of [[0,0],[2048,932],[1980,371],[1024,466]]) {
    const p=projectReferencePoint(eye.clone().addScaledVector(referenceRay(x,y),53));
    assert.ok(Math.hypot(p.x-x,p.y-y)<1e-7);
  }
  const p=projectReferencePoint(new Vector3(52.5-11,.01,0));
  assert.ok(Math.hypot(p.x-1232.5,p.y-532.9)<3);
});
test('photo cast has no duplicate seats or slots; published plan remains unchanged',()=>{
  const {store}=sampleGate(spec as unknown as StadiumSpec,plan as unknown as SeatPlanFile);
  const original=store.position.slice(),s=referenceTreads(store);
  const make=(seed:number)=>photoCast(s,referenceCamera.position,referenceCamera.target,seed,{ray:referenceRay});
  const shot=make(5);
  assert.equal(shot.fans.length,32);assert.ok(shot.middle.length<=320);
  const promoted=[...shot.indices,...shot.middle.map(f=>f.i)];
  assert.equal(new Set(promoted).size,promoted.length);
  assert.ok(promoted.every(i=>shot.excluded.has(i)));
  assert.ok(shot.hats.length===2 && shot.hats.every(h=>shot.fans.some(f=>f.key===h.key)));
  assert.ok(shot.blocking.filter(m=>m.mark.summer).length>=1);
  assert.deepEqual(make(5).fans,shot.fans);assert.notDeepEqual(make(6).fans,shot.fans);
  assert.deepEqual(original,store.position);assert.notDeepEqual(s.position,original);
  const cascade=photoCascade();
  cascade.geometry.computeBoundingBox();
  assert.ok(cascade.geometry.boundingBox!.min.y>0);
  cascade.geometry.dispose();cascade.material.dispose();
});
