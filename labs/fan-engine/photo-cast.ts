import {hash01, type SeatStore} from '../../src/geometry/seatplan';
import {generateSupporter, type Placement, type Supporter} from './identity';
import {blockPhotoFans,type PhotoRays} from './photo-blocking';

type Point = readonly [number,number,number];
const horizontal = (a:Point,b:Point) => Math.hypot(a[0]-b[0],a[2]-b[2]);
const photoReds = ['#b82737','#ba293d','#ad2532','#a21b30','#cb3242','#952135','#a41f28','#c03438'];

/** Reconstruct a supporter *population*, not the identities of photographed people. */
export function photoCast(store:SeatStore, eye:Point, target:Point, seed:number,lens?:PhotoRays) {
  const all:{i:number; dist:number; weight:number; fan:Supporter}[]=[];
  const excluded=new Set<number>();
  const length=horizontal(eye,target);
  const dx=(target[0]-eye[0])/length,dz=(target[2]-eye[2])/length;
  for (let i=0;i<store.count;i++) {
    const p=i*3, f=i*2;
    const x=store.position[p],y=store.position[p+1],z=store.position[p+2];
    if (Math.abs(x-eye[0])>20 || Math.abs(z-eye[2])>20) continue;
    const dist=Math.hypot(x-eye[0],z-eye[2]);
    if (dist>20) continue;
    const key=[store.sections[store.section[i]].name,store.group[i],store.row[i],store.seat[i]].join('/');
    const u=(field:string)=>hash01(`${key}/${field}`,seed);
    const fx=store.facing[f],fz=store.facing[f+1];
    // Break the line of identical shoulders without moving people off their treads.
    const side=(u('shuffle')-.5)*.24, travel=(u('step')-.5)*.17;
    const pos:Point=[x+side*fz+travel*fx,y,z-side*fx+travel*fz];
    const d=horizontal(pos,eye);
    const along=(pos[0]-eye[0])*dx+(pos[2]-eye[2])*dz;
    if (d<.60) {excluded.add(i); continue;}
    if (along < -.4*d) continue;
    const num=parseInt(store.seat[i],10)||0;
    const yaw=(u('angle')-.5)*.67+(u('turn')<.12?(num%2?1:-1)*.52:0);
    const cs=Math.cos(yaw),sn=Math.sin(yaw);
    const place:Placement={key,position:pos,facing:[fx*cs+fz*sn,fz*cs-fx*sn],
      pocket:`${store.section[i]}/${store.group[i]}/${store.row[i]}/${Math.floor(num/2)}`,
      toward:num%2?1:-1};
    const kit=u('photo-kit');
    const shirt=kit<.70?photoReds[Math.floor(u('red')*photoReds.length)]:
      kit<.84?'#29272a':kit<.96?'#e7e2dd':'#55494b';
    const fan=generateSupporter(place,seed,{shirt});
    const styles=[5,2,0,5,4,0,2,5,1,3];
    fan.model=fan.model-fan.model%6+styles[Math.floor(u('crop')*styles.length)];
    all.push({i,dist:d,weight:d*(along<0?2:1),fan});
  }
  const marks=lens?blockPhotoFans(all,eye,lens):{hats:[],blocking:[]};
  all.sort((a,b)=>a.weight-b.weight||a.i-b.i);
  const castKeys=new Set(marks.blocking.map(m=>m.key));
  // The actual photographer has a sightline between clusters, not an
  // additional full grid of standing bodies on top of the staged neighbours.
  const occupied=all.filter(a=>{
    if (!lens || a.dist>=2.55 || castKeys.has(a.fan.key)) return true;
    excluded.add(a.i);return false;
  });
  const count=Math.min(32,occupied.length);
  const near=occupied.slice(0,count);
  const middle=occupied.slice(count).filter(a=>a.dist<=16).slice(0,320);
  near.forEach(a=>excluded.add(a.i)); middle.forEach(a=>excluded.add(a.i));
  return {indices:near.map(a=>a.i),fans:near.map(a=>a.fan),middle,excluded,...marks};
}
