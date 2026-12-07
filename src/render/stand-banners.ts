import * as T from 'three';
import {loadClothPrint} from '../asset-library/cloth-print';
import type { StandBannerSpec, StructuresSpec } from '../spec/types';
import { fenceRun, type FenceRun } from '../geometry/supporter-fence';
import {wallTies} from '../geometry/wall-ties';

type Ends = [T.Vector3, T.Vector3];
export interface StageRail { center: T.Vector3; right: T.Vector3; width: number }

function bannerTies(mount: Exclude<StandBannerSpec['mount'],{fence:string}>, stages: Map<string, StageRail>, crown: readonly T.Vector3[]): Ends {
  if ('wall' in mount) return wallTies(crown,mount.wall);
  if ('rail' in mount) return mount.rail.map(p => new T.Vector3(...p)) as Ends;
  const key='entrance' in mount ? `portal:${mount.entrance}` : mount.stage;
  const rail = stages.get(key);
  const offset=mount.offset??0;
  if (!rail || !(mount.width > 0 && Math.abs(offset)+mount.width/2 <= rail.width/2)) throw Error(`Invalid banner mount on ${key}`);
  return [-1,1].map(s => rail.center.clone().addScaledVector(rail.right, offset+s * mount.width / 2)) as Ends;
}

/** Vertical drape with fixed ties and small folds; no per-frame animation. UV
 * (0,1) is the pitch-viewer's top left. The back is unprinted. */
