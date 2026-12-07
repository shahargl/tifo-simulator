import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { sampleMotion, stanceFor, type Cue, type Supporter } from './identity';
import { makeBucketHat, fitBucketHat } from './headwear';
import { makeWardrobe } from './wardrobe';

const joints = ['Spine', 'Chest', 'Head', 'LeftUpperArm', 'RightUpperArm', 'LeftLowerArm', 'RightLowerArm'] as const;
type Joint = typeof joints[number];
interface Binding { bone: T.Bone; rest: T.Quaternion }
type Rig = Record<Joint, Binding>;
type Stance = ReturnType<typeof stanceFor>;
type Motion = ReturnType<typeof sampleMotion>;
interface Actor { fan: Supporter; rig: Rig; stance: Stance; arms: Limb[] }
const meshMaterials = (o: T.Mesh) => Array.isArray(o.material) ? o.material : [o.material];
const restBounds = new WeakMap<T.Object3D,T.Box3>();

// The bundled skeletons are rebound Y-up in metres with identity joint axes.
// Solve in the limb parent's rest frame; no per-frame world traversal/allocations.
interface Limb {
  sign:number; upper:T.Bone; lower:T.Bone; end:T.Bone;
  upperAxis:T.Vector3; lowerAxis:T.Vector3; a:number; b:number;
}
const v3=()=>new T.Vector3();
const target=v3(), pole=v3(), axis=v3(), along=v3(), across=v3(), distal=v3();
const inv=new T.Quaternion(), euler=new T.Euler(0,0,0,'YXZ');
const rotationBasis=new T.Matrix4(), twistQ=new T.Quaternion(), intended=new T.Quaternion();
function limb(root:T.Object3D, sign:number, arm:boolean):Limb | undefined {
  const side=sign===1?'Left':'Right', part=arm?'Arm':'Leg';
  const [upper,lower,end]=['Upper'+part,'Lower'+part,arm?'Hand':'Foot'].map(n=>root.getObjectByName(side+n));
  if (!(upper instanceof T.Bone && lower instanceof T.Bone && end instanceof T.Bone)) return;
  const a=lower.position.length(), b=end.position.length();
  if (!a || !b) return;
  return {sign,upper,lower,end,a,b,upperAxis:lower.position.clone().normalize(),lowerAxis:end.position.clone().normalize()};
}

/** Place a wrist/ankle at `goal`, bend toward `hint`; both relative to shoulder/hip. */
function reach(l:Limb,goal:T.Vector3,hint:T.Vector3) {
  const d=T.MathUtils.clamp(goal.length(),Math.abs(l.a-l.b)+.0001,l.a+l.b-.0002);
  axis.copy(goal).normalize();
  across.copy(hint).addScaledVector(axis,-hint.dot(axis)).normalize();
  const mid=(l.a*l.a-l.b*l.b+d*d)/(2*d);
  along.copy(axis).multiplyScalar(mid).addScaledVector(across,Math.sqrt(Math.max(0,l.a*l.a-mid*mid)));
  distal.copy(axis).multiplyScalar(d).sub(along).normalize();
  l.upper.quaternion.setFromUnitVectors(l.upperAxis,along.normalize());
  distal.applyQuaternion(inv.copy(l.upper.quaternion).invert());
  l.lower.quaternion.setFromUnitVectors(l.lowerAxis,distal);
}

function plant(root:T.Object3D,s:Stance) {
  const hips=root.getObjectByName('Hips');
  if (!hips) return;
  hips.position.x+=s.pelvisShift; hips.position.y-=s.crouch;
  hips.rotation.set(0,s.hipYaw,s.loaded*.028,'YXZ');
  for (const sign of [-1,1]) {
    const leg=limb(root,sign,false);
    if (!leg) continue;
    // Keep soles at bind height while the pelvis moves sideways over the
    // supporting foot. The free knee bends into the staggered stance.
    target.copy(leg.upper.position).add(leg.lower.position).add(leg.end.position);
    target.x+=sign*s.spread-s.pelvisShift; target.y+=s.crouch;
    target.z+=(sign===s.loaded?-.4:.6)*s.stagger;
    target.applyQuaternion(inv.copy(hips.quaternion).invert()).sub(leg.upper.position);
    reach(leg,target,pole.set(sign*.16,0,1));
    inv.copy(hips.quaternion).multiply(leg.upper.quaternion).multiply(leg.lower.quaternion).invert();
    leg.end.quaternion.setFromEuler(euler.set(0,sign*(sign===s.loaded?.055:.16),0)).premultiply(inv);
  }
}

