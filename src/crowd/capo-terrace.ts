import {capoFrame} from '../geometry/capo-platform';
import type {Vomitory} from '../geometry/vomitories';
import type {CapoPlatformSpec} from '../spec/types';
import type {CrowdProfile} from './types';

/** Reuse the railing's actual orientation; block numbers and world axes are not a terrace frame. */
export function terraceAnchor(platform:CapoPlatformSpec, portals:Vomitory[]) {
  const {front,right,facing}=capoFrame(platform,portals);
  return {id:platform.id,stand:platform.stand,front,right,facing};
}
export type TerraceAnchor=ReturnType<typeof terraceAnchor>;

function taper(distance:number,[core,end]:readonly [number,number]){
  if(distance<=core)return 1;
  if(distance>=end)return 0;
  const t=(distance-core)/(end-core);
  return 1-t*t*(3-2*t);
}
/** Probability conditional on occupancy, not a reconstruction of a particular ticket holder. */
export function bareTorsoShare(rule:NonNullable<CrowdProfile['bareTorso']>,anchor:TerraceAnchor,x:number,z:number){
  const dx=x-anchor.front[0],dz=z-anchor.front[2];
  const lateral=Math.abs(dx*anchor.right[0]+dz*anchor.right[1]);
  const uphill=-(dx*anchor.facing[0]+dz*anchor.facing[1]);
  return rule.peakShare*taper(lateral,rule.lateral)*taper(Math.abs(uphill),uphill<0?rule.pitchward:rule.uphill);
}
