import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSeatStore} from '../geometry/seatplan';
import {castMatchdayFlags,flagHolders} from './matchday-flags';
import {generateCrowd} from './generate';
import {buildPropGeometry,BONE,PART} from './body';
import type {StadiumSpec} from '../spec/types';

const read=(path:string)=>JSON.parse(readFileSync(new URL('../../stadiums/bloomfield/'+path,import.meta.url),'utf8'));
const spec:StadiumSpec=read('stadium.json'),store=buildSeatStore(spec,read('derived/seatplan.json'));
const flags=spec.matchdayFlags!.designs, sets=flagHolders(flags,store);

test('ordinary flags resolve to distinct occupied home tickets and do not mutate a tifo cast',()=>{
  const fans=generateCrowd(store,read('crowds/hapoel-home.json'));
  const designs=flags.map((f,i)=>({...f,holders:sets[i]})), normal=castMatchdayFlags(fans,designs);
  for(const [i,s] of sets.entries())for(const seat of s) {
    assert.equal(store.stand[seat],'north');
    assert.equal(normal[seat].flagAsset,flags[i].asset);
    assert.equal(normal[seat].pose,'flag');
    assert.equal(normal[seat].motion,'poleWave');
    assert.equal(fans[seat].prop,'none');
  }
  assert.equal(normal.filter(f=>f.flagAsset).length,flags.reduce((n,f)=>n+f.seats.length,0));
  assert.deepEqual(castMatchdayFlags([],designs),[]);
  const missing={...normal[[...sets[0]][0]],present:false,flagAsset:undefined,prop:'none' as const};
  assert.equal(castMatchdayFlags([missing],designs)[0],missing);
  assert.throws(()=>flagHolders([{...flags[0],seats:['not-a-ticket']}],store),/Unknown/);
  assert.throws(()=>flagHolders([{...flags[0],seats:[flags[0].seats[0],flags[0].seats[0]]}],store),/Two/);
});

test('sized pole flags use rectangular UVs and are attached to the same right hand as the pole',()=>{
  for(const f of flags)for(const hoist of ['left','right'] as const){
    const g=buildPropGeometry('flag',{...f,hoist}),{aPart,aBone,uv,aArmT}=g.attributes;
    const corners=new Set<string>();
    for(let i=0;i<aPart.count;i++){
      assert.equal(aBone.getX(i),BONE.rFore);
      if(aPart.getX(i)!==PART.flag)continue;
      const u=uv.getX(i),v=uv.getY(i);
      assert(Math.abs(aArmT.getX(i)-(hoist==='left'?u:1-u)*f.width)<.0001);
      if((u===0||u===1)&&(v===0||v===1))corners.add(`${u},${v}`);
    }
    assert.equal(corners.size,4);g.dispose();
  }
});
