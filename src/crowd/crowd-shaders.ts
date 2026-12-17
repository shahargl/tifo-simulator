/** Shared native crowd material programs. Colour, AO and terrace shadow passes
 * use the same vertex deformation and four-texel persona layout. */
import * as THREE from 'three';
import { FLAG_W, FLAG_POLE_DIR, TERRACE_FLAG, JOINT } from './body';
import { NECK_SCARF_PART } from './accessories';
import { MOTIONS, TEXELS, TEX_W } from './fan-data';
import type { MatchdayFlag } from './matchday-flags';
import { ATLAS_COLS, ATLAS_ROWS, ATLAS_SLOTS, type OutfitAtlas } from './outfits';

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
uniform float uPrintTime;
uniform vec2 uPrintRaise;
uniform vec3 uCheck;
#if defined(CROWD_COLOR) || defined(CROWD_DETAIL)
varying float vPart;
varying vec2 vUvC;
#endif
#ifdef CROWD_COLOR
varying float vArmT;
varying vec3 vRest;
#ifdef CROWD_DETAIL
varying float vTile;
varying vec3 vSkin;
varying vec3 vHair;
varying vec3 vPants;
varying vec3 vHat;
varying float vBeard;
varying float vWear;
varying float vDye;
#else
varying vec3 vCol;
varying vec3 vAlt;
varying vec4 vMeta; // tile, beard, wear, dye
#endif
#endif

