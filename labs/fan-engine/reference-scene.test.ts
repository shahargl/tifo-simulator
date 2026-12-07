import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { buildSeatStore, type SeatPlanFile } from '../../src/geometry/seatplan';
import { buildShell } from '../../src/render/shell';
import type { StadiumSpec } from '../../src/spec/types';
import spec from '../../stadiums/bloomfield/stadium.json';
import plan from '../../stadiums/bloomfield/derived/seatplan.json';
import { createReferenceScene } from './reference-scene';

const store=buildSeatStore(spec as unknown as StadiumSpec,plan as unknown as SeatPlanFile);
function fixture() {
  const scene=new T.Scene(), stadium=new T.Group(), pitch=new T.Group();
  const original=new T.MeshStandardMaterial({map:new T.Texture()});
  const grass=new T.Mesh(new T.PlaneGeometry(112.2,72.3),original);
  scene.fog=new T.Fog(0xffffff,150,700);scene.background=new T.Color(0x745050);
  pitch.name='pitch';pitch.add(grass);stadium.add(pitch);scene.add(stadium);
  return {scene,grass,stadium,original,ref:createReferenceScene(scene,stadium,store)};
}

test('daylight is opt-in and restores host materials, fog, and background by identity',()=>{
  const {scene,original,grass,ref}=fixture();
  const fog=scene.fog, sky=scene.background, texture=original.map;
  assert.equal(scene.children.length,1);
  ref.setActive(true);ref.setActive(true);
  assert.equal(scene.children.length,2);
  assert.notEqual(grass.material,original);
  assert.equal(grass.material.map,texture,'line markings come from the original pitch');
  assert.ok(scene.fog instanceof T.FogExp2);
  ref.setActive(false);
  assert.equal(grass.material,original);assert.equal(scene.fog,fog);assert.equal(scene.background,sky);
  assert.equal(scene.children[1].visible,false);
  let hostDisposed=false;
  texture!.addEventListener('dispose',()=>{hostDisposed=true;});
  ref.setActive(true);ref.dispose();ref.dispose();
  assert.equal(scene.children.length,1);assert.equal(grass.material,original);
  assert.equal(scene.fog,fog);assert.equal(scene.background,sky);assert.equal(hostDisposed,false);
});

test('seat-scale 3D streamers are repeatable in the three visible stands, with the upper east tier clear',()=>{
  const a=fixture(), b=fixture();a.ref.setActive(true);b.ref.setActive(true);
  for(const side of ['east','south','west']) {
    const name=`reference: ${side} streamers`;
    const asMesh=(scene:T.Scene)=>scene.getObjectByName(name) as T.Mesh<T.BufferGeometry>;
    const g=asMesh(a.scene).geometry, h=asMesh(b.scene).geometry;
    assert.deepEqual(g.getAttribute('position').array,h.getAttribute('position').array);
    g.computeBoundingBox();const {min,max}=g.boundingBox!;
    assert.ok(g.getAttribute('position').count>1500);
    assert.ok([min,max].every(p=>p.toArray().every(Number.isFinite)));
    if(side==='east')assert.ok(min.z>32 && max.y<14.8 && max.x-min.x>80);
    if(side==='south')assert.ok(max.x < -59 && max.z-min.z > 65);
    if(side==='west')assert.ok(max.z < -38 && min.x > 10);
  }
  a.scene.traverse(o=>{if(o instanceof T.Light)assert.equal(o.castShadow,false);});
  a.ref.dispose();b.ref.dispose();
});

test('the reference rear concourse clears the photo eye and leaves the original shell untouched',()=>{
  const {stadium,ref}=fixture(), shell=buildShell(spec as unknown as StadiumSpec,store);
  stadium.add(shell);shell.updateMatrixWorld(true);
  const wall=shell.children[1] as T.Mesh, original=wall.geometry;
  const eye=new T.Vector3(84.769,15.255,27.691);
  const directions=[new T.Vector3(-1,0,-.30),new T.Vector3(-.25,.04,-1),new T.Vector3(-.62,.12,.89)];
  const hits=()=>directions.filter(d=>new T.Raycaster(eye,d.clone().normalize(),.045,4).intersectObject(shell).length).length;
  assert.equal(hits(),3);
  ref.setActive(true);assert.equal(hits(),0);assert.notEqual(wall.geometry,original);
  ref.setActive(false);assert.equal(wall.geometry,original);assert.equal(hits(),3);
  ref.dispose();
});