/** The GLBs collapse the finger joints into Hand. Bend only geometry distal
 * to the knuckles into a relaxed cascade, shared once per source skin per row.
 * The thumb stays opposed; the proximal palm and the wrist seam stay intact. */
function relaxFingers(mesh:T.SkinnedMesh) {
  const g=mesh.geometry.clone(), p=g.getAttribute('position'), n=g.getAttribute('normal');
  const ids=g.getAttribute('skinIndex'), weights=g.getAttribute('skinWeight');
  if (!ids || !weights) return g;
  const toLocal=mesh.matrixWorld.clone().invert();
  for (const sign of [1,-1]) {
    const joint=mesh.skeleton.bones.findIndex(b=>b.name===(sign===1?'LeftHand':'RightHand'));
    if (joint<0) continue;
    const wrist=mesh.skeleton.bones[joint].getWorldPosition(v3()).applyMatrix4(toLocal);
    for (let i=0;i<p.count;i++) {
      if (ids.getX(i)!==joint || weights.getX(i)<.64) continue;
      const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
      const depth=z-wrist.z;
      const spread=T.MathUtils.smoothstep(wrist.y-y,.028,.13);
      const gatheredZ=z-(depth-.016)*spread*.29;
      p.setZ(i,gatheredZ);
      const finger=T.MathUtils.clamp((depth+.04)/.105,0,1);
      const base=wrist.y-.093-.013*finger, length=base-y;
      if (length<=0 || sign*(x-wrist.x)<-.033) continue;
      const radius=.043+.029*finger, theta=Math.min(1.65,length/radius);
      const tip=length-radius*theta;
      const sn=Math.sin(theta), cs=Math.cos(theta);
      p.setXYZ(i,x-sign*(radius*(1-cs)+tip*sn),base-radius*sn-tip*cs,gatheredZ);
      const nx=n.getX(i),ny=n.getY(i);
      n.setXYZ(i,cs*nx+sign*sn*ny,-sign*sn*nx+cs*ny,n.getZ(i));
    }
  }
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

/** Wrist targets as fractions of arm length in the chest frame (+Z pitchward).
 * Hands at the waistband, under the opposite elbow, or loosely behind the
 * sacrum have a destination; they don't hang in identical palms-up salutes. */
function poseArm(l:Limb,f:Supporter,s:Stance,m:Motion) {
  const side=l.sign, main=side===s.loaded;
  let x=.135,y=-.962,z=.055;
  let out=side*.45, forward=-.7;
  const palm=across, finger=axis;
  // Set these after reach(), which borrows the same scratch vectors.
  let palmX=-side,palmZ=-.18, fingerX=side*.02,fingerY=-1,fingerZ=.10;
  switch(f.restStyle) {
    case 'pocket': case 'bentArm':
      if (main) {
        x=-.09; y=f.restStyle==='pocket'?-.82:-.65; z=.15;
        out=side*.64; forward=-.72; palmZ=-.48;
      }
      break;
    case 'handsAhead':
      x=main?-.31:-.29; y=main?-.80:-.72; z=.26;
      fingerX=-side*.6; palmX=-side*.32; palmZ=-.88; break;
    case 'folded':
      x=main?-.60:-.54; y=main?-.40:-.26; z=main?.30:.34;
      out=side*.12; forward=.17;
      fingerX=-side; fingerY=.15; fingerZ=-.18; palmX=0; palmZ=-1; break;
    case 'behind':
      x=main?-.26:-.32; y=main?-.82:-.77; z=-.33;
      out=side*.63; forward=-.71;
      fingerX=-side*.55; palmX=-side*.35; palmZ=1; break;
  }
  const talk=f.leadsConversation && side===f.toward?m.chat:0;
  const amplitude=m.excitement;
  target.set(side*x+s.armBias*.045,y+.013*side*s.armBias,z+.05*side*s.armBias);
  if (talk) target.lerp(along.set(side*.24,-.42,.65),talk*.8);
  if (amplitude && (f.gesture==='both' || (f.gesture==='fist' && main))) {
    target.lerp(along.set(side*.27,.79+.13*m.beat,.22),Math.min(1,amplitude*1.35));
    forward-=.3; out+=side*.25;
  } else if (amplitude && f.gesture==='clap') {
    target.lerp(along.set(side*(-.32+.28*m.beat),-.22,.68),Math.min(1,amplitude*1.45));
    forward=.05;
  }
  target.z+=.008*m.breath;
  reach(l,target.multiplyScalar(l.a+l.b),pole.set(out,-.62,forward));

  // Aim the palm against the thing it rests on. Split pronation across the
  // forearm and wrist instead of corkscrewing the hand at a single joint.
  distal.applyQuaternion(l.upper.quaternion); // elbow -> wrist in chest frame
  finger.set(fingerX,fingerY,fingerZ).normalize().lerp(distal,.47+.50*amplitude).normalize();
  palm.set(palmX,-.06,palmZ).lerp(target.set(-side,.10,-.1),amplitude*.85);
  palm.addScaledVector(finger,-palm.dot(finger)).normalize().multiplyScalar(-side);
  finger.negate();
  pole.crossVectors(palm,finger).normalize();
  intended.setFromRotationMatrix(rotationBasis.makeBasis(palm,finger,pole));
  inv.copy(l.upper.quaternion).multiply(l.lower.quaternion);
  along.set(1,0,0).applyQuaternion(inv);
  along.addScaledVector(distal,-along.dot(distal)).normalize();
  palm.addScaledVector(distal,-palm.dot(distal)).normalize();
  const turn=Math.atan2(pole.crossVectors(along,palm).dot(distal),along.dot(palm));
  l.lower.quaternion.multiply(twistQ.setFromAxisAngle(l.lowerAxis,T.MathUtils.clamp(turn*.7,-1.24,1.24)));
  inv.copy(l.upper.quaternion).multiply(l.lower.quaternion).invert();
  intended.premultiply(inv);
  l.end.quaternion.identity().rotateTowards(intended,.86);
}

/** Owns source geometry/textures. Dispose AFTER all rows sharing the library. */
export interface CharacterLibrary {
  templates: readonly T.Object3D[];
  /** Optional host-owned costume for an authored foreground role. */
  templateFor?(fan:Supporter):T.Object3D|undefined;
  dispose(): void;
}

function freeTemplates(templates: readonly T.Object3D[]) {
  const geos = new Set<T.BufferGeometry>(), mats = new Set<T.Material>(), tex = new Set<T.Texture>();
  const skeletons = new Set<T.Skeleton>();
  for (const root of templates) root.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    geos.add(o.geometry);
    if (o instanceof T.SkinnedMesh) skeletons.add(o.skeleton);
    for (const m of meshMaterials(o)) {
      mats.add(m);
      for (const v of Object.values(m)) if (v instanceof T.Texture) tex.add(v);
    }
  });
  for (const set of [geos, mats, tex, skeletons]) for (const item of set) item.dispose();
}