vec4 fanTexel(float k) {
  // Fractional quarter marks promoted bodies and their props; identity is the integer slot.
  float i = floor(aFan) * ${TEXELS}.0 + k;
  return texelFetch(uFanData, ivec2(int(mod(i, ${TEX_W}.0)), int(floor(i / ${TEX_W}.0))), 0);
}
#ifdef CROWD_COLOR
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
#endif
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
  vec4 f1 = fanTexel(1.0);
  vec4 f2 = fanTexel(2.0);
  vec4 f3 = fanTexel(3.0);
  int pose = int(f2.x + 0.5);
  int motion = int(f2.y + 0.5);
  float ph = f2.z * 6.2832;
  float en = f2.w;
  float sit = f3.z;
  int prop = int(f1.w + 0.5);
  float hairStyle = mod(f1.x,4.);
  bool bucket = mod(f1.x,8.) >= 4.;
  bool loose = f1.x >= 8.;
  bool hasHat = f1.y >= 0.0;

  // optional pieces: collapse what this fan does not have
  int vr = int(aVar + 0.5);
  bool show = vr == 0
    || (vr == 1 && hairStyle > 0.5 && !hasHat)
    || (vr == 2 && hairStyle > 1.5)
    || (vr == 3 && hasHat && !bucket)
    || (vr == 4 && (mod(f1.z,16.) >= 4. || f1.z >= 256.))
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
  // Slightly different tempos, even for two neighbours doing the same gesture.
  float t = loose ? uTime*(.78+.44*fract(f2.z*41.37)) : uTime;
  // Neighbours chant together without locking the flags' slower sway or
  // the head turns to the beat. Seat space keeps the phase stable on zoom.
  vec3 seatPos = instanceMatrix[3].xyz;
  float standWave = 0.055 * (seatPos.x + seatPos.z);
  float wph = ph + standWave;
  float chant = 0.;
  if(loose){
    float delay=.65*sin(dot(seatPos,vec3(.28,.41,-.23))) + 1.6*(f2.z-.5);
    chant=sin(uTime*11.+delay+.34*sin(t*1.4+ph));
  }
  float lift = 0.0;
  float swayZ = 0.0;
  if (motion == 1) swayZ = sin(t * 1.3 + wph) * 0.06 * en;
  if (motion == 2) { float j = max(0.0, loose ? chant : sin(t * 11.0 + wph)); lift = j * 0.2 * en; L.x -= j * 0.25 * en; R.x -= j * 0.25 * en; }
  if (motion == 3) { lift = ((loose ? chant : sin(t * 12.4 + wph)) * 0.5 + 0.5) * 0.06 * en; swayZ = sin(t * 6.2 + wph) * 0.02; }
  if (motion == 4) { float c = (loose ? chant : sin(t * 13.0 + wph)) * 0.24 * en; L.y += c; R.y += c; }
  if (motion == 5) { R.y += sin(t * 6.0 + ph) * 0.6 * en; R.x += cos(t * 6.0 + ph) * 0.12 * en; }
  if (motion == 6) {
    float pump=loose ? chant : sin(t * 9.5 + wph);
    if(loose && watching) R=poseArm(6,false);
    R.x += pump * 0.4 * en; lift = max(0.0, pump) * 0.05 * en;
  }
  if (motion == 7) { float h = sin(t * 2.6 + ph) * 0.14 * en; L.x += h; R.x += h; lift = h * 0.1; }
  if (motion == 8) {
    float swing=t*(1.85+f2.z*.65)+ph;
    R.x-=.33+.12*cos(swing); R.y+=.49*sin(swing)*en;
    L.x-=.8; L.z+=.45; swayZ=.035*sin(swing);
  }
  bool twoStick=motion==${MOTIONS.indexOf('doublePole')} && prop==1;
  float raised=1.;
  if(twoStick){
    // Groups lift together with a little local delay. Use the unscaled
    // replay clock for cues, the wearer's own tempo for subsequent swaying.
    vec3 seat=instanceMatrix[3].xyz;
    float groupDelay=.5+.25*sin(.48*seat.z+.63*seat.y)+.25*cos(.81*seat.y);
    float start=.67*(.6*groupDelay+.4*fract(f2.z*37.7));
    if(uPrintRaise.y>uPrintRaise.x){
      float progress=(uPrintTime-uPrintRaise.x)/(uPrintRaise.y-uPrintRaise.x);
      raised=smoothstep(start,start+.33,progress);
    }
    float beat=t*2.15+ph, lean=.12*sin(beat)*en;
    float pitch=mix(-.32,-2.57+.18*(manner-.5)+.16*en*cos(beat),raised);
    float roll=mix(.10,-.49-.11*manner,raised);
    L=vec3(pitch+lean*raised,roll,.32);
    R=vec3(pitch-lean*raised,roll,.32);
    swayZ=.041*sin(beat-.35)*en;
    // The whole rig bounces, including both wrists, sticks and the print.
    lift=max(0.,chant)*.085*en;
  }
  float beat=0., waveSide=1.;
  if (motion == ${MOTIONS.indexOf('terraceWave')} && prop == 1) {
    // Sample the occupied seat, not the instance slot or camera. Nearby hands lead/lag
    // together over several rows; individual errors stay small even after hours of waving.
    vec3 seat=instanceMatrix[3].xyz;
    float pocket=sin(dot(seat,vec3(.11,.29,.26)))+.55*sin(dot(seat,vec3(.27,-.32,-.13)));
    // Some small groups start on the opposite stroke. Their cloth trails the other
    // way without rotating an entire terrace edge-on at the turn of each swing.
    waveSide=pocket+.32*(f2.z-.5)<-.72 ? -1. : 1.;
    beat=t*2.35 + .064*(seat.x+seat.z) + 1.15*pocket + .48*(f2.z-.5);
    R=vec3(-2.78+.13*cos(beat), waveSide*(.23+.49*sin(beat)*(.70+.30*en))+.10*pocket, .24);
    L.x-=.39+.08*cos(beat); L.z+=.49;
    swayZ=.028*sin(beat-.35);
  }
  if (motion == 0) swayZ = sin(t * 0.6 + ph) * 0.012;

  vec3 p = position;
  vec3 nrm = objectNormal;
  if(bucket && int(aPart+.5)==6 && vr==0){
    vec3 forehead=vec3(0.,1.67,.005);
    mat3 tilt=rotZ((f2.z-.5)*.24)*rotX((fract(f2.z*8.77)-.5)*.18);
    // A soft brim, wider on some hats and slightly bent at the edges.
    float brim=smoothstep(.107,.15,length(p.xz-forehead.xz));
    p.xz*=1.+brim*.21*(manner-.5);
    p.y+=brim*.012*sin(p.x*27.+p.z*15.+ph);
    p=forehead+tilt*(p-forehead);nrm=tilt*nrm;
    // The detailed heads sit 6–8 cm farther forward than the procedural
    // sphere. Allow for their longer cranium and the per-person head scale.
    if(fitted){
      p.z=(p.z-.005)*1.17+.073;
      p.y+=.009;
    }
  }

  if(twoStick && (int(aPart+.5)==7 || int(aPart+.5)==8)){
    // Both sticks follow their actual animated palms, including in the AO
    // pass. This geometry has the body bone, so neither arm is applied twice.
    vec3 lh=vec3(${JOINT.wrist[0]},${(JOINT.wrist[1]-.06).toFixed(3)},${(JOINT.wrist[2]+.005).toFixed(3)});
    vec3 rh=lh*vec3(-1.,1.,1.), dummy=vec3(0.);
    moveBone(3,L,R,sit,t,ph,lh,dummy); moveBone(5,L,R,sit,t,ph,rh,dummy);
    bool stick=int(aPart+.5)==7;
    float u=stick ? step(0.,aArmT) : uv.x;
    float height=(1.36+.22*manner)*smoothstep(.0,.88,raised);
    float v=stick ? position.y : .09+.90*uv.y;
    float beat=t*2.15+ph;
    vec3 up=normalize(vec3(.11*en*sin(beat),1.,.095*cos(beat*.8)+.04));
    vec3 axis=up+vec3((u-.5)*.085,0.,0.);
    p=mix(rh,lh,u)+axis*(v*height);
    if(raised<=.001)show=false;
    if(stick){
      p.xz+=position.xz;
    }else{
      float bow=4.*u*(1.-u);
      float wave=7.*u+3.*v-3.6*t+ph;
      float sag=.045+.063*manner+.026*cos(beat);
      vec3 fold=vec3(0.,-sag,.069*sin(wave));
      p+=height*bow*fold;
      vec3 du=lh-rh+height*(vec3(.085*v,0.,.483*bow*cos(wave))+(4.-8.*u)*fold);
      vec3 dv=axis+vec3(0.,0.,.207*bow*cos(wave));
      nrm=normalize(cross(du,dv));
    }
  } else if (int(aPart + 0.5) == 8) {
    // a flag flies out from the pole (aArmT = distance from it) in travelling waves, ripples along
    // the pole a little, and its free end droops when the waving slackens. The normal follows the
    // wave's slope, so the cloth shades like cloth and not like a card.
    #ifdef TERRACE_CLOTH
    // Coordinates in metres, relative to the hoist. The shaft continues through the right
    // palm. Only the fly turns into the wind: at k=0 the cloth never leaves the moving pole.
    float k=1.-uv.x, v=uv.y, width=${TERRACE_FLAG.width.toFixed(2)}, height=${TERRACE_FLAG.height.toFixed(2)};
    vec3 pole=${v3(FLAG_POLE_DIR.toArray())}, fly=normalize(cross(normal,pole));
    float yaw=.24+.31*cos(beat-.7)+.86*(f2.z-.5);
    vec3 across=waveSide*cos(yaw)*fly+sin(yaw)*normal, depth=cos(yaw)*normal-waveSide*sin(yaw)*fly;
    float a=6.9*k+1.35*v-1.6*beat+.25*ph, b=11.2*k-1.6*v-2.2*beat+ph;
    float billow=.27*sin(a)+.082*sin(b);
    float curl=.18+.17*f2.z, tuck=.19+.18*v+.09*cos(beat)+.12*f2.z;
    float sag=.43+.32*v+.22*cos(beat-.4)+.19*f2.z;
    // The slack top hem bows between its high pole tip and the flying corner.
    float hem=.30+.18*sin(beat+.35*ph), arch=sin(3.14159*k);
    p+=across*(width*k*(1.-tuck*k))-fly*(width*k)
       +depth*(k*billow+curl*k*k)-pole*(k*(sag+.37*k)+v*hem*arch);
    // Tangents to that same panel, for both direct light and the AO normal pass.
    vec3 dk=across*(width*(1.-2.*tuck*k))+depth*(billow+2.*curl*k
       +k*(.27*6.9*cos(a)+.082*11.2*cos(b)))-pole*(sag+.74*k+v*hem*3.14159*cos(3.14159*k));
    vec3 dv=-across*(width*.18*k*k)+depth*(k*(.27*1.35*cos(a)-.082*1.6*cos(b)))
       +pole*(height-.32*k-hem*arch);
    nrm=normalize(cross(dv,dk));
    #elif defined(MATCHDAY_PRINT)
    // aArmT measures distance from the actual hoist, on either documented edge.
    float k=aArmT/MATCHDAY_WIDTH, phase=t*(2.5+.7*f2.z)+ph, wave=6.6*k- phase+1.25*uv.y;
    float billow=.24*sin(wave)+.08*sin(1.9*wave-.6*uv.y);
    p+=normal*(k*billow);
    p.y+=k*k*(.19+.09*cos(phase)); // down after the resting forearm rotates up
    nrm=normalize(normal+vec3(MATCHDAY_SLOPE,0.,0.)*(billow+6.6*k*(.24*cos(wave)+.152*cos(1.9*wave-.6*uv.y)))/MATCHDAY_WIDTH);
    #else
    float k = aArmT / ${FLAG_W.toFixed(3)};
    float a = 0.13 * (0.4 + en) * (uCheck.x > .5 ? 0.7 + 1.9 * fract(sin(ph * 12.9898 + aFan * 78.233) * 43758.5453) : 1.);
    float ph2 = t * 7.5 + ph + aArmT * 6.0 + position.y * 2.2;
    float w = sin(ph2) * a * k + sin(t * 11.0 + ph * 1.7 + aArmT * 11.0) * 0.025 * k;
    float dw = cos(ph2) * a * (6.0 * k + 1.0 / ${FLAG_W.toFixed(3)}) + cos(t * 11.0 + ph * 1.7 + aArmT * 11.0) * 0.025 * 11.0 * k;
    p += normal * w;
    p.y -= k * k * 0.16 * (1.1 - en);
    nrm = normalize(normal - dw * vec3(-1.0, 0.0, 0.0) * 0.8);
    #endif
  }
  if (int(aPart + 0.5) == 9) {
    // Organic human-held cardboard placards: slight two-hand bow + per-fan height, tilt, yaw & roll jitter
    // so 12,000 cards read as real paper sheets held by real people instead of a flat plastic wall.
    vec3 pivot = vec3(0., 2.04, 0.12);
    vec3 q = p - pivot;
    float cx = clamp(q.x / 0.245, -1., 1.);
    q.z += (1. - cx * cx) * 0.024; // gentle paper bow
    float h1 = fract(f2.z * 17.31);
    float h2 = fract(f2.z * 43.17);
    float h3 = fract(f2.z * 71.89);
    float h4 = fract(f2.z * 113.53);
    float h5 = fract(f2.z * 157.11);
    mat3 jitter = rotY((h2 - 0.5) * 0.52) * rotZ((h3 - 0.5) * 0.30) * rotX((h1 - 0.5) * 0.44);
    q = jitter * q;
    nrm = jitter * nrm;
    float bob = sin(t * 1.45 + ph) * 0.015;
    p = q + pivot + vec3((h5 - 0.5) * 0.08, (h4 - 0.5) * 0.22 + bob, (h1 - 0.5) * 0.05);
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
    bool grip = twoStick || (p.x < 0. && (pose == 2 || pose == 6 || pose == 7));
    if (grip && int(aPart+.5)==0 && aArmT>1.8 && p.y<.829) {
      float lengthM=.829-p.y, radius=.026, angle=min(2.35,lengthM/radius);
      float end=lengthM-radius*angle;
      float curl=p.x<0. ? 1. : -1.;
      p.x+=curl*(radius*(1.-cos(angle))+end*sin(angle));
      p.y=.829-radius*sin(angle)-end*cos(angle);
      nrm=rotZ(curl*angle)*nrm;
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
  if(loose && sit==0.){
    // Keep both feet on the tread and apply the same offset to hat and pole.
    mat3 heading=rotY(.57*(fract(f2.z*17.91)-.5));
    p=heading*p;
    p.xz+=vec2(.18,.24)*(fract(f2.z*vec2(23.17,39.73))-.5);
    B=heading*B;
  }
  if (!show) p = vec3(0.0);
  #ifdef CROWD_DETAIL
    objectNormal = normalize((B*nrm)/vec3(bw,1.,mix(1.,bw,.6)));
  #else
    objectNormal = normalize(B*nrm);
  #endif

  #if defined(CROWD_COLOR) || defined(CROWD_DETAIL)
  vPart = aPart;
  vUvC = uv;
  #endif
  #ifdef CROWD_COLOR
  vec4 f0 = fanTexel(0.0);
  vArmT = aArmT;
  vRest = position;
  #ifdef CROWD_DETAIL
  vTile = f0.x;
  vSkin = vTile < 0. ? unpackLinear(f0.y) : unpackColor(f0.y);
  vHair = unpackColor(f0.z);
  vPants = unpackColor(f0.w);
  vHat = hasHat ? unpackColor(f1.y) : vec3(0.0);
  vBeard = mod(f1.z,2.);
  vWear = floor(f1.z/2.);
  vDye = fract(f2.z*43.27);
  #else
  int cPart = int(aPart + 0.5);
  vMeta = vec4(f0.x, mod(f1.z, 2.), floor(f1.z / 2.), fract(f2.z * 43.27));
  vCol = vec3(0.0);
  vAlt = vec3(0.0);
  if (cPart == 0 || cPart == 2) {
    vCol = f0.x < 0. ? unpackLinear(f0.y) : unpackColor(f0.y);
  } else if (cPart == 1) {
    if (f0.x < 0.) vCol = unpackLinear(f0.y);
    vAlt = unpackColor(f0.w);
  } else if (cPart == 3) {
    vCol = unpackColor(f0.w);
  } else if (cPart == 4) {
    vCol = vec3(fract(aFan * 0.618) > 0.6 ? 0.85 : 0.08);
  } else if (cPart == 5) {
    vCol = unpackColor(f0.z);
  } else if (cPart == 6) {
    vCol = hasHat ? unpackColor(f1.y) : vec3(0.0);
  } else if (cPart == 7) {
    vCol = vec3(0.32, 0.29, 0.25);
  } else if (cPart == 8) {
    vCol = unpackColor(f3.w);
    if (uCheck.x > .5) {
      vec3 cHair = unpackColor(f0.z);
      vec3 cPants = unpackColor(f0.w);
      vAlt.x = fract(sin(dot(cHair * 7. + cPants * 3. + vCol, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    }
  } else if (cPart == 9) {
    vCol = unpackColor(f3.w);
    vAlt.x = fract(sin(f2.z * 91.7 + aFan * 12.9898) * 43758.5453);
  } else if (cPart == 10) {
    vCol = unpackColor(f3.w);
  } else if (cPart == 11) {
    vCol = f0.x < 0. ? unpackLinear(f0.y) : unpackColor(f0.y);
    vAlt = unpackColor(f0.z);
  }
  #endif
  #endif
`;

const FRAG_HEAD = /* glsl */ `
uniform sampler2D uAtlas;
uniform sampler2D uWearMap;
uniform sampler2D uDisplayPrint;
uniform float uPrintReady;
uniform float uWearReady;
uniform float uFlagGlow;
uniform vec3 uCheck;
uniform vec3 uCheckA;
uniform vec3 uCheckB;
uniform sampler2D uSleeveTex;
varying float vPart;
varying float vArmT;
varying vec2 vUvC;
varying vec3 vRest;
#ifdef DETAIL_FABRIC
varying float vTile;
varying vec3 vSkin;
varying vec3 vHair;
varying vec3 vPants;
varying vec3 vHat;
varying float vBeard;
varying float vWear;
varying float vDye;
#else
varying vec3 vCol;
varying vec3 vAlt;
varying vec4 vMeta;
#endif
vec4 sleeveInfo(float tile) {
  return texelFetch(uSleeveTex, ivec2(clamp(int(floor(tile + 0.5)), 0, ${ATLAS_SLOTS - 1}), 0), 0);
}
vec3 torsoPrint(float tile, vec2 uv) {
  vec2 grid=vec2(${ATLAS_COLS}.,${ATLAS_ROWS}.), cell=vec2(mod(tile,${ATLAS_COLS}.),${ATLAS_ROWS - 1}.-floor(tile/${ATLAS_COLS}.));
  // Both ends meet in the middle of the back emblem. Skip just half a
  // texel at each edge; don't let a 1→0 jump select a blurry mip.
  float inset=.5*grid.x/float(textureSize(uAtlas,0).x);
  vec2 dx=dFdx(uv), dy=dFdy(uv);
  dx.x-=round(dx.x); dy.x-=round(dy.x);
  uv.x=clamp(fract(uv.x),inset,1.-inset);
  return textureGrad(uAtlas,(cell+uv)/grid,dx/grid,dy/grid).rgb;
}
vec3 hatAlbedo(vec3 fallback, float wear) {
  if (uWearReady<.5 || mod(wear,2.)<.5) return fallback;
  // Both native and sculpted crowns have +Z (the forehead) at sphere U=.25.
  return texture2D(uWearMap,vec2(fract(vUvC.x+.25),.503+.494*clamp(vUvC.y,0.,1.))).rgb;
}
vec3 scarfAlbedo(float wear) {
  int ext = int(floor(wear / 128.0) + 0.5);
  if (ext > 0) {
    // Knitted club jacquard scarf: ribbed wool texture + alternating club bars + woven edge trim.
    vec3 cA = vec3(0.01, 0.22, 0.05);
    vec3 cB = vec3(0.84, 0.83, 0.79);
    vec3 cTrim = vec3(0.84, 0.83, 0.79);
    float bars = 12.0;
    if (ext == 2) { cA = vec3(0.015, 0.017, 0.02); cB = vec3(0.01, 0.28, 0.07); cTrim = vec3(0.82); bars = 8.0; }
    else if (ext == 3) { cA = vec3(0.88, 0.54, 0.01); cB = vec3(0.012, 0.065, 0.34); cTrim = vec3(0.88, 0.54, 0.01); bars = 12.0; }
    else if (ext == 4) { cA = vec3(0.008, 0.02, 0.085); cB = vec3(0.88, 0.54, 0.01); cTrim = vec3(0.015, 0.08, 0.42); bars = 8.0; }
    else if (ext == 5) { cA = vec3(0.92, 0.52, 0.008); cB = vec3(0.012, 0.012, 0.015); cTrim = vec3(0.92, 0.52, 0.008); bars = 12.0; }
    else if (ext == 6) { cA = vec3(0.012, 0.012, 0.015); cB = vec3(0.92, 0.52, 0.008); cTrim = vec3(0.82); bars = 8.0; }
    else if (ext == 7) { cA = vec3(0.56, 0.012, 0.028); cB = vec3(0.85, 0.83, 0.79); cTrim = vec3(0.56, 0.012, 0.028); bars = 12.0; }
    float u = clamp(vUvC.x, 0.0, 1.0);
    float v = clamp(vUvC.y, 0.0, 1.0);
    float stripe = mod(floor(u * bars), 2.0);
    float fineBand = smoothstep(0.07, 0.11, abs(fract(u * bars) - 0.5));
    vec3 col = mix(cA, cB, stripe);
    // Thin woven trim borders along both edges of the scarf + subtle tassel contrast
    if (v < 0.13 || v > 0.87) col = mix(col, cTrim, 0.78);
    else if (fineBand < 0.25) col = mix(col, cTrim, 0.22);
    if (u < 0.04 || u > 0.96) col = mix(cB, cTrim, 0.5);
    float rib = 0.90 + 0.10 * sin(u * 175.0) * (0.65 + 0.35 * sin(v * 46.0));
    return col * rib;
  }
  if (uWearReady<.5) return mod(floor(vUvC.x*11.),2.)<.5 ? vec3(.54,.012,.025) : vec3(.85);
  float band=floor(mod(wear,8.)/2.)>1.5 ? 0. : .25;
  return texture2D(uWearMap,vec2(clamp(vUvC.x,.001,.999),band+.004+.242*vUvC.y)).rgb;
}
float clothShading(vec3 rest, vec2 uv, float dye, int part) {
  if (part == 1 || part == 12) {
    float ph = dye * 6.28318;
    float fold1 = sin(rest.x * 32.0 + rest.y * 19.0 + ph);
    float fold2 = sin(-rest.x * 24.0 + rest.y * 28.0 + ph * 1.7);
    float weave = sin(uv.x * 220.0) * sin(uv.y * 170.0);
    float hem = smoothstep(0.06, 0.22, uv.y);
    float collar = smoothstep(1.0, 0.88, uv.y);
    return (0.93 + 0.07 * hem * (0.86 + 0.14 * collar)) * (1.0 + 0.042 * fold1 + 0.025 * fold2 + 0.014 * weave);
  }
  if (part == 2) {
    float elbowFold = sin(vArmT * 18.0 + dye * 6.28318);
    return 0.97 + 0.035 * elbowFold;
  }
  if (part == ${NECK_SCARF_PART}) {
    float knit = sin(uv.x * 180.0) * sin(uv.y * 42.0);
    return 0.96 + 0.045 * knit;
  }
  return 1.0;
}
bool shinyFabric(int part, float wear, float tile) {
  if(mod(floor(wear/8.),2.)<.5 || tile<0.) return false;
  #ifdef DETAIL_FABRIC
    bool sleeve=part==0 && vArmT>=0.;
  #else
    bool sleeve=part==2;
  #endif
  return (part==1 && vRest.y>.99) || part==12 || (sleeve && vArmT<sleeveInfo(tile).w);
}
`;

const FRAG_COLOR = /* glsl */ `
  int part = int(vPart + 0.5);
  float cTile = vMeta.x, cBeard = vMeta.y, cWear = vMeta.z, cDye = vMeta.w;
  float fpBits = mod(cWear, 128.);
  vec3 col = vCol;
  if (part == 1) {
    if (cTile < 0.) {
      // The procedural trunk includes the pelvis. Jeans cover it up to
      // the waist; above it the torso shares the face and both arms' skin.
      if (vUvC.y < .20) col = vAlt * (vUvC.y > .16 ? .78 : 1.);
    } else if (vUvC.y < 0.11) col = vAlt;
    else {
      vec2 shirtUv = vec2(vUvC.x, clamp(vUvC.y, .02, .98));
      col = torsoPrint(floor(cTile + .5), shirtUv) * clothShading(vRest, shirtUv, cDye, part);
    }
  } else if (part == 2 && cTile >= 0.) {
    vec4 sl = sleeveInfo(cTile);
    if (vArmT < sl.w) col = sl.rgb * clothShading(vRest, vUvC, cDye, part);
  } else if (part == 6) col = hatAlbedo(vCol, cWear);
  else if (part == ${NECK_SCARF_PART}) col = scarfAlbedo(cWear) * clothShading(vRest, vUvC, cDye, part);
  #ifdef MATCHDAY_PRINT
  else if (part == 8) {
    col=texture2D(uFlagPrint,vUvC).rgb;
    if(!gl_FrontFacing)col=mix(col,vec3(.55),.12); // mirrored ink showing through thin cloth
  }
  #endif
  else if (part == 8 && fpBits >= 16. && uPrintReady>.5) {
    float panel=floor(fpBits/16.)-1.;
    // Both prints have a narrow pale hem and red space around the artwork.
    vec2 edge=min(vUvC,1.-vUvC);
    float d=min(edge.x,edge.y), aa=max(.002,fwidth(d)*.55);
    vec2 uv=clamp((vUvC-.11)/.78,.005,.995);
    vec3 print=texture2D(uDisplayPrint,vec2(.5*(panel+uv.x),uv.y)).rgb;
    col=mix(vCol,print,smoothstep(.10,.115,d));
    col=mix(col,vec3(.92,.74,.64),1.-smoothstep(.018-aa,.018+aa,d));
  }
  else if (part == 8 && uCheck.x > .5) {
    // a hand flag of a tifo's render.flagPattern (uCheck = on, squares across, squares along). Real
    // flags in a crowd are not one flag: checkered in a few sizes, striped, plain, split on the
    // diagonal, each faded a little differently. A per-fan hash (hair, trousers, colour) picks the
    // variant; the fan's own colour (the seat map) says which colour takes the corner square.
    float fh = vAlt.x;
    float fh2 = fract(fh * 57.31), fh3 = fract(fh2 * 7.3);
    float phase = distance(vCol, uCheckA) <= distance(vCol, uCheckB) ? 0. : 1.;
    vec3 A = phase < .5 ? uCheckA : uCheckB, B = phase < .5 ? uCheckB : uCheckA;
    if (fh < .56) {
      vec2 cell = floor(vec2(vUvC.x * (uCheck.y - 1. + floor(fh2 * 3.)), vUvC.y * (uCheck.z + floor(fh3 * 2.))));
      col = mod(cell.x + cell.y, 2.) < .5 ? A : B;
    } else if (fh < .70) col = mod(floor(vUvC.y * 5.), 2.) < .5 ? A : B;
    else if (fh < .86) col = vCol;
    else col = (vUvC.x + (fh2 < .5 ? vUvC.y : 1. - vUvC.y)) > 1. ? A : B;
    col *= .74 + .3 * fh3 + .1 * sin(vUvC.x * 17. + fh * 40.);
  }
  else if (part == 9) col *= 0.88 + 0.24 * vAlt.x;
  else if (part == 10) col = mod(floor(vArmT * 9.0), 2.0) < 0.5 ? vCol : vec3(0.85);
  else if (part == 11) {
    // face, drawn in the head's rest frame (front = +z)
    vec3 q = vRest - ${v3(JOINT.head)};
    if (q.z > 0.035) {
      vec2 e = vec2(abs(q.x) - 0.031, q.y - 0.016) / vec2(0.012, 0.0068);
      if (dot(e, e) < 1.0) col = vec3(0.04, 0.03, 0.025);
      if (abs(q.y - 0.036) < 0.0045 && abs(abs(q.x) - 0.032) < 0.017) col = vAlt * 0.8;
      if (abs(q.y + 0.05) < 0.004 && abs(q.x) < 0.021) col = vCol * vec3(0.62, 0.42, 0.4);
      if (abs(q.x) < 0.011 && q.y < 0.01 && q.y > -0.028) col *= 0.93;
    }
    if (cBeard > 0.5 && q.y < -0.03 && q.z > 0.0 && !(abs(q.y + 0.05) < 0.004 && abs(q.x) < 0.021)) col = mix(col, vAlt, 0.7);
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
      vec4 sleeve=sleeveInfo(vTile);
      if (vArmT<sleeve.w) col=sleeve.rgb * clothShading(vRest, vUvC, vDye, 2);
    }
  } else if (part==1 || part==12) {
    vec4 sleeve=sleeveInfo(max(0.,vTile));
    float u=.5+atan(vRest.x,vRest.z)/6.2831853;
    float v=clamp((vRest.y-.86)/.64,.015,.985);
    col=torsoPrint(vTile,vec2(u,v));
    col=mix(col,sleeve.rgb,smoothstep(.15,.23,abs(vRest.x)));
    if(part==1) col*=texture2D(uShirtMap,vUvC).rgb * mix(1.0, clothShading(vRest, vec2(u,v), vDye, 1), 0.6);
    else col*=.83 * clothShading(vRest, vec2(u,v), vDye, 12);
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
  else if (part==6) col=hatAlbedo(vHat, vWear);
  else if (part==${NECK_SCARF_PART}) col=scarfAlbedo(vWear);
  diffuseColor.rgb=col;
`;

const DISTANT_BRDF = /* glsl */ `
#if NUM_SPOT_LIGHTS + NUM_POINT_LIGHTS > 2
#undef RE_Direct
#undef RE_IndirectDiffuse
#undef RE_IndirectSpecular
void RE_Direct_CrowdDistant(const in IncidentLight directLight, const in vec3 p, const in vec3 n, const in vec3 v, const in vec3 ccN, const in PhysicalMaterial m, inout ReflectedLight rl) {
  float dotNL = saturate(dot(n, directLight.direction));
  vec3 irr = dotNL * directLight.color;
  // Roughness 0.82 dielectric: ~95.5% Lambertian diffuse + ~1.5% broad specular sheen.
  rl.directDiffuse += irr * (BRDF_Lambert(m.diffuseContribution) * 0.955 + vec3(0.015 * RECIPROCAL_PI));
}
void RE_IndirectDiffuse_CrowdDistant(const in vec3 irradiance, const in vec3 p, const in vec3 n, const in vec3 v, const in vec3 ccN, const in PhysicalMaterial m, inout ReflectedLight rl) {
  rl.indirectDiffuse += irradiance * BRDF_Lambert(m.diffuseContribution) * 0.945;
}
#define RE_Direct RE_Direct_CrowdDistant
#define RE_IndirectDiffuse RE_IndirectDiffuse_CrowdDistant
#endif
`;

/** Light passing through a flag's thin cloth (floodlights behind it at night), as emission × its colour. */
export const FLAG_GLOW = { day: 0.03, night: 0.16 };

export function createCrowdShaders(atlas: OutfitAtlas, tex: THREE.DataTexture) {
  const sleeveData = new Float32Array(ATLAS_SLOTS * 4);
  sleeveData.set(atlas.sleeves.subarray(0, ATLAS_SLOTS * 4));
  const sleeveTex = new THREE.DataTexture(sleeveData, ATLAS_SLOTS, 1, THREE.RGBAFormat, THREE.FloatType);
  sleeveTex.magFilter = THREE.NearestFilter;
  sleeveTex.minFilter = THREE.NearestFilter;
  sleeveTex.needsUpdate = true;

  const uniforms = {
    uFanData: { value: tex },
    uTime: { value: 0 },
    uPrintTime: { value: 0 },
    uPrintRaise: { value: new THREE.Vector2() },
    uAtlas: { value: atlas.texture },
    uWearMap: {value:null as THREE.Texture|null},
    uWearReady: {value:0},
    uDisplayPrint: {value:null as THREE.Texture|null},
    uPrintReady: {value:0},
    uSleeveTex: { value: sleeveTex },
    uFlagGlow: { value: FLAG_GLOW.day },
    uCheck: { value: new THREE.Vector3() },
    uCheckA: { value: new THREE.Color() },
    uCheckB: { value: new THREE.Color() },
  };
  function materials(detail = false, flag?:MatchdayFlag, terrace = false, doubleSide = true, distant = false) {
    const source = {
      uFaceMap:{value:null as THREE.Texture|null}, uHairMap:{value:null as THREE.Texture|null},
      uEyeMap:{value:null as THREE.Texture|null}, uShirtMap:{value:null as THREE.Texture|null},
      uPantsMap:{value:null as THREE.Texture|null}, uShoeMap:{value:null as THREE.Texture|null},
      uModelShoes:{value:new THREE.Color()}, uComplexion:{value:new THREE.Color()}, uEyeCenter:{value:new THREE.Vector3()},
    };
    const side = doubleSide ? THREE.DoubleSide : THREE.FrontSide;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, side });
    const aoMat = new THREE.MeshNormalMaterial({ side });
    for (const material of [mat,aoMat]) {
      material.customProgramCacheKey = () => `native-crowd-v10-${detail}-${flag?.width??0}-${flag?.hoist??''}-${terrace}-${distant}-${material.type}`;
      material.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, uniforms, detail?source:{});
        if(flag) {
          sh.uniforms.uFlagPrint={value:flag.texture};
          sh.vertexShader=`#define MATCHDAY_PRINT\n#define MATCHDAY_WIDTH ${flag.width.toFixed(4)}\n#define MATCHDAY_SLOPE ${flag.hoist==='left'?'-1.0':'1.0'}\n`+sh.vertexShader;
          if(material===mat)sh.fragmentShader='#define MATCHDAY_PRINT\nuniform sampler2D uFlagPrint;\n'+sh.fragmentShader;
        }
        const defs = (material===mat?'#define CROWD_COLOR\n':'') + (terrace?'#define TERRACE_CLOTH\n':detail?'#define CROWD_DETAIL\n':'');
        sh.vertexShader = defs + sh.vertexShader
          .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
          .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${VERT_POSE}`)
          .replace('#include <begin_vertex>', 'vec3 transformed = p;');
        if (material===mat) {
          if(detail)sh.fragmentShader='#define DETAIL_FABRIC\n'+sh.fragmentShader;
          const wearVar = detail ? 'vWear' : 'cWear', tileVar = detail ? 'vTile' : 'cTile', dyeVar = detail ? 'vDye' : 'cDye';
          const nightRimChunk = `
            float rimNight = smoothstep(0.04, 0.16, uFlagGlow);
            if (rimNight > 0.01 && part != 8 && part != 9) {
              vec3 viewDir = normalize(vViewPosition);
              float fres = pow(1.0 - saturate(abs(dot(normalize(normal), viewDir))), 3.1);
              float upperMask = smoothstep(0.72, 1.52, vRest.y);
              totalEmissiveRadiance += mix(vec3(0.06, 0.068, 0.082), diffuseColor.rgb * 0.28 + vec3(0.04), 0.45) * fres * upperMask * rimNight * 0.55;
            }
          `;
          sh.fragmentShader=sh.fragmentShader
            .replace('#include <common>', `#include <common>\n${FRAG_HEAD}\n${detail?DETAIL_HEAD:''}`)
            .replace('#include <color_fragment>', `#include <color_fragment>\n${detail?DETAIL_COLOR:FRAG_COLOR}`)
            .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
              if (part == ${NECK_SCARF_PART}) roughnessFactor = 0.94;
              if(shinyFabric(part, ${wearVar}, ${tileVar})) {
                float fold=sin(vRest.x*68.+sin(vRest.y*22.)*2.+vRest.y*36.+6.28*${dyeVar});
                // Satin, not wet plastic: a lower roughness turned every floodlight into a white
                // glint on each shoulder, which read as camera sparkle at distance.
                roughnessFactor=.58+.08*fold;
                diffuseColor.rgb*=1.14+.62*${dyeVar}+.12*fold;
              }`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${nightRimChunk}`);
          if (distant && !detail) sh.fragmentShader=sh.fragmentShader
            .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${DISTANT_BRDF}`)
            .replace('#include <lights_fragment_end>', '#if NUM_SPOT_LIGHTS + NUM_POINT_LIGHTS > 2\nirradiance += iblIrradiance;\nreflectedLight.indirectSpecular += iblIrradiance * (RECIPROCAL_PI * 0.055);\n#endif\n#include <lights_fragment_end>');
          if (!detail) sh.fragmentShader=sh.fragmentShader
            .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  if (int(vPart + 0.5) == 8) roughnessFactor = 0.5;\n  if (int(vPart + 0.5) == 9) roughnessFactor = 0.78;')
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  if (int(vPart + 0.5) == 8) totalEmissiveRadiance += diffuseColor.rgb * uFlagGlow;\n  if (int(vPart + 0.5) == 9) totalEmissiveRadiance += diffuseColor.rgb * (uFlagGlow * 0.55);');
        } else if (detail) {
          sh.fragmentShader='varying vec2 vUvC; varying float vPart; uniform sampler2D uHairMap;\n'+sh.fragmentShader
            .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif(int(vPart+.5)==5 && texture2D(uHairMap,vUvC).a<.39) discard;');
        }
      };
    }
    return {mat,aoMat,source};
  }

  // Only this active batch casts animated shadows. Its colour, AO and spotlight/sun depth
  // passes use the identical native wrist transform and cloth surface; no rest-pose shadows.
  const terraceDepth=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,side:THREE.DoubleSide});
  terraceDepth.onBeforeCompile=sh=>{
    Object.assign(sh.uniforms,uniforms);
    sh.vertexShader='#define TERRACE_CLOTH\n'+sh.vertexShader
      .replace('#include <common>',`#include <common>\n${VERT_HEAD}`)
      .replace('#include <begin_vertex>',`vec3 objectNormal=normal;\n${VERT_POSE}\nvec3 transformed=p;`);
  };
  return { uniforms, materials, terraceDepth, dispose: () => sleeveTex.dispose() };
}
