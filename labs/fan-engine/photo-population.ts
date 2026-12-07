import {hash01,type SeatStore} from '../../src/geometry/seatplan';
import type {Fan} from '../../src/crowd/types';
import * as T from 'three';

/** Practical self/stand shade for distant instances that cast no shadow maps.
 * The ordinary A/B viewer leaves the original material response untouched. */
export function crowdDaylight(group:T.Group) {
  const active={value:0},materials=new Set<T.MeshStandardMaterial>();
  group.traverse(o=>{if(o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial) materials.add(o.material);});
  for(const mat of materials) {
    const compile=mat.onBeforeCompile.bind(mat),originalKey=mat.customProgramCacheKey();
    mat.onBeforeCompile=(sh,r)=>{
      compile(sh,r);sh.uniforms.photoAir=active;
      sh.vertexShader='varying vec3 terrace;\n'+sh.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\nterrace=instanceMatrix[3].xyz;');
      sh.fragmentShader='varying vec3 terrace;uniform float photoAir;\n'+
        sh.fragmentShader.replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
          float upperEast=smoothstep(36.,60.,terrace.z)*smoothstep(8.,18.,terrace.y);
          float occlusion=.81+.18*smoothstep(.70,1.56,vRest.y);
          reflectedLight.directDiffuse*=mix(1.,occlusion*(1.-.49*upperEast),photoAir);
          reflectedLight.indirectDiffuse*=mix(1.,.90+.10*occlusion,photoAir);
        `);
    };
    mat.customProgramCacheKey=()=>originalKey+':matchday';mat.needsUpdate=true;
  }
  return (on:boolean)=>{active.value=on?1:0;};
}

/** Match-day estimate: open areas in the shaded main stand and densely packed
 * red home sections are visible in the photograph. Nothing is written to the
 * club's persistent seating chart or original crowd profile. */
export function referencePopulation(roster:readonly Fan[],store:SeatStore):Fan[] {
  return roster.map(f=>{
    const i=f.seat, side=store.stand[i],x=store.position[i*3], row=store.row[i];
    const band=Math.floor((Number.parseInt(row,10)||0)/3);
    const pocket=hash01(`${store.section[i]}/${band}/${Math.floor((Number(store.seat[i])||0)/6)}`,17);
    const r=hash01(`${i}`,91), k=hash01(`${i}`,701);
    const vip=side==='west' && Math.abs(x)<40, west=side==='west';
    const occupancy=vip?.42+.28*pocket:west?.69+.20*pocket:.93+.065*pocket;
    const red=vip?.22:west?.55:.73;
    const outfit=r<red?(k<.42?'red-tee':'hapoel-home'):
      r<red+(vip?.44:.12)?'white-tee':k<.4?'casual-jacket':'black-tee';
    return {...f,present:hash01(`${i}`,5)<occupancy,outfit,
      pose:k<.91?'rest':f.pose,motion:k<.84?'sway':f.motion};
  });
}
