import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {buildBucketHat, buildDoublePoleFlag, BONE, PART} from '../crowd/body';
import {generateCrowd, zoneMatches} from '../crowd/generate';
import {buildSeatStore} from '../geometry/seatplan';
import {stairs} from '../geometry/teddy-corner';
import {buildTifo} from './render';
import type {CrowdProfile, Fan} from '../crowd/types';
import type {TifoSpec} from './types';

const read=(path:string)=>JSON.parse(readFileSync(new URL(`../../${path}`,import.meta.url),'utf8'));
const dir='tifos/2026-27-teddy-hapoel-away';
const spec:TifoSpec=read(`${dir}/tifo.json`);
const venue=read('stadiums/teddy/stadium.json');
const store=buildSeatStore(venue,read('stadiums/teddy/derived/seatplan.json'));
const profile:CrowdProfile=read('stadiums/teddy/crowds/hapoel-away.json');
const fans=generateCrowd(store,profile,1,undefined,spec.match?.away);
const createReplay=()=>buildTifo(store,{dir:`/${dir}`,spec,
  seats:null,seatMaps:[],banners:[],pose:null,chapterPoses:[]});
const view=createReplay();
const hats=view.casting(fans);
view.player!.seek(spec.show!.chapters![1].t);
const flags=view.casting(fans);
view.dispose();
const wearsDark=(f:Fan)=>['black-tee','casual-jacket'].includes(f.outfit);

test('one replay raises prints once, pauses the lift without freezing the crowd and rewinds to hats',()=>{
  assert.equal(spec.phases,undefined);
  const replay=createReplay(), player=replay.player!;
  const [from,to]=spec.elements.find(e=>e.handPrint)!.handPrint!.raise!;
  assert.equal(player.show.chapters![1].t,to);
  const start=replay.castKey!();
  replay.update(0); player.play();
  let changes=0, last=start;
  for(let frame=1;frame<=140;frame++){
    replay.update(frame/10);
    const key=replay.castKey!();
    if(key!==last)changes++;
    last=key;
    assert.equal(key===start,player.time()<from);
    assert.equal(replay.crowdTime,undefined);
  }
  assert.equal(changes,1);
  assert.equal(player.playing(),false);assert.equal(player.time(),player.show.end);
  assert.deepEqual(replay.casting([]),[]);
  assert.deepEqual(replay.casting(fans).filter(f=>f.flagPrint).map(f=>f.seat),
    flags.filter(f=>f.flagPrint).map(f=>f.seat));
  player.play();assert.equal(player.time(),0);
  player.seek((from+to)/2);player.pause();
  replay.update(15);assert.equal(player.time(),(from+to)/2);
  assert.equal(replay.crowdTime,undefined);
  player.reset();assert.equal(replay.castKey!(),start);
  assert.ok(!replay.casting(fans).some(f=>f.flagPrint));
  replay.dispose();
});

test('one pole per hand and a cloth with full-width UVs in the shared wrist frame',()=>{
  const geo=buildDoublePoleFlag();
  const poles=new Set<number>(),edges=new Set<number>();
  for(let i=0;i<geo.attributes.position.count;i++){
    assert.equal(geo.attributes.aBone.getX(i),BONE.body);
    if(geo.attributes.aPart.getX(i)===PART.pole)poles.add(geo.attributes.aArmT.getX(i));
    else edges.add(geo.attributes.uv.getX(i));
  }
  assert.deepEqual(poles,new Set([-1,1]));
  assert.ok(edges.has(0)&&edges.has(1)&&edges.has(.5));
  geo.dispose();
});

test('both chapters retain the same occupied cast, local to the southwest corner',()=>{
  assert.equal(venue.crowds.find((c:{id:string})=>c.id===spec.crowd)?.file,'crowds/hapoel-away.json');
  let occupied=0,buckets=0,shiny=0,dark=0;
  const panels=[0,0];
  for(const [i,base] of fans.entries()){
    const a=hats[i],b=flags[i];
    if(!base.present || !zoneMatches(profile.away!,store,i)){
      assert.equal(a,base);assert.equal(b,base);continue;
    }
    assert.ok(store.position[i*3]<0 && store.position[i*3+2]<0);
    occupied++;assert.equal(a.prop,'none');assert.equal(a.stance,'stand');
    assert.ok(a.looseStance && b.looseStance);
    assert.equal(a.hat,b.hat);assert.equal(a.outfit,b.outfit);assert.equal(a.glossyShirt,b.glossyShirt);
    if(a.bucketHat){buckets++;assert.equal(a.hat,'#f5f4ef');}
    if(a.glossyShirt){shiny++;assert.equal(a.outfit,'red-hoodie');}
    if(wearsDark(a))dark++;
    if(b.flagPrint){
      panels[b.flagPrint.panel]++;
      assert.equal(b.prop,'flag');assert.equal(b.pose,'flag');assert.equal(b.motion,'doublePole');
      assert.equal(b.flagPrint.raise?.[1],spec.show!.chapters![1].t);
    }else assert.deepEqual(b,a);
  }
  assert.ok(occupied>100 && buckets/occupied>.8 && buckets/occupied<.94);
  assert.ok(shiny/occupied>.5 && dark/occupied>.05 && dark/occupied<.25);
  assert.ok(panels.every(n=>n/occupied>.04));
});

