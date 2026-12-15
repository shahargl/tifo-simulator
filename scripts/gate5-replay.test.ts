import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import type {Mesh,ShaderMaterial,InstancedBufferGeometry} from 'three';
import {InstancedMesh,Matrix4,Vector3} from 'three';
import {buildSeatStore} from '../src/geometry/seatplan';
import {generateCrowd} from '../src/crowd/generate';
import {buildTifo} from '../src/tifo/render';
import type {TifoSpec,TifoSeatDesign,TifoFlashTrack} from '../src/tifo/types';

const json=(p:string)=>JSON.parse(readFileSync(new URL('../'+p,import.meta.url),'utf8'));
const dir='tifos/2026-27-gate5-acab-rebuild/';
const spec:TifoSpec=json(dir+'tifo.json'), mapEl=spec.elements.find(e=>e.kind==='handFlags')!;
const seats:TifoSeatDesign=json(dir+mapEl.seatMap);
const track:TifoFlashTrack=json(dir+spec.elements.find(e=>e.id==='flashes')!.placement!.strobe!.track);
const store=buildSeatStore(json('stadiums/bloomfield/stadium.json'),json('stadiums/bloomfield/derived/seatplan.json'));
function fixture(palette=spec.palette){
  return buildTifo(store,{spec:{...spec,palette,elements:spec.elements.filter(e=>e.kind==='pyro'||e===mapEl)},dir,
    banners:[],pose:null,chapterPoses:[],seats,flashTracks:new Map([['flashes',track]]),
    seatMaps:[{element:mapEl.id,window:{from:mapEl.from,to:mapEl.to},seats}]});
}

test('Gate 5 native crowd really raises red AND white flags; unassigned seats stay out of the picture',()=>{
  const fans=generateCrowd(store,json('stadiums/bloomfield/crowds/hapoel-home.json'),1);
  // Recreate the broken source order: red has no extraction classifier and appears before dark.
  const view=fixture([...spec.palette.filter(p=>p.id==='red'),...spec.palette.filter(p=>p.id!=='red')]);
  try{
    view.player!.seek(8);
    const assigned=Object.values(seats.seats);
    const painted=view.casting(fans).filter(f=>store.stand[f.seat]==='north'&&f.prop==='flag');
    for (const id of ['red','white']){
      const count=assigned.filter(v=>v===id).length;
      assert.ok(count>0);
      assert.equal(painted.filter(f=>f.propColor===seats.palette[id]).length,count,`${id} flags missing in the renderer`);
    }
    assert.equal(painted.length,assigned.length);
    for (const t of [17.99,18,18.01,32,63,72,view.player!.show.end,12]) {
      view.player!.seek(t);view.update(100);
      const actual=view.casting(fans).filter(f=>store.stand[f.seat]==='north'&&f.prop==='flag');
      assert.deepEqual(actual.map(f=>[f.seat,f.propColor,f.motion]),painted.map(f=>[f.seat,f.propColor,'terraceWave']),`flags lost or stopped waving at ${t}`);
    }
  }finally{view.dispose();}
});

test('center lights build gradually and some still burn through the late cloud',()=>{
  const view=fixture();
  try{
    const g=(view.group.getObjectByName('tifo-flares-field') as Mesh).geometry;
    const ign=g.getAttribute('aIgnite'),out=g.getAttribute('aOut');
    const lit=(time:number)=>Array.from({length:ign.count},(_,i)=>ign.getX(i)<=time&&time<out.getX(i)).filter(Boolean).length;
    assert.equal(lit(8),0);assert.ok(lit(9)>0&&lit(9)<lit(10));assert.ok(lit(10)<64);assert.equal(lit(11),64);
    assert.ok(lit(65)>0&&lit(65)<lit(24));assert.equal(lit(72),0);
  }finally{view.dispose();}
});

test('a Gate 5 flash, held edge and supporting hand share a reproducible show clock',()=>{
  const view=fixture(), u=(id:string)=>((view.group.getObjectByName(`tifo-${id}`) as Mesh).material as ShaderMaterial).uniforms;
  try{
    view.player!.seek(12);view.update(100);assert.equal(u('flashes').uTime.value,12);
    view.update(113);assert.equal(u('flashes').uTime.value,12);assert.equal(u('flares-left').uTime.value,12);
    assert.equal(view.crowdTime!(),12);
    view.player!.play();view.update(113.125);assert.equal(u('flashes').uTime.value,12.125);
    view.player!.pause();view.player!.seek(12);view.update(130);assert.equal(u('flashes').uTime.value,12);
  }finally{view.dispose();}
});

