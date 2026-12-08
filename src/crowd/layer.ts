/**
 * The native crowd: three procedural LODs, shared sculpted near-body batches, and
 * instanced hand props. All read the same four texels of persona/pose data per occupied seat.
 */
import * as THREE from 'three';
import { VisibleCells } from './visible-cells';
import type { SeatStore } from '../geometry/seatplan';
import { buildFanGeometry, buildHorizonFan, buildPropGeometry, FLAG_W, JOINT } from './body';
import { buildNeckScarfGeometry, loadAccessoryWear, NECK_SCARF_PART } from './accessories';
import { buildOutfitAtlas, type OutfitAtlas } from './outfits';
import { HAIR_COLORS, HAT_COLORS, PANTS_COLORS, SKIN_TONES } from './palette';
import type { Fan, Motion, Pose, PropKind, StairSupporter } from './types';
import type {MatchdayFlag} from './matchday-flags';
import type { DetailedBody, DetailFamily, acquireDetailedBodies } from './detailed-body';

const POSES: Pose[] = ['rest', 'armsUp', 'flag', 'card', 'scarf', 'clap', 'fist', 'phone'];
const MOTIONS: Motion[] = ['still', 'sway', 'jump', 'bounce', 'clap', 'wave', 'pump', 'hold','poleWave'];
const PROPS: PropKind[] = ['none', 'flag', 'card', 'scarf'];
const TEXELS = 4;
const TEX_W = 4096;

const css = new THREE.Color();
const paletteCache=new Map<string,number>(),skinStops=SKIN_TONES.map(hex=>new THREE.Color(hex));
const byte=(v:number)=>Math.round(THREE.MathUtils.clamp(v,0,1)*255);
const packed=(c:THREE.Color)=>byte(c.r)*65536+byte(c.g)*256+byte(c.b);
/** Preserve the existing linear-channel quantization, without reparsing an
 * identical hair / trouser / flag colour for thousands of seats. */
