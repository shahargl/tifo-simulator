import {Vector3} from 'three';
import type {Vec3} from '../spec/types';

/** Chainage measured in plan, not along the image or projected onto the goal line. */
export function fenceRun(top: Vec3[]) {
  const pts=top.map(p=>new Vector3(...p)), dist=[0];
  if(pts.length<2) throw Error('A supporter fence needs at least two posts');
  for(let i=0;i<pts.length;i++) {
    const p=pts[i];
    if(!top[i].every(Number.isFinite) || !(p.y>0)) throw Error('Invalid fence post');
    if(!i) continue;
    const prev=pts[i-1], length=Math.hypot(p.x-prev.x,p.z-prev.z);
    if(length<.01) throw Error('Coincident fence posts');
    dist.push(dist[i-1]+length);
  }
  const length=dist[dist.length-1];
  function at(m:number) {
    if(!Number.isFinite(m)||m<0||m>length) throw Error(`Tie at ${m} outside ${length} m fence`);
    const i=Math.max(1,dist.findIndex(d=>d>=m));
    return pts[i-1].clone().lerp(pts[i],(m-dist[i-1])/(dist[i]-dist[i-1]));
  }
  return {length, at, pts};
}
export type FenceRun=ReturnType<typeof fenceRun>;
