import * as T from 'three';
import type { Supporter } from './identity';

// Use the original albedos (cloth AO, face/lip/ear colour, hair/brow atlas).
// Bind-space metres let a crease stay 12 mm wide as the shirt turns, without
// stretching across arbitrary UV islands or swimming on an animated sleeve.
const fabricGLSL = /* glsl */`
  varying vec3 vCloth;
  uniform vec4 garment; // neck Y, shoulder half-width, variation, kit style
  uniform vec2 labels; // front/back ink choices, independent of body template
  uniform vec3 ink;
  uniform sampler2D lettering;
  float ridge(float distanceM, float widthM) {
    float k = distanceM / widthM;
    return exp(-k*k);
  }
  float folds(vec3 p) {
    float x = p.x, ax = abs(x), down = garment.x - p.y, w = garment.y;
    float seed = garment.z + (p.z < 0.0 ? 1.7 : 0.0);
    float side = smoothstep(.032, w*.85, ax);
    // Two oblique pulls from each axilla, tapering out before the sternum.
    float pull = down + (.54+.13*sin(seed))*ax - .014*sin(19.*x+seed) + .13*p.z;
    float h = side*(.0038*ridge(pull-.245,.013) - .0021*ridge(pull-.269,.014)
                  + .0031*ridge(pull-.304,.021))*exp(-9.*abs(ax-w*.78))
                  *(.68+.29*sin(seed+sign(x)));
    // Long drape folds descend from the ribcage, not a tiled denim noise.
    float fall = smoothstep(.20,.39,down);
    float wander = .016*sin(11.*down+seed) + .045*(down-.40);
    h += fall*(.006*ridge(x-.46*w+wander,.018) - .003*ridge(x-.46*w+wander+.025,.016)
              + .005*ridge(x+.71*w-.017*sin(9.*down+seed),.023));
    // Fabric catches on the waistband: short, offset compression folds.
    float hem = down-.50-.4*ax+.024*sin(17.*x+seed)-.15*p.z;
    h += (.005*ridge(hem,.012) - .0025*ridge(hem-.016,.011) + .003*ridge(hem+.046,.020))
          *(.3+.7*side);
    return h;
  }
  // Surface-gradient bump mapping. Keep both derivatives in metres (do not
  // normalize the pixel footprint, which would make creases camera dependent).
  vec3 foldedNormal(vec3 p, vec3 n, float h, float face) {
    vec3 dx=dFdx(p), dy=dFdy(p);
    vec3 rx=cross(dy,n), ry=cross(n,dx);
    float det=dot(dx,rx)*face;
    return normalize(max(abs(det),1.e-12)*n - sign(det)*(dFdx(h)*rx+dFdy(h)*ry));
  }
`;

const kitInkGLSL = /* glsl */`
  float clothHeight=folds(vCloth);
  // Only the bottoms of compressed creases get contact shade. The ridges
  // themselves remain lit by the scene, including on the shaded pitch side.
  diffuseColor.rgb *= 1.-.085*smoothstep(.0003,.003,-clothHeight);
  float ax = abs(vCloth.x);
  float down = garment.x-vCloth.y;
  float halfW = garment.y;
  float style = garment.w;
  if (style > .5) {
    float raglan = ax - halfW*.46 - .55*max(0.,down);
    if (style < 1.5) {
      // Faded double piping where the sleeve joins the shoulder.
      float tape = ridge(raglan,.0024)+.78*ridge(raglan-.009,.002);
      diffuseColor.rgb = mix(diffuseColor.rgb,ink,min(1.,tape)*.76*(1.-smoothstep(.17,.22,down)));
    } else if (style < 2.5) {
      // Tonal panel down the flank, with a binding a few mm wide.
      float seam=ax-halfW*.75-.046*sin(8.*down);
      diffuseColor.rgb *= 1.-.39*smoothstep(-.003,.003,seam);
      diffuseColor.rgb=mix(diffuseColor.rgb,ink,.68*ridge(seam,.0027));
    } else if (style < 3.5) {
      float stripe=sin((vCloth.x+.018*vCloth.z)*91.);
      diffuseColor.rgb *= .83+.17*smoothstep(-.12,.12,stripe);
    }
    // Small screen print on front, lettering above the existing back
    // number. Clip to the actual cloth, so there is no floating decal/card.
    bool back = vCloth.z < -.012;
    float u = (back ? -vCloth.x : vCloth.x)/(back ? .137 : .186) + .5;
    float v = .5-(down-(back ? .044 : .151))/(back ? .026 : .037);
    if ((back ? labels.y : labels.x) > .5 && (back || vCloth.z>.045)) {
      // Sample with continuous derivatives; fading the margins also prevents
      // mip bleed from the adjacent atlas tile at grazing angles.
      vec2 uv=clamp(vec2(u,v),vec2(.01),vec2(.99));
      float a=texture2D(lettering,vec2(uv.x,(uv.y+(back ? 1. : 0.))*.5)).a;
      vec2 margin=smoothstep(vec2(.01),vec2(.08),min(vec2(u,v),1.-vec2(u,v)));
      a*=margin.x*margin.y;
      diffuseColor.rgb=mix(diffuseColor.rgb,ink,a*.86);
    }
  }
`;

