import type {SeatStore} from '../../src/geometry/seatplan';

/**
 * Photo-only rake estimate, not a correction to the official plan. The pitch
 * solve puts the lens ~2.2 m behind row 33 and only ~0.55 m above its tread;
 * simply placing the 1.7 m supporters there obscures the field. The surveyed
 * pitch stays fixed. Ease the back of this corner outward and lower its crown;
 * alter the same tread for its chairs, concrete and occupants, never just feet.
 */
export function referenceTreads(store:SeatStore):SeatStore {
  const position=store.position.slice();
  const smooth=(x:number)=>{const t=Math.min(1,Math.max(0,x));return t*t*(3-2*t);};
  for(let i=0;i<store.count;i++){
    const p=i*3, x=position[p],y=position[p+1],z=position[p+2];
    if (x<58) continue;
    const sector=smooth((45-Math.abs(z-27.7))/20)*smooth((x-58)/10);
    const w=sector*Math.pow(Math.max(0,Math.min(1,(y-2)/12.7)),1.45);
    position[p]+=3.8*w;
    position[p+1]-=.43*w+.49*sector*Math.exp(-((y-10.7)**2)/4.3);
    position[p+2]+=.7*w;
  }
  return {...store,position};
}
