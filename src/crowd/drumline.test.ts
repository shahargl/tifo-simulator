import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import type {StadiumSpec} from '../spec/types';
import {buildSeatStore} from '../geometry/seatplan';
import {capoFrame} from '../geometry/capo-platform';
import {detectVomitories} from '../geometry/vomitories';
import {generateCrowd} from './generate';
import {createDrumline, drumSeatPicker, ESTIMATED_DRUM_STATIONS} from './drumline';
import {buildDrum,instrument, restGrip, sampleStroke, strokeBuffer} from './drumline-instrument';
import {BONE, JOINT} from './body';

const json=(f:string)=>JSON.parse(readFileSync(new URL('../../stadiums/bloomfield/'+f,import.meta.url),'utf8'));
const spec:StadiumSpec=json('stadium.json'), store=buildSeatStore(spec,json('derived/seatplan.json'));
const p=spec.structures.capoPlatforms![0], portals=detectVomitories(spec,store), c=capoFrame(p,portals);
const fans=generateCrowd(store,json('crowds/hapoel-home.json'));
const pick=drumSeatPicker(store,p,portals);
const testAtlas=()=>({texture:new T.Texture(),sleeves:new Float32Array([.6,.02,.03,.55]),cols:1,rows:1,
  tiles:new Map([['red-tee',{first:0,count:1}]])});
const close=(a:number,b:number,eps=1e-5)=>assert.ok(Math.abs(a-b)<eps,`${a} != ${b}`);

test('claims only the lower, portal-44 side of the actual terrace, not the elevated pair or neighbouring ticket holders',()=>{
  const {assignments,roster,claimed}=pick(fans,true);
  assert.equal(assignments.length,2);
  assert.equal(claimed.size,2);
  assert.deepEqual([...pick(fans,true).claimed],[...claimed]);
  // The chosen ticket, not the length/order of an input array, is its identity.
  const partial=assignments.map(a=>a.fan).reverse();
  assert.deepEqual([...pick(partial,true).claimed],[...claimed]);
  for(const a of assignments){
    const [x,y,z]=store.position.slice(3*a.seat,3*a.seat+3),dx=x-c.front[0],dz=z-c.front[2];
    const side=dx*c.right[0]+dz*c.right[1],pitch=dx*c.facing[0]+dz*c.facing[1];
    assert.ok(side< -p.width/2 && Math.hypot(side-a.station.side,pitch-a.station.pitch)<.86);
    assert.ok(y+instrument(a.station).head.y<c.deck); // rim below leader's feet
    assert.ok(fans[a.seat].present && a.fan===fans[a.seat]);
    assert.equal(roster[a.seat].present,false);
  }
  assert.equal(roster.filter(f=>f.present).length,fans.filter(f=>f.present).length-2);
  for(let i=0;i<fans.length;i++)if(!claimed.has(fans[i].seat))assert.equal(roster[i],fans[i]);
  assert.equal(pick(fans,false).roster,fans);
  assert.equal(pick([],true).claimed.size,0);
  assert.equal(pick(partial,true,claimed).roster,partial);
  for(const patch of [{present:false},{prop:'flag' as const},{height:0},{stance:'sit' as const},
    {prop:'none' as const,motion:'hold' as const},{pose:'phone' as const}]){
    const cast=partial.map(f=>({...f,...patch}));
    assert.equal(pick(cast,true).roster,cast);
  }
  const alt=drumSeatPicker(store,p,portals,[{...ESTIMATED_DRUM_STATIONS[0],side:2.5,pitch:-2.35}]);
  const other=alt(fans,true);
  assert.equal(other.claimed.size,1);
  assert.ok(!claimed.has(other.assignments[0].seat));
});

