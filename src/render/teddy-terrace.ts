import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SeatStore } from '../geometry/seatplan';
import { buildTerraces, type TerraceOptions } from './stands';
import type { StairMark } from '../geometry/stair-marks';
import {corner as pt, course, facing, height, nose, radius, southEdge, southSeats, stairs, tunnel, turn} from '../geometry/teddy-corner';

type Point = [number, number, number];

// The planar builder would cut across the bend, burying its front rows.
// Keep original ticket indices for the replay, picking and stair spectators.
export function buildTeddyTerrace(store: SeatStore, options: TerraceOptions = {}) {
  const rows = new Map<number, number[]>();
  const other = store.section.map((s,i) => {
    if (store.sections[s].name !== '3') return 1;
    const r = Number(store.row[i])-1;
    if (!rows.has(r)) rows.set(r, []);
    rows.get(r)!.push(i);
    return 0;
  });
  const keep = (_: unknown, i: number) => !!other[i];
  const section = store.section.filter(keep);
  const terraces = buildTerraces({
    ...store, count: section.length, section,
    position: store.position.filter((_, i) => other[Math.floor(i / 3)]),
    facing: store.facing.filter((_, i) => other[Math.floor(i / 2)]),
    stand: store.stand.filter(keep), row: store.row.filter(keep), seat: store.seat.filter(keep),
    t: store.t.filter(keep), group: store.group.filter(keep),
  }, {vomitories: options.vomitories});
  terraces.add(visitingDeck(store,rows,options.stairMarks),bowlBacking());
  return terraces;
}