function pack(color: string): number {
  const found=paletteCache.get(color);if(found!==undefined)return found;
  css.setStyle(color, THREE.SRGBColorSpace);
  const value=packed(css);if(paletteCache.size<1024)paletteCache.set(color,value);
  return value;
}
function skinColor(t:number) {
  const x=THREE.MathUtils.clamp(t,0,1)*(skinStops.length-1),i=Math.min(Math.floor(x),skinStops.length-2);
  return packed(css.setHex(css.lerpColors(skinStops[i],skinStops[i+1],x-i).getHex()));
}
function hash01(i: number): number {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

const v3 = (a: readonly number[]) => `vec3(${a.map((x) => x.toFixed(4)).join(', ')})`;

const VERT_HEAD = /* glsl */ `
#ifdef CROWD_DETAIL
attribute vec4 aRig;
attribute vec4 aWeight;
#else
attribute float aBone;
#endif
attribute float aPart;
attribute float aVar;
attribute float aArmT;
attribute float aFan;
uniform sampler2D uFanData;
uniform float uTime;
varying float vPart;
varying float vArmT;
varying vec2 vUvC;
varying vec3 vRest;
varying float vTile;
varying vec3 vSkin;
varying vec3 vHair;
varying vec3 vPants;
varying vec3 vHat;
varying vec3 vProp;
varying float vBeard;
varying float vShoe;
varying float vWear;

vec4 fanTexel(float k) {
  // Fractional quarter marks promoted bodies and their props; identity is the integer slot.
  float i = floor(aFan) * ${TEXELS}.0 + k;
  return texelFetch(uFanData, ivec2(int(mod(i, ${TEX_W}.0)), int(floor(i / ${TEX_W}.0))), 0);
}
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 unpackLinear(float f) {
  float r = floor(f / 65536.0);
  float g = floor((f - r * 65536.0) / 256.0);
  float b = f - r * 65536.0 - g * 256.0;
  return vec3(r,g,b)/255.;
}
vec3 unpackColor(float f) {
  #ifdef CROWD_DETAIL
    // pack() quantizes THREE.Color's already-linear channels. Preserve the
    // original GLB albedo response; leave the legacy LOD shading untouched.
    return unpackLinear(f);
  #else
    return srgbToLinear(unpackLinear(f));
  #endif
}
mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }

// arm angles per pose: (pitch, outward roll, elbow) for the left and the right arm
vec3 poseArm(int pose, bool left) {
  if (pose == 1) return vec3(-2.85, 0.28, 0.25);                                     // armsUp
  if (pose == 2) return left ? vec3(-0.15, 0.12, 0.6) : vec3(-2.55, 0.32, 0.12);     // flag
  if (pose == 3) return vec3(-2.6, 0.12, 0.65);                                      // card
  if (pose == 4) return vec3(-2.62, 0.62, 0.12);                                     // scarf
  if (pose == 5) return vec3(-1.25, -0.3, 1.15);                                     // clap
  if (pose == 6) return left ? vec3(-0.08, 0.1, 0.25) : vec3(-2.8, 0.15, 0.7);      // fist
  if (pose == 7) return left ? vec3(-0.08, 0.1, 0.25) : vec3(-1.35, -0.12, 1.65);   // phone
  return vec3(-0.08, 0.1, 0.25);                                                     // rest
}
// One joint chain for rigid legacy pieces, all blended GLB influences, and the grip frames.
void moveBone(int bone, vec3 L, vec3 R, float sit, float t, float ph, inout vec3 p, inout vec3 n) {
  float side = (bone == 2 || bone == 3 || bone == 6 || bone == 7) ? 1.0 : -1.0;
  if (bone >= 2 && bone <= 5) {
    vec3 a = bone <= 3 ? L : R;
    vec3 sh = ${v3(JOINT.shoulder)}; sh.x *= side;
    vec3 el = ${v3(JOINT.elbow)}; el.x *= side;
    if (bone == 3 || bone == 5) {
      mat3 E = rotX(-a.z); p = E * (p-el) + el; n = E*n;
    }
    mat3 U = rotZ(side*a.y)*rotX(a.x); p = U*(p-sh) + sh; n = U*n;
  } else if (bone >= 6 && sit > .5) {
    vec3 hip = ${v3(JOINT.hip)}; hip.x *= side;
    vec3 knee = ${v3(JOINT.knee)}; knee.x *= side;
    if (bone == 7 || bone == 9) {
      mat3 S = rotX(1.45); p = S*(p-knee)+knee; n=S*n;
    }
    mat3 T = rotX(-1.45); p=T*(p-hip)+hip; n=T*n;
  } else if (bone == 1) {
    vec3 nk=vec3(0.,1.5,0.);
    mat3 H=rotY(sin(t*.37+ph*1.7)*.25)*rotX(sin(t*.5+ph)*.06);
    p=H*(p-nk)+nk; n=H*n;
  }
}
`;

const VERT_POSE = /* glsl */ `
  vec4 f0 = fanTexel(0.0);
  vec4 f1 = fanTexel(1.0);
  vec4 f2 = fanTexel(2.0);
  vec4 f3 = fanTexel(3.0);
  int pose = int(f2.x + 0.5);
  int motion = int(f2.y + 0.5);
  float ph = f2.z * 6.2832;
  float en = f2.w;
  float sit = f3.z;
  int prop = int(f1.w + 0.5);
  float hairStyle = f1.x;
  bool hasHat = f1.y >= 0.0;

  // optional pieces: collapse what this fan does not have
  int vr = int(aVar + 0.5);
  bool show = vr == 0
    || (vr == 1 && hairStyle > 0.5 && !hasHat)
    || (vr == 2 && hairStyle > 1.5)
    || (vr == 3 && hasHat)
    || (vr == 4 && f1.z >= 4.)
    || (vr == 10 && prop == 1) || (vr == 11 && prop == 2) || (vr == 12 && prop == 3);

  vec3 L = poseArm(pose, true);
  vec3 R = poseArm(pose, false);
  // Spectators watching the pitch don't all hang both arms at exactly the
  // same angle. Keep this deterministic across LODs; never change a prop grip.
  bool watching=pose==0 && prop==0;
  float manner=fract(f2.z*13.73);
  if(watching){
    L.y=.06+.12*fract(f2.z*21.31); R.y=.055+.13*fract(f2.z*15.47);
    L.z=.14+.26*fract(f2.z*17.53); R.z=.14+.23*fract(f2.z*23.71);
    if(manner<.28){L.x-=.19;L.z+=.81;L.y-=.13;}
    else if(manner>.65){R.x-=.15;R.z+=.91;R.y-=.12;}
  }
  bool fitted = fract(aFan) > .1;
  // Promoted sculpts have their own fitted scarf inside the body batch.
  if(vr==0 && int(aPart+.5)==${NECK_SCARF_PART} && fitted) show=false;
  // Raised arms require the opposite roll sign to a hanging arm to point OUT.
  // Keep the original distant silhouettes. The promoted body's two hands and
  // sheet use precisely these same angles, phase and hold/sway motion.
  if (fitted && (pose == 3 || pose == 4)) { L.y = -L.y; R.y = -R.y; }
  float t = uTime;
  float lift = 0.0;
  float swayZ = 0.0;
  if (motion == 1) swayZ = sin(t * 1.3 + ph) * 0.06 * en;
  if (motion == 2) { float j = max(0.0, sin(t * 11.0 + ph)); lift = j * 0.2 * en; L.x -= j * 0.25 * en; R.x -= j * 0.25 * en; }
  if (motion == 3) { lift = (sin(t * 12.4 + ph) * 0.5 + 0.5) * 0.06 * en; swayZ = sin(t * 6.2 + ph) * 0.02; }
  if (motion == 4) { float c = sin(t * 13.0 + ph) * 0.24 * en; L.y += c; R.y += c; }
  if (motion == 5) { R.y += sin(t * 6.0 + ph) * 0.6 * en; R.x += cos(t * 6.0 + ph) * 0.12 * en; }
  if (motion == 6) { R.x += sin(t * 9.5 + ph) * 0.4 * en; lift = max(0.0, sin(t * 9.5 + ph)) * 0.05 * en; }
  if (motion == 7) { float h = sin(t * 2.6 + ph) * 0.14 * en; L.x += h; R.x += h; lift = h * 0.1; }
  if (motion == 8) {
    float swing=t*(1.85+f2.z*.65)+ph;
    R.x-=.33+.12*cos(swing); R.y+=.49*sin(swing)*en;
    L.x-=.8; L.z+=.45; swayZ=.035*sin(swing);
  }
  if (motion == 0) swayZ = sin(t * 0.6 + ph) * 0.012;

  vec3 p = position;
  vec3 nrm = objectNormal;

  // waving cloth and sagging scarf, in the rest frame before the bones move them
  if (int(aPart + 0.5) == 8) {
    // a flag flies out from the pole (aArmT = distance from it) in travelling waves, ripples along
    // the pole a little, and its free end droops when the waving slackens. The normal follows the
    // wave's slope, so the cloth shades like cloth and not like a card.
    #ifdef MATCHDAY_PRINT
    // aArmT measures distance from the actual hoist, on either documented edge.
    float k=aArmT/MATCHDAY_WIDTH, phase=t*(2.5+.7*f2.z)+ph, wave=6.6*k- phase+1.25*uv.y;
    float billow=.24*sin(wave)+.08*sin(1.9*wave-.6*uv.y);
    p+=normal*(k*billow);
    p.y+=k*k*(.19+.09*cos(phase)); // down after the resting forearm rotates up
    nrm=normalize(normal+vec3(MATCHDAY_SLOPE,0.,0.)*(billow+6.6*k*(.24*cos(wave)+.152*cos(1.9*wave-.6*uv.y)))/MATCHDAY_WIDTH);
    #else
    float k = aArmT / ${FLAG_W.toFixed(3)};
    float a = 0.13 * (0.4 + en);
    float ph2 = t * 7.5 + ph + aArmT * 6.0 + position.y * 2.2;
    float w = sin(ph2) * a * k + sin(t * 11.0 + ph * 1.7 + aArmT * 11.0) * 0.025 * k;
    float dw = cos(ph2) * a * (6.0 * k + 1.0 / ${FLAG_W.toFixed(3)}) + cos(t * 11.0 + ph * 1.7 + aArmT * 11.0) * 0.025 * 11.0 * k;
    p += normal * w;
    p.y -= k * k * 0.16 * (1.1 - en);
    nrm = normalize(normal - dw * vec3(-1.0, 0.0, 0.0) * 0.8);
    #endif
  }
  if (int(aPart + 0.5) == 10) { float x = aArmT * 2.0 - 1.0; p.y -= (1.0 - x * x) * 0.06; }

  #ifdef CROWD_DETAIL
    // Seat-stable shape variation on the shared sculpts. Deform in bind
    // space so scalp/hat/brows move together and shirt/scarf fit the same waist.
    // Taper to zero at the shoulders, wrists and pelvis: posed grip and shoes
    // keep their original anchors. No extra meshes, textures or draw calls.
    float headRegion=smoothstep(1.485,1.585,p.y);
    float waist=smoothstep(.78,.97,p.y)*(1.-smoothstep(1.07,1.41,p.y))
      *(1.-smoothstep(.17,.235,abs(p.x)));
    float fullness=fract(f2.z*37.43)-.37;
    vec3 shape=vec3(1.+headRegion*(fract(f2.z*21.31)-.5)*.16+waist*fullness*.23,
      1.+headRegion*(fract(f2.z*13.93)-.5)*.075,
      1.+headRegion*(fract(f2.z*31.29)-.5)*.12+waist*fullness*.36);
    p=vec3(p.x*shape.x,1.49+(p.y-1.49)*shape.y,p.z*shape.z);
    nrm=normalize(nrm/shape);
    // The exported finger joints are baked into the Hand. Close just the
    // distal fingers when gripping a pole or making a fist; the metacarpals
    // at the shared prop anchor and the opposite hand stay in their bind pose.
    bool grip = p.x < 0. && (pose == 2 || pose == 6 || pose == 7);
    if (grip && int(aPart+.5)==0 && aArmT>1.8 && p.y<.829) {
      float lengthM=.829-p.y, radius=.026, angle=min(2.35,lengthM/radius);
      float end=lengthM-radius*angle;
      p.x+=radius*(1.-cos(angle))+end*sin(angle);
      p.y=.829-radius*sin(angle)-end*cos(angle);
      nrm=rotZ(angle)*nrm;
    }
    vec3 skinned = vec3(0.0), skinnedN = vec3(0.0);
    for (int j=0; j<4; j++) {
      if (aWeight[j] <= 0.) break;
      vec3 pt=p, nm=nrm;
      moveBone(int(aRig[j]+.5),L,R,sit,t,ph,pt,nm);
      skinned += pt*aWeight[j]; skinnedN += nm*aWeight[j];
    }
    p=skinned; nrm=skinnedN;
    // Upper half of the source hair atlas is EYEBROWS, including on bald fans.
    if (int(aPart+.5)==5 && uv.y < .5 && (hasHat || hairStyle < .5)) show=false;
  #else
    moveBone(int(aBone+.5),L,R,sit,t,ph,p,nrm);
    bool cardHeld=int(aPart+.5)==9 && pose==3;
    bool scarfHeld=int(aPart+.5)==10 && pose==4;
    if (fitted && (cardHeld || scarfHeld)) {
      vec3 lh=vec3(${JOINT.wrist[0]},${(JOINT.wrist[1]-.06).toFixed(3)},${(JOINT.wrist[2]+.005).toFixed(3)});
      vec3 rh=lh*vec3(-1.,1.,1.), dummy=vec3(0.);
      moveBone(3,L,R,sit,t,ph,lh,dummy); moveBone(5,L,R,sit,t,ph,rh,dummy);
      vec3 mid=.5*(lh+rh);
      vec3 across=lh-rh;
      float span=max(.005,length(across)); across/=span;
      vec3 clothUp=cardHeld ? rotX(-.35)*vec3(0.,1.,0.) : vec3(0.,1.,0.);
      clothUp=normalize(clothUp-dot(clothUp,across)*across);
      mat3 frame=mat3(across,clothUp,cross(across,clothUp));
      if (cardHeld) {
        p=rotX(.35)*(p-vec3(0.,2.08,.12));
        p.y+=.14; p.x*=span/.63; // 3.5 cm inset from each side
        nrm=rotX(.35)*nrm;
      } else {
        p-=vec3(0.,2.02,.06); p.x*=span/1.13; // 6 cm inset from each end
      }
      p=frame*p+mid; nrm=frame*nrm;
    }
  #endif
  if(watching && sit<.5){
    // Shift weight above the planted feet, with a small independent turn
    // through the waist. The clothes, head and shoulders follow together.
    float upper=smoothstep(.70,1.42,p.y);
    mat3 twist=rotY((manner-.5)*.37*upper);
    p=twist*p;nrm=twist*nrm;
    p.x+=(fract(f2.z*19.79)-.5)*.075*upper;
  }
  // whole body: sway, sit down, jump, stand in front of the seat / sit on it
  mat3 B = rotZ(swayZ);
  vec3 pivot = vec3(0.0, 0.0, 0.0);
  p = B * (p - pivot) + pivot;
  if (sit > 0.5) p += vec3(0.0, -0.42, -0.16);
  else if(sit >= 0.) p.z += 0.14; // ticket pin → ahead of chair; stairs are already foot positions
  p.y += lift;
  // body size
  float hs = f3.x;
  float bw = f3.y;
  p = vec3(p.x * bw, p.y, p.z * mix(1.0, bw, 0.6)) * hs;
  if (!show) p = vec3(0.0);
  #ifdef CROWD_DETAIL
    objectNormal = normalize((B*nrm)/vec3(bw,1.,mix(1.,bw,.6)));
  #else
    objectNormal = normalize(B*nrm);
  #endif

  vPart = aPart;
  vArmT = aArmT;
  vUvC = uv;
  vRest = position;
  vTile = f0.x;
  vSkin = vTile < 0. ? unpackLinear(f0.y) : unpackColor(f0.y);
  vHair = unpackColor(f0.z);
  vPants = unpackColor(f0.w);
  vHat = hasHat ? unpackColor(f1.y) : vec3(0.0);
  vProp = unpackColor(f3.w);
  vBeard = mod(f1.z,2.);
  vWear = floor(f1.z/2.);
  vShoe = fract(aFan * 0.618) > 0.6 ? 0.85 : 0.08;
`;

const FRAG_HEAD = /* glsl */ `
uniform sampler2D uAtlas;
uniform sampler2D uWearMap;
uniform float uWearReady;
uniform float uFlagGlow;
uniform vec4 uSleeves[32];
varying float vPart;
varying float vArmT;
varying vec2 vUvC;
varying vec3 vRest;
varying float vTile;
varying vec3 vSkin;
varying vec3 vHair;
varying vec3 vPants;
varying vec3 vHat;
varying vec3 vProp;
varying float vBeard;
varying float vShoe;
varying float vWear;
vec3 torsoPrint(float tile, vec2 uv) {
  vec2 grid=vec2(8.,4.), cell=vec2(mod(tile,8.),3.-floor(tile/8.));
  // Both ends meet in the middle of the back emblem. Skip just half a
  // texel at each edge; don't let a 1→0 jump select a blurry mip.
  float inset=.5*grid.x/float(textureSize(uAtlas,0).x);
  vec2 dx=dFdx(uv), dy=dFdy(uv);
  dx.x-=round(dx.x); dy.x-=round(dy.x);
  uv.x=clamp(fract(uv.x),inset,1.-inset);
  return textureGrad(uAtlas,(cell+uv)/grid,dx/grid,dy/grid).rgb;
}
vec3 hatAlbedo() {
  if (uWearReady<.5 || mod(vWear,2.)<.5) return vHat;
  // Both native and sculpted crowns have +Z (the forehead) at sphere U=.25.
  return texture2D(uWearMap,vec2(fract(vUvC.x+.25),.503+.494*clamp(vUvC.y,0.,1.))).rgb;
}
vec3 scarfAlbedo() {
  if (uWearReady<.5) return mod(floor(vUvC.x*11.),2.)<.5 ? vec3(.54,.012,.025) : vec3(.85);
  float band=floor(vWear/2.)>1.5 ? 0. : .25;
  return texture2D(uWearMap,vec2(clamp(vUvC.x,.001,.999),band+.004+.242*vUvC.y)).rgb;
}
`;

const FRAG_COLOR = /* glsl */ `
  int part = int(vPart + 0.5);
  vec3 col = vSkin;
  if (part == 1) {
    if (vTile < 0.) {
      // The procedural trunk includes the pelvis. Jeans cover it up to
      // the waist; above it the torso shares the face and both arms' skin.
      if (vUvC.y < .20) col = vPants * (vUvC.y > .16 ? .78 : 1.);
    } else if (vUvC.y < 0.11) col = vPants;
    else {
      col=torsoPrint(floor(vTile+.5),vec2(vUvC.x,clamp(vUvC.y,.02,.98)));
    }
  } else if (part == 2 && vTile >= 0.) {
    vec4 sl = uSleeves[int(floor(vTile + 0.5))];
    col = vArmT < sl.w ? sl.rgb : vSkin;
  } else if (part == 3) col = vPants;
  else if (part == 4) col = vec3(vShoe);
  else if (part == 5) col = vHair;
  else if (part == 6) col = hatAlbedo();
  else if (part == ${NECK_SCARF_PART}) col = scarfAlbedo();
  else if (part == 7) col = vec3(0.32, 0.29, 0.25);
  #ifdef MATCHDAY_PRINT
  else if (part == 8) {
    col=texture2D(uFlagPrint,vUvC).rgb;
    if(!gl_FrontFacing)col=mix(col,vec3(.55),.12); // mirrored ink showing through thin cloth
  }
  #endif
  else if (part == 8 || part == 9) col = vProp;
  else if (part == 10) col = mod(floor(vArmT * 9.0), 2.0) < 0.5 ? vProp : vec3(0.85);
  else if (part == 11) {
    // face, drawn in the head's rest frame (front = +z)
    vec3 q = vRest - ${v3(JOINT.head)};
    if (q.z > 0.035) {
      vec2 e = vec2(abs(q.x) - 0.031, q.y - 0.016) / vec2(0.012, 0.0068);
      if (dot(e, e) < 1.0) col = vec3(0.04, 0.03, 0.025);
      if (abs(q.y - 0.036) < 0.0045 && abs(abs(q.x) - 0.032) < 0.017) col = vHair * 0.8;
      if (abs(q.y + 0.05) < 0.004 && abs(q.x) < 0.021) col = vSkin * vec3(0.62, 0.42, 0.4);
      if (abs(q.x) < 0.011 && q.y < 0.01 && q.y > -0.028) col *= 0.93;
    }
    if (vBeard > 0.5 && q.y < -0.03 && q.z > 0.0 && !(abs(q.y + 0.05) < 0.004 && abs(q.x) < 0.021)) col = mix(col, vHair, 0.7);
  }
  diffuseColor.rgb = col;
`;

// Embedded texture UVs stay on the original sculpt. Only kit artwork uses the
// stadium's cylindrical coordinates, computed per fragment across the rear seam.
const DETAIL_HEAD = /* glsl */ `
uniform sampler2D uFaceMap, uEyeMap, uHairMap, uShirtMap, uPantsMap, uShoeMap;
uniform vec3 uComplexion, uModelShoes, uEyeCenter;
`;
const DETAIL_COLOR = /* glsl */ `
  int part = int(vPart + .5);
  // The skin map is normalized to this particular photographed complexion.
  // Mixing almost-white linear light into a dark base bleaches lips/eyelids.
  // Geometric tinting preserves its chroma and the seat's own colour variation.
  vec3 skin = vTile < 0. ? vSkin : exp(mix(log(max(vSkin,vec3(.004))),log(max(uComplexion,vec3(.004))),.78));
  vec3 col=skin;
  if (part==0) {
    col = skin * texture2D(uFaceMap,vUvC).rgb;
    if (vBeard>.5 && vArmT<0.) {
      vec3 cheek=vRest-uEyeCenter;
      float jaw=smoothstep(.068,.10,-cheek.y+.47*abs(cheek.x));
      jaw*=smoothstep(-.075,-.036,cheek.z)*smoothstep(-.145,-.099,cheek.y);
      // Stubble changes the reflectance of skin, it isn't an opaque painted
      // beard with a pale hole cut out around the mouth.
      col*=mix(vec3(1.),vec3(.72,.68,.66)+.22*min(vHair,vec3(.7)),jaw);
    }
    if (vTile>=0. && vArmT>=0.) {
      vec4 sleeve=uSleeves[int(vTile+.5)];
      if (vArmT<sleeve.w) col=sleeve.rgb;
    }
  } else if (part==1 || part==12) {
    vec4 sleeve=uSleeves[int(max(0.,vTile)+.5)];
    float u=.5+atan(vRest.x,vRest.z)/6.2831853;
    float v=clamp((vRest.y-.86)/.64,.015,.985);
    col=torsoPrint(vTile,vec2(u,v));
    col=mix(col,sleeve.rgb,smoothstep(.15,.23,abs(vRest.x)));
    if(part==1) col*=texture2D(uShirtMap,vUvC).rgb;
    else col*=.83;
  } else if (part==3) col=vPants*texture2D(uPantsMap,vUvC).rgb;
  else if (part==4) col=uModelShoes*texture2D(uShoeMap,vUvC).rgb;
  else if (part==5) {
    vec4 hair=texture2D(uHairMap,vUvC);
    if (hair.a<.39) discard;
    // Brow strands are generally less opaque than dense scalp hair, and
    // even a black haircut reflects some light from individual locks.
    col=(vUvC.y>.5 ? mix(skin,vHair,.85) : max(vHair,vec3(.014,.010,.008)))*hair.rgb;
  } else if (part==13) {
    vec3 eye=texture2D(uEyeMap,vUvC).rgb;
    float lid=smoothstep(.001,.009,vRest.y-uEyeCenter.y);
    col=eye*vec3(.77,.70,.65)*(1.-.33*lid);
  }
  else if (part==6) col=hatAlbedo();
  else if (part==${NECK_SCARF_PART}) col=scarfAlbedo();
  diffuseColor.rgb=col;
`;

export interface CrowdLayer {
  /** All crowd meshes (detailed/near/far bodies, props); add this to the scene. */
  group: THREE.Group;
  /** Changes when the visible cast/LOD changes (including asynchronous model installation). */
  readonly revision: number;
  /** Each mesh with the material that draws its posed shape into the AO pass (render/scene.ts setAOStandIn). */
  aoStandIns: [THREE.Mesh, THREE.Material][];
  /** Replace the whole crowd. */
  setFans(fans: Fan[],stairs?:readonly StairSupporter[]): void;
  /** Change one fan in place (by its index in the last setFans list); call commit() after. */
  updateFan(k: number, fan: Fan): void;
  /** Apply and commit a stroke of replacement fans, keyed by ticket-list index (not seat id). */
  updateFans(changes: ReadonlyMap<number, Fan>): void;
  commit(): void;
  fans(): readonly Fan[];
  /** Unticketed standing extras, drawn through the SAME LOD batches and detail budget. */
  stairFans():readonly StairSupporter[];
  /** Pass the camera for frustum-aware detailed seats. A position alone uses proximity only. */
  update(time: number, camera: THREE.Camera | THREE.Vector3, singleLensPixelHeight?: number): void;
  /** Floodlit night: flags glow with the light passing through them. */
  setNight(night: boolean): void;
  dispose(): void;
}

/** Light passing through a flag's thin cloth (floodlights behind it at night), as emission × its colour. */
const FLAG_GLOW = { day: 0.03, night: 0.16 };

/** Fans closer than this to the camera get the full body; the rest the low-detail one. */
const NEAR_M = 42;
/** Independent of stadium capacity. Both sculpt families share this cap;
 * adding the summer wardrobe does not add seats or CPU bone updates. */
export const DETAILED_BUDGET = 80;
const DETAIL_RADIUS = 15;
const SUMMER_BATCH = 6;

export function buildCrowd(store: SeatStore, atlas: OutfitAtlas = buildOutfitAtlas(), flags:MatchdayFlag[]=[], stairCapacity=0): CrowdLayer {
  const capacity=store.count+stairCapacity;
  const rows = Math.ceil((capacity * TEXELS) / TEX_W);
  const data = new Float32Array(TEX_W * rows * 4);
  const tex = new THREE.DataTexture(data, TEX_W, rows, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  const uniforms = {
    uFanData: { value: tex },
    uTime: { value: 0 },
    uAtlas: { value: atlas.texture },
    uWearMap: {value:null as THREE.Texture|null},
    uWearReady: {value:0},
    uSleeves: { value: Array.from({ length: 32 }, (_, i) => new THREE.Vector4().fromArray(atlas.sleeves, i * 4)) },
    uFlagGlow: { value: FLAG_GLOW.day },
  };
  function materials(detail = false, flag?:MatchdayFlag) {
    const source = {
      uFaceMap:{value:null as THREE.Texture|null}, uHairMap:{value:null as THREE.Texture|null},
      uEyeMap:{value:null as THREE.Texture|null}, uShirtMap:{value:null as THREE.Texture|null},
      uPantsMap:{value:null as THREE.Texture|null}, uShoeMap:{value:null as THREE.Texture|null},
      uModelShoes:{value:new THREE.Color()}, uComplexion:{value:new THREE.Color()}, uEyeCenter:{value:new THREE.Vector3()},
    };
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
    const aoMat = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
    for (const material of [mat,aoMat]) {
      material.customProgramCacheKey = () => `native-crowd-v6-${detail}-${flag?.width??0}-${flag?.hoist??''}-${material.type}`;
      material.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, uniforms, detail?source:{});
        if(flag) {
          sh.uniforms.uFlagPrint={value:flag.texture};
          sh.vertexShader=`#define MATCHDAY_PRINT\n#define MATCHDAY_WIDTH ${flag.width.toFixed(4)}\n#define MATCHDAY_SLOPE ${flag.hoist==='left'?'-1.0':'1.0'}\n`+sh.vertexShader;
          if(material===mat)sh.fragmentShader='#define MATCHDAY_PRINT\nuniform sampler2D uFlagPrint;\n'+sh.fragmentShader;
        }
        sh.vertexShader = (detail?'#define CROWD_DETAIL\n':'') + sh.vertexShader
          .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
          .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${VERT_POSE}`)
          .replace('#include <begin_vertex>', 'vec3 transformed = p;');
        if (material===mat) {
          sh.fragmentShader=sh.fragmentShader
            .replace('#include <common>', `#include <common>\n${FRAG_HEAD}\n${detail?DETAIL_HEAD:''}`)
            .replace('#include <color_fragment>', `#include <color_fragment>\n${detail?DETAIL_COLOR:FRAG_COLOR}`);
          if (!detail) sh.fragmentShader=sh.fragmentShader
            .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  if (int(vPart + 0.5) == 8) roughnessFactor = 0.5;')
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  if (int(vPart + 0.5) == 8) totalEmissiveRadiance += diffuseColor.rgb * uFlagGlow;');
        } else if (detail) {
          sh.fragmentShader='varying vec2 vUvC; varying float vPart; uniform sampler2D uHairMap;\n'+sh.fragmentShader
            .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif(int(vPart+.5)==5 && texture2D(uHairMap,vUvC).a<.39) discard;');
        }
      };
    }
    return {mat,aoMat,source};
  }
  const native = materials();
  const aoStandIns: [THREE.Mesh, THREE.Material][] = [];

  const group = new THREE.Group();
  group.name = 'crowd';
  function part(name: string, geo: THREE.BufferGeometry, capacity: number, pair=native) {
    const mesh = new THREE.InstancedMesh(geo, pair.mat, capacity);
    mesh.name = `crowd-${name}`;
    mesh.count = 0;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const aFan = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    aFan.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFan', aFan);
    group.add(mesh);
    aoStandIns.push([mesh, pair.aoMat]);
    return { mesh, aFan };
  }
  const near = part('near', buildFanGeometry(1), capacity);
  const far = part('far', buildFanGeometry(0), capacity);
  const horizon = part('horizon',buildHorizonFan(),capacity);
  // Register stable colour/AO mesh pairs before the async geometry
  // arrives so the host can register its AO pass just once during startup.
  const detail = Array.from({length:SUMMER_BATCH+1},(_,i)=>{
    const pair=materials(true), batch=part(i===SUMMER_BATCH?'summer':`detailed-${i+1}`,new THREE.BufferGeometry(),DETAILED_BUDGET,pair);
    batch.mesh.visible=false;
    return {...batch,...pair};
  });
  const props = {
    flag: part('flags', buildPropGeometry('flag'), capacity),
    card: part('cards', buildPropGeometry('card'), capacity),
    scarf: part('scarves', buildPropGeometry('scarf'), capacity),
  };
  const prints=new Map(flags.map(f=>{
    const pair=materials(false,f), batch=part(`matchday-flag:${f.asset}`,buildPropGeometry('flag',f),f.holders.size,pair);
    batch.mesh.userData.asset=f.asset;
    return [f.asset,{...batch,...pair,flag:f}];
  }));
  const printFor=(f:Fan)=>{
    const p=f.prop==='flag' && f.flagAsset ? prints.get(f.flagAsset) : undefined;
    return p?.flag.holders.has(f.seat) ? p : undefined;
  };
  const wornScarves = part('neck-scarves',buildNeckScarfGeometry(),capacity);

  let current: Fan[] = [], revision=0;
  let tickets:Fan[]=[], stairFans:readonly StairSupporter[]=[];
  const releaseWear=loadAccessoryWear(texture=>{
    uniforms.uWearMap.value=texture; uniforms.uWearReady.value=1; revision++;
  });
  /** slot (data-texture index) per present fan, its world matrix and seat position */
  let slots: number[] = []; // fan list index per slot
  let mats = new Float32Array(0);
  const slotOf = new Map<number, number>();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  const lodAt = new THREE.Vector3(Infinity, 0, 0);
  const cells=new VisibleCells();
  let horizonDistance=Infinity;
  let baseNear: number[] = [];
  let selected = new Map<number, number>(); // data slot → model
  const propIndex = new Int32Array(capacity);
  const wearIndex = new Int32Array(capacity);
  const sources: Partial<Record<DetailFamily,ReturnType<typeof acquireDetailedBodies>>> = {};
  const state: Record<DetailFamily,'idle'|'loading'|'ready'|'failed'> = {clothed:'idle',summer:'idle'};
  let disposed=false, dirty=true;
  const eye = new THREE.Vector3(), lastEye = new THREE.Vector3(Infinity,0,0);
  const rotation=new THREE.Quaternion(), lastRotation=new THREE.Quaternion();
  const clip=new THREE.Matrix4(), frustum=new THREE.Frustum(), sphere=new THREE.Sphere();
  let lastFovX=0,lastFovY=0,lastCheck=-Infinity;

  function write(k: number, f: Fan, onStair=false) {
    // Unknown/custom ids must not silently acquire a fabricated club crest.
    const tile = atlas.tiles.get(f.outfit) ?? atlas.tiles.get('red-tee') ?? atlas.tiles.values().next().value!;
    const o = k * TEXELS * 4;
    // Skin is a material, not a kit tile. Keep all existing atlas slots and
    // four-texel persona layouts intact (including flags, hats and scarves).
    data[o + 0] = f.outfit==='bare-torso' ? -1 : tile.first + (f.seat % tile.count);
    data[o + 1] = skinColor(f.skin);
    data[o + 2] = pack(HAIR_COLORS[f.hairColor] ?? f.hairColor);
    data[o + 3] = pack(PANTS_COLORS[f.pants] ?? f.pants);
    data[o + 4] = f.hair === 'bald' ? 0 : f.hair === 'short' ? 1 : 2;
    data[o + 5] = f.hat ? pack(HAT_COLORS[f.hat] ?? f.hat) : -1;
    data[o + 6] = Number(f.beard) + (f.hat==='red' && f.beanie==='uhta' ? 2 : 0)
      + (f.neckScarf==='graffiti' ? 4 : f.neckScarf==='lyric' ? 8 : 0);
    data[o + 7] = Math.max(0, PROPS.indexOf(f.prop));
    data[o + 8] = Math.max(0, POSES.indexOf(f.pose));
    data[o + 9] = Math.max(0, MOTIONS.indexOf(f.motion));
    data[o + 10] = hash01(f.seat);
    data[o + 11] = f.energy;
    data[o + 12] = f.height / 1.75;
    data[o + 13] = f.build;
    data[o + 14] = onStair ? -1 : f.stance === 'sit' ? 1 : 0;
    data[o + 15] = pack(f.propColor);
  }

  function fill(target: { mesh: THREE.InstancedMesh; aFan: THREE.InstancedBufferAttribute }, list: number[], marked=false) {
    const arr = target.mesh.instanceMatrix.array as Float32Array;
    list.forEach((slot, k) => {
      // Avoid allocating a typed-array view per visible seat while panning.
      for(let j=0,from=slot*16,to=k*16;j<16;j++)arr[to+j]=mats[from+j];
      target.aFan.setX(k, slot + (marked && selected.has(slot) ? .25 : 0));
    });
    target.mesh.count = list.length;
    if (list.length) {
      target.mesh.instanceMatrix.clearUpdateRanges();
      target.mesh.instanceMatrix.addUpdateRange(0,list.length*16);
      target.mesh.instanceMatrix.needsUpdate = true;
      target.aFan.clearUpdateRanges();
      target.aFan.addUpdateRange(0,list.length);
      target.aFan.needsUpdate = true;
    }
  }

  function assignProps() {
    const lists: Record<string, number[]> = { flag: [], card: [], scarf: [] };
    const printed=new Map([...prints.keys()].map(id=>[id,[] as number[]]));
    const worn:number[]=[];
    slots.forEach((fi, slot) => {
      const p = current[fi].prop;
      if(current[fi].neckScarf) {wearIndex[slot]=worn.length;worn.push(slot);}
      if (p !== 'none') {
        const design=printFor(current[fi]), list=design ? printed.get(design.flag.asset)! : lists[p];
        propIndex[slot]=list.length;list.push(slot);
      }
    });
    for (const k of ['flag', 'card', 'scarf'] as const) fill(props[k], lists[k],true);
    for (const [id,batch] of prints)fill(batch,printed.get(id)!,true);
    fill(wornScarves,worn,true);
  }

  function markProp(slot:number,on:boolean) {
    if(current[slots[slot]].neckScarf) {
      const attr=wornScarves.aFan,i=wearIndex[slot];
      attr.setX(i,slot+(on?.25:0));attr.addUpdateRange(i,1);attr.needsUpdate=true;
    }
    const p=current[slots[slot]].prop;
    if(p==='none') return;
    const attr=(printFor(current[slots[slot]])??props[p]).aFan, i=propIndex[slot];
    attr.setX(i,slot+(on?.25:0)); attr.addUpdateRange(i,1); attr.needsUpdate=true;
  }
  function install(models:DetailedBody[],family:DetailFamily) {
    if(disposed) return;
    models.forEach((b,i)=>{
      const batch=detail[family==='summer'?SUMMER_BATCH:i],u=batch.source;
      // Separate WebGL geometry ownership among live stadiums; each holds
      // just one copy per model, irrespective of how many seats use it.
      batch.mesh.geometry.dispose();
      batch.mesh.geometry=b.geometry.clone();
      batch.mesh.geometry.setAttribute('aFan',batch.aFan);
      u.uFaceMap.value=b.maps.Skin; u.uHairMap.value=b.maps.Hair; u.uEyeMap.value=b.maps.Eyes;
      u.uPantsMap.value=b.maps.Pants; u.uShoeMap.value=b.maps.Shoes; u.uShirtMap.value=b.maps.Shirt??null;
      u.uModelShoes.value.copy(b.shoes); u.uComplexion.value.copy(b.complexion); u.uEyeCenter.value.copy(b.eyes);
    });
    state[family]='ready'; dirty=true;
  }
  function requestDetails(family:DetailFamily) {
    state[family]='loading';
    void import('./detailed-body').then(mod=>{
      if(disposed) return;
      const source=sources[family]=mod.acquireDetailedBodies(family);
      return source.ready.then(models=>install(models,family));
    }).catch(error=>{
      state[family]='failed';
      console.warn('Native detailed supporters unavailable; keeping existing crowd LOD.',error);
    });
  }

  function selectDetails(camera:THREE.Camera | undefined, baseChanged:boolean) {
    if(camera) frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const candidates: {slot:number;score:number}[]=[];
    for(const slot of baseNear) {
      const f=current[slots[slot]];
      if(f.height<=0) continue; // masked by another layer
      const i=slot*16;
      sphere.center.set(mats[i+12],mats[i+13]+f.height*(f.stance==='sit'?.37:.56),mats[i+14]);
      const dist=sphere.center.distanceToSquared(eye);
      if(dist>DETAIL_RADIUS**2) continue;
      sphere.radius=f.height*.64;
      if(camera && !frustum.intersectsSphere(sphere)) continue;
      candidates.push({slot,score:dist*(selected.has(slot)?.86:1)});
    }
    candidates.sort((a,b)=>a.score-b.score || a.slot-b.slot);
    const next=new Map<number,number>();
    for(let i=0;i<Math.min(candidates.length,DETAILED_BUDGET);i++) {
      const {slot}=candidates[i],f=current[slots[slot]],u=hash01(f.seat+19);
      const family=f.outfit==='bare-torso'?'summer':'clothed';
      if(state[family]==='idle') requestDetails(family);
      if(state[family]!=='ready') continue; // keep procedural bodies until their own family is ready
      if(family==='summer') { next.set(slot,SUMMER_BATCH);continue; }
      const tile=data[slot*TEXELS*4],longSleeve=atlas.sleeves[tile*4+3]>1;
      const model=f.hair==='long' ? (u<.52?2:4) : longSleeve && u<.66 ? 3 :
        u<.33?0:u<.67?1:5;
      next.set(slot,model);
    }
    const changed=next.size!==selected.size || [...next].some(([s,model])=>selected.get(s)!==model);
    if(changed) {
      revision++;
      for(const slot of selected.keys()) if(!next.has(slot)) markProp(slot,false);
      for(const slot of next.keys()) if(!selected.has(slot)) markProp(slot,true);
      selected=next;
      const byModel=detail.map(()=>[] as number[]);
      for(const [s,model] of next) byModel[model].push(s);
      detail.forEach((batch,i)=>{
        fill(batch,byModel[i],true);
        batch.mesh.visible=byModel[i].length>0;
      });
    }
    if(changed || baseChanged) fill(near,baseNear.filter(slot=>!next.has(slot)));
  }

  function assignLod(cam: THREE.Vector3) {
    lodAt.copy(cam);
    const n: number[] = [];
    const f: number[] = [];
    const h:number[]=[];
    const r2 = NEAR_M * NEAR_M;
    const h2=horizonDistance*horizonDistance;
    cells.forEachVisible(slot=>{
      const dx = mats[slot * 16 + 12] - cam.x;
      const dy = mats[slot * 16 + 13] - cam.y;
      const dz = mats[slot * 16 + 14] - cam.z;
      const d2=dx*dx+dy*dy+dz*dz;
      (d2<r2?n:d2>h2?h:f).push(slot);
    });
    baseNear=n;
    fill(far, f);
    fill(horizon,h);
  }

  function setFans(fans: Fan[],stairs:readonly StairSupporter[]=[]) {
    if(stairs.length>stairCapacity)throw Error('Stair cast exceeds the surveyed positions');
    revision++;
    tickets=fans;stairFans=stairs;
    current=stairs.length?fans.concat(stairs.map(s=>s.fan)):fans;
    slots = [];
    selected.clear();
    for(const batch of detail) { batch.mesh.count=0;batch.mesh.visible=false; }
    dirty=true;
    slotOf.clear();
    current.forEach((f, idx) => {
      if (!f.present) return;
      slotOf.set(idx, slots.length);
      slots.push(idx);
    });
    mats = new Float32Array(slots.length * 16);
    slots.forEach((fi, slot) => {
      const mark=fi>=tickets.length?stairs[fi-tickets.length].mark:undefined;
      if(mark){
        q.setFromAxisAngle(up,Math.atan2(...mark.facing));
        pos.fromArray(mark.position);
      }else{
        const i=current[fi].seat;
        q.setFromAxisAngle(up, Math.atan2(store.facing[i * 2], store.facing[i * 2 + 1]));
        pos.set(store.position[i * 3], store.position[i * 3 + 1], store.position[i * 3 + 2]);
      }
      m.compose(pos, q, one).toArray(mats, slot * 16);
      write(slot, current[fi],!!mark);
    });
    cells.reset(mats);
    tex.needsUpdate = true;
    assignProps();
    if (Number.isFinite(lodAt.x)) {
      assignLod(lodAt);
      fill(near,baseNear);
    }
  }

  function detailChanged(prev: Fan, fan: Fan) {
    return fan.height!==prev.height || fan.hair!==prev.hair || fan.outfit!==prev.outfit || fan.stance!==prev.stance;
  }
  function commit() { tex.needsUpdate = true; revision++; }

  function updateFans(changes: ReadonlyMap<number, Fan>) {
    if (!changes.size) return;
    // A changed physical cast invalidates every slot-based index. Install the
    // entire stroke before repacking, including all untouched stair supporters.
    for (const [k, fan] of changes) {
      const prev = tickets[k];
      if (prev && (fan.present !== slotOf.has(k) || (fan.present && fan.seat !== prev.seat))) {
        for (const [i, replacement] of changes) if (tickets[i]) tickets[i] = replacement;
        return setFans(tickets, stairFans); // already commits the texture and revision
      }
    }

    type Batch = ReturnType<typeof part>;
    const ranges = new Map<Batch, {first: number; last: number}>();
    function put(batch: Batch, indices: Int32Array, i: number, slot: number) {
      indices[slot] = i;
      const arr = batch.mesh.instanceMatrix.array;
      for (let j=0; j<16; j++) arr[i*16+j] = mats[slot*16+j];
      batch.aFan.setX(i, slot + (selected.has(slot) ? .25 : 0));
      const range = ranges.get(batch);
      if (range) { range.first = Math.min(range.first,i); range.last = Math.max(range.last,i); }
      else ranges.set(batch,{first:i,last:i});
    }
    function transfer(slot: number, indices: Int32Array, from?: Batch, to?: Batch) {
      if (from === to) return;
      if (from) {
        // Swap the tail into the hole, retaining its reverse index for the
        // next stroke (or markProp when the detail LOD changes).
        const hole = indices[slot], last = --from.mesh.count;
        if (hole !== last) put(from,indices,hole,Math.floor(from.aFan.getX(last)));
      }
      if (to) put(to,indices,to.mesh.count++,slot);
    }
    const handBatch = (f: Fan) => f.prop === 'none' ? undefined : printFor(f) ?? props[f.prop];
    let written = false;
    for (const [k, fan] of changes) {
      const prev = tickets[k];
      if (!prev) continue; // never address stairs through the ticket API
      tickets[k] = current[k] = fan;
      const slot = slotOf.get(k);
      if (slot === undefined) continue;
      write(slot, fan);
      written = true;
      if (prev.prop !== fan.prop || prev.flagAsset !== fan.flagAsset)
        transfer(slot,propIndex,handBatch(prev),handBatch(fan));
      if (!!prev.neckScarf !== !!fan.neckScarf)
        transfer(slot,wearIndex,prev.neckScarf ? wornScarves : undefined,fan.neckScarf ? wornScarves : undefined);
      if (detailChanged(prev,fan)) dirty = true;
    }
    for (const [batch,{first,last}] of ranges) {
      const count = last-first+1;
      batch.mesh.instanceMatrix.addUpdateRange(first*16,count*16);
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.aFan.addUpdateRange(first,count);
      batch.aFan.needsUpdate = true;
    }
    if (written) commit();
  }

  return {
    group,
    get revision(){return revision;},
    aoStandIns,
    setFans,
    updateFan(k, fan) {
      if(k<0 || k>=tickets.length)return;
      const prev = current[k];
      tickets[k]=current[k]=fan;
      const s = slotOf.get(k);
      if (s === undefined || fan.present !== prev.present || fan.seat !== prev.seat) return setFans(tickets,stairFans);
      write(s, fan);
      if (fan.prop !== prev.prop || fan.flagAsset!==prev.flagAsset || fan.neckScarf !== prev.neckScarf) assignProps();
      if(detailChanged(prev,fan)) dirty=true;
    },
    updateFans,
    commit,
    fans: () => tickets,
    stairFans:()=>stairFans,
    update(time, cam, singleLensPixelHeight=0) {
      uniforms.uTime.value = time;
      const camera=cam instanceof THREE.Camera ? cam : undefined;
      if(camera) {camera.getWorldPosition(eye);camera.getWorldQuaternion(rotation);}
      else eye.copy(cam as THREE.Vector3);
      const cellsChanged=cells.update(singleLensPixelHeight?camera:undefined);
      const fx=camera?.projectionMatrix.elements[0]??0,fy=camera?.projectionMatrix.elements[5]??0;
      // Conservative even at the edge of a wide lens; panorama/fixtures keep
      // the original distant mesh. Film/retina pixel sizes use the actual buffer.
      const cutoff=singleLensPixelHeight&&camera instanceof THREE.PerspectiveCamera
        ? singleLensPixelHeight*fy*2/24*Math.hypot(1,1/fx,1/fy)+3 : Infinity;
      const baseChanged=cellsChanged||eye.distanceToSquared(lodAt)>9||cutoff!==horizonDistance;
      horizonDistance=cutoff;
      if(baseChanged) assignLod(eye);
      const travel=eye.distanceToSquared(lastEye), turn=camera?Math.abs(rotation.dot(lastRotation)):1;
      const now=performance.now();
      if(baseChanged || dirty || turn<.98 || fx!==lastFovX || fy!==lastFovY ||
        (now-lastCheck>120 && (travel>.32**2 || turn<.9997))) {
        selectDetails(camera,baseChanged);
        dirty=false;lastEye.copy(eye);lastRotation.copy(rotation);lastFovX=fx;lastFovY=fy;lastCheck=now;
      }
    },
    setNight(night) {
      uniforms.uFlagGlow.value = night ? FLAG_GLOW.night : FLAG_GLOW.day;
    },
    dispose() {
      disposed=true;
      group.traverse(o=>{if(o instanceof THREE.InstancedMesh){o.geometry.dispose();o.dispose();}});
      for(const pair of [native,...detail,...prints.values()]) {pair.mat.dispose();pair.aoMat.dispose();}
      for(const f of flags) f.texture.dispose();
      for(const source of Object.values(sources))source.release();
      releaseWear();
      tex.dispose();
      atlas.texture.dispose();
    },
  };
}
