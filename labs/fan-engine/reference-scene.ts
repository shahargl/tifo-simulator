/**
 * A 3D interpretation of Foot_32_2324.jpg, NOT a measured tifo,
 * solar survey, or historical seat assignment. No part of the photograph is
 * used as a texture. Distances are metres in the stadium frame (+X north,
 * +Z east). All stand cloth is located from the actual seat-store treads.
 */
import * as T from 'three';
import type { SeatStore } from '../../src/geometry/seatplan';

const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const tau = 2 * Math.PI;
const clamp = (x: number) => T.MathUtils.clamp(x, 0, 1);
// The roof's ~38 m depth accounts for a broad shaded belt east of the centre
// spot. At this estimated altitude (~20°) its front edge projects across
// almost the whole field; the near and far ends are still in direct sun.
const sunDirection = v(-0.15, 0.34, -0.93).normalize();
const noise = (i: number) => {
  let h = Math.imul(i ^ 0x7f4a7c15, 0x45d9f3b);
  h = Math.imul(h ^ h >>> 16, 0x45d9f3b);
  return ((h ^ h >>> 16) >>> 0) / 4294967296;
};

function makeSky() {
  const m = new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, toneMapped: false,
    uniforms: { sun: { value: sunDirection } },
    vertexShader: `
      varying vec3 ray;
      void main() {
        ray = position;
        // Rotation, no translation: the atmosphere stays at infinity on orbit.
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      uniform vec3 sun;
      varying vec3 ray;
      float hash(vec2 p) {
        vec3 a = fract(vec3(p.xyx) * .1031);
        a += dot(a, a.yzx + 33.33);
        return fract((a.x + a.y) * a.z);
      }
      float valueNoise(vec2 p) {
        vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      float clouds(vec2 p) {
        mat2 r=mat2(.8,.6,-.6,.8);
        float s=0.;
        for(int i=0;i<5;i++) {
          s += valueNoise(p) * exp2(-float(i+1));
          p = r*p*2.04+19.3;
        }
        return s;
      }
      void main() {
        vec3 d=normalize(ray);
        float alt=max(d.y,0.);
        float mu=max(0.,dot(d,sun));
        vec3 c=mix(vec3(.842,.856,.860),vec3(.36,.447,.612),
                   pow(smoothstep(0.,.84,alt),.64));
        // Thin high cumulus on a horizontal layer; contrast dies in haze.
        vec2 p=d.xz/(alt+.22)*3.2;
        float n=clouds(p+vec2(6.7,14.2));
        float body=smoothstep(.54,.71,n)*smoothstep(.035,.23,alt);
        vec3 cloud=mix(vec3(.745,.760,.77),vec3(.948,.95,.94),
                       smoothstep(.5,.71,n));
        c=mix(c,cloud,body*.61);
        c=mix(c, vec3(1.,.998,.986), clamp(pow(mu,3.)*.59 + pow(mu,13.)*.76,0.,1.));
        c=mix(c,vec3(1.),smoothstep(.99965,.99988,mu));
        // Keep real radiance above display white: the panorama is captured
        // in a float target and only tone-mapped when it is projected.
        vec3 glare=vec3(1.,.992,.98)*(2.8*pow(mu,10.)+4.*pow(mu,34.));
        gl_FragColor=vec4(sRGBTransferEOTF(vec4(c,1.)).rgb+glare,1.);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new T.Mesh(new T.SphereGeometry(1, 40, 20), m);
  mesh.name = 'reference: sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = 20; // opaque depth rejects the bowl before expensive sky pixels
  mesh.raycast = () => {};
  return mesh;
}

/** Backlit atmosphere gathers along the west touchline in the original. These
 * sparse, depth-tested layers only scatter behind geometry, not across the
 * whole screen; close supporters and the shaded side retain local contrast. */
function makeWestHaze() {
  const pos:number[]=[];
  for(let z=-85;z<=-8;z+=7) {
    pos.push(-130,-1,z,130,-1,z,130,60,z,-130,-1,z,130,60,z,-130,60,z);
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  const m=new T.ShaderMaterial({
    side:T.DoubleSide,transparent:true,depthWrite:false,toneMapped:false,forceSinglePass:true,
    uniforms:{sun:{value:sunDirection}},
    vertexShader:`varying vec3 air;
      void main() {air=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(air,1.);}`,
    fragmentShader:`varying vec3 air;uniform vec3 sun;
      void main() {
        vec3 ray=air-cameraPosition;
        float scatter=.0018+.014*pow(max(0.,dot(normalize(ray),sun)),2.);
        float height=smoothstep(0.,6.,air.y)*(1.-smoothstep(32.,60.,air.y));
        scatter*=height*(1.-smoothstep(90.,130.,abs(air.x)))*smoothstep(3.,35.,length(ray));
        gl_FragColor=vec4(.84,.855,.86,scatter);
        #include <colorspace_fragment>
      }`,
  });
  const mesh=new T.Mesh(g,m);mesh.name='reference: west stand air';mesh.renderOrder=10;return mesh;
}

/** Reuse the production grass geometry, UVs and line painting. Extract chalk
 * from its existing map instead of putting a second pitch on top of it. */
function daylightGrass(source: T.MeshStandardMaterial) {
  const m = source.clone();
  m.name = 'reference: mown grass';
  m.roughness = 1;
  m.onBeforeCompile = sh => {
    sh.uniforms.refSun = { value: sunDirection };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 lawn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nlawn = vec2(position.x,-position.y);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 lawn;
      uniform vec3 refSun;
      float interval(float x,float a,float b,float blur) {
        return smoothstep(a-blur,a+blur,x)*(1.-smoothstep(b-blur,b+blur,x));
      }`).replace('#include <map_fragment>', `
        float chalk=0.;
        float grain=1.;
        #ifdef USE_MAP
          vec3 original=texture2D(map,vMapUv).rgb;
          chalk=clamp((original.r-.071)/.82,0.,1.);
          grain=1.+.22*(original.g-.158);
        #endif
        // In the photo the principal cuts recede toward the SOUTH goal, not
        // across the touchlines. A little worn cross-grain remains visible.
        float band=cos((lawn.y+34.)*.462);
        float w=clamp(fwidth(band)*.8,.009,.35);
        float nap=smoothstep(-w,w,band);
        float mottling=.984+.018*sin(lawn.y*.91+sin(lawn.x*.63))+.011*cos(lawn.x*.77);
        vec3 turf=mix(vec3(.118,.151,.062), vec3(.163,.205,.085),nap);
        turf *= mix(1.035,.70,smoothstep(18.,34.,lawn.y));
        diffuseColor.rgb=mix(turf*grain*mottling,vec3(.59,.60,.515),chalk);
      `).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // Back-project the turf to the ~29.5 m west canopy and the lower
        // west stand. Two penumbras reproduce the broad shade at midfield
        // and leave a sunlit wedge in the near penalty area. No shadow map.
        vec2 roof=lawn + refSun.xz/refSun.y*29.5;
        float cover=interval(roof.x,-32.,27.,1.8)*interval(roof.y,-88.,-45.,2.);
        vec2 stand=lawn + refSun.xz/refSun.y*21.;
        float endWing=interval(stand.x,-66.,61.,4.)*(1.-smoothstep(-52.,-48.,stand.y));
        float shade=max(cover,endWing*.92);
        reflectedLight.directDiffuse *= 1.-.79*shade;
        // Blue skylight remains in the shade even when the beam is gone.
        reflectedLight.indirectDiffuse += shade*vec3(.003,.004,.0035)*(1.-chalk*.6);
        reflectedLight.directSpecular *= 1.-shade;
      `);
  };
  m.customProgramCacheKey = () => 'reference-grass-1';
  return m;
}

/** Collect connected grids into one indexed draw per category, not one per strip. */
class Surface {
  private xyz: number[] = [];
  private rgb: number[] = [];
  private uv: number[] = [];
  private indices: number[] = [];
  grid(nx: number, ny: number, point: (u: number, t: number) => T.Vector3,
       tint: (u: number, t: number) => T.Color, tex = (u: number, t: number) => [u, t]) {
    const start = this.xyz.length / 3;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const u = i / nx, t = j / ny;
      const p = point(u, t), c = tint(u, t);
      this.xyz.push(p.x, p.y, p.z); this.rgb.push(c.r, c.g, c.b); this.uv.push(...tex(u, t));
      if (i < nx && j < ny) {
        const a = start + j * (nx + 1) + i, b = a + nx + 1;
        this.indices.push(a, a+1, b, b, a+1, b+1);
      }
    }
  }
  build(name: string, m: T.Material) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.xyz, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(this.rgb, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.indices); g.computeVertexNormals();
    const mesh = new T.Mesh(g, m); mesh.name = `reference: ${name}`; return mesh;
  }
}

type Seats = Map<number, Map<number, number[]>>;
function indexRows(store: SeatStore): Seats {
  const groups: Seats = new Map();
  for (let i=0; i<store.count; i++) {
    const block=Number(store.sections[store.section[i]].name), row=Number(store.row[i]);
    if (!block || !Number.isInteger(row)) continue;
    const rows = groups.get(block) ?? new Map<number, number[]>();
    if (!groups.has(block)) groups.set(block, rows);
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row)!.push(i);
  }
  // Use world order along the row, not vendor seat-number order: an entrance
  // can restart the numbering in the middle of a continuous bank of treads.
  for (const rows of groups.values()) for (const indices of rows.values()) {
    const axis = ['east','west'].includes(store.stand[indices[0]]) ? 0 : 2;
    indices.sort((a,b) => store.position[3*a+axis] - store.position[3*b+axis]);
  }
  return groups;
}
function anchor(store: SeatStore, row: number[], f: number) {
  const n = clamp(f)*(row.length-1), i = row[Math.floor(n)], j = row[Math.ceil(n)];
  const a=v().fromArray(store.position,3*i), b=v().fromArray(store.position,3*j);
  const face = v(store.facing[2*i],0,store.facing[2*i+1]).normalize();
  return { p: a.lerp(b, n%1), face, across: v(-face.z,0,face.x) };
}
type Tube = [T.Vector3, T.Vector3, number];
function tubes(parts: Tube[]) {
  const mesh = new T.InstancedMesh(new T.CylinderGeometry(1,1,1,6),
    new T.MeshStandardMaterial({ color: '#b3aaa2', roughness: .7, metalness: .22 }), parts.length);
  const obj = new T.Object3D(), up = v(0,1,0);
  parts.forEach(([a,b,r],i) => {
    const d=b.clone().sub(a);
    obj.position.copy(a).lerp(b,.5); obj.scale.set(r,d.length(),r);
    obj.quaternion.setFromUnitVectors(up,d.normalize());
    obj.updateMatrix(); mesh.setMatrixAt(i,obj.matrix);
  });
  mesh.name='reference: terrace rails and flagpoles';
  return mesh;
}

const reds = ['#b8111f','#c71321','#ac0a19','#d11e2a','#bc091b'];
const whites = ['#ece8de','#e4dfd6','#f3eee1','#dedbd7'];
function addStreamers(group: T.Group, store: SeatStore, rows: Seats, rail?: Tube[]) {
  const cloth = new T.MeshStandardMaterial({ vertexColors:true, roughness:1, side:T.DoubleSide });
  for (const [side, first, last, topRow] of [
    ['east',318,330,25], ['south',332,338,33], ['west',307,309,47],
  ] as const) {
    const sheet=new Surface();
    for (let block=first; block<=last; block++) {
      const bank=rows.get(block); if (!bank) continue;
      // The visible cascade starts on the NE elbow, just before the two-tier stand.
      const top=block===318?28:topRow;
      const upper=bank.get(top), mid=bank.get(Math.round((top+7)/2)), low=bank.get(7)??bank.get(13);
      if (!upper || !mid || !low) continue;
      const front=rows.get(block-100)?.get(2) ?? low;
      const eastBalcony=side==='east'?rows.get(block+100)?.get(27):undefined;
      const a=anchor(store,upper,0), b=anchor(store,upper,1);
      const span=a.p.distanceTo(b.p), count=Math.max(2,Math.round((span+.4)/.55));
      const frontRail=(f:number)=>{
        const q=anchor(store,front,f);
        return q.p.addScaledVector(q.face,.74).add(v(0,1.42,0));
      };
      const topRail=(f: number)=>{
        if(eastBalcony) {
          // Tie-off just below the upper tier's front rail: the 3–4 m concrete
          // face between rows 25 and 27 should not remain a bare stripe.
          const q=anchor(store,eastBalcony,f);
          // In plan, the modeled concrete fascia projects ~1 m beyond the
          // first seat centre; keep the fabric outside it, not buried in it.
          return q.p.addScaledVector(q.face,1.52).add(v(0,-.18,0));
        }
        const q=anchor(store,upper,f);
        return q.p.addScaledVector(q.face,-.35).add(v(0,1.56,0));
      };
      if (rail) { // the lab stages terrace railings; the native display doesn't
        const fa=frontRail(0), fb=frontRail(1);
        rail.push([fa,fb,.045],[fa.clone().add(v(0,-.55,0)),fb.clone().add(v(0,-.55,0)),.033]);
        const posts=Math.ceil(fa.distanceTo(fb)/2.2);
        for(let j=0;j<=posts;j++) {
          const p=frontRail(j/Math.max(1,posts));rail.push([p,p.clone().add(v(0,-1.45,0)),.032]);
        }
        rail.push([topRail(0),topRail(1),.048]);
        for (let j=0;j<=Math.ceil(span/2.5);j++) {
          const top=topRail(j/Math.max(1,Math.ceil(span/2.5)));
          rail.push([top,top.clone().add(v(0,-1.55,0)),.033]);
        }
      }
      for (let k=0;k<count;k++) {
        const id=block*200+k*7, r=(j:number)=>noise(id+j);
        if (r(1)<(side==='east'?.075:.16)) continue;
        const f=(k+.5+(r(2)-.5)*.49)/count, drift=(r(3)-.47)*.10;
        const upperAnchor=topRail(f), middle=anchor(store,mid,f+drift), lower=anchor(store,low,f+drift*.7);
        const foot=anchor(store,front,f+drift*1.3);
        const sideShift=(r(4)-.5)*1.12;
        middle.p.addScaledVector(middle.across,sideShift).y+=1.92+r(8)*.16;
        lower.p.y+=1.90;
        foot.p.y+=1.68+r(5)*.35;
        // Most cloth clears the standing crowd and is passed over heads.
        // The odd strip stops before the gangway or lands in the row behind.
        const points=[upperAnchor];
        if(eastBalcony)points.push(anchor(store,upper,f+.25*drift).p.add(v(0,1.9,0)));
        points.push(middle.p,lower.p);
        if (front!==low && r(9)>.08) points.push(foot.p);
        else points[points.length-1]=lower.p.clone().lerp(middle.p,r(6)*.14);
        const path=new T.CatmullRomCurve3(points);
        const axis=side==='south'?upperAnchor.z:block===318?70+(upperAnchor.z-36):upperAnchor.x;
        const isWhite=Math.sin(axis*(side==='east'?.285:.23)+.54*Math.sin(axis*.21)+
          (side==='west'?1.3:.3)) > (side==='east'?.28:.34);
        const palette=(r(11)<.035?!isWhite:isWhite)?whites:reds;
        const color=new T.Color(palette[Math.floor(r(12)*palette.length)]);
        const width=.34+.47*r(7), phi=r(10)*tau;
        const across=a.across, tint=color.clone();
        sheet.grid(4,30,(u,t)=>{
          const p=path.getPoint(t), loose=Math.sin(t*Math.PI);
          const wave=Math.sin(t*13.8+phi)+.38*Math.sin(t*21.7-phi);
          const wrink=Math.sin(u*5.6+t*13.2+phi);
          p.addScaledVector(across,(u-.5)*width*(.87+.12*Math.cos(t*9+phi)) + loose*wave*.24);
          p.y+=loose*(.105*wave+.105*wrink)+.045*Math.sin(t*42+phi+u);
          return p;
        },(u,t)=>tint.copy(color).multiplyScalar(.90+.10*Math.sin(u*5.6+t*13.2+phi)));
      }
    }
    group.add(sheet.build(`${side} streamers`,cloth));
  }
  return cloth;
}

// Six invented two-colour terrace flag motifs, not asserted to be actual crests.
function makeFlagAtlas() {
  const n=96, count=6, data=new Uint8Array(n*n*count*4);
  const red=[180,16,30], white=[234,228,215], ink=[47,37,43];
  for (let j=0;j<n;j++) for(let i=0;i<n*count;i++) {
    const tile=Math.floor(i/n), x=(i%n+.5)/n, y=(j+.5)/n, dx=x-.5, dy=y-.51;
    const r=Math.hypot(dx,dy), a=Math.atan2(dx,dy);
    let c=red;
    if (tile===0 || tile===4) {
      const shield=Math.abs(dx)<(.30-.68*Math.max(0,.52-y)) && y<.83 && y>.12;
      c=shield?white:red;
      if(shield && (Math.abs(dx)<.034 || (r<.18 && r>.14) || (y>.67 && y<.71))) c=ink;
      if(tile===4 && !shield && (x+y)% .29<.095) c=white;
    } else if (tile===1) c=Math.floor((x+y*.52)*6)%2?white:red;
    else if (tile===2) c=(Math.floor(x*6)+Math.floor(y*4))%2?white:red;
    else if (tile===3) c=r<.17+.065*Math.cos(a*5)||Math.abs(r-.29)<.019?red:white;
    else c=Math.abs(dy+.075*Math.sin(x*5))<.12?white:Math.abs(dy)<.28?ink:red;
    if (Math.min(x,1-x,y,1-y)<.018) c=tile%2?red:ink;
    data.set([...c,255],(j*n*count+i)*4);
  }
  const tex=new T.DataTexture(data,n*count,n,T.RGBAFormat);
  tex.colorSpace=T.SRGBColorSpace; tex.generateMipmaps=true;
  tex.magFilter=T.LinearFilter; tex.minFilter=T.LinearMipmapLinearFilter; tex.needsUpdate=true;
  return tex;
}

function addFlags(group:T.Group,store:SeatStore,rows:Seats,rail:Tube[],time:{value:number},withBarrier=true) {
  const flags=new Surface(), color=new T.Color('white');
  // Front rail in the north end, including the corners. The flags sit over
  // the rail, not in the photographer's row, so orbit reveals their supports.
  for(let block=310;block<=318;block++) {
    const front=rows.get(block-100)?.get(2) ?? rows.get(block)?.get(7);
    if (!front) continue;
    const span=anchor(store,front,0).p.distanceTo(anchor(store,front,1).p);
    const pieces=Math.max(1,Math.round(span/2.95));
    const barrier=(f:number)=>{
      const a=anchor(store,front,f);
      return a.p.addScaledVector(a.face,.52).add(v(0,1.08,0));
    };
    if (withBarrier) {
      rail.push([barrier(0),barrier(1),.042]);
      for(let i=0;i<=pieces;i++) {
        const q=barrier(i/pieces); rail.push([q,q.clone().add(v(0,-1.15,0)),.03]);
      }
    }
    for(let j=0;j<pieces;j++) {
      const id=block*100+j*8, r=(n:number)=>noise(id+n);
      if (r(5)<.10) continue;
      const a=anchor(store,front,(j+.36+.29*r(0))/pieces);
      const base=a.p.addScaledVector(a.face,.12), across=a.across.multiplyScalar(r(2)>.15?1:-1);
      const top=base.clone().addScaledVector(across,r(3)*.65-.22).addScaledVector(a.face,.34);
      top.y+=3.08+1.48*r(1);
      rail.push([base,top,.025]);
      const width=1.59+1.30*r(4), height=width*(.68+.17*r(6)), phi=r(7)*tau;
      const tile=Math.floor(r(8)*6);
      flags.grid(12,7,(u,t)=>{
        const p=top.clone().addScaledVector(across,width*u+(t-1)*.19);
        p.addScaledVector(a.face,u*(.32*Math.sin(u*7.9+phi+t*.85)+width*.20));
        p.y+=(t-1)*height+.10*Math.sin(u*5+phi)*u-.32*u*u;
        return p;
      },()=>color,(u,t)=>[(tile+.008+.984*u)/6,t]);
    }
  }
  const material=new T.MeshStandardMaterial({ map:makeFlagAtlas(), side:T.DoubleSide, roughness:1 });
  material.onBeforeCompile=sh=>{
    sh.uniforms.showSeconds=time;
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nuniform float showSeconds;')
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        float tip=fract(uv.x*6.);
        transformed+=normal*(.12*tip*sin(showSeconds*2.12+tip*5.4+position.z+uv.y));
        transformed.y+=.045*tip*cos(showSeconds*1.47+tip*4.+position.z);
      `);
  };
  group.add(flags.build('north rail flags',material));
  return material;
}