function visitingDeck(store:SeatStore, rows:Map<number,number[]>, marks?:StairMark[]) {
  const group=new T.Group();
  group.name='teddy-visiting-deck';
  const pos:number[]=[], rgb:number[]=[], tubes:T.BufferGeometry[]=[];
  const slab=0xafa99d, wall=0xb7b09f, cap=0x97968c, inside=0x605e57;
  const color=new T.Color();
  function quad(a:Point,b:Point,c:Point,d:Point,tint:number) {
    pos.push(...a,...b,...c,...a,...c,...d);
    color.setHex(tint);
    for(let i=0;i<6;i++)rgb.push(color.r,color.g,color.b);
  }
  function tube(a:Point,b:Point,r=.027) {
    const start=new T.Vector3(...a),end=new T.Vector3(...b),dir=end.clone().sub(start);
    const g=new T.CylinderGeometry(r,r,dir.length(),7);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize()));
    tubes.push(g.translate(...start.lerp(end,.5).toArray()));
  }
  // Shared angular knots keep adjacent courses together at the turns.
  function sweep(l:number,r:number,draw:(a:number,b:number)=>void) {
    if(l<0){draw(l,Math.min(r,0));l=0;}
    const step=turn/72;
    for(let k=Math.floor(l/step)+1;k*step<r;k++){draw(l,k*step);l=k*step;}
    if(l<r)draw(l,r);
  }
  function floor(d:number,back:number,y:number,l:number,r:number,tint=slab) {
    sweep(l,r,(a,b)=>quad(pt(d,a,y),pt(d,b,y),pt(back,b,y),pt(back,a,y),tint));
  }
  function face(d:number,base:number,top:number,l:number,r:number,tint=wall) {
    sweep(l,r,(a,b)=>quad(pt(d,a,base),pt(d,b,base),pt(d,b,top),pt(d,a,top),tint));
  }
  function side(u:number,d:number,back:number,base:number,a:number,b=a,tint=wall) {
    quad(pt(d,u,base),pt(d,u,a),pt(back,u,b),pt(back,u,base),tint);
  }
  function rail(u:number,d:number,back:number,y:number,top:number,h=.94) {
    const p=(t:number,dy:number)=>pt(d+t*(back-d),u,y+t*(top-y)+dy);
    tube(p(0,h),p(1,h),.034);
    if(h>.6)tube(p(0,h*.5),p(1,h*.5),.019);
    const n=Math.ceil((back-d)/1.6);
    for(let i=0;i<=n;i++)tube(p(i/n,-.08),p(i/n,h));
  }
  function mark(row:number,d:number,u:number,y:number,key:string) {
    if(!marks)return;
    const position=pt(d,u,y);
    const dist=(i:number)=>Math.hypot(store.position[3*i]-position[0],store.position[3*i+2]-position[2]);
    const nearSeat=rows.get(row)!.reduce((a,b)=>dist(a)<dist(b)?a:b);
    marks.push({key:`teddy:${key}`, position, facing:facing(u), nearSeat});
  }
  const [left,right]=tunnel;
  for(let i=0;i<43;i++){
    const {runs,gaps,portal,end}=course(i);
    const d=nose(i), back=nose(i+1), y=height(i), base=height(i-1);
    for(const span of runs){
      floor(d,back,y,span.left,span.right);
      // Do not double up the concrete face across an opening's lintel.
      const limit=i===8?left:i===15?right:span.right;
      if(span.left<limit)face(d,i?base:0,y,span.left,Math.min(limit,span.right));
    }
    function steps(l:number,r:number) {
      for(let j=0;j<3;j++){
        const f=d+(back-d)*j/3, h=base+.14*j;
        face(f,j===0&&!i?0:h,h+.14,l,r,cap);
        floor(f,d+(back-d)*(j+1)/3,h+.14,l,r);
      }
      for(const u of [l,r])side(u,d,back,base,y);
    }
    steps(southEdge,southSeats);
    for(const {a,left:l,right:r} of gaps){
      if(portal)continue;
      if(i===22 || (i===8 && a>left) || (i===15 && a>right)){
        floor(d,back,y,l,r);
        if(i===22)face(d,base,y,l,r);
      }else{
        steps(l,r);
        for(const s of [-1,1])mark(i,back-.12,a+s*.33/back,y,`${i}:${a}:${s}`);
      }
    }
    // A stair beside the field tunnel rises to the service landing. The
    // outside flight above it runs alongside the west seats to the last row.
    if(i<8)floor(d,back,.03,left,right,cap);
    const h=Math.min(4.95,.03+(i+1)*.41);
    if(i<15){
      if(i<12){
        for(let j=0;j<2;j++){
          const f=d+j*(back-d)/2, level=h-(1-j)*.205;
          floor(f,f+(back-d)/2,level,right,turn,cap);
          face(f,level-.205,level,right,turn);
        }
        side(right,d,back,0,h+.12,h+.53);
      }else floor(d,back,h,right,turn,cap);
    }else steps(end,turn);
    side(southEdge,d,back,0,y);
    side(turn,d,back,0,i<15?h:y);
  }
  rail(right,nose(0),nose(12),.23,5.15);
  rail(1.355,nose(0),nose(12),.23,5.15);
  rail(1.355,nose(12),nose(15),5.15,5.15);
  // Return of the cloth on the landing below the west-side fence.
  const edge=turn-1.34/nose(15);
  // Narrow vertical folds and slack between the end posts.
  function drape(a:Point,b:Point) {
    const fold=(u:number,v:number):Point=>{
      const ripple=.057*Math.sin(u*42+v*4)*Math.sin(Math.PI*u);
      return [a[0]+u*(b[0]-a[0])+ripple,
        4.95+v*(a[1]+u*(b[1]-a[1])-4.95-.11*Math.sin(Math.PI*u)),
        a[2]+u*(b[2]-a[2])+ripple];
    };
    for(let j=0;j<32;j++){
      const l=j/32,r=(j+1)/32;
      quad(fold(l,0),fold(r,0),fold(r,1),fold(l,1),0x424547);
    }
  }
  drape(pt(nose(12),1.355,6.28),pt(nose(12),edge,6.28));
  drape(pt(nose(12),edge,6.28),pt(nose(15),edge,8.97));
  tube(pt(nose(12),edge,6.28),pt(nose(15),edge,8.97),.045);
  tube(pt(nose(12),edge,6.28),pt(nose(12),1.355,6.28),.045);
  face(nose(43),0,height(42),southEdge,turn,cap);
  for(const u of [-3.75,...stairs]){
    const start=u<left?0:u<right?8:15;
    if(start<15)rail(u,radius(start),radius(15),height(start),height(15));
    rail(u,radius(22),radius(42),height(22),height(42));
  }

  // Actual recessed openings: the field tunnel has a segmented grey closure.
  function opening(d:number,l:number,r:number,base:number,head:number,depth:number,field=false) {
    for(const u of [l,r])side(u,d,d+depth,base,head,head,inside);
    floor(d,d+depth,base,l,r,inside);
    floor(d,d+depth,head,l,r,0x474540);
    if(field)for(let i=0;i<4;i++){
      const a=l+i*(r-l)/4;
      face(d+depth,base,head,a,a+.006,0x454443);
      face(d+depth,base,head,a+.006,a+(r-l)/4,i%2?0x858179:0x999387);
    }else face(d+depth,base,head,l,r,0x22201e);
  }
  function brow(d:number,l:number,r:number,base:number,top:number,y:number){
    face(d,base,top,l,r);
    floor(d,d+.14,top,l,r,cap);
    face(d+.14,y,top,l,r);
    sweep(l,r,(a,b)=>tube(pt(d+.07,a,top+.19),pt(d+.07,b,top+.19)));
    for(const a of [l,(l+r)/2,r])tube(pt(d+.07,a,top),pt(d+.07,a,top+.19));
  }
  for(const [u,start,stop] of [[left,0,8],[right,8,15]]){
    const d=nose(start), back=nose(stop), y=height(start)+.43, top=height(stop)+.43;
    side(u,d,back,0,y,top);
    rail(u,d,back,y,top,.38);
  }
  const field=nose(8);
  for(const [a,b] of [[left,left+.035],[right-.035,right]])face(field,0,3.8,a,b);
  opening(field,left+.035,right-.035,.03,3.8,4.8,true);
  brow(field,left,right,3.8,5.60,height(8));
  const west=nose(15);
  opening(west,right,right+.20,4.95,7.39,3.8);
  face(west,4.95,7.39,right+.20,turn);
  brow(west,right,turn,7.39,8.55,height(15));
  for(const {left:l,right:r,a} of course(16).gaps){
    const start=nose(16), mouth=nose(20), end=nose(22);
    const base=height(15), landing=height(22);
    floor(start,mouth,base,l,r,cap);
    for(const s of [l,r]){
      side(s,start,mouth,base,base+.27,landing+.12);
      rail(s,start,mouth,base+.27,landing+.12,.38);
      side(s,mouth,end,base,landing);
    }
    opening(mouth,l,r,base,10.05,5);
    brow(mouth,l,r,10.05,11.45,landing);
    floor(mouth+.14,end,landing,l,r);
    for(const sign of [-1,1])for(let j=0;j<4;j++){
      mark(15,radius(16+j),a+sign*.048,base,`mouth:${a}:${sign}:${j}`);
    }
  }
  const front=nose(0)-.07;
  sweep(southEdge,left,(a,b)=>{
    for(const h of [1.53,2.26])tube(pt(front,a,h),pt(front,b,h));
    const n=Math.ceil((b-a)*(a<0?1:front)/.14);
    for(let k=0;k<n;k++){
      const u=a+(b-a)*k/n;
      tube(pt(front,u,1.38),pt(front,u,2.26),.012);
    }
  });
  floor(front,nose(0),1.38,southEdge,left);
  // Raked mesh panels on tubular posts. Only the west edge has dark fabric.
  const wire:number[]=[];
  for(const westSide of [false,true]){
    const at=(i:number,h:number):Point=>{
      const d=nose(i);
      return pt(d,westSide?turn-1.34/d:southSeats-.19,height(i)+h);
    };
    for(let i=westSide?15:0;i<43;i+=3){
      const end=Math.min(43,i+3);
      tube(at(i,-.35),at(i,1.76),.037);
      for(const h of [.09,1.76])tube(at(i,h),at(end,h),.028);
      for(let j=1;j<11;j++)wire.push(...at(i,.09+j*.15),...at(end,.09+j*.15));
      for(let j=i+.15;j<end;j+=.15)wire.push(...at(j,.09),...at(j,1.76));
      if(westSide){
        const mid=(i+end)/2;
        for(const [a,b,ha,hb] of [[i,mid,1.23,1.11],[mid,end,1.11,1.23]])
          quad(at(a,-.13),at(b,-.13),at(b,hb),at(a,ha),0x47484a);
      }
    }
    tube(at(43,-.35),at(43,1.76),.037);
  }
  const mesh=new T.BufferGeometry();
  mesh.setAttribute('position',new T.Float32BufferAttribute(wire,3));
  const grid=new T.LineSegments(mesh,new T.LineBasicMaterial({color:0x9da5a6,transparent:true,opacity:.32,depthWrite:false}));
  grid.userData.cameraSolid=false;
  grid.raycast=()=>{}; // visual wire only; Three's default 1 m line pick radius covers several seats
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geometry.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  geometry.computeVertexNormals();
  const concrete=new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.95}));
  const steel=new T.Mesh(mergeGeometries(tubes)!,new T.MeshStandardMaterial({color:0x9fa5a3,metalness:.48,roughness:.52}));
  steel.userData.cameraSolid=false;
  steel.castShadow=concrete.castShadow=concrete.receiveShadow=true;
  group.add(concrete,steel,grid);
  return group;
}

