import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Raycaster,Vector3} from 'three';
import {buildSeatStore} from './seatplan';
import {buildTerraces} from '../render/stands';

const json=(p:string)=>JSON.parse(readFileSync(new URL(`../../stadiums/bloomfield/${p}`,import.meta.url),'utf8'));

test('actual front-row supporters stand on their own surveyed treads, with no slab through their legs',()=>{
  const store=buildSeatStore(json('stadium.json'),json('derived/seatplan.json'));
  const terraces=buildTerraces(store), solid=terraces.children.slice(0,2);
  const ray=new Raycaster(),eye=new Vector3(),down=new Vector3(0,-1,0);
  const sections=new Set(['214','215']);
  let feet=0;
  for(let i=0;i<store.count;i++) {
    if(!sections.has(store.sections[store.section[i]].name))continue;
    const [x,y,z]=store.position.subarray(3*i,3*i+3),[fx,fz]=store.facing.subarray(2*i,2*i+2);
    for (const side of [-.13,.13]) {
      // Real standing position .14m ahead of the chair; measure both shoe
      // centres, including the end seats and all five neighbouring rows.
      eye.set(x+fx*.14-fz*side,y+1.15,z+fz*.14+fx*side);
      ray.set(eye,down);
      const top=ray.intersectObjects(solid,false)[0];
      assert.ok(top && Math.abs(top.point.y-y)<.006,
        `block ${store.sections[store.section[i]].name}, row ${store.row[i]}, seat ${store.seat[i]}: concrete ${top?.point.y}, sole ${y}`);
      feet++;
    }
  }
  assert.ok(feet>400);
});
