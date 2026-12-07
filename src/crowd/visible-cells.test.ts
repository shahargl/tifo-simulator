import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Matrix4,PerspectiveCamera} from 'three';
import {VisibleCells} from './visible-cells';
import {BONE,PART,buildFanGeometry,buildHorizonFan} from './body';

test('turn, edge, panorama, replacement roster: never lose an on-screen body or reuse stale slots',()=>{
  const cells=new VisibleCells(),cam=new PerspectiveCamera(55,1,.05,500);
  cam.position.y=1.6;
  const at=(z:number)=>{cam.lookAt(0,1.6,z);cam.updateMatrixWorld();return cells.update(cam);};
  const roster=(pts:number[][])=>new Float32Array(pts.flatMap(([x,y,z])=>new Matrix4().makeTranslation(x,y,z).toArray()));
  const slots=()=>{const out:number[]=[];cells.forEachVisible(i=>out.push(i));return out.sort();};
  cells.reset(roster([[0,0,-12],[0,0,12],[6.5,0,-12]])); // edge fan can lean into shot
  assert.ok(at(-20));assert.deepEqual(slots(),[0,2]);assert.equal(at(-20),false);
  assert.ok(at(20));assert.deepEqual(slots(),[1]);
  assert.ok(cells.update());assert.deepEqual(slots(),[0,1,2]);assert.equal(cells.update(),false);
  cells.reset(roster([[0,0,-12]]));at(20);assert.deepEqual(slots(),[]);
  cells.reset(roster([]));cells.update();assert.deepEqual(slots(),[]);
});

test('tiny stadium LOD still has two articulated feet and arms plus real outfit UVs',()=>{
  const body=buildHorizonFan(),regular=buildFanGeometry(0);
  const {aBone,aPart,position,uv}=body.attributes;
  assert.ok(body.index!.count<regular.index!.count*.60);
  assert.equal(uv.count,position.count);
  for(const [bone,part] of [[BONE.lShin,PART.shoes],[BONE.rShin,PART.shoes],[BONE.rThigh,PART.pants],
    [BONE.lThigh,PART.pants],[BONE.lFore,PART.arm],[BONE.rFore,PART.arm],[BONE.body,PART.shirt],
    [BONE.head,PART.face],[BONE.head,PART.hat]]){
    assert.ok(Array.from({length:position.count},(_,i)=>i).some(i=>aBone.getX(i)===bone&&aPart.getX(i)===part));
  }
  body.dispose();regular.dispose();
});