export function hungCloth([left, right]: Ends, aspect: number, mount?:{drop:number; at:(u:number)=>T.Vector3}, hemOutset=0) {
  const span = right.clone().sub(left);
  const width = Math.hypot(span.x, span.z);
  if (!(width > 0 && aspect > 0 && Number.isFinite(aspect))) throw Error('Invalid rail span or artwork dimensions');
  const normal = new T.Vector3(-span.z, 0, span.x).normalize(); // right × up
  const drop = mount?.drop ?? width / aspect;
  if(!(drop>0 && Number.isFinite(drop))) throw Error('Invalid cloth drop');
  const cols = Math.max(12, Math.ceil(width * 3)), rows = 5;
  const geometry = new T.PlaneGeometry(1,1,cols,rows);
  const pos = geometry.attributes.position;
  for (let j=0; j<=rows; j++) for (let i=0; i<=cols; i++) {
    const u=i/cols, v=j/rows, envelope=Math.sin(Math.PI*u);
    const p=mount ? mount.at(u).addScaledVector(normal,.055) : left.clone().lerp(right,u);
    p.y -= drop*v + Math.min(.09,.03*width)*envelope;
    p.addScaledVector(normal, hemOutset*v + .035 * v * envelope * (1 + Math.cos(5*Math.PI*u+.8*v)));
    pos.setXYZ(j*(cols+1)+i,p.x,p.y,p.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Same printed face and unprinted reverse for a match fixture and the library.
 * The caller owns the texture (several fixtures may share one). */
export function printedCloth(geometry:T.BufferGeometry, texture:T.Texture) {
  const face=new T.Mesh(geometry,new T.MeshStandardMaterial({map:texture,roughness:.98}));
  face.castShadow=face.receiveShadow=true;
  const back=new T.Mesh(geometry,new T.MeshStandardMaterial({color:'#3e3537',roughness:1,side:T.BackSide}));
  back.userData.cameraSolid=false;face.add(back);
  return face;
}

/** Steel continues through the gap between the red and black panels. One draw
 * for the whole run, not a row of freestanding billboard frames per texture. */
function fenceMesh(run:FenceRun) {
  const matrices:T.Matrix4[]=[], up=new T.Vector3(0,1,0);
  const tube=(a:T.Vector3,b:T.Vector3,r:number)=>{
    const dir=b.clone().sub(a), h=dir.length();
    matrices.push(new T.Matrix4().compose(a.clone().lerp(b,.5),
      new T.Quaternion().setFromUnitVectors(up,dir.normalize()),new T.Vector3(r,h,r)));
  };
  const low=(p:T.Vector3,y:number)=>new T.Vector3(p.x,y,p.z);
  for(let i=1;i<run.pts.length;i++){
    const a=run.pts[i-1], b=run.pts[i], bays=Math.max(1,Math.round(a.distanceTo(b)/1.6));
    tube(a,b,.031);
    tube(low(a,.28),low(b,.28),.018);
    for(let k=0;k<bays*8;k++){
      const p=a.clone().lerp(b,k/(bays*8)), post=k%8===0;
      tube(low(p,post ? 0 : .28),p,post ? .024 : .012);
    }
  }
  const end=run.pts[run.pts.length-1];tube(low(end,0),end,.024);
  const mesh=new T.InstancedMesh(new T.CylinderGeometry(1,1,1,6),
    new T.MeshStandardMaterial({color:'#919996',roughness:.72,metalness:.4}),matrices.length);
  matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));
  mesh.userData.cameraSolid=false;
  return mesh;
}

export function buildStandBanners(fixtures: StandBannerSpec[], stages: Map<string, StageRail>, fences:StructuresSpec['supporterFences']=[], crown: readonly T.Vector3[]=[]) {
  const group = new T.Group(); group.name='fixed-stand-banners';
  const study = new T.Group(); study.name='unverified-rail-positions'; study.visible=false;
  group.add(study);
  const runs=new Map<string,FenceRun>();
  for(const fence of fences) {
    const run=fenceRun(fence.top), mesh=fenceMesh(run);
    mesh.name=fence.id;group.add(mesh);runs.set(fence.id,run);
  }
  const prints = new Map<string, ReturnType<typeof loadClothPrint>>();
  const faces=new Map<string,T.Mesh>();
  let absent=new Set<string>();
  const ready = Promise.all(fixtures.map(async f => {
    try {
      let ties:Ends, cloth:Parameters<typeof hungCloth>[2];
      if('fence' in f.mount) {
        const {fence,span:[a,b],drop}=f.mount, run=runs.get(fence);
        if(!run || !(b>a)) throw Error(`Invalid banner bay on ${fence}`);
        ties=[run.at(a),run.at(b)];
        cloth={drop,at:u=>run.at(a+(b-a)*u)};
      } else ties=bannerTies(f.mount,stages,crown);
      if (!prints.has(f.asset)) prints.set(f.asset,loadClothPrint(f.asset));
      const {texture,aspect} = await prints.get(f.asset)!;
      // The portal's concrete coping projects beyond its top tube. Draping
      // the hem over that ledge keeps the bottom stripe outside the concrete.
      const geometry = hungCloth(ties,aspect,cloth,'entrance' in f.mount ? .14 : 0);
      // The reverse of a wall cloth can never be seen.
      const face='wall' in f.mount ? new T.Mesh(geometry,new T.MeshStandardMaterial({map:texture,roughness:.98})) : printedCloth(geometry,texture);
      face.receiveShadow=true;
      face.name=f.id; face.userData={asset:f.asset,placement:f.placement,cameraSolid:false};
      if ('rail' in f.mount) {
        // A pitch-side segment with a top tube and uprights behind the ties.
        const [l,r]=ties, along=r.clone().sub(l), n=new T.Vector3(-along.z,0,along.x).normalize();
        const steel=new T.MeshStandardMaterial({color:'#adb3b5',roughness:.65,metalness:.45});
        function tube(a:T.Vector3,b:T.Vector3) {
          const dir=b.clone().sub(a);
          const tube=new T.Mesh(new T.CylinderGeometry(.025,.025,dir.length(),8),steel);
          tube.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize());
          tube.position.copy(a).lerp(b,.5).addScaledVector(n,-.045);
          tube.userData.cameraSolid=false;face.add(tube);
        }
        tube(l,r);
        const count=Math.ceil(along.length()/1.6);
        for(let i=0;i<=count;i++) {
          const at=l.clone().lerp(r,i/count);
          tube(at,new T.Vector3(at.x,0,at.z));
        }
      }
      (f.placement==='estimated'?study:group).add(face);
      faces.set(f.id,face);
      face.visible=!absent.has(f.id);
    } catch (e) { console.warn(`Stand banner ${f.id} omitted:`,e); }
  }));
  function setAbsent(ids:readonly string[]=[]){
    absent=new Set(ids);
    for(const [id,face] of faces)face.visible=!absent.has(id);
  }
  return {group,study,ready,setAbsent};
}