export async function loadCharacters(urls: readonly string[]): Promise<CharacterLibrary> {
  if (!urls.length) throw new Error('No supporter GLBs in the character library');
  const loader = new GLTFLoader();
  const results = await Promise.allSettled([...new Set(urls)].map(url => loader.loadAsync(url)));
  const templates = results.flatMap(r => r.status === 'fulfilled' ? [r.value.scene] : []);
  try {
    for (const r of results) if (r.status === 'rejected') throw r.reason;
    for (const root of templates) for (const name of joints) {
      if (!(root.getObjectByName(name) instanceof T.Bone)) throw new Error(`Character asset missing bone: ${name}`);
    }
  } catch (e) { freeTemplates(templates); throw e; }
  return { templates, dispose: () => freeTemplates(templates) };
}

/** Bounded foreground layer. Scene composition, seat selection and other LODs belong to the host. */
export function createHeroRow(library: CharacterLibrary, fans: readonly Supporter[], budget = 24) {
  if (!library.templates.length || fans.length > budget) throw new Error('Empty library or hero budget exceeded');
  const group = new T.Group();
  group.name = 'supporter-foreground';
  const wardrobe=makeWardrobe(), skins=new Map<T.BufferGeometry,T.BufferGeometry>();
  const skeletons = new Set<T.Skeleton>();
  const actors: Actor[] = [];
  const hat = makeBucketHat();
  const rotation = new T.Euler(0, 0, 0, 'YXZ'), delta = new T.Quaternion();
  function rotate({bone, rest}: Binding, x: number, y: number, z: number) {
    delta.setFromEuler(rotation.set(x, y, z, 'YXZ'));
    bone.quaternion.copy(rest).multiply(delta);
  }
  for (const fan of fans) {
    const source = library.templateFor?.(fan) ?? library.templates[fan.model % library.templates.length];
    const root = clone(source), stance=stanceFor(fan);
    root.updateMatrixWorld(true);
    if (fan.wearHat) fitBucketHat(root,hat);
    // Measure the bind mesh once per asset, never skin every vertex on each recast.
    let bounds = restBounds.get(source);
    if (!bounds) { bounds = new T.Box3().setFromObject(source,true); restBounds.set(source,bounds); }
    const scale = fan.height / Math.max(0.01, bounds.max.y - bounds.min.y);
    const body = new T.Group();
    body.name = fan.key;
    body.position.fromArray(fan.position);
    body.rotation.y = Math.atan2(fan.facing[0], fan.facing[1]);
    const rig = {} as Rig;
    for (const name of joints) {
      const bone = root.getObjectByName(name) as T.Bone;
      rig[name] = { bone, rest: bone.quaternion.clone() };
    }
    const neckY=root.getObjectByName('Neck')?.getWorldPosition(target).y ?? bounds.max.y*.85;
    const shoulder=Math.max(.12,Math.abs(rig.LeftUpperArm.bone.getWorldPosition(target).x));
    const tint=(mat:T.Material)=>wardrobe.dress(mat,fan,neckY,shoulder);
    const rigsForActor: T.Skeleton[] = [];
    root.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      const part = !Array.isArray(o.material) ? o.material.name : '';
      if (!fan.shirtPrint && part==='Print') o.visible=false;
      o.material = Array.isArray(o.material) ? o.material.map(tint) : tint(o.material);
      o.castShadow = !['Eyes','Brows','Print','Trim'].includes(part);
      o.receiveShadow = true;
      if (o instanceof T.SkinnedMesh) {
        if (part==='Skin') {
          if (!skins.has(o.geometry)) skins.set(o.geometry,relaxFingers(o));
          o.geometry=skins.get(o.geometry)!;
        }
        // SkeletonUtils gives every material primitive its own Skeleton, even if they
        // use exactly the same joints and inverses. Upload one bone palette per actor.
        const sk = o.skeleton;
        const match = rigsForActor.find(s => s.bones.length === sk.bones.length && s.bones.every(
          (bone,i) => bone === sk.bones[i] && s.boneInverses[i].equals(sk.boneInverses[i])));
        if (match && match !== sk) { o.skeleton = match; sk.dispose(); }
        else if (!match) rigsForActor.push(sk);
        skeletons.add(o.skeleton);
        o.frustumCulled = false; // bounded foreground set; rest-pose bounds miss raised hands
      }
    });
    wardrobe.accessories(root,fan);
    const arms=[limb(root,1,true),limb(root,-1,true)].filter((l):l is Limb=>!!l);
    for (const arm of arms) arm.end.scale.set(.93,.92,.95);
    plant(root,stance);
    rig.Head.bone.scale.set(stance.headWidth,stance.headLength,1);
    root.position.y -= bounds.min.y;
    root.position.z += 0.14 / scale; // stand ahead of the folded pan, still on this tread
    root.rotation.y+=stance.bodyYaw;
    body.scale.set(scale*fan.build,scale,scale*stance.depth*(.60+.40*fan.build));
    body.add(root); group.add(body);
    actors.push({fan,rig,stance,arms});
  }
  return {
    group,
    update(seconds: number, cue: Cue) {
      for (const { fan, rig: r, stance:s, arms } of actors) {
        const m = sampleMotion(fan, seconds, cue);
        rotate(r.Spine,s.pitch+.009*m.breath,m.torsoYaw*.62-s.hipYaw*.5,m.roll-s.loaded*.045);
        rotate(r.Chest,.012*m.breath,m.torsoYaw*.38-s.bodyYaw*.14,-.16*m.roll);
        // Most torsos needn't point squarely at the action, but eyes usually do.
        rotate(r.Head,.045-s.pitch*.70+m.nod,m.headYaw-.42*s.bodyYaw,-.48*m.roll);
        for (const arm of arms) poseArm(arm,fan,s,m);
        // Earlier library clients only guaranteed the seven upper-body joints.
        if (!arms.length) for (const side of ['Left','Right'] as const) {
          rotate(r[`${side}UpperArm`],-.06-m.excitement*1.6,0,0);
          rotate(r[`${side}LowerArm`],-.10-m.excitement*.5,0,0);
        }
      }
    },
    dispose() {
      group.removeFromParent();
      group.clear();
      actors.length = 0;
      for (const sk of skeletons) sk.dispose();
      wardrobe.dispose();
      for (const geo of skins.values()) geo.dispose();
      hat.geometry.dispose(); hat.material.dispose();
      skeletons.clear(); skins.clear();
    },
  };
}
