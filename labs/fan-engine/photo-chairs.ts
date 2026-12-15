import * as T from 'three';
import type {SeatStore} from '../../src/geometry/seatplan';
import type {SeatLayer} from '../../src/render/seat-batches';
import {referenceCamera} from './reference-camera';

/** Reuse the host's seat identity/transform but give the first few rows a
 * dished, rounded, tip-up seat. The distant seats retain the cheap box mesh. */
export function mouldedSeats(base:SeatLayer,store:SeatStore) {
  const [ex,,ez]=referenceCamera.position,ids:number[]=[];
  for(let i=0;i<store.count;i++)
    if(Math.hypot(store.position[3*i]-ex,store.position[3*i+2]-ez)<12) ids.push(i);
  const xyz:number[]=[],ix:number[]=[],rgb:number[]=[];
  // horizontal slices: floor height, half-width, depth. Raised side edges
  // wrap forward around the occupant rather than presenting a square slab.
  const dish=(sections:number[][],t:number)=>{
    const n=14,offset=xyz.length/3;
    for(let k=0;k<sections.length;k++) {
      const [y,w,z]=sections[k];
      for(let j=0;j<=n;j++) {
        const x=2*j/n-1,edge=Math.abs(x)**3;
        xyz.push(x*w,y-.009*edge,z+edge*.048);
        const shade=t*(.96-.10*edge);rgb.push(shade,shade,shade);
        if (j&&k) {const a=offset+k*(n+1)+j;ix.push(a-n-2,a-n-1,a-1,a-n-1,a,a-1);}
      }
    }
  };
  dish([[.255,.148,-.138],[.31,.182,-.159],[.42,.199,-.183],[.57,.196,-.209],
    [.652,.184,-.213],[.694,.163,-.212],[.711,.123,-.204],[.715,.057,-.201],
    [.705,.132,-.229],[.662,.185,-.239],[.54,.192,-.239],[.31,.173,-.181],[.255,.148,-.138]],.82);
  dish([[.255,.139,-.086],[.30,.178,-.072],[.425,.19,-.061],[.523,.174,-.077],
    [.557,.134,-.088],[.564,.085,-.094],[.557,.139,-.105],[.50,.171,-.104],[.265,.143,-.111]],.70);
  const geo=new T.BufferGeometry();geo.setIndex(ix);
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));geo.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  geo.computeVertexNormals();
  const mesh=new T.InstancedMesh(geo,new T.MeshStandardMaterial({roughness:.80,side:T.DoubleSide,vertexColors:true}),ids.length);
  const transform=new T.Matrix4(),color=new T.Color(),stone=new T.Color('#93877e');
  ids.forEach((seat,j)=>{
    base.pick.getMatrixAt(seat,transform);base.pick.getColorAt(seat,color);
    mesh.setMatrixAt(j,transform);mesh.setColorAt(j,color.lerp(stone,.37));
  });
  const hidden=new Set(ids);
  base.setHidden(i=>hidden.has(i));
  mesh.name='Photo estimate: curved folding seats';mesh.receiveShadow=true;mesh.userData.seatIds=ids;
  return mesh;
}