// Only for geometry/materials/textures created by this module, never a borrowed stadium.
function releaseDecor(group:T.Group) {
  const materials=new Set<T.Material>();
  group.traverse(o=>{
    if (!(o instanceof T.Mesh)) return;
    o.geometry.dispose();
    for (const m of Array.isArray(o.material)?o.material:[o.material]) materials.add(m);
    if (o instanceof T.InstancedMesh) o.dispose();
  });
  for (const m of materials) {
    if (m instanceof T.MeshStandardMaterial) m.map?.dispose();
    m.dispose();
  }
}

/** Mountable display only: all strips follow the actual upper, middle and
 * front seat rows, including the fascia between the two native east tiers.
 * The only hard props are the poles of the rail-mounted flags. */
export function createStreamerDecor(store:SeatStore) {
  const group=new T.Group(), rows=indexRows(store), poles:Tube[]=[], time={value:0};
  group.name='Gate 4–5: streamers and rail flags';
  const spill={value:0};
  try {
    const cloth=addStreamers(group,store,rows);
    const flags=addFlags(group,store,rows,poles,time,false);
    const masts=tubes(poles);masts.name='Gate 4–5: flagpoles';group.add(masts);
    for (const m of [cloth,flags]) {
      const previous=m.onBeforeCompile.bind(m);
      m.onBeforeCompile=(sh,r)=>{
        previous(sh,r);
        sh.uniforms.fabricSpill=spill;
        // A little transmitted floodlight on thin cloth; retain the dye and
        // folds. Everything else, including faces, uses the stadium lights.
        sh.fragmentShader='uniform float fabricSpill;\n'+sh.fragmentShader.replace(
          '#include <lights_fragment_end>',
          '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse+=diffuseColor.rgb*fabricSpill;');
      };
    }
    group.traverse(o=>{
      if (!(o instanceof T.Mesh)) return;
      o.castShadow=o.material===cloth; // ribbons cast onto the spectators below
      o.receiveShadow=true;
      o.raycast=()=>{};
    });
  } catch (error) { releaseDecor(group); throw error; }
  return {
    group,
    update(t:number){time.value=t;},
    setNight(night:boolean){spill.value=night ? .045 : 0;},
    dispose(){group.removeFromParent();releaseDecor(group);group.clear();},
  };
}

