/**
 * Adapt the CC0 MakeHuman/photo rigs ONCE, not once per occupied seat.
 * The GLBs are metres, +Z forward, identity bind axes (see the asset README).
 * Rebind each source limb to the native shoulder/elbow/wrist and hip/knee;
 * preserve the artist's weights, UVs and indexed surfaces. The stadium shader
 * can then pose the mesh and the existing hand props with the same transforms.
 */
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BONE, JOINT, PART, VAR } from './body';
import { fitScarfToShirt } from './accessories';

const urls = [
  new URL('../../labs/fan-engine/assets/supporter.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-02.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-03.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-04.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-05.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-06.glb', import.meta.url).href,
];
const summerURL = new URL('../../labs/fan-engine/assets/summer/supporter.glb', import.meta.url).href;
export type DetailFamily = 'clothed' | 'summer';

export const SOURCE_PART = { Shirt: PART.shirt, Trim: 12, Skin: PART.skin, Eyes: 13,
  Pants: PART.pants, Shoes: PART.shoes, Hair: PART.hair } as const;
type SourcePart = keyof typeof SOURCE_PART;
const v = () => new T.Vector3();
type Axis = readonly [number, number, number];
const point = (p: Axis, side = 1) => new T.Vector3(p[0] * side, p[1], p[2]);
interface Bind { native: number; frame: T.Matrix4; normal: T.Matrix3 }

// Resting footprint variation within a single ticket's width/depth: weight on
// one foot, the other slightly forward and turned out. Metres and radians.
const footwork = [
  [.024,.072,.07], [.040,-.086,.16], [.012,.062,.10],
  [.040,.058,.14], [.020,-.065,.11], [.031,.085,.13],
] as const;
function bindings(sk: T.Skeleton, scale: number, style: number) {
  const source = new Map(sk.bones.map(b => [b.name, b.getWorldPosition(v()).multiplyScalar(scale)]));
  const frames = new Map<string, Bind>();
  const bind = (name: string, native: number, anchor?: T.Vector3, tip?: T.Vector3, end?: T.Vector3) => {
    const origin = source.get(name)!;
    const rotation = new T.Quaternion();
    const M = new T.Matrix4();
    if (anchor) {
      if (tip && end) {
        const from = tip.clone().sub(origin), to = end.clone().sub(anchor);
        const len = to.length() / from.length();
        const axis = from.normalize();
        rotation.setFromUnitVectors(axis, to.normalize());
        // Stretch length only. A shorter forearm should not get a thinner wrist.
        const a = axis.toArray();
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
          M.elements[c * 4 + r] += (len - 1) * a[r] * a[c];
        M.premultiply(new T.Matrix4().makeRotationFromQuaternion(rotation));
      }
      M.setPosition(anchor.clone().sub(origin.clone().applyMatrix4(M)));
    }
    frames.set(name, { native, frame: M, normal: new T.Matrix3().getNormalMatrix(M) });
  };
  const [width,stagger,turn]=footwork[style%footwork.length], loaded=Math.sign(stagger);
  const rotateAbout=(pivot:T.Vector3,angles:T.Euler)=>{
    const m=new T.Matrix4().makeRotationFromEuler(angles);
    return m.setPosition(pivot.clone().sub(pivot.clone().applyMatrix4(m)));
  };
  const torso=rotateAbout(source.get('Hips')!,new T.Euler(.028,loaded*turn*.67,loaded*.022,'YXZ'));
  const head=torso.clone().multiply(rotateAbout(source.get('Neck')!,new T.Euler(-.017,-loaded*.048,-loaded*.015,'YXZ')));
  const fixed=(name:string,native:number,frame:T.Matrix4)=>frames.set(name,
    {native,frame,normal:new T.Matrix3().getNormalMatrix(frame)});
  bind('Hips',BONE.body);
  for (const name of ['Spine','Chest']) fixed(name,BONE.body,torso);
  // Keep the source neck length. Moving every sculpt's neck to y=1.5 used
  // to lengthen the smaller builds by up to 36mm above their shirt collars.
  for (const name of ['Neck','Head']) fixed(name,BONE.head,head);
  for (const s of [1, -1]) {
    const side = s === 1 ? 'Left' : 'Right';
    const shoulder = point(JOINT.shoulder, s).applyMatrix4(torso), elbow = point(JOINT.elbow, s), wrist = point(JOINT.wrist, s);
    const fore = s === 1 ? BONE.lFore : BONE.rFore, shin = s === 1 ? BONE.lShin : BONE.rShin;
    bind(side+'UpperArm', fore-1, shoulder, source.get(side+'LowerArm'), elbow);
    bind(side+'LowerArm', fore, elbow, source.get(side+'Hand'), wrist);
    // Authored palms angle forward in the GLB's rest frame. Aim their actual
    // metacarpals at the pole grip, not just the wrist joint at the pole grip.
    const palm = source.get(side+'Hand')!.clone().add(new T.Vector3(-s*.017, -.066, .04));
    bind(side+'Hand', fore, wrist, palm, wrist.clone().add(new T.Vector3(0, -.06, .005)));
    const hip = point(JOINT.hip, s), knee = point(JOINT.knee, s), ankle = point(JOINT.ankle, s);
    const toeOut=turn*(stagger*s>0?1:.45)*s;
    knee.x+=s*width*.55;
    knee.z+=.017+s*stagger*.27;
    ankle.x+=s*width;
    ankle.z+=s*stagger*.5;
    // Both sides of the ankle seam must map to the SAME point. The foot
    // keeps the source bind height so that the level sole remains at y=0.
    const foot=source.get(side+'Foot')!;
    ankle.y=foot.y;
    bind(side+'UpperLeg', shin-1, hip, source.get(side+'LowerLeg'), knee);
    bind(side+'LowerLeg', shin, knee, source.get(side+'Foot'), ankle);
    bind(side+'Foot', shin, ankle,foot.clone().add(new T.Vector3(0,0,1)),
      ankle.clone().add(new T.Vector3(Math.sin(toeOut),0,Math.cos(toeOut))));
  }
  return sk.bones.map(b => {
    const f = frames.get(b.name);
    if (!f) throw new Error(`Unknown supporter joint: ${b.name}`);
    return f;
  });
}

