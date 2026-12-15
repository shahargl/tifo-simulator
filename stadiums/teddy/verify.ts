// npx tsx stadiums/teddy/verify.ts — exhaustive checks beyond the generic spec check.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {Raycaster, Vector3} from 'three';
import {buildSeatStore} from '../../src/geometry/seatplan';
import {detectVomitories} from '../../src/geometry/vomitories';
import type {StairMark} from '../../src/geometry/stair-marks';
import {buildTeddyTerrace} from '../../src/render/teddy-terrace';
import {corner, facing, height, nose, radius, stairs, tunnel} from '../../src/geometry/teddy-corner';
import type {StadiumSpec} from '../../src/spec/types';
const file=(s:string)=>new URL(s,import.meta.url);
const read=(s:string)=>JSON.parse(fs.readFileSync(file(s),'utf8'));
const spec:StadiumSpec=read('stadium.json'), plan=read('derived/seatplan.json');
const raw=JSON.parse(gunzipSync(fs.readFileSync(file('reference/event_map.json.gz'))).toString());
const st=buildSeatStore(spec,plan), vomitories=detectVomitories(spec,st);
const stairMarks: StairMark[] = [];
const terraces=buildTeddyTerrace(st,{fences:spec.structures.supporterFences,vomitories,stairMarks});
const slab=terraces.children[0], deck=terraces.getObjectByName('teddy-visiting-deck')!;
const backing=terraces.getObjectByName('teddy-continuous-bowl')!;
const ray=new Raycaster(), down=new Vector3(0,-1,0), start=new Vector3(), poly=spec.envelope.outline;
let i=0, headClearance=Infinity, wallClearance=Infinity;
const counts:{[side:string]:number}={}, sourceIDs=new Set<string>();
const visiting=new Set<number>(), rows=new Map<string,number>();
for(const l of raw.seatMap.layers)for(const s of l.sections)for(const g of s.groups)
for(const r of g.rows)for(const q of r.seats){
  const section=plan.sections[st.section[i]];
  // Block 3 is re-laid from photographs (build.mjs): same entries and count, new positions and labels.
  if(s.name!=='3')assert.deepEqual([section.name,st.group[i],st.row[i],st.seat[i]],[s.name,g.name,r.name,q.seatName]);
  else {
    assert.equal(section.name,'3');
    assert.equal(st.group[i],g.name);
    visiting.add(i);
    const n=(rows.get(st.row[i])??0)+1;
    assert.equal(+st.seat[i],n);
    rows.set(st.row[i],n);
  }
  assert(!sourceIDs.has(q._id));sourceIDs.add(q._id);
  const side=st.stand[i];counts[side]=(counts[side]??0)+1;
  const [x,y,z]=st.position.subarray(i*3,i*3+3);
  assert(Math.abs(x)>spec.pitch.grass.length/2||Math.abs(z)>spec.pitch.grass.width/2);
  assert(x*st.facing[i*2]+z*st.facing[i*2+1]<0,'Chair faces away from the field');
  for(let k=0;k<poly.length;k++){
    const [a,b]=poly[k],[c,d]=poly[(k+1)%poly.length];
    wallClearance=Math.min(wallClearance,((c-a)*(z-b)-(d-b)*(x-a))/Math.hypot(c-a,d-b));
  }
  ray.set(start.set(x,40,z),down);
  const surface=ray.intersectObject(s.name==='3'?deck:slab)[0];
  const under=ray.intersectObject(backing)[0];
  if(under)assert(under.point.y<y+.1,`Bowl over chair ${i} at ${x},${y},${z}: ${under.point.y}`);
  // A fence clamp used to fold west section 5 into a single vertical plane,
  // leaving its lower seats suspended over the pitch-side passage.
  if(s.name==='5' && +st.row[i]<=17)assert.ok(surface,`Missing west slab at ${i}`);
  if(surface)headClearance=Math.min(headClearance,y+1.25-surface.point.y);
  if(s.name==='3'){
    assert(surface && Math.abs(surface.point.y-y)<.001,`Blocked or missing tread at seat ${i}`);
    // The bracket sits 27 cm behind a standing supporter's feet. Check it too.
    ray.set(start.set(x-.27*st.facing[2*i],40,z-.27*st.facing[2*i+1]),down);
    const bracket=ray.intersectObject(deck.children[0])[0];
    assert(bracket && Math.abs(bracket.point.y-y)<.001,`Unsupported seat ${i}`);
  }
  i++;
}
assert.equal(i,st.count);assert.equal(i,31441);
assert.deepEqual(counts,{west:6337,east:7580,north:7775,south:9749});
assert(wallClearance>.99,'Chair intersects stadium perimeter');
assert(headClearance>.65,'Terrace slab obscures a seated supporter');
assert.equal(plan.sourceSections.length,34);assert.equal(plan.sections.length,72);
assert.equal(Object.keys(plan.ambiguousTicketLabels).length,37);
assert.equal(visiting.size,2562);
assert.equal(rows.size,43);
assert.ok(stairMarks.length > 0);
assert.equal(new Set(stairMarks.map(m=>m.key)).size,stairMarks.length);
for(const {position:[x,y,z],nearSeat} of stairMarks){
  assert.ok(visiting.has(nearSeat));
  assert.ok(Math.abs(st.position[nearSeat*3+1]-y)<.001);
  ray.set(start.set(x,y+2,z),down);
  const step=ray.intersectObject(deck)[0];
  assert.ok(step && Math.abs(step.point.y-y)<.001,`Unsupported or obstructed stair at ${x},${y},${z}`);
}
assert.deepEqual([rows.get('1'),rows.get('9'),rows.get('16'),rows.get('43')],[7,25,48,119]);
assert(!vomitories.some(v=>v.mouth[0]<-57 && v.mouth[2]<-31),'Generic portal crosses visiting deck');
// Across both boundaries of the corner, a downward ray must meet the
// continuous bank close to the course elevation, not a floor far beneath.
for(let r=16;r<42;r++){
  for(let t=-.95;t<=.95;t+=.1){
    for(const [x,z] of [[-54.6+t,-34.65-radius(r)],[-54.6-radius(r),-30+t]]){
      ray.set(start.set(x,30,z),down);
      const top=ray.intersectObject(terraces)[0];
      assert(top && top.point.y>height(r)-2.25,`Disconnected bowl at ${x},${z}`);
    }
  }
}

