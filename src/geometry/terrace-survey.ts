import type { SeatStore } from './seatplan';

type Point = [number, number];
export interface TreadRun { a: Point; b: Point; frontA: Point; frontB: Point; y: number }

/** Seat facing is the spectator's sightline, not the normal of a concrete step.
 * The two differ by 27 degrees in block 215. Fit the actual row of seat centres. */
/** `reach`, if given, says how far past an end seat (along `out`) the tread continues: half way
 * across an aisle to the next block, say. Default .32 m, the end seat's own half width plus a lip. */
export function surveyedTreads(store: SeatStore, indices: number[],
  reach: (seat: Point, out: Point, y: number) => number = () => .32): TreadRun[] {
  const rows = new Map<string, number[]>(), runs: TreadRun[] = [];
  for (const i of indices) {
    // Some official group/row labels contain a small perpendicular bank of seats too.
    const key = `${store.group[i]}|${store.row[i]}|${store.facing[2*i]},${store.facing[2*i+1]}`;
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key)!.push(i);
  }
  for (const ids of rows.values()) {
    const first = ids[0], fx=store.facing[2*first], fz=store.facing[2*first+1];
    const pos = (i: number): Point => [store.position[i*3],store.position[i*3+2]];
    const along = ([x,z]:Point) => -fz*x+fx*z;
    const points = ids.map(pos).sort((a,b)=>along(a)-along(b));
    const add = (lo:number, hi:number, endA:boolean, endB:boolean) => {
      const a=points[lo], b=points[hi];
      let dx=b[0]-a[0], dz=b[1]-a[1];
      const len=Math.hypot(dx,dz);
      if (len>.001) { dx/=len; dz/=len; } else { dx=-fz; dz=fx; }
      // Rounded source ticket coordinates need not generate a quad per seat.
      // Keep genuine bends but simplify sub-centimetre survey noise.
      let split=-1, deviation=.035;
      for (let k=lo+1;k<hi;k++) {
        const d=Math.abs((points[k][0]-a[0])*dz-(points[k][1]-a[1])*dx);
        if (d>deviation) { deviation=d; split=k; }
      }
      if (split!==-1) { add(lo,split,endA,false); add(split,hi,false,endB); return; }
      const front: Point = [dz,-dx];
      let frontA = front;
      if (!endA) {
        // Join both tread edges at a bend; separate normals would leave a
        // triangular hole in the outside corner of the floor.
        const prev=runs[runs.length-1], [px,pz]=prev.frontB;
        const d=Math.max(.5,1+px*dz-pz*dx);
        prev.frontB=frontA=[(px+dz)/d,(pz-dx)/d];
      }
      const y=store.position[3*first+1];
      const left = endA ? reach(a,[-dx,-dz],y) : 0, right = endB ? reach(b,[dx,dz],y) : 0;
      runs.push({a:[a[0]-left*dx,a[1]-left*dz], b:[b[0]+right*dx,b[1]+right*dz],
        frontA,frontB:front,y});
    };
    let start=0;
    for (let k=1;k<=points.length;k++) {
      if(k<points.length && Math.hypot(points[k][0]-points[k-1][0],points[k][1]-points[k-1][1])<=2.6) continue;
      add(start,k-1,true,true); start=k;
    }
  }
  return runs;
}

/** Surveyed plane underneath the steps. A regression along 'facing' alone
 * invents up to a metre of crossfall on a single level row in the home end. */
export function surveyedRake(store: SeatStore, ids: number[]) {
  let x=0,y=0,z=0;
  for(const i of ids){x+=store.position[i*3];y+=store.position[i*3+1];z+=store.position[i*3+2];}
  x/=ids.length;y/=ids.length;z/=ids.length;
  let xx=0,xz=0,zz=0,xy=0,zy=0,min=Infinity,max=-Infinity;
  for(const i of ids) {
    const dx=store.position[i*3]-x, h=store.position[i*3+1], dz=store.position[i*3+2]-z;
    xx+=dx*dx; xz+=dx*dz; zz+=dz*dz; xy+=dx*(h-y);zy+=dz*(h-y);
    min=Math.min(min,h);max=Math.max(max,h);
  }
  const det=xx*zz-xz*xz;
  const gx=det>1e-6?(xy*zz-zy*xz)/det:0, gz=det>1e-6?(zy*xx-xy*xz)/det:0;
  return (px:number,pz:number)=>Math.min(max+.15,Math.max(min-.60,y+gx*(px-x)+gz*(pz-z)))-.16;
}