export interface DetailedBody {
  geometry: T.BufferGeometry;
  maps: Record<Exclude<SourcePart, 'Trim' | 'Shirt'>, T.Texture> & {Shirt?: T.Texture};
  shoes: T.Color;
  complexion: T.Color;
  eyes: T.Vector3;
}

/** Source geometry is in the rig's world bind frame; no posed skeleton survives this conversion. */
export function adaptSupporter(root: T.Object3D, style=0, family:DetailFamily='clothed'): DetailedBody {
  root.updateMatrixWorld(true);
  const pieces: T.SkinnedMesh<T.BufferGeometry, T.MeshStandardMaterial>[] = [];
  root.traverse(o => {
    if (o instanceof T.SkinnedMesh && o.material instanceof T.MeshStandardMaterial
      && o.material.name in SOURCE_PART) pieces.push(o as typeof pieces[number]);
  });
  if (!pieces.length) throw new Error('Empty supporter asset');
  // The original number/crest is geometry. The actual fan's kit atlas supplies
  // the correct league colours, graphics and number instead (including plain tees).
  const maxY = Math.max(...pieces.map(({geometry:g}) => {
    g.computeBoundingBox(); return g.boundingBox!.max.y;
  }));
  const scale = 1.75 / maxY, bind = bindings(pieces[0].skeleton, scale, style);
  const geometries: T.BufferGeometry[] = [];
  const maps = {} as DetailedBody['maps'];
  const complexion = new T.Color(), shoes = new T.Color();
  const p = v(), n = v(), q = v(), normal = v(), scratch = v(), weights = new Float32Array(10);
  const scalp = new T.Box3(), eyes=new T.Box3();
  const surfaces:Partial<Record<SourcePart,T.Mesh>>={};
  const fitMaterial=new T.MeshBasicMaterial({side:T.DoubleSide});
  for (const mesh of pieces) {
    const name = mesh.material.name as SourcePart, g = mesh.geometry;
    const pos = g.getAttribute('position'), norm = g.getAttribute('normal'), uv = g.getAttribute('uv');
    const ids = g.getAttribute('skinIndex'), w = g.getAttribute('skinWeight');
    const C = pos.count, dst = new T.BufferGeometry();
    const xyz = new Float32Array(C*3), normals = new Float32Array(C*3), uvs = new Float32Array(C*2);
    const rig = new Uint8Array(C*4), weight = new Float32Array(C*4), armT = new Float32Array(C);
    for (let i=0; i<C; i++) {
      p.fromBufferAttribute(pos,i).multiplyScalar(scale); n.fromBufferAttribute(norm,i);
      q.set(0,0,0); normal.set(0,0,0); weights.fill(0);
      for (let j=0; j<4; j++) {
        const a=w.getComponent(i,j);
        if (!a) continue;
        const b=bind[ids.getComponent(i,j)];
        q.addScaledVector(scratch.copy(p).applyMatrix4(b.frame),a);
        normal.addScaledVector(scratch.copy(n).applyMatrix3(b.normal),a);
        weights[b.native]+=a;
      }
      let k=0;
      for (let j=0; j<10; j++) if (weights[j]) {
        rig[4*i+k]=j; weight[4*i+k++]=weights[j];
      }
      q.toArray(xyz,3*i); normal.normalize().toArray(normals,3*i);
      if (uv) { uvs[2*i]=uv.getX(i); uvs[2*i+1]=uv.getY(i); }
      const arm = weights[BONE.lUpper]+weights[BONE.lFore]+weights[BONE.rUpper]+weights[BONE.rFore];
      armT[i] = arm>.4 ? (JOINT.shoulder[1]-q.y)/(JOINT.shoulder[1]-JOINT.elbow[1]) : -1;
      if (name==='Skin' && weights[BONE.head]>.9 && q.y>1.61) scalp.expandByPoint(q);
      if (name==='Eyes') eyes.expandByPoint(q);
    }
    dst.setIndex(g.index!);
    dst.setAttribute('position',new T.BufferAttribute(xyz,3));
    dst.setAttribute('normal',new T.BufferAttribute(normals,3));
    dst.setAttribute('uv',new T.BufferAttribute(uvs,2));
    dst.setAttribute('aRig',new T.BufferAttribute(rig,4));
    dst.setAttribute('aWeight',new T.BufferAttribute(weight,4));
    dst.setAttribute('aPart',new T.Uint8BufferAttribute(new Uint8Array(C).fill(SOURCE_PART[name]),1));
    dst.setAttribute('aVar',new T.Uint8BufferAttribute(new Uint8Array(C),1));
    dst.setAttribute('aArmT',new T.BufferAttribute(armT,1));
    geometries.push(dst);
    if(name==='Shirt' || name==='Trim' || name==='Skin') surfaces[name]=new T.Mesh(dst,fitMaterial);
    if (name!=='Trim') {
      if (!mesh.material.map) throw new Error(`Missing ${name} albedo`);
      maps[name]=mesh.material.map;
    }
    if (name==='Skin') complexion.copy(mesh.material.color);
    if (name==='Shoes') shoes.copy(mesh.material.color);
  }
  if (!maps.Skin || !maps.Eyes || !maps.Hair || !maps.Pants || !maps.Shoes ||
    (family==='clothed' ? !maps.Shirt : maps.Shirt || surfaces.Trim)) throw new Error(`Invalid ${family} supporter materials`);
  // Hat is optional per seat. Fit to the sculpt (not its haircut or a generic spherical head).
  const hat=new T.SphereGeometry(1,16,7,0,Math.PI*2,0,Math.PI*.50);
  const size=scalp.getSize(v()), center=scalp.getCenter(v());
  hat.scale(size.x*.51, .105, size.z*.54);
  hat.translate(center.x,scalp.max.y-.088,center.z-.008);
  // A bounding-box ellipsoid intersects real foreheads. Project its rings to
  // the actual cranium (+8 mm yarn/clearance), retaining the original hem UVs.
  const origin=new T.Vector3(center.x,scalp.max.y-.088,center.z-.008), ray=new T.Raycaster();
  const hp=hat.getAttribute('position');
  for(let i=0;i<hp.count;i++){
    ray.ray.origin.copy(origin);
    ray.ray.direction.copy(p.fromBufferAttribute(hp,i)).sub(origin).normalize();
    const hit=ray.intersectObject(surfaces.Skin!,false).at(-1);
    if(hit){q.copy(hit.point).addScaledVector(ray.ray.direction,.008);hp.setXYZ(i,q.x,q.y,q.z);}
  }
  hat.computeVertexNormals();
  const count=hat.getAttribute('position').count;
  const rig=new Uint8Array(count*4), w=new Float32Array(count*4);
  for(let i=0;i<count;i++){rig[i*4]=BONE.head;w[i*4]=1;}
  hat.setAttribute('aRig',new T.BufferAttribute(rig,4));
  hat.setAttribute('aWeight',new T.BufferAttribute(w,4));
  hat.setAttribute('aPart',new T.Uint8BufferAttribute(new Uint8Array(count).fill(PART.hat),1));
  hat.setAttribute('aVar',new T.Uint8BufferAttribute(new Uint8Array(count).fill(VAR.hat),1));
  hat.setAttribute('aArmT',new T.Float32BufferAttribute(new Float32Array(count),1));
  // On the summer sculpt the anatomical chest, shoulders and head form one
  // surface. A collar ray from above must hit the shoulders, not the skull.
  let chest:T.BufferGeometry|undefined;
  if(family==='summer'){
    const skin=surfaces.Skin!.geometry, idx=skin.index!, pos=skin.getAttribute('position'), triangles:number[]=[];
    for(let i=0;i<idx.count;i+=3){
      const a=idx.getX(i),b=idx.getX(i+1),c=idx.getX(i+2);
      if(Math.max(pos.getY(a),pos.getY(b),pos.getY(c))<=1.53)triangles.push(a,b,c);
    }
    chest=new T.BufferGeometry().setAttribute('position',pos).setIndex(triangles);
  }
  const fittedScarf=fitScarfToShirt(chest ? new T.Mesh(chest,fitMaterial) : surfaces.Shirt!,surfaces.Trim);
  chest?.dispose();
  fitMaterial.dispose();
  const geometry=mergeGeometries([...geometries,hat,fittedScarf])!;
  geometry.computeBoundingSphere(); geometry.boundingSphere!.radius=2.6;
  return { geometry,maps,complexion,shoes,eyes:eyes.getCenter(v()) };
}