/** The pale patch at the centre spot is held above the field. Its graphics
 * cannot be recovered from this wide shot; suggest inks, seams and handlers. */
function addCentreDisplay(group:T.Group) {
  const sheet=new Surface(), color=new T.Color();
  const iron=new T.Color('#626885'), lilac=new T.Color('#c6c1dc'), gold=new T.Color('#c4a561');
  const edge=(a:number)=>7.65+.14*Math.sin(a*7)+.09*Math.sin(a*13+.4);
  sheet.grid(96,24,(u,t)=>{
    const a=u*tau, r=edge(a)*t;
    return v(Math.cos(a)*r,.71+t*(.075*Math.sin(a*13+t*3)+.066*Math.cos(a*21-t*9))-.12*(1-t*t),Math.sin(a)*r);
  },(u,t)=>{
    const a=u*tau, star=.25+.10*Math.cos(5*a+.4);
    color.copy(t>.915 || (t>star && t<star+.038)?iron:t<star?gold:lilac);
    if (t>.925 && t<.974) color.copy(lilac);
    return color.multiplyScalar(.94+.06*Math.cos(a*22+t*6));
  });
  group.add(sheet.build('centre ceremony cloth',new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:1})));

  const staff=new T.InstancedMesh(new T.SphereGeometry(1,8,6),
    new T.MeshStandardMaterial({roughness:1}), 16*3);
  const o=new T.Object3D();
  for(let i=0;i<16;i++) {
    const a=(i+.13*noise(i))*tau/16, r=edge(a)+.21, x=r*Math.cos(a),z=r*Math.sin(a);
    for(const [j,h,w,hh,d,c] of [
      [0,.38,.16,.41,.13,'#33313b'], [1,.93,.21,.33,.13,i%3?'#71333c':'#d0c0a3'], [2,1.38,.115,.14,.11,'#aa8165'],
    ] as const) {
      o.position.set(x,h,z);o.rotation.y=-a+Math.PI/2;o.scale.set(w,hh,d);o.updateMatrix();
      staff.setMatrixAt(i*3+j,o.matrix); staff.setColorAt(i*3+j,color.set(c));
    }
  }
  staff.name='reference: centre cloth bearers';group.add(staff);
}

