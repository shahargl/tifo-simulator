import {Vector3} from 'three';
import type {Vec2} from '../spec/types';

/** Find the pitch-facing side of the final shell, including seat-containment
 * adjustments. Return left and right top ties *as seen from the pitch*. */
export function wallTies(crown: readonly Vector3[], {toward:[x,z],belowLip,width}: {
  toward: Vec2; belowLip: number; width: number;
}): [Vector3,Vector3] {
  if (![x,z,width,belowLip].every(Number.isFinite) || !(width>0 && belowLip>0)) throw Error('Invalid wall cloth dimensions');
  for (let i=0;i<crown.length;i++) {
    const a=crown[i], b=crown[(i+1)%crown.length], dx=b.x-a.x, dz=b.z-a.z;
    const det=x*dz-z*dx;
    if (Math.abs(det)<1e-8) continue;
    const t=(a.x*dz-a.z*dx)/det, u=(a.x*z-a.z*x)/det;
    if (t<=0 || u<0 || u>1) continue;
    const length=Math.hypot(dx,dz);
    if (Math.min(u,1-u)*length<width/2) throw Error('Wall cloth crosses a corner');
    const right=new Vector3(dx,0,dz).normalize();
    if (right.z*x-right.x*z<0) right.negate();
    const center=a.clone().lerp(b,u).addScaledVector(new Vector3(-right.z,0,right.x),.065);
    center.y-=belowLip;
    if (center.y<=0) throw Error('Wall ties below ground');
    return [center.clone().addScaledVector(right,-width/2),center.addScaledVector(right,width/2)];
  }
  throw Error('Wall-cloth sightline misses the stadium');
}
