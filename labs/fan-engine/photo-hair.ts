import * as T from 'three';
import type {Supporter} from './identity';

/**
 * Short, blended cuts visible from behind. Shade the model's own anatomical
 * scalp (ears and jaw stay exposed); don't add another helmet-shaped ellipsoid.
 * The GLBs retain the full scalp under the separate hair/brow primitive.
 */
export function photoHair(group:T.Group,fans:readonly Supporter[]) {
  const owned:T.Material[]=[],v=new T.Vector3();
  for (const f of fans) {
    const model=f.model%6;
    if (![0,2,5].includes(model) || f.model%7===0) continue;
    const body=group.getObjectByName(f.key);
    if (!body) continue;
    let skin:T.Mesh|undefined,hair:T.Mesh|undefined;
    body.traverse(o=>{
      if (o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial) {
        if (o.material.name==='Skin') skin=o;
        if (o.material.name==='Hair') hair=o;
      }
    });
    if (!skin || !hair) continue;
    const pos=skin.geometry.getAttribute('position');
    let top=-Infinity,x=0,z=0,n=0;
    for(let i=0;i<pos.count;i++) top=Math.max(top,pos.getY(i));
    for(let i=0;i<pos.count;i++) {
      v.fromBufferAttribute(pos,i);
      if (v.y>top-.024) {x+=v.x;z+=v.z;n++;}
    }
    const params=new T.Vector3(x/n,top,z/n);
    for (const [part,isHair] of [[skin,false],[hair,true]] as const) {
      const m=(part.material as T.MeshStandardMaterial).clone();
      m.onBeforeCompile=sh=>{
        sh.uniforms.crown={value:params};
        sh.uniforms.pigment={value:new T.Color(f.model%4===0?'#42352d':'#241e1b')};
        sh.uniforms.closeClip={value:f.model%5===0?.73:.97};
        sh.vertexShader='varying vec3 vBind;\n'+sh.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\nvBind=position;');
        sh.fragmentShader=`varying vec3 vBind;uniform vec3 crown,pigment;uniform float closeClip;\n`+
          sh.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
            vec3 q=vBind-crown;
            ${isHair?`
            // Preserve the model's actual brows; the top and nape are replaced.
            if(q.z<.052 || q.y>-.073 || q.y<-.120 || abs(q.x)>.068) discard;
            `:`
            float front=smoothstep(-.065,.070,q.z);
            float base=mix(-.178,-.059,front)+smoothstep(.043,.085,abs(q.x))*.018;
            float h=q.y-base;
            float line=smoothstep(-.0015,.0035,h);
            float stubble=smoothstep(-.006,.052,h)*.79+.16;
            float scale=1250.;vec3 cell=floor(vBind*scale);
            float noise=fract(sin(dot(mod(cell,1000.),vec3(17.39,46.21,73.75)))*15731.74);
            float aa=smoothstep(.22,1.3,length(fwidth(vBind))*scale);
            float strands=mix(noise-.5,0.,aa);
            float alpha=clamp(stubble*line*closeClip+strands*.18*line,0.,.988);
            diffuseColor.rgb=mix(diffuseColor.rgb,pigment*(.90+.35*strands),alpha);
            `}
          `);
      };
      m.customProgramCacheKey=()=>isHair?'match-brows':'match-scalp-fade';
      part.material=m;owned.push(m);
    }
  }
  return ()=>{for(const m of owned)m.dispose();};
}
