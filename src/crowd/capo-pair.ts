import { Group, Vector3, type PerspectiveCamera } from 'three';
import type { CapoPlatformSpec } from '../spec/types';
import type { Vomitory } from '../geometry/vomitories';
import { capoFrame } from '../geometry/capo-platform';
import { generateSupporter } from '../../labs/fan-engine/identity';
import type { createHeroRow } from '../../labs/fan-engine/hero-row';

/** Match-day roles, not two extra ticketed seats. Only load the nearby pair
 * when this part of the end is actually visible. Models are illustrative. */
export function capoPair(p:CapoPlatformSpec, portals:Vomitory[]) {
  const c=capoFrame(p,portals), group=new Group(), center=new Vector3(...c.front), screen=new Vector3();
  group.name=`${p.id}-leaders`;
  const fans=[-1,1].map((s,i)=>{
    const side=s*p.width*.23, [x,y,z]=c.front;
    const f=generateSupporter({key:`${p.id}:${i}`,pocket:p.id,toward:i===0?1:-1,
      position:[x+c.right[0]*side-c.facing[0]*.35,y,z+c.right[1]*side-c.facing[1]*.35],
      facing:[-c.facing[0],-c.facing[1]]},5,{shirt:i===0?'#ab1725':'#252328',height:i===0?1.79:1.75});
    f.model=i; f.wearHat=false; f.wearScarf=false; f.shirtPrint=false;
    f.gesture=i===0?'both':'clap';return f;
  });
  let row:ReturnType<typeof createHeroRow>|undefined,started=false;
  async function load() {
    try {
      const {loadCharacters,createHeroRow}=await import('../../labs/fan-engine/hero-row');
      const lib=await loadCharacters([new URL('../../labs/fan-engine/assets/supporter.glb',import.meta.url).href,
        new URL('../../labs/fan-engine/assets/supporter-02.glb',import.meta.url).href]);
      row=createHeroRow(lib,fans,2);group.add(row.group);
    } catch(e) {console.warn('Capo figures unavailable:',e);}
  }
  return {group,update(t:number,camera:PerspectiveCamera,occupied:boolean,panorama:boolean) {
    screen.copy(center).project(camera);
    group.visible=occupied && camera.position.distanceToSquared(center)<80**2 &&
      (panorama || (screen.z>=-1 && screen.z<=1 && Math.abs(screen.x)<1.25 && Math.abs(screen.y)<1.4));
    if(!group.visible)return;
    if(!started){started=true;void load();}
    row?.update(t,'chant');
  }};
}
