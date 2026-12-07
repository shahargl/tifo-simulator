import {Vector3} from 'three';
import type {Supporter} from './identity';

// Half-resolution labels read on the original. (x,y) is the centre of the
// head; width excludes the brim. These are wardrobe/scale cues, not portraits.
export type Mark={x:number;y:number;width:number;kit:string;hair:'short'|'long';hat?:'ink'|'club';summer?:boolean;phone?:'read'|'record'};
const marks:Mark[]=[
  {x:1059,y:375,width:192,kit:'#a32638',hair:'short',hat:'club'},
  {x:552,y:409,width:66,kit:'#a32638',hair:'short',hat:'ink',summer:true},
  {x:771,y:380,width:54,kit:'#ae2739',hair:'short'},
  {x:28,y:329,width:43,kit:'#2a282a',hair:'short',phone:'read'},
  {x:114,y:389,width:38,kit:'#e0dedd',hair:'short'},
  {x:109,y:315,width:31,kit:'#a62435',hair:'short',phone:'record'},
  {x:294,y:426,width:39,kit:'#ac2837',hair:'short'},
  {x:362,y:381,width:28,kit:'#b62939',hair:'short'},
  {x:485,y:386,width:31,kit:'#a72031',hair:'short'},
  {x:686,y:385,width:30,kit:'#a82635',hair:'short'},
  {x:828,y:306,width:20,kit:'#a82035',hair:'short'},
  {x:882,y:279,width:29,kit:'#ece4de',hair:'short'},
  {x:925,y:257,width:26,kit:'#b32235',hair:'short'},
  {x:75,y:369,width:21,kit:'#282528',hair:'long'},
  {x:205,y:337,width:15,kit:'#a72431',hair:'short',summer:true},
  {x:252,y:357,width:15,kit:'#a72431',hair:'short',summer:true},
];
export interface PhotoRays {
  /** Unit world ray through a pixel of the 2048×932 photograph. */
  ray(x:number,y:number):Vector3;
}
type Extra={i:number;dist:number;weight:number;fan:Supporter};
export type PhotoHat={key:string;color:'ink'|'club'};
export type BlockingMark={key:string;mark:Mark};

/**
 * Put the recognisable foreground shapes back in the same part of the frame.
 * The ray pair gives depth from an ordinary adult head width; the head height
 * above the nearest real tread is checked separately. No sprites, billboards,
 * image pixels, or screen-space updates when the viewer moves.
 */
export function blockPhotoFans(all:Extra[],eye:readonly [number,number,number], lens:PhotoRays) {
  const taken=new Set<number>(), hats:PhotoHat[]=[],blocking:BlockingMark[]=[];
  const origin=new Vector3(...eye);
  for (const mark of marks) {
    const ray=lens.ray(mark.x*2,mark.y*2);
    const angle=lens.ray(mark.x*2-mark.width,mark.y*2).angleTo(lens.ray(mark.x*2+mark.width,mark.y*2));
    const expected=origin.clone().addScaledVector(ray,.16/(2*Math.tan(angle/2)));
    let best:Extra|undefined,bestCost=Infinity;
    for (const entry of all) {
      if (taken.has(entry.i)) continue;
      const [x,y,z]=entry.fan.position;
      const cost=Math.hypot(x-expected.x,z-expected.z)+Math.abs(y+1.6-expected.y)*.65;
      if (cost<bestCost) {best=entry;bestCost=cost;}
    }
    if (!best || bestCost>1.8) continue;
    const f=best.fan,[x,floor,z]=f.position;
    const headHeight=Math.min(1.86,Math.max(1.52,expected.y-floor+.10));
    // At very close range an extra 10 cm matters. Feet can shift inside the row;
    // the head may lean farther as long as height and stance remain plausible.
    const drift=new Vector3(expected.x-x,0,expected.z-z).clampLength(0,mark.hat?.46:.28);
    const modules=mark.hair==='long'?[1,3]:[0,2,5];
    f.model=f.model-f.model%6+modules[f.model%modules.length];
    f.position=[x+drift.x,floor,z+drift.z];
    f.height=headHeight;f.shirt=mark.kit;f.shirtPrint=!mark.hat && mark.x===109;
    f.hair=mark.hair==='short'?'#2a211d':'#332820';
    f.wearHat=false; // signature hats are fitted to the head joint after model loading
    if(mark.summer || mark.phone || mark.hat) f.wearScarf=false;
    if(mark.phone) f.restStyle='handsAhead';
    if(mark.x===485) {f.wearScarf=true;f.shirtPrint=true;}
    best.weight*=.15;
    taken.add(best.i);
    blocking.push({key:f.key,mark});
    if (mark.hat) hats.push({key:f.key,color:mark.hat});
  }
  return {hats,blocking};
}