/** Keep the modeled front/back faces; just give them daylight display art.
 * The small badges are invented geometry, not an identification of the teams. */
function displayOverrides(stadium:T.Group) {
  const swaps:{mesh:T.Mesh;before:T.Material|T.Material[];after:T.Material|T.Material[]}[]=[];
  const owned:T.Material[]=[];
  const panels=stadium.getObjectByName('structures');
  panels?.traverse(o=>{
    if(!(o instanceof T.Mesh))return;
    if(o.name==='north-screen' || o.name==='south-screen') {
      const score=new T.MeshBasicMaterial({color:'#3b3940'});
      score.onBeforeCompile=sh=>{
        sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 board;')
          .replace('#include <begin_vertex>','#include <begin_vertex>\nboard=uv;');
        sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 board;')
          .replace('#include <color_fragment>',`#include <color_fragment>
            vec2 p=(board-.5)*vec2(1.78,1.);
            vec2 digit=vec2(abs(p.x)-.123,p.y);
            float zero=length(digit/vec2(.068,.135));
            float dots=length(vec2(p.x,abs(p.y)-.047));
            float lit=max(1.-smoothstep(.20,.42,abs(zero-1.)),1.-smoothstep(.013,.029,dots));
            vec2 badge=vec2(abs(p.x)-.52,p.y);float r=length(badge);
            diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.62,.052,.059),1.-smoothstep(.155,.17,r));
            float mark=max(1.-smoothstep(.014,.028,abs(r-.125)),1.-smoothstep(.023,.037,abs(badge.x)+abs(badge.y*.3)));
            diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.85,.78,.70),max(lit,mark*(1.-smoothstep(.11,.14,r))));
          `);
      };
      swaps.push({mesh:o,before:o.material,after:score});owned.push(score);
    } else if(Array.isArray(o.material) && o.material.length===2 &&
              o.material[0] instanceof T.MeshStandardMaterial && o.material[0].emissiveMap) {
      // Borrow the existing lettering mask so the original ultraviolet
      // advertising does not glow like a night LED strip around the grass.
      const boards=new T.MeshStandardMaterial({map:o.material[0].emissiveMap,roughness:.93});
      boards.onBeforeCompile=sh=>{
        sh.fragmentShader=sh.fragmentShader.replace('#include <map_fragment>',`
          vec3 sign=texture2D(map,vMapUv).rgb;
          float letters=smoothstep(.22,.62,sign.g);
          float pale=step(.73,fract(vMapUv.x*.79));
          diffuseColor.rgb=mix(mix(vec3(.060,.061,.063),vec3(.40,.39,.37),pale),
                               mix(vec3(.49,.48,.455),vec3(.13,.027,.039),pale),letters);
        `);
      };
      swaps.push({mesh:o,before:o.material,after:[boards,o.material[1]]});owned.push(boards);
    }
  });
  return {
    set(active:boolean) {
      for(const s of swaps) {
        if(active) {s.before=s.mesh.material;s.mesh.material=s.after;}
        else if(s.mesh.material===s.after)s.mesh.material=s.before;
      }
    },
    dispose(){owned.forEach(m=>m.dispose());},
  };
}