function makeLettering() {
  // Plain geometry/unit tests work in Node without Canvas or a WebGL context.
  if (typeof document === 'undefined') return new T.Texture();
  const c=document.createElement('canvas'); c.width=512; c.height=192;
  const ctx=c.getContext('2d')!;
  ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillStyle='white';
  ctx.font='bold 69px Arial, sans-serif';
  ctx.fillText('תל אביב',256,49,480);
  ctx.font='bold 77px Arial, sans-serif';
  ctx.fillText('HAPOEL',256,147,480);
  const tex=new T.CanvasTexture(c);
  tex.anisotropy=4;
  return tex;
}

/** A loose knit scarf resting on the shoulders, not a tube around the head.
 * The two ends are fitted to the actual shirt's front surface at cast time.
 * Bind it to the upper torso (the player needn't hold/grip anything). */
function drapeScarf(root:T.Object3D, f:Supporter, cloth:T.Material) {
  const chest=root.getObjectByName('Chest'), neck=root.getObjectByName('Neck');
  if (!chest || !neck) return;
  const surfaces:T.Mesh[]=[];
  root.traverse(o=>{
    if (o instanceof T.Mesh && !Array.isArray(o.material) && ['Shirt','Trim'].includes(o.material.name)) {
      // Static bind mesh for fitting. Do not skin every triangle in every ray test.
      const m=new T.Mesh(o.geometry,o.material);
      m.matrixWorld.copy(o.matrixWorld); surfaces.push(m);
    }
  });
  if (!surfaces.length) return;
  const pos:number[]=[], colors:number[]=[], indices:number[]=[];
  const anchor=neck.getWorldPosition(new T.Vector3()), point=new T.Vector3();
  const inv=chest.matrixWorld.clone().invert();
  const ray=new T.Raycaster(); ray.ray.direction.set(0,0,-1);
  const narrow=Math.floor(f.model/53)%2===0;
  const red=new T.Color(narrow?'#932432':'#ac2831'), dark=new T.Color('#662430'), ivory=new T.Color('#d7cabe');
  let rows=0;
  function section(angle:number,drop:number,tail:number) {
    const side=Math.sign(Math.sin(angle)), pull=T.MathUtils.smoothstep(drop,0,.068);
    const tip=tail-drop;
    const stripe=tail>0 && (narrow?(tip>.015 && tip<.042):(tip<.012 || (tip>.035 && tip<.064) || (tip>.087 && tip<.097)));
    for (let j=0;j<=4;j++) {
      const u=j/4, width=.061+.047*u;
      const pleat=.003*Math.sin(u*11+angle+.9*drop);
      point.set(anchor.x+Math.sin(angle)*(width+pleat),
        anchor.y+.012-.039*u*(1-.82*pull)-.010*Math.sin(angle+.5)*pull,
        anchor.z+Math.cos(angle)*(width+.009+pleat));
      if (drop>0) {
        point.x=T.MathUtils.lerp(point.x,anchor.x+side*(.064+.062*u+.021*Math.sin(drop*7+f.phase)),pull);
        point.y-=drop;
        ray.ray.origin.set(point.x,point.y,anchor.z+.35);
        const hit=ray.intersectObjects(surfaces,false)[0];
        point.z=T.MathUtils.lerp(point.z,(hit?.point.z ?? anchor.z+.085)+.007+pleat+
          .007*Math.sin(Math.PI*u),pull);
      }
      point.applyMatrix4(inv).toArray(pos,pos.length);
      const tint=stripe?ivory:j===0||j===4?dark:red;
      colors.push(tint.r,tint.g,tint.b);
      if (rows>0 && j>0) {
        const n=rows*5+j; indices.push(n-6,n-5,n,n-6,n,n-1);
      }
    }
    rows++;
  }
  const a=.74, left=.24+.075*(.5+.5*Math.sin(f.phase)), right=.32-(left-.24)*.67;
  const drops=(length:number)=>Array.from({length:32},(_,i)=>(i+1)*length/32);
  for (const d of drops(left).reverse()) section(a,d,left);
  for (let k=0;k<=24;k++) section(a+(2*Math.PI-2*a)*k/24,0,0);
  for (const d of drops(right)) section(2*Math.PI-a,d,right);
  // The cut ends are small bundles of yarn, not a ruler-straight plastic edge.
  for (const row of [0,rows-1]) for (let j=0;j<12;j++) {
    const segment=Math.floor(j/3), s1=(row*5+segment)*3, s2=s1+3;
    const i=pos.length/3, u=(j%3+.25)/3;
    for (const [t,extra] of [[u,0],[u+.13,0],[u+.20,.016+.004*Math.sin(5*j)]]) {
      pos.push(T.MathUtils.lerp(pos[s1],pos[s2],t),T.MathUtils.lerp(pos[s1+1],pos[s2+1],t)-extra,
        T.MathUtils.lerp(pos[s1+2],pos[s2+2],t)+extra*.12);
      const tint=(j%4===0 || !narrow)?ivory:red;
      colors.push(tint.r,tint.g,tint.b);
    }
    indices.push(i,i+1,i+2);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  g.setIndex(indices); g.computeVertexNormals();
  const mesh=new T.Mesh(g,cloth); mesh.name='Knitted terrace scarf';
  mesh.castShadow=mesh.receiveShadow=true; chest.add(mesh);
  return g;
}

export function makeWardrobe() {
  const materials=new Map<string,T.MeshStandardMaterial>();
  const lettering=makeLettering();
  const chosen=new T.Color(), native=new T.Color();
  const knits:T.BufferGeometry[]=[];
  const knit=new T.MeshStandardMaterial({vertexColors:true,roughness:1,side:T.DoubleSide});
  knit.name='Knit';
  function dress(mat:T.Material, f:Supporter, neckY:number, shoulder:number) {
    if (!(mat instanceof T.MeshStandardMaterial)) return mat;
    const name=mat.name, shirt=chosen.set(f.shirt);
    const pale=shirt.r*.2126+shirt.g*.7152+shirt.b*.0722>.45;
    const ink=pale?'#852b33':'#e0dbcf';
    const kit=f.shirtPrint?1+(Math.floor(f.model/17)%4):0;
    const accent=kit===1?ink:kit===2?(pale?'#b8aea6':'#70252e'):f.shirt;
    const colour=name==='Shirt'?f.shirt:name==='Trim'?accent:name==='Print'?ink:
      name==='Hair'?f.hair:name==='Skin'?f.skin:name==='Pants'?f.pants:null;
    if (!colour) return mat;
    const variation=f.model%7;
    const frontPrint=Number(Math.floor(f.model/101)%3===0), backPrint=Number(Math.floor(f.model/71)%4!==0);
    const natural=name==='Skin'?f.automaticTints?.skin===colour:name==='Hair'&&f.automaticTints?.hair===colour;
    const key=`${mat.uuid}/${colour}/${natural}/${name==='Shirt'?`${ink}/${kit}/${variation}/${frontPrint}/${backPrint}/${neckY}/${shoulder}`:''}`;
    const existing=materials.get(key);
    if (existing) return existing;
    const m=mat.clone();
    m.color.set(colour);
    if (natural) {
      // The atlases retain *differences* from an authored complexion. Tint in
      // perceptual space: an independent light swatch on a dark-normalized
      // face otherwise produces chalk-grey lips, brows and highlights.
      native.copy(mat.color);
      if(name==='Skin') {
        for(const c of ['r','g','b'] as const) m.color[c]=Math.max(.004,m.color[c])**.22*Math.max(.004,native[c])**.78;
      } else {
        m.color.convertLinearToSRGB().lerp(native.convertLinearToSRGB(),.52).convertSRGBToLinear();
      }
      m.roughness=name==='Skin'?.85:.98;
    }
    if (name==='Shirt') {
      m.roughness=.98;
      const params=new T.Vector4(neckY,shoulder,variation*.88,kit);
      m.onBeforeCompile=s=>{
        s.uniforms.garment={value:params};
        s.uniforms.labels={value:new T.Vector2(frontPrint,backPrint)};
        s.uniforms.ink={value:new T.Color(ink)};
        s.uniforms.lettering={value:lettering};
        s.vertexShader='varying vec3 vCloth;\n'+s.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\nvCloth=position;');
        s.fragmentShader=fabricGLSL+s.fragmentShader
          .replace('#include <color_fragment>','#include <color_fragment>\n'+kitInkGLSL)
          .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\nnormal=foldedNormal(-vViewPosition,normal,clothHeight,faceDirection);');
      };
      m.customProgramCacheKey=()=>'terrace-fabric-v1';
    }
    materials.set(key,m);
    return m;
  }
  return {dress, accessories(root:T.Object3D,f:Supporter) {
    if (f.wearScarf) {
      const g=drapeScarf(root,f,knit);
      if (g) knits.push(g);
    }
  }, dispose() {
    for (const m of materials.values()) m.dispose();
    for (const g of knits) g.dispose();
    knits.length=0; knit.dispose(); materials.clear(); lettering.dispose();
  }};
}
