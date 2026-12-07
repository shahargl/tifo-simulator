import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {Mesh, Raycaster, Triangle, Vector3} from 'three';
import {buildSeats, buildTerraces} from '../render/stands';
import {capoFrame} from './capo-platform';
import {buildSeatStore} from './seatplan';
import type {StairMark} from './stair-marks';
import {detectVomitories} from './vomitories';

const json = (p: string) => JSON.parse(readFileSync(new URL(`../../stadiums/bloomfield/${p}`,import.meta.url),'utf8'));
const spec = json('stadium.json'), store = buildSeatStore(spec,json('derived/seatplan.json'));
const opts = {fences:spec.structures.supporterFences, vomitories:detectVomitories(spec,store)};
const marks: StairMark[] = [];
const terraces = buildTerraces(store,{...opts,stairMarks:marks});
const section = (i: number) => store.sections[store.section[i]].name;

test('only the five internal home flights; keys, sides and ticket context are reproducible', t => {
  const second: StairMark[] = [marks[0]];
  buildTerraces(store,{...opts,stairMarks:second});
  assert.deepEqual(second.slice(1),marks); // caller-owned output is append-only
  assert.equal(new Set(marks.map(m=>m.key)).size,marks.length);
  const flights = new Map<string, {blocks:Set<string>; rows:Set<number>; total:number}>();
  const rows = new Set<number>();
  for (const {key,nearSeat:i,position:[x,y,z],facing:[fx,fz]} of marks) {
    assert.ok(i>=0 && i<store.count && y===store.position[3*i+1], key);
    assert.equal(store.stand[i],'north');
    assert.ok(['4','5'].includes(store.sections[store.section[i]].gate!));
    assert.ok(Math.abs(Math.hypot(fx,fz)-1)<1e-6 && fx*store.facing[2*i]+fz*store.facing[2*i+1]>.999);
    // Independent of the mark key: actually find the opposite row of chairs
    // beyond the feet. This rejects the rear service notch within block 315,
    // the corner, and false half-aisles leading out into space.
    let best=Infinity, other=-1;
    const dx=x-store.position[3*i], dz=z-store.position[3*i+2], d=Math.hypot(dx,dz);
    for (let j=0; j<store.count; j++) {
      if (store.position[3*j+1]!==y || store.row[j]!==store.row[i]) continue;
      const vx=store.position[3*j]-x, vz=store.position[3*j+2]-z, dist=Math.hypot(vx,vz);
      if (vx*dx+vz*dz<=0 || Math.abs(vx*dz-vz*dx)>1.3*d || dist>=best) continue;
      other=j; best=dist;
    }
    assert.ok(other>=0 && best<7.5,key);
    const pair = [section(i),section(other)].sort().join('/');
    const flight = flights.get(pair) ?? {blocks:new Set<string>(),rows:new Set<number>(),total:0};
    flight.blocks.add(section(i)); flight.rows.add(+store.row[i]); flight.total++;
    flights.set(pair,flight); rows.add(+store.row[i]);
  }
  assert.deepEqual([...flights.keys()].sort(),['313/314','314/315','315/316','316/317','317/318']);
  for (const [pair,flight] of flights) {
    assert.equal(flight.blocks.size,2,`both sides of ${pair}`);
    assert.ok(flight.rows.size>=8 && flight.total>=12,`multiple usable rows of ${pair}`);
  }
  assert.deepEqual([...rows].sort((a,b)=>a-b),Array.from({length:21},(_,i)=>13+i));
  assert.ok(marks.length>=175 && marks.length<350);
  assert.ok(marks.some((m,i)=>marks.some((n,j)=>i!==j && n.nearSeat===m.nearSeat)), 'wide half-flights fit more than one lane');
  t.diagnostic(`${marks.length} sites: ${[...flights].sort().map(([blocks,f])=>`${blocks}: ${f.total}`).join(', ')}.`);
});

test('requesting marks does not alter any terrace mesh; omitted portals do not invent extra sites', () => {
  const plain=buildTerraces(store,opts);
  assert.equal(plain.children.length,terraces.children.length);
  for (let i=0;i<plain.children.length;i++) {
    const positions=(m:Mesh)=>m.geometry.getAttribute('position').array;
    assert.deepEqual(positions(plain.children[i] as Mesh),positions(terraces.children[i] as Mesh));
  }
  const fallback: StairMark[]=[];
  buildTerraces(store,{stairMarks:fallback});
  const known=new Set(marks.map(m=>m.key));
  assert.ok(fallback.length>0 && fallback.length<marks.length && fallback.every(m=>known.has(m.key)));
});

test('heels and toes on the exact rendered tread; no higher concrete, glass or wall through the shoes', () => {
  const ray = new Raycaster(), down = new Vector3(0,-1,0), eye = new Vector3();
  const solids = terraces.children.slice(0,4), treads = solids[1];
  ray.far=2;
  for (const {key,position:[x,y,z],facing:[fx,fz]} of marks) {
    for (const side of [-.22,.22]) for (const fore of [-.12,.22]) {
      eye.set(x+fx*fore-fz*side,y+1.9,z+fz*fore+fx*side); ray.set(eye,down);
      const hit = ray.intersectObjects(solids,false)[0];
      assert.ok(hit && hit.object===treads && Math.abs(hit.point.y-y)<.005,
        `${key}: shoe ${side},${fore} at ${y}, surface ${hit?.point.y}`);
    }
  }
});

