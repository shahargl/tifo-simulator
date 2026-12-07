import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {buildSeatStore} from '../geometry/seatplan';
import {detectVomitories} from '../geometry/vomitories';
import {bareTorsoShare,terraceAnchor} from './capo-terrace';
import {generateCrowd} from './generate';
import {drumSeatPicker} from './drumline-placement';
import type {CrowdProfile} from './types';

const json=(path:string)=>JSON.parse(readFileSync(new URL('../../stadiums/bloomfield/'+path,import.meta.url),'utf8'));
const spec=json('stadium.json'), store=buildSeatStore(spec,json('derived/seatplan.json'));
const profile:CrowdProfile=json('crowds/hapoel-home.json'),rule=profile.bareTorso!;
const anchor=terraceAnchor(spec.structures.capoPlatforms.find((p:{id:string})=>p.id===rule.platform),detectVomitories(spec,store));
const coords=(i:number)=>{
  const dx=store.position[i*3]-anchor.front[0],dz=store.position[i*3+2]-anchor.front[2];
  return [Math.abs(dx*anchor.right[0]+dz*anchor.right[1]),-(dx*anchor.facing[0]+dz*anchor.facing[1])] as const;
};

test('a ticket supporting a historical sheet is not free to play drums, even without a handheld prop',()=>{
  const pick=drumSeatPicker(store,spec.structures.capoPlatforms[0],detectVomitories(spec,store));
  const fans=generateCrowd(store,profile,1,anchor), initial=pick(fans,true);
  assert.equal(initial.claimed.size,2);
  const sheet=fans.map(f=>initial.claimed.has(f.seat)?{...f,pose:'armsUp' as const,motion:'hold' as const}:f);
  const recast=pick(sheet,true);
  for(const seat of initial.claimed){assert.ok(!recast.claimed.has(seat));assert.equal(recast.roster[seat],sheet[seat]);}
});

test('density follows the measured stage axes, not a zone or global X/Z rule',()=>{
  const rotated={...anchor,right:[-1,0] as [number,number],facing:[0,1] as [number,number]};
  const [x,,z]=rotated.front, share=(side:number,up:number)=>bareTorsoShare(rule,rotated,x-side,z-up);
  assert.equal(share(0,0),rule.peakShare);
  const mid=(rule.lateral[0]+rule.lateral[1])/2;
  assert.ok(Math.abs(share(mid,0)-rule.peakShare/2)<1e-8);
  assert.equal(share(-mid,0),share(mid,0));
  assert.equal(share(rule.lateral[1]+1,0),0);
  assert.equal(share(0,rule.uphill[1]+1),0);
  assert.equal(share(0,-rule.pitchward[1]-1),0);
  // The archival same-match comparison finds bare torsos above row 24 too,
  // and a few around 46 (~20m side) but not a uniform halo behind the goal.
  assert.ok(share(0,19)>rule.peakShare*.5);
  assert.ok(share(20,0)>0 && share(20,0)<share(0,19));
  assert.equal(share(33,0),0);
});

test('home tickets get a reproducible mixed core; no changes to occupancy, other outfits, choreography or edges',()=>{
  for(const seed of [1,11,45]){
    const raw=generateCrowd(store,profile,seed), dressed=generateCrowd(store,profile,seed,anchor);
    let bCore=0,nCore=0,bFlank=0,nFlank=0,edge=0;
    for(let i=0;i<store.count;i++){
      const bare=dressed[i].outfit==='bare-torso';
      if(bare){
        assert.deepEqual({...dressed[i],outfit:raw[i].outfit},raw[i]);
        assert.equal(store.stand[i],anchor.stand);
      }else assert.deepEqual(dressed[i],raw[i]);
      if(store.stand[i]!==anchor.stand || !dressed[i].present)continue;
      const [side,up]=coords(i);
      if(side>=rule.lateral[1] || up>=rule.uphill[1] || up<=-rule.pitchward[1]){
        edge++; assert.equal(bare,false);
      } else if(up>=-1 && up<=rule.uphill[0] && side<=rule.lateral[0]){
        nCore++; if(bare)bCore++;
      } else if(side>=rule.lateral[1]*.70 && side<rule.lateral[1] && up>=-1 && up<=rule.uphill[0]){
        nFlank++;if(bare)bFlank++;
      }
    }
    assert.ok(nCore>=30 && nFlank>=35 && edge>1000);
    assert.ok(bCore>0 && bCore<nCore && bCore/nCore>bFlank/nFlank);
    if(seed===1){
      assert.deepEqual(generateCrowd(store,profile,seed,anchor),dressed);
      assert.deepEqual(generateCrowd(store,profile,seed,{...anchor,id:'another-platform'}),raw);
      console.log(`Home cast: core ${bCore}/${nCore}, outer taper ${bFlank}/${nFlank}, outside footprint 0/${edge}.`);
    }
  }
});