// Share the adaptation AND the decoded maps if two native crowd layers coexist.
// Each renderer owns a separate instance stream, never an animated skeleton.
const shared = new Map<DetailFamily,{ready:Promise<DetailedBody[]>;owners:number}>();
function dispose(b: DetailedBody) {
  b.geometry.dispose();
  for (const t of Object.values(b.maps)) {
    t.dispose();
    if (typeof ImageBitmap!=='undefined' && t.image instanceof ImageBitmap) t.image.close();
  }
}
async function load(url:string, style:number, family:DetailFamily) {
  const {scene}=await new GLTFLoader().loadAsync(url);
  let result: DetailedBody | undefined;
  try { return result=adaptSupporter(scene,style,family); }
  finally {
    const kept=new Set(result?Object.values(result.maps):[]);
    scene.traverse(o=>{
      if (!(o instanceof T.SkinnedMesh)) return;
      o.geometry.dispose(); o.skeleton.dispose();
      const m=o.material as T.MeshStandardMaterial;
      if (m.map && !kept.has(m.map)) m.map.dispose();
      m.dispose();
    });
  }
}
async function loadFamily(family:DetailFamily) {
  const results=await Promise.allSettled((family==='summer' ? [summerURL] : urls).map(async(url,index)=>{
    try {return await (await import('./baked-bodies')).loadBakedBody(family==='summer' ? 'summer' : index);}
    catch(error) {
      console.warn(`Using source rig for ${family} supporter ${index+1}`,error);
      return load(url,index,family);
    }
  }));
  const loaded=results.flatMap(r=>r.status==='fulfilled'?[r.value]:[]);
  const err=results.find(r=>r.status==='rejected');
  if (err) { loaded.forEach(dispose); throw err.reason; }
  return loaded;
}
export function acquireDetailedBodies(family:DetailFamily='clothed') {
  const entry=shared.get(family)??{ready:loadFamily(family),owners:0};
  shared.set(family,entry);
  entry.owners++;
  let released=false;
  return { ready:entry.ready, release() {
    if (released) return;
    released=true;
    if (--entry.owners===0) { shared.delete(family); void entry.ready.then(b=>b.forEach(dispose),()=>{}); }
  }};
}