// The ticket map stops at the last chair of each section. Connect the banks
// underneath the survey treads, including the walk behind the lower seats.
// The south has a single rake; only the other three sides have a cross-aisle.
function bowlBacking() {
  const vertices:number[]=[];
  type Profile=[number,number][];
  type Station=(depth:number,y:number)=>Point;
  function join(a:Station,b:Station,profile:Profile,other=profile) {
    for(let i=1;i<profile.length;i++){
      const p=a(...profile[i-1]),q=a(...profile[i]),r=b(...other[i]),s=b(...other[i-1]);
      vertices.push(...p,...q,...r,...p,...r,...s);
    }
  }
  const north:Profile=[[60.6,0],[60.6,.85],[73.1,6.15],[77.7,6.15],[77.7,9.45],[93,18.6],[93,0]];
  const northAt=(z:number):Station=>(x,y)=>[x,y,z];
  join(northAt(-29),northAt(28),north);
  for(const side of [-1,1]){
    const offset=side===1?-1.15:0;
    const sideAt=(x:number):Station=>(z,y)=>[x,y,side*(z+offset)];
    const touch:Profile=[[40.45,0],[40.45,.78],[52.25,6.70],[53.9,7.79],[53.9,8.16],[70.1,18.89],[70.1,0]];
    if(side<0){
      // The western media/box seats sit lower than the two outer wings.
      const press:Profile=[...touch.slice(0,3),[55,6.5],[55,7.7],[70.1,17],[70.1,0]];
      join(sideAt(-54.61),sideAt(-32),touch);
      join(sideAt(-32),sideAt(-27),touch,press);
      join(sideAt(-27),sideAt(27),press);
      join(sideAt(27),sideAt(32),press,touch);
      join(sideAt(32),sideAt(54.6),touch);
    }else join(sideAt(-54.61),sideAt(54.6),touch);
    // Project a matching profile around each end of the north horseshoe.
    const pivot=side===1?28:-29;
    const arc=(angle:number):Station=>(r,y)=>[54.6+r*Math.cos(angle),y,pivot+side*r*Math.sin(angle)];
    const profile=(t:number):Profile=>north.map(([x,y],k)=>[
      (x-54.6)*(1-t)+(touch[k][0]+offset-Math.abs(pivot))*t,y+(touch[k][1]-y)*t]);
    for(let k=0;k<16;k++)join(arc(k*turn/16),arc((k+1)*turn/16),profile(k/16),profile((k+1)/16));
  }
  const south:Profile=[[58.87,0],[58.87,.81],[91.5,18.65],[91.5,0]];
  const southAt=(z:number):Station=>(d,y)=>[-d,y,z];
  join(southAt(-30.03),southAt(27),south);
  // Southeast service cut: a recessed return, not a view through to the
  // exterior. Tie the setback to the higher first rows on the map.
  const at=(a:number):Station=>(r,y)=>[-54.6-r*Math.cos(a),y,27+r*Math.sin(a)];
  const se:Profile=[[8.7,0],[8.7,1.55],[38,17.55],[38,0]];
  const end:Profile=[[19.5,0],[19.5,6.6],[41.7,17.85],[41.7,0]];
  join(southAt(27),at(.28),south,se);
  join(at(.28),at(.76),se);
  join(at(.76),at(1.12),se,end);
  join(at(1.12),at(turn),end);
  join(at(turn),at(turn),end,[[12.3,0],[12.3,.78],[41.7,18.15],[41.7,0]]);
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geometry.computeVertexNormals();
  const backing=new T.Mesh(geometry,new T.MeshStandardMaterial({color:0x98958e,side:T.DoubleSide,roughness:1}));
  backing.name='teddy-continuous-bowl';
  backing.receiveShadow=backing.castShadow=true;
  return backing;
}