/** The production shell is an estimated polygon, not a survey of the rear
 * concourse. Its interpolated north inner wall cuts through the photo eye
 * (~0.4 m in front of it). Leave a narrow standing bay behind block 317.
 * Adjust both sides of the common crown seam, not a camera-facing clip plane.
 * No pitch, seat, sightline landmark in front of the eye, or source geometry
 * moves. The two borrowed meshes get their exact originals back on exit. */
function rearStandingBay(stadium:T.Group,store:SeatStore,rows:Seats) {
  const shell=stadium.getObjectByName('envelope'), rear=rows.get(317)?.get(33);
  if(!shell || !rear)return;
  const [outside,inside]=shell.children; // buildShell: faceted exterior, inner wall
  if(!(outside instanceof T.Mesh) || !(inside instanceof T.Mesh))return;
  const {p,face}=anchor(store,rear,.5);
  const swaps=[outside,inside].map(mesh=>{
    const before=mesh.geometry, after=before.clone();
    const pos=after.getAttribute('position');
    for(let i=0;i<pos.count;i++) {
      const x=pos.getX(i),z=pos.getZ(i);
      // Include the exterior girdle too: otherwise it cuts back across the
      // observer's peripheral view. The exterior soffit seam stays fixed.
      let w=1-T.MathUtils.smoothstep(Math.hypot(x-p.x,z-p.z),7,20);
      if(mesh===outside)w*=T.MathUtils.smoothstep(pos.getY(i),9.5,12.8);
      pos.setX(i,x-face.x*1.35*w);pos.setZ(i,z-face.z*1.35*w);
    }
    after.computeVertexNormals();after.computeBoundingSphere();after.computeBoundingBox();
    return {mesh,before,after};
  });
  return {
    set(active:boolean) {
      for(const s of swaps) {
        if(active && s.mesh.geometry===s.before)s.mesh.geometry=s.after;
        if(!active && s.mesh.geometry===s.after)s.mesh.geometry=s.before;
      }
    },
    dispose(){swaps.forEach(s=>s.after.dispose());},
  };
}