// Include the neighbouring sections, even when at a different elevation.
const near=Array.from({length:i},(_,k)=>k).filter(k=>st.position[k*3]<-50 && st.position[k*3+2]<-25);
let nearest=Infinity, other=Infinity;
for(const a of visiting)for(const b of near){
  if(a===b)continue;
  const dx=st.position[a*3]-st.position[b*3], dz=st.position[a*3+2]-st.position[b*3+2];
  if(visiting.has(b))nearest=Math.min(nearest,dx*dx+dz*dz);
  else other=Math.min(other,dx*dx+dz*dz);
}
assert(Math.sqrt(nearest)>=spec.seating.seatSize.width,'Overlapping block 3 chairs');
assert(Math.sqrt(other)>2,'Insufficient visiting block separation');

// Shoot along the actual passage, then into the lintel. A billboard, an uncut
// rake or the generic builder running over the same seats would fail this.
function checkFace(d:number,u:number,y:number,depth:number){
  const [fx,fz]=facing(u);
  ray.set(start.set(...corner(d,u,y)),new Vector3(-fx,0,-fz));
  const hit=ray.intersectObject(terraces)[0];
  assert(hit && Math.abs(hit.distance-depth)<.005,`At ${d},${u},${y}: expected ${depth}, hit ${hit?.distance}`);
}
checkFace(nose(0)-1,.11,.36,1);
for(const u of [tunnel[0]+.09,.79,tunnel[1]-.09]){
  checkFace(nose(8)-2,u,1.6,6.8);
  checkFace(nose(8)-2,u,4.8,2);
}
checkFace(nose(15)-2,1.21,5.6,5.8);
for(const u of stairs){
  checkFace(nose(20)-2,u,9.1,7);
  checkFace(nose(20)-2,u,10.85,2);
}
console.log(`Block 3: ${visiting.size} seats on ${rows.size} supported rows; nearest centres `+
  `${Math.sqrt(nearest).toFixed(2)} m, other blocks ${Math.sqrt(other).toFixed(2)} m. Both joins and five openings checked.`);
console.log(`${i} seats in ticket order; no grass intrusions or outward-facing chairs; `+
  `minimum perimeter clearance ${wallClearance.toFixed(2)} m, `+
  `minimum seated head clearance over terrace slab ${headClearance.toFixed(2)} m.`);
