import type { CapoPlatformSpec, Vec2, Vec3 } from '../spec/types';
import type { Vomitory } from './vomitories';

/** Reuse the same solved anchor for the mesh and the offline cloth obstacle. */
export function capoFrame(p: CapoPlatformSpec, portals: Vomitory[]) {
  const [a,b]=p.between.map(id => portals.find(v=>v.entrance===id && v.stand===p.stand));
  if (!a || !b || a===b) throw Error(`${p.id}: two distinct flanking portals required`);
  const dx=a.facing[0]+b.facing[0], dz=a.facing[1]+b.facing[1], norm=Math.hypot(dx,dz);
  if (!norm || Math.min(p.width,p.depth,p.deckAboveGangway,p.railHeight)<=0) throw Error(`${p.id}: invalid platform`);
  const facing:Vec2=[dx/norm,dz/norm], right:Vec2=[facing[1],-facing[0]];
  const x=(a.mouth[0]+b.mouth[0])/2+facing[0]*p.frontOffset;
  const z=(a.mouth[2]+b.mouth[2])/2+facing[1]*p.frontOffset;
  const floor=(a.floorY+b.floorY)/2, deck=floor+p.deckAboveGangway, top=deck+p.railHeight;
  const front:Vec3=[x,deck,z];
  const footprint:Vec2[]=[[0,-1],[0,1],[p.depth,-1],[p.depth,1]].map(([depth,side])=>
    [x-facing[0]*depth+right[0]*p.width/2*side,z-facing[1]*depth+right[1]*p.width/2*side]);
  return {front,facing,right,floor,deck,top,footprint};
}
