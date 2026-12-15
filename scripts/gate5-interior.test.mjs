// node --import tsx --test scripts/gate5-interior.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {Texture} from 'three';
import {generateCrowd} from '../src/crowd/generate.ts';
import {buildSeatStore,seatId} from '../src/geometry/seatplan.ts';
import {buildTifo} from '../src/tifo/render.ts';

const dir = 'tifos/2026-27-gate5-acab-rebuild/';
const json = p => JSON.parse(readFileSync(new URL('../'+p,import.meta.url)));
const id = 'flashes-interior-estimated';
const spec = json(dir+'tifo.json'), extra = spec.elements.find(e=>e.id===id);
const map = spec.elements.find(e=>e.kind==='handFlags'), flags=json(dir+map.seatMap);
const track = json(dir+extra.placement.strobe.track);
const store = buildSeatStore(json('stadiums/bloomfield/stadium.json'),json('stadiums/bloomfield/derived/seatplan.json'));
function fixture(enabled=true) {
  const elements=spec.elements.filter(e=>enabled || e!==extra);
  return buildTifo(store,{
    spec:{...spec,elements},dir,pose:null,chapterPoses:[],seats:flags,
    seatMaps:[{element:map.id,window:{from:map.from,to:map.to},seats:flags}],
    banners:elements.filter(e=>e.mesh).map(e=>({mesh:json(dir+e.mesh),texture:new Texture(),window:{}})),
    flashTracks:new Map(elements.filter(e=>e.placement?.strobe?.track).map(e=>[e.id,json(dir+e.placement.strobe.track)])),
  });
}
test('estimated choreography regenerates independently, with dense but short pulses from the opening through the late show',()=>{
  execFileSync(process.execPath,['--import','tsx',fileURLToPath(new URL('generate-gate5-interior.mjs',import.meta.url)),'--check']);
  assert.equal(extra.status,'estimated');
  assert.equal(extra.placement.handheld,true);
  assert.equal(extra.placement.points,undefined);
  const N=track.seats.length;
  assert.equal(N+spec.elements.find(e=>e.id==='flashes').placement.seats.length,1174);
  for(const block of ['312','318'])assert.ok(track.seats.filter(s=>s.startsWith(block+'-')).length>=75);
  assert.ok(track.seats.filter(s=>+s.split('-')[1]<13).length>=65);
  assert.deepEqual(track.seats,extra.placement.seats);
  assert.equal(new Set(track.seats).size,N);
  assert.equal(track.frames.length,Math.ceil(track.fps*spec.show.end));
  const count=Array(N).fill(0), runs=Array(N).fill(0);
  const first=Array(N).fill(-1);
  for(const [f,row] of track.frames.entries()){
    const time=f/track.fps, lit=new Set(row);
    assert.equal(lit.size,row.length);
    if(time<extra.from || time>=extra.to)assert.equal(row.length,0);
    if(time>=5 && time<69.5)assert.ok(row.length>=100 && row.length<=215,`density at ${time}: ${row.length}`);
    for (const i of row) {assert.ok(Number.isInteger(i)&&i>=0&&i<N);count[i]++;if(first[i]<0)first[i]=time;}
    for(let i=0;i<N;i++){
      runs[i]=lit.has(i)?runs[i]+1:0;
      assert.ok(runs[i]<=5,'a hand stays continuously lit');
    }
  }
  assert.ok(count.every(n=>n>120),'missing or unused seats');
  const gap=Math.max(...first)-Math.min(...first);
  assert.ok(gap>=2&&gap<=3);
  for(let n=0;n<5;n++)assert.ok(first.filter(t=>t>=extra.from+n*.5&&t<extra.from+(n+1)*.5).length>N*.12,'missing intermediate wave');
});

test('native reservation preserves every prior bearer and flag; optical origin, light and wisp histories reproduce on seek',()=>{
  const old=fixture(false), view=fixture();
  try{
    const fans=generateCrowd(store,json('stadiums/bloomfield/crowds/hapoel-home.json'),1);
    const play=view.player;
    old.player.seek(12);play.seek(12);
    const oldCast=old.casting(fans), cast=view.casting(fans);
    const all=new Set();
    for(const e of spec.elements.filter(e=>e.placement?.handheld)){
      const handles=view.group.getObjectByName(`in-hand-${e.id}`);
      if(e!==extra)assert.deepEqual(handles.userData.seats,old.group.getObjectByName(`in-hand-${e.id}`).userData.seats);
      for (const i of handles.userData.seats) {
        assert.ok(!all.has(i),`duplicate hand at ${seatId(store,i)}`); all.add(i);
        assert.equal(cast[i].prop,'none'); assert.equal(cast[i].pose,'fist');
        assert.equal(cast[i].motion,'hold');
        assert.ok(view.reservedSeats().has(i));
      }
    }
    assert.deepEqual(cast.filter(f=>f.prop==='flag').map(f=>[f.seat,f.propColor]),
      oldCast.filter(f=>f.prop==='flag').map(f=>[f.seat,f.propColor]));
    const handles=view.group.getObjectByName(`in-hand-${id}`);
    const tickets=new Map(Array.from({length:store.count},(_,i)=>[seatId(store,i),i]));
    for (const [k,i] of handles.userData.seats.entries()){
      const desired=tickets.get(track.seats[k]), p=store.position;
      assert.ok(Math.hypot(...[0,1,2].map(j=>p[i*3+j]-p[desired*3+j]))<=2,
        `native hand too far from preferred interior seat ${track.seats[k]}`);
      assert.equal(flags.seats[seatId(store,i)],undefined,'flag hand was stolen');
    }
    const fx=view.group.getObjectByName(`tifo-${id}`), attr=fx.geometry.attributes;
    const snapshot=()=>[...['aFlashSample','aOffset','aWispBirth'].map(k=>Array.from(attr[k].array)),Array.from(handles.instanceMatrix.array)];
    view.update(5);
    const before=snapshot();
    play.play(); view.update(5.2);
    assert.notDeepEqual(snapshot()[0],before[0]);
    assert.notDeepEqual(snapshot()[1],before[1],'the light stays in world space');
    play.pause(); play.seek(12); view.update(42);
    assert.deepEqual(snapshot(),before);
    view.update(89); assert.deepEqual(snapshot(),before);
    // Sample all output frames including before the cue, the 16s measured
    // boundary, late dropout, the black tail and then a backwards deep link.
    for(const f of [...track.frames.keys(),240]){
      play.seek(f/track.fps);view.update(100);
      const lit=[];
      for(let i=0;i<attr.aFlashSample.count;i++)if(attr.aFlashSample.getX(i))lit.push(i);
      assert.deepEqual(lit,track.frames[f]);
    }
    play.seek(74);view.casting(fans);
    assert.equal(handles.count,0);
  }finally{old.dispose();view.dispose();}
});