test('alternating mallets meet the top membrane without crossing it; elbow lengths and actual grip remain fixed',()=>{
  const u=new T.Vector3(),v=new T.Vector3(), s=strokeBuffer();
  const upper=u.fromArray(JOINT.shoulder).distanceTo(v.fromArray(JOINT.elbow));
  const lower=u.fromArray(JOINT.elbow).distanceTo(v.fromArray(restGrip));
  for(const station of ESTIMATED_DRUM_STATIONS){
    const d=instrument(station),surface=new T.Mesh(buildDrum(d),new T.MeshBasicMaterial());
    for(const side of [-1,1])for(let i=0;i<=100;i++){
      sampleStroke(d,side,i/100,s);
      const signed=u.subVectors(s.tip,d.head).dot(d.normal)-.035;
      assert.ok(signed>=-1e-7);
      if(i===0||i===100){
        close(signed,0);
        assert.ok(v.copy(s.tip).addScaledVector(d.normal,-.035).distanceTo(d.head)<d.radius-.04);
        const hit=new T.Raycaster(s.tip.clone(),d.normal.clone().negate()).intersectObject(surface)[0];
        assert.ok(hit);close(hit.distance,.035); // rendered film is the same contact plane
      }
      if(i===50)assert.ok(signed>.26);
      close(s.grip.distanceTo(s.tip),.255);close(s.shoulder.distanceTo(s.elbow),upper);close(s.grip.distanceTo(s.elbow),lower);
    }
    surface.geometry.dispose();surface.material.dispose();
  }
});

test('native body, palms and sticks stay in the same frame; frustum, distant LOD, frozen time and recasting are bounded',()=>{
  const atlas=testAtlas(),line=createDrumline(store,p,portals,atlas,{detailDistance:0});
  const {assignments}=line.setRoster(fans,true), cam=new T.PerspectiveCamera(42,1.4,.15,600);
  const a=assignments[0],root=line.group.getObjectByName(`drummer-seat-${a.seat}`)!;
  const body=root.getObjectByName('Ticketed percussionist') as T.SkinnedMesh;
  const near=line.group.getObjectByName('Terrace percussion')!,far=line.group.getObjectByName('Distant drum pocket') as T.Mesh;
  const target=root.position.clone().add(new T.Vector3(0,1,0));
  const look=(pos:T.Vector3,at=target)=>{cam.position.copy(pos);cam.lookAt(at);cam.updateMatrixWorld();};
  look(target.clone().add(new T.Vector3(-8,1,0))); line.update(.2,cam);
  assert.ok(near.visible && !far.visible && line.group.visible);
  line.group.updateMatrixWorld(true);
  for(const [side,name,id] of [[1,'Left',BONE.lFore],[-1,'Right',BONE.rFore]] as const) {
    const mallet=root.getObjectByName(name+' mallet')!, bone=body.skeleton.bones[id];
    const expected=new T.Vector3(side*restGrip[0],restGrip[1],restGrip[2])
      .applyMatrix4(body.skeleton.boneInverses[id]).applyMatrix4(bone.matrixWorld);
    assert.ok(expected.distanceTo(mallet.getWorldPosition(new T.Vector3()))<1e-5);
  }
  const left=root.getObjectByName('Left mallet')!, prev=left.quaternion.clone();
  line.update(.2,cam);assert.ok(left.quaternion.equals(prev));
  line.update(.34,cam);assert.ok(!left.quaternion.equals(prev));
  const frozen=left.quaternion.clone();
  look(target.clone().add(new T.Vector3(-180,1,0)));line.update(10,cam);
  assert.ok(!near.visible && far.visible && line.group.visible && left.quaternion.equals(frozen));
  assert.ok(far.geometry.boundingSphere!.radius<5);
  look(target.clone().add(new T.Vector3(-8,1,0)),target.clone().add(new T.Vector3(-90,1,0))); line.update(12,cam);
  assert.ok(!line.group.visible && left.quaternion.equals(frozen));
  line.update(13,cam,true);assert.ok(line.group.visible && near.visible && !left.quaternion.equals(frozen));
  line.setRoster(fans,false);line.update(15,cam,true);
  assert.ok(!line.group.visible && !line.group.getObjectByProperty('isSkinnedMesh',true));
  line.dispose();line.dispose();
  assert.equal(line.setRoster(fans,true).claimed.size,0);
  atlas.texture.dispose();
});