test('bodies clear actual folded chairs, the rendered rail tubes, and each other', t => {
  const {geometry} = buildSeats(spec,store).mesh;
  geometry.computeBoundingBox();
  const chair=geometry.boundingBox!;
  const rail=(terraces.children[4] as Mesh).geometry;
  const pos=rail.getAttribute('position'), index=rail.index!;
  const tri=new Triangle(), p=new Vector3(), q=new Vector3();
  let minChair=Infinity, minRail=Infinity, minSpacing=Infinity;
  for (let k=0;k<marks.length;k++) {
    const {position:[x,y,z]} = marks[k];
    for (let i=0;i<store.count;i++) {
      if (Math.abs(store.position[3*i+1]-y)>1.9) continue;
      const dx=x-store.position[3*i], dz=z-store.position[3*i+2];
      if (Math.abs(dx)>2 || Math.abs(dz)>2) continue;
      const fx=store.facing[2*i], fz=store.facing[2*i+1];
      const side=dx*fz-dz*fx, fore=dx*fx+dz*fz;
      const dist=Math.hypot(Math.max(chair.min.x-side,0,side-chair.max.x), Math.max(chair.min.z-fore,0,fore-chair.max.z));
      minChair=Math.min(minChair,dist);
      assert.ok(Math.hypot(dx,dz)>=.56,`${marks[k].key}: standing ticket ${i}`);
    }
    p.set(x,0,z);
    for (let j=0;j<index.count;j+=3) {
      tri.a.fromBufferAttribute(pos,index.getX(j));
      tri.b.fromBufferAttribute(pos,index.getX(j+1));
      tri.c.fromBufferAttribute(pos,index.getX(j+2));
      if (Math.max(tri.a.y,tri.b.y,tri.c.y)<y || Math.min(tri.a.y,tri.b.y,tri.c.y)>y+1.9) continue;
      if (Math.abs(tri.a.x-x)>3 || Math.abs(tri.a.z-z)>3) continue;
      tri.a.y=tri.b.y=tri.c.y=0; // distance to the metal surface, not the aisle centreline
      tri.closestPointToPoint(p,q);
      minRail=Math.min(minRail,p.distanceTo(q));
    }
    for (const {position:[xx,yy,zz]} of marks.slice(k+1))
      if (Math.abs(yy-y)<1.9) minSpacing=Math.min(minSpacing,Math.hypot(x-xx,z-zz));
  }
  assert.ok(minChair>=.30 && minChair<1,`chair clearance ${minChair}`);
  assert.ok(minRail>=.35 && minRail<1,`rail clearance ${minRail}`);
  assert.ok(minSpacing>=.62 && minSpacing<1,`body spacing ${minSpacing}`);
  t.diagnostic(`Minimum centre distances: chair footprint ${minChair.toFixed(3)} m, rail surface ${minRail.toFixed(3)} m, other mark ${minSpacing.toFixed(3)} m.`);
});

test('no portal mouths, landings or capo deck; retain the flights uphill of the numbered heads', () => {
  for (const v of opts.vomitories.filter(p=>p.stand==='north')) {
    const [fx,fz]=v.facing;
    const cx=(v.mouth[0]+v.back[0])/2, cz=(v.mouth[2]+v.back[2])/2;
    const len=Math.hypot(v.mouth[0]-v.back[0],v.mouth[2]-v.back[2]);
    // The local frame and footprint of the deck actually drawn in buildPodiums.
    const yFront=v.mouth[1]+v.roofY-v.back[1];
    const depth=Math.max(.6,Math.min(len,len*(v.floorY+3.05-yFront)/(v.back[1]-yFront)));
    let uphill=0;
    for (const {key,position:[x,y,z]} of marks) {
      const ahead=(x-cx)*fx+(z-cz)*fz, side=Math.abs((x-cx)*fz-(z-cz)*fx);
      if (side>v.width/2+.55) continue;
      assert.ok(ahead < len/2-depth-.25 || ahead > len/2+.25, `${key}: landing ${v.entrance}`);
      if (ahead>len/2 && ahead<len/2+4) assert.ok(y>v.roofY,`${key}: mouth approach ${v.entrance}`);
      if (ahead < -len/2 && ahead > -len/2-9 && y >= v.roofY-.01) uphill++;
    }
    if (/^4[3-7]$/.test(v.entrance) && v.rows[1]===12) assert.ok(uphill>=3,`flight behind ${v.entrance}`);
  }
  const platform=spec.structures.capoPlatforms[0], c=capoFrame(platform,opts.vomitories);
  for (const {key,position:[x,,z]} of marks) {
    const dx=x-c.front[0], dz=z-c.front[2];
    const side=dx*c.right[0]+dz*c.right[1], back=-(dx*c.facing[0]+dz*c.facing[1]);
    assert.ok(Math.abs(side)>platform.width/2+.3 || back<-.3 || back>platform.depth+.3, `${key}: capo deck`);
  }
});