export interface ReferenceScene {
  setActive(active: boolean): void;
  /** Absolute show time. Pauses and backwards seeks do not accumulate drift. */
  update(seconds: number): void;
  dispose(): void;
}

export function createReferenceScene(scene:T.Scene, stadium:T.Group, store:SeatStore): ReferenceScene {
  const layer=new T.Group(); layer.name='reference: estimated daylight match';
  const daylightFog=new T.FogExp2('#d3d5d3',.0018);
  const skyBackground=new T.Color('#d7dadb');
  const time={value:0};
  let built=false,active=false,disposed=false;
  let savedFog:typeof scene.fog=null, savedSky:typeof scene.background=null;
  let grass:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>|undefined;
  let original:T.MeshStandardMaterial|undefined, turf:T.MeshStandardMaterial|undefined;
  let signs:ReturnType<typeof displayOverrides>|undefined;
  let bay:ReturnType<typeof rearStandingBay>;
  function build() {
    const fill=new T.HemisphereLight('#e7efff','#ac9887',1.37);
    const sun=new T.DirectionalLight('#fff0d6',3.4);
    sun.position.copy(sunDirection).multiplyScalar(100);
    const pitch=stadium.getObjectByName('pitch');
    grass=pitch?.children.find((o):o is T.Mesh<T.BufferGeometry,T.MeshStandardMaterial> =>
      o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial);
    signs=displayOverrides(stadium);
    const rows=indexRows(store), rail:Tube[]=[];
    bay=rearStandingBay(stadium,store,rows);
    addStreamers(layer,store,rows,rail);addFlags(layer,store,rows,rail,time);
    layer.add(tubes(rail));addCentreDisplay(layer);
    // The thin service apron is visible between the boards and the front rows.
    const apron=new T.Mesh(new T.PlaneGeometry(150,103),
      new T.MeshStandardMaterial({color:'#4c4e43',roughness:1}));
    apron.rotation.x=-Math.PI/2;apron.position.y=-.065;apron.name='reference: apron';
    layer.add(apron,makeSky(),makeWestHaze(),fill,sun,sun.target);
    layer.traverse(o=>{ if(o instanceof T.Mesh)o.raycast=()=>{}; }); // decor must not intercept seat picks
    scene.add(layer); built=true;
  }
  function setActive(value:boolean) {
    if(disposed || active===value) return;
    if(value) {
      if(!built) build();
      savedFog=scene.fog;savedSky=scene.background;
      scene.fog=daylightFog;scene.background=skyBackground;
      if(grass) {
        if(original!==grass.material){turf?.dispose();original=grass.material;turf=daylightGrass(original);}
        grass.material=turf!;
      }
    } else {
      if(scene.fog===daylightFog) scene.fog=savedFog;
      if(scene.background===skyBackground) scene.background=savedSky;
      if(grass && grass.material===turf && original) grass.material=original;
    }
    signs?.set(value);bay?.set(value);
    layer.visible=value;active=value;
  }
  return { setActive,update(seconds) { if(Number.isFinite(seconds))time.value=seconds; },
    dispose() {
      if(disposed)return;
      setActive(false);disposed=true;layer.removeFromParent();
      releaseDecor(layer);
      turf?.dispose(); // never dispose its borrowed production line/map texture
      signs?.dispose();bay?.dispose();
    },
  };
}
