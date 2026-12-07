import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {buildSeatStore} from '../geometry/seatplan';
import {detectVomitories} from '../geometry/vomitories';
import type {StairMark} from '../geometry/stair-marks';
import {buildTerraces} from '../render/stands';
import {terraceAnchor} from './capo-terrace';
import {generateCrowd,generateStairCrowd} from './generate';
import type {CrowdProfile} from './types';

const json=(p:string)=>JSON.parse(readFileSync(new URL('../../stadiums/bloomfield/'+p,import.meta.url),'utf8'));
const spec=json('stadium.json'),store=buildSeatStore(spec,json('derived/seatplan.json'));
const profile:CrowdProfile=json('crowds/hapoel-home.json'),portals=detectVomitories(spec,store);
const anchor=terraceAnchor(spec.structures.capoPlatforms[0],portals),marks:StairMark[]=[];
buildTerraces(store,{vomitories:portals,stairMarks:marks});

test('ordinary stairs use stable people independent of tickets and leave gaps across a real home end',()=>{
  const seed=1,people=generateStairCrowd(store,profile,marks,seed,anchor);
  assert.ok(people.length>30 && people.length<marks.length);
  assert.deepEqual(people,generateStairCrowd(store,profile,marks,seed,anchor));
  assert.notDeepEqual(people.map(s=>s.mark.key),generateStairCrowd(store,profile,marks,45,anchor).map(s=>s.mark.key));
  assert.equal(new Set(people.map(s=>s.mark.key)).size,people.length);
  const tickets=generateCrowd(store,profile,seed,anchor);
  assert.equal(tickets.length,store.count);
  const occupied=new Set(people.map(s=>s.mark)),rates=[[0,0],[0,0]];
  for(const mark of marks){
    const side=Math.abs((mark.position[0]-anchor.front[0])*anchor.right[0]+(mark.position[2]-anchor.front[2])*anchor.right[1]);
    const bin=side<12?rates[0]:side>20?rates[1]:undefined;
    if(bin){bin[0]+=Number(occupied.has(mark));bin[1]++;}
  }
  assert.ok(rates.every(([,total])=>total>=15),'compare real flights, not isolated single positions');
  assert.ok(rates[0][0]/rates[0][1]>rates[1][0]/rates[1][1]);
  assert.ok(people.every(({fan,mark})=>fan.seat>=store.count && store.stand[mark.nearSeat]==='north' &&
    fan.stance==='stand' && fan.present && fan.prop==='none' && !fan.flagAsset && fan.height!==tickets[mark.nearSeat].height));
  assert.ok(people.some(s=>s.fan.neckScarf) && people.some(s=>s.fan.outfit==='bare-torso'));
  console.log(`Gate 4–5: ${people.length}/${marks.length} stair marks occupied; inner and outer samples: ${rates.map(r=>r.join('/')).join(', ')}.`);
});

test('stair crowd is opt-in and does not leak into unrelated stadiums, stands or empty profiles',()=>{
  for(const inactive of [
    {profile:{...profile,stairCrowd:undefined},anchor},
    {profile,anchor:undefined},{profile,anchor:{...anchor,id:'another-platform'}},
    {profile:{...profile,stairCrowd:{...profile.stairCrowd!,centralShare:0,outerShare:0}},anchor},
    {profile:{...profile,base:{...profile.base,occupancy:0},zones:[]},anchor},
  ])assert.deepEqual(generateStairCrowd(store,inactive.profile,marks,1,inactive.anchor),[]);
});
