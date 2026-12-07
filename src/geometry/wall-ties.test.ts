import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {wallTies} from './wall-ties';

const ring=[new Vector3(-10,6,-6),new Vector3(10,6,-6),new Vector3(10,12,6),new Vector3(-10,12,6)];
test('both polygon windings produce the same inward face and interpolate the lip height',()=>{
  for (const crown of [ring,[...ring].reverse()]) {
    const [l,r]=wallTies(crown,{toward:[-4,0],width:1.5,belowLip:2});
    assert(Math.abs(l.x+9.935)<1e-6);
    assert.deepEqual([l.y,r.y],[7,7]);
    assert.deepEqual([l.z,r.z],[.75,-.75]);
  }
});
test('rejects a corner-straddling, ground-level or undefined mount',()=>{
  for(const [x,z,height] of [[10,5.9,1],[-1,0,20],[0,0,2],[NaN,2,1]]) {
    assert.throws(()=>wallTies(ring,{toward:[x,z],belowLip:height,width:1.5}));
  }
});
