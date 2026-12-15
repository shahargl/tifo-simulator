// Offline conversion of the pinned ticket-map capture into the simulator's native columns.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import {tsImport} from 'tsx/esm/api';
const {course,corner,facing}=await tsImport('../../src/geometry/teddy-corner.ts',import.meta.url);
const dir = import.meta.dirname, root = path.resolve(dir,'../..');
const read = f => JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
execFileSync(process.execPath,[path.join(root,'scripts/osm-to-frame.mjs'),dir,'36273995','990706290','12'],{stdio:'inherit'});
const osm = read('derived/osm-frame.json'), spec = read('stadium.json');
const raw = JSON.parse(gunzipSync(fs.readFileSync(path.join(dir,'reference/event_map.json.gz'))));
const map = raw.seatMap, category = Object.fromEntries(map.categories.map(c=>[c._id,c.name]));
const {goalLinesPx:[l,r],touchLinesPx:[t,b],unitsPerBackgroundPx:u} = spec.seatPlan.calibration;
const sx = spec.pitch.length/(r-l), sz = spec.pitch.width/(b-t);
const pitch = ([x,y])=>[((l+r)/2-x/u)*sx,((t+b)/2-y/u)*sz];
const rotate = ([x,y],deg=0)=>{const a=deg*Math.PI/180;return [x*Math.cos(a)-y*Math.sin(a), x*Math.sin(a)+y*Math.cos(a)];};
const add = ([x,y],q)=>[x+(q.x??0),y+(q.y??0)];
const sections=[], points=[];
for(const layer of map.layers) for(const s of layer.sections){
  // The source gate fields of north blocks 11 and 13 are entrance IDs 6 and 8,
  // also used as west gates. Preserve the raw gate separately.
  const gate = ['11','13'].includes(s.name) ? s.name : s.gate;
  const si=sections.length;
  const {x:w,y:h}=s.coordinates[0];
  const outline=s.type==='rect'?[{x:0,y:0},{x:w,y:0},{x:w,y:h},{x:0,y:h}]:s.coordinates;
  sections.push({name:s.name,gate,sourceGate:s.gate,category:category[s.categoryId],
    polygon:outline.map(p=>pitch(add([s.x,s.y],p)))});
  for(const [gi,g] of s.groups.entries()) for(const row of g.rows) {
    // Both rotations matter for six rows of block 3. This transform matches every
    // official SVG seat-circle centre to < 1e-8 ticket-map units.
    const at = q => pitch(add(add(rotate(add(rotate([q.x??0,q.y??0],row.rotation),row),g.rotation),g),s));
    const base=at({}),axis=at({x:1});
    for (const q of row.seats){
      const [x,z]=at(q);
      let fx=axis[1]-base[1], fz=base[0]-axis[0];
      if(fx*x+fz*z>0){fx=-fx;fz=-fz;}
      const norm=Math.hypot(fx,fz);
      points.push({section:si,gi:`${gi}:${(row.rotation??0).toFixed(3)}`,sourceId:q._id,group:g.name,row:row.name,seat:q.seatName,x,z,fx:fx/norm,fz:fz/norm});
    }
  }
}
// The pitch artwork and bowl drawing are schematic, not a survey. Fit the
// *depth beyond the grass* with one common factor, preserving the grass, order
// and aisles. Use all seats against every exterior edge, not camera samples.
const half=[osm.grassRect.length/2,osm.grassRect.width/2];
const anchor=(v,k)=>Math.max(-half[k],Math.min(half[k],v));
const fit=(v,k,f)=>anchor(v,k)+(v-anchor(v,k))*f;
const inside=(x,z)=>osm.stadiumOutline.every(([a,b],i,poly)=>{
  const [c,d]=poly[(i+1)%poly.length];
  return ((c-a)*(z-b)-(d-b)*(x-a))/Math.hypot(c-a,d-b)>=1;
});
// Preserve the map's southwest turn, with the tunnel and landings from the match pans.
const awaySource=points.filter(p=>sections[p.section].name==='3');
const fitted=points.filter(p=>sections[p.section].name!=='3');
let lo=0, hi=1;
for(let i=0;i<36;i++){const f=(lo+hi)/2;
  if(fitted.every(p=>inside(fit(p.x,0,f),fit(p.z,1,f))))lo=f;else hi=f;}
