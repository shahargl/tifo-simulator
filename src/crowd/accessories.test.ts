import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {buildSeatStore} from '../geometry/seatplan';
import {generateCrowd} from './generate';
import type {CrowdProfile} from './types';

const json=(path:string)=>JSON.parse(readFileSync(new URL('../../stadiums/bloomfield/'+path,import.meta.url),'utf8'));
test('ordinary home wear is stable and independent of existing hat, prop, outfit and pose decisions',()=>{
  const seats=buildSeatStore(json('stadium.json'),json('derived/seatplan.json'));
  const profile:CrowdProfile=json('crowds/hapoel-home.json');
  const fans=generateCrowd(seats,profile), before=generateCrowd(seats,{...profile,id:'other'});
  const dressed=fans.filter(f=>f.present), hats=dressed.filter(f=>f.beanie);
  assert.ok(hats.length>100 && hats.every(f=>f.hat==='red'));
  assert.ok(dressed.some(f=>f.hat==='red' && !f.beanie));
  assert.ok(['graffiti','lyric'].every(kind=>dressed.filter(f=>f.neckScarf===kind).length>300));
  assert.ok(dressed.some(f=>f.neckScarf && f.stance==='sit'));
  assert.ok(dressed.some(f=>f.neckScarf && f.motion==='jump'));
  assert.deepEqual(fans.map(({beanie:_b,neckScarf:_n,...legacy})=>legacy),before);
  assert.deepEqual(fans,generateCrowd(seats,profile));
  console.log(`Ordinary cast: ${dressed.length} occupied, ${hats.length} UHTA beanies, ${dressed.filter(f=>f.neckScarf).length} neck scarves.`);
});