test('only actual carriers emit, the optical origin follows the raised prop on play/seek, and flags keep their own hands',()=>{
  const view=fixture(), fans=generateCrowd(store,json('stadiums/bloomfield/crowds/hapoel-home.json'),1);
  try{
    view.player!.seek(12);const cast=view.casting(fans);view.update(80);
    const claimed=new Set<number>(), m=new Matrix4(), tip=new Vector3(), origin=new Vector3();
    for (const el of spec.elements.filter(e=>e.placement?.handheld)){
      const handles=view.group.getObjectByName(`in-hand-${el.id}`) as InstancedMesh;
      const fx=view.group.getObjectByName(`tifo-${el.id}`) as Mesh<InstancedBufferGeometry>;
      const offsets=fx.geometry.getAttribute('aOffset');
      assert.ok(handles.count>0);
      assert.equal(handles.count,offsets.count);
      if(el.placement?.points)assert.equal(handles.count,el.placement.bearerMarks!.length);
      for (const [j,seat] of handles.userData.seats.entries()){
        assert.ok(!claimed.has(seat)); claimed.add(seat);
        assert.equal(cast[seat].pose,'fist');assert.equal(cast[seat].prop,'none');assert.equal(cast[seat].stance,'stand');
        handles.getMatrixAt(j,m);tip.set(0,.1,0).applyMatrix4(m);origin.fromBufferAttribute(offsets,j);
        assert.ok(tip.distanceTo(origin)<1e-4);
        assert.ok(origin.y-store.position[seat*3+1]>cast[seat].height);
      }
    }
    const mesh=view.group.getObjectByName('tifo-flares-top') as Mesh<InstancedBufferGeometry>;
    const a=mesh.geometry.getAttribute('aOffset'), at=new Vector3().fromBufferAttribute(a,0);
    view.player!.seek(12.4);view.update(80);assert.ok(origin.fromBufferAttribute(a,0).distanceTo(at)>.001);
    view.player!.seek(12);view.update(96);assert.ok(origin.fromBufferAttribute(a,0).distanceTo(at)<1e-5);
    view.casting([]);view.update(97);assert.equal(view.group.getObjectByName('tifo-effects')!.visible,false);
    view.player!.seek(76);view.casting(fans);view.update(98);
    assert.equal((view.group.getObjectByName('in-hand-flashes') as InstancedMesh).count,0);
  }finally{view.dispose();}
});

test('opening plays the detected seats on every source frame, including empty frames and backward seeks',()=>{
  execFileSync('python3',['-B','-c',`import sys
sys.path.insert(0, 'tools/tifo')
import gate5_flash_track as g
assert g.build() == g.read(g.DIR/'design/flash-track.json'), 'authored flag coverage changed measured cue positions'`],
    {cwd:fileURLToPath(new URL('../',import.meta.url))});
  assert.equal(track.frames.length,480);
  assert.equal(track.fps,30);
  assert.deepEqual(track.seats,spec.elements.find(e=>e.id==='flashes')!.placement!.seats);
  const view=fixture();
  try{
    const m=view.group.getObjectByName('tifo-flashes') as Mesh<InstancedBufferGeometry,ShaderMaterial>;
    const a=m.geometry.getAttribute('aFlashSample');
    for (const f of [...Array.from({length:480},(_,i)=>i),67,360,0]){
      view.player!.seek(f/30);view.update(100);
      assert.equal(m.material.uniforms.uTracked.value,true);
      const active=Array.from({length:a.count},(_,i)=>i).filter(i=>a.getX(i)!==0);
      assert.deepEqual(active,track.frames[f]);
    }
    view.player!.seek(16);view.update(100);assert.equal(m.material.uniforms.uTracked.value,false);
    view.player!.seek(12);view.update(100);assert.equal(m.material.uniforms.uTracked.value,true);
  }finally{view.dispose();}
});