if(lo<0.7)throw Error(`Unreasonable map-to-footprint fit ${lo}`);
const round=(x,n=2)=>Number(x.toFixed(n));
function relayVisitingTerrace(){
  const inv=(v,k)=>{const a=anchor(v,k);return a+(v-a)/lo;};
  // Allocate the fixed inventory to the longest available arc per additional
  // chair. The outer rows fan out toward west instead of tapering to a point.
  const rows=Array.from({length:43},(_,i)=>{
    const {d,runs}=course(i);
    return runs.map(({left,right})=>{
      const start=left<0?left:left*d;
      return {d,start,length:right*d-start,n:0};
    });
  });
  const runs=rows.flat(), pitch=r=>r.length/(r.n+1);
  for(const _ of awaySource)runs.reduce((a,b)=>pitch(a)>pitch(b)?a:b).n++;
  let i=0;
  for(const [row,spans] of rows.entries()){
    let seat=0;
    for(const {d,start,length,n} of spans)for(let k=0;k<n;k++){
      const s=start+(k+.5)*length/n, u=s<0?s:s/d;
      const [x,,z]=corner(d,u,0), [fx,fz]=facing(u);
      Object.assign(awaySource[i++],{gi:'0:0.000',row:String(row+1),seat:String(++seat),x:inv(x,0),z:inv(z,1),fx,fz});
    }
  }
  if(i!==awaySource.length || i!==2562)throw Error(`Check visiting terrace fit: ${i} places for ${awaySource.length} tickets`);
}
relayVisitingTerrace();
// A vivenu ticket polygon often spans two tiers or bends 90° round a corner.
// The native terrace builder fits ONE plane per polygon, burying people on
// the inside of a bend. Subdivide by the designer's actual row groups. Keep
// the original polygons as sourceSections and keep seat order/labels intact.
const patches=[];
const hull=ps=>{
  const sorted=ps.flatMap(p=>[-.21,.21].flatMap(a=>[-.25,.25].map(b=>[
    p.x+p.fx*a-p.fz*b,p.z+p.fz*a+p.fx*b]))).sort(([x,z],[u,v])=>x-u||z-v);
  const half=xs=>{const out=[];for(const p of xs){while(out.length>=2){
    const [a,b]=out.slice(-2);
    if((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])>1e-8)break;out.pop();
  }out.push(p);}return out.slice(0,-1);};
  return [...half(sorted),...half(sorted.reverse())].map(p=>p.map(x=>round(x)));
};
for(let si=0;si<sections.length;si++){
  const chairs=points.filter(p=>p.section===si), groups=new Map();
  for(const p of chairs){if(!groups.has(p.gi))groups.set(p.gi,[]);groups.get(p.gi).push(p);}
  const runs=[...groups.values()].filter(g=>g.some(p=>Number.isFinite(+p.row)));
  const unnumbered=[...groups.values()].filter(g=>!g.some(p=>Number.isFinite(+p.row)));
  // Accessible A/B positions derive height from neighbouring numbered chairs,
  // so keep them attached to the closest numbered run of the same block.
  for(const g of unnumbered){
    let best,dist=Infinity;
    for(const run of runs) for(const p of g)for(const q of run){
      const d=(p.x-q.x)**2+(p.z-q.z)**2;if(d<dist){dist=d;best=run;}
    }
    if(!best)throw Error('Accessible section has no numeric elevation reference');
    best.push(...g);
  }
  for(const run of runs){
    const patch=patches.length;
    patches.push({...sections[si],sourceSection:si,polygon:hull(run)});
    for(const p of run)p.patch=patch;
  }
}
const seats=Object.fromEntries(['section','group','row','seat','x','z','fx','fz'].map(k=>[k,[]]));
for(const p of points){
  p.x=round(fit(p.x,0,lo));p.z=round(fit(p.z,1,lo));
  p.fx=round(p.fx,5);p.fz=round(p.fz,5);
  p.section=p.patch;
  for(const k of Object.keys(seats))seats[k].push(p[k]);
}
for(const s of [...sections,...patches])s.polygon=s.polygon.map(p=>p.map((v,k)=>round(fit(v,k,lo))));
const totalSeats=points.length;
if(totalSeats!==31441)throw Error(`Source revision changed: ${totalSeats} seats; re-audit`);
const ticketIds=new Map();
for(const [index,p] of points.entries()){
  const key=`${patches[p.section].name}-${p.row}-${p.seat}`;
  if(!ticketIds.has(key))ticketIds.set(key,[]);
  ticketIds.get(key).push({index,vivenuId:p.sourceId});
}
const plan={generatedBy:'stadiums/teddy/build.mjs',source:`vivenu ${raw.seatMapId}, ${raw.updatedAt}`,
  totalSeats,scale:{xMetresPerPx:sx,zMetresPerPx:sz},respacing:{depthBeyondGrassScale:round(lo,6)},sourceSections:sections,sections:patches,
  ambiguousTicketLabels:Object.fromEntries([...ticketIds].filter(([,xs])=>xs.length>1)),seats};
fs.writeFileSync(path.join(dir,'derived/seatplan.json'),JSON.stringify(plan));
console.log(`${totalSeats} real seats; ${sections.length} ticket polygons / ${patches.length} terrace planes; depth beyond grass × ${lo.toFixed(5)}`);
if(JSON.stringify(spec.envelope.outline)!==JSON.stringify(osm.stadiumOutline))throw Error('Refresh spec outline from derived/osm-frame.json');
execFileSync(path.join(root,'node_modules/.bin/tsx'),[path.join(root,'scripts/export-seats.ts'),'teddy'],{stdio:'inherit'});
