import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import spec from '../../stadiums/bloomfield/stadium.json';
import plan from '../../stadiums/bloomfield/derived/seatplan.json';
import type {StadiumSpec} from '../../src/spec/types';
import type {SeatPlanFile} from '../../src/geometry/seatplan';
import {sampleGate, baselineFans} from './bloomfield';
import {generateRow, generateSupporter, sampleMotion} from './identity';
import {createHeroRow} from './hero-row';
import {selectHeroes, type Candidate} from './select-heroes';

const gate = sampleGate(spec as unknown as StadiumSpec,plan as unknown as SeatPlanFile);
const row = gate.row(5);
test('fixture: 24 different Gate 4–5 seats on three actual treads; neither viewpoint occupied', () => {
  assert.equal(row.length,24);
  assert.equal(new Set(row.map(f=>f.key)).size,24);
  assert.equal(new Set(row.map(f=>f.position[1])).size,3);
  assert.equal(new Set(gate.indices).size,24);
  for (const f of row) {
    assert.ok(f.key.startsWith('315/44/'));
    assert.notDeepEqual(f.position,gate.spectator.position);
    assert.notDeepEqual(f.position,gate.neighbour.position);
    assert.ok(gate.spectator.position[1]>f.position[1]);
  }
  assert.deepEqual(baselineFans(row,gate.indices).map(f=>f.seat),gate.indices);
});
test('generation is deterministic, independent of order/subsetting, and respects host appearance', () => {
  assert.deepEqual(gate.row(5),row);
  assert.deepEqual(generateRow([...row].reverse(),5).reverse(),row);
  assert.deepEqual(generateRow([row[12]],5),[row[12]]);
  assert.notDeepEqual(gate.row(7).map(f=>f.phase),row.map(f=>f.phase));
  assert.throws(()=>generateRow([row[1],row[1]]),/duplicate/);
  assert.equal(generateSupporter(row[0],5,{shirt:'#123456'}).shirt,'#123456');
});
test('pockets share beat but not individual timing; seeking does not change results', () => {
  const [a,b,c] = row;
  assert.equal(a.pocketPhase,b.pocketPhase);
  assert.notEqual(a.responseLag,b.responseLag);
  assert.equal(a.toward,-b.toward);
  assert.notEqual(b.pocketPhase,c.pocketPhase);
  const initial = sampleMotion(a,13,'chant');
  sampleMotion(a,80,'watch');
  assert.deepEqual(initial,sampleMotion(a,13,'chant'));
});
test('hero instances pose independently, retain anchors, and release owned materials only', () => {
  const template = new T.Group();
  for (const name of ['Spine','Chest','Head','LeftUpperArm','RightUpperArm','LeftLowerArm','RightLowerArm']) {
    const b = new T.Bone(); b.name=name; template.add(b);
  }
  const material = new T.MeshStandardMaterial(); material.name='Shirt';
  template.add(new T.Mesh(new T.BoxGeometry(0.5,1.75,0.2).translate(0,0.875,0),material));
  const library = {templates:[template], dispose(){}};
  assert.throws(()=>createHeroRow(library,row,2),/budget/);
  const hero = createHeroRow(library,row.slice(0,2));
  const [actor,other] = hero.group.children;
  const joint = actor.getObjectByName('Head')!;
  hero.update(11,'chant');
  const q = joint.quaternion.clone();
  assert.notDeepEqual(q.toArray(),other.getObjectByName('Head')!.quaternion.toArray());
  hero.update(19,'watch'); hero.update(11,'chant');
  assert.deepEqual(q.toArray(),joint.quaternion.toArray());
  assert.deepEqual(actor.position.toArray(),row[0].position);
  assert.equal(template.getObjectByName('Head')!.quaternion.w,1);
  let templateDisposals = 0;
  material.addEventListener('dispose',()=>templateDisposals++);
  hero.dispose();
  assert.equal(templateDisposals,0);
  assert.equal(hero.group.children.length,0);
});

test('screen-space selection respects view, budget, hysteresis, props and cast roles', () => {
  const c = new T.PerspectiveCamera(60,1,0.1,100);
  const f = (key: string,z: number, patch: Partial<Candidate> = {}): Candidate =>
    ({...row[0],key,position:[0,0,z],height:1.75,present:true,stance:'stand',prop:'none',...patch});
  const candidates = [f('near',-4),f('middle',-9),f('behind',5),f('holder',-2,{reserved:true}),
    f('absent',-1,{present:false}),f('seated',-2,{stance:'sit'}),f('flag',-1,{prop:'flag'}),f('edge',-16)];
  assert.deepEqual(selectHeroes(candidates,c,1000,new Set(),1),['near']);
  assert.deepEqual(selectHeroes(candidates,c,1000),['near','middle']);
  assert.deepEqual(selectHeroes(candidates,c,1000,new Set(['edge'])),['near','middle','edge']);
  assert.deepEqual(selectHeroes(candidates,c,0),[]);
});