test('unencumbered visitors cheer throughout both chapters with the Gate 5 movement mix',()=>{
  for(const cast of [hats,flags]){
    const free=cast.filter(f=>f.looseStance && !f.flagPrint);
    for(const [motion,share] of Object.entries({jump:.35,bounce:.35,clap:.15,pump:.15})){
      const actual=free.filter(f=>f.motion===motion).length/free.length;
      assert.ok(Math.abs(actual-share)<.04,`${motion}: ${actual}`);
    }
    assert.ok(free.every(f=>f.energy>=.6 && f.energy<=1));
    assert.ok(free.filter(f=>f.pose==='armsUp'||f.pose==='fist').length>free.length*.4);
  }
});

test('lighter middle still carries prints across all four runs between the entrances',()=>{
  const block=flags.filter(f=>f.looseStance);
  const elevation=(f:Fan)=>store.position[f.seat*3+1];
  const z=(f:Fan)=>store.position[f.seat*3+2];
  const bottom=Math.min(...block.map(elevation)),top=Math.max(...block.map(elevation));
  const h=(f:Fan)=>(elevation(f)-bottom)/(top-bottom);
  const upper=block.filter(f=>h(f)>=.65),front=block.filter(f=>h(f)<.22);
  const middle=block.filter(f=>h(f)>=.32 && h(f)<.50);
  const rate=(group:Fan[])=>group.filter(f=>f.flagPrint).length/group.length;
  const left=(f:Fan)=>z(f)>-42,centre=(f:Fan)=>z(f)<=-42 && z(f)>-52,right=(f:Fan)=>z(f)<=-52;
  assert.ok(rate(middle)>.10 && rate(middle)<.20);
  assert.ok(middle.filter(f=>f.bucketHat && !f.flagPrint).length>.66*middle.length);
  for(let k=0;k<4;k++){
    const run=middle.filter(f=>{
      const a=Math.atan2(store.facing[f.seat*2+1],store.facing[f.seat*2]);
      return stairs.filter(angle=>a>angle).length===k;
    });
    assert.ok(rate(run)>.07,`missing flags on middle run ${k}`);
  }
  for(const section of [upper.filter(left),upper.filter(centre),upper.filter(right),front.filter(left),front.filter(centre)]){
    assert.ok(rate(section)>.15 && rate(section)>rate(middle));
  }
  assert.ok(front.filter(wearsDark).length/front.length>2*upper.filter(wearsDark).length/upper.length);
  assert.ok(front.filter(f=>!f.bucketHat).length/front.length>upper.filter(f=>!f.bucketHat).length/upper.length);
  const waves=block.filter(f=>f.flagPrint);
  assert.ok(waves.some(f=>f.energy<.7) && waves.some(f=>f.energy>.9));
  const x=(f:Fan)=>store.position[f.seat*3];
  for(const fan of block){
    assert.ok(waves.some(w=>Math.hypot(x(fan)-x(w),z(fan)-z(w),elevation(fan)-elevation(w))<=1.8),
      `uncovered group at ticket ${fan.seat}`);
  }
  for(const a of waves)for(const b of waves){
    if(a.seat>=b.seat || elevation(a)!==elevation(b))continue;
    assert.ok(Math.hypot(x(a)-x(b),z(a)-z(b))>=1.30,`overlapping prints ${a.seat}, ${b.seat}`);
  }
  // The last few seats face across the pitch. Measuring Z alone loses
  // nearly all the prints there despite ample physical clearance.
  assert.ok(upper.filter(f=>store.facing[f.seat*2+1]>.97 && f.flagPrint).length>20);
  assert.ok(new Set(block.filter(f=>!f.flagPrint).map(f=>f.motion)).size>=4);
});

test('bucket silhouette has a flat crown and wider, lower brim bound to the head',()=>{
  const g=buildBucketHat(),pos=g.getAttribute('position');
  let crown=0,brim=0;
  for(let i=0;i<pos.count;i++){
    assert.equal(g.getAttribute('aBone').getX(i),BONE.head);
    assert.equal(g.getAttribute('aPart').getX(i),PART.hat);
    const y=pos.getY(i),r=Math.hypot(pos.getX(i),pos.getZ(i)-.005);
    if(y>1.75)crown=Math.max(crown,r);
    if(y<1.65)brim=Math.max(brim,r);
  }
  assert.ok(crown>.08 && brim>1.5*crown);g.dispose();
});
