import * as THREE from 'three';
import { FX_DEPTH_GLSL } from '../render/fx-layer';
import type { TifoFlashTrack } from './types';

// One instance per hand, not per particle: the core and its three translucent packets all use the
// caller's aOffset directly, even when it is replaced with a posed joint. position.z is a quad tag,
// never a displacement. Oldest slots first, light last; no particle objects or frame-time sorting.
export function handheldGeometry(count: number) {
  const g = new THREE.InstancedBufferGeometry();
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (const tag of [3, 2, 1, 0]) {
    const k = pos.length / 3;
    for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      pos.push(x - 0.5, y - 0.5, tag);
      uv.push(x, y);
    }
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  g.setIndex(idx);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.instanceCount = count;
  return g;
}

// A packet needs the time it left the hand, not the current on/off sample. Index the sparse cues
// once. At a new video frame (including a seek), fetch up to three births per hand. Flight, fade
// and curl then run entirely on the GPU. A sustained run of white frames sheds several packets.
export function handheldHistory(track: TifoFlashTrack, byId: number[], count: number, from: number, to: number) {
  const births = Array.from({ length: count }, (): number[] => []);
  track.frames.forEach((ids, frame) => {
    const time = frame / track.fps;
    if (time < from || time >= to) return;
    for (const id of ids) {
      const list = births[byId[id]];
      if (list && (!list.length || time - list[list.length - 1] >= 0.42)) list.push(time);
    }
  });
  const attr = new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(-1e6), 3)
    .setUsage(THREE.DynamicDrawUsage);
  let prev = -2;
  const end = track.frames.length / track.fps;
  return {
    attr, end,
    at(frame: number) {
      frame = Math.min(frame, track.frames.length - 1);
      if (frame === prev) return;
      prev = frame;
      const time = frame / track.fps;
      births.forEach((list, k) => {
        let lo = 0, hi = list.length;
        while (lo < hi) {
          const m = (lo + hi) >>> 1;
          if (list[m] <= time) lo = m + 1; else hi = m;
        }
        attr.setXYZ(k, list[lo - 1] ?? -1e6, list[lo - 2] ?? -1e6, list[lo - 3] ?? -1e6);
      });
      attr.needsUpdate = true;
    },
  };
}

export const HANDHELD_DECL = /* glsl */ `
  uniform float uBloom;
  #ifdef VIDEO_FLASH_TRACK
  attribute vec3 aWispBirth;
  uniform float uTrackEnd;
  #endif
  varying vec3 vHand; // seed, age fraction (negative for the core), packet opacity
  float hh(float x) { return fract(sin(x * 13.91 + 7.7) * 15731.13); }
  float onset(float cycle, float period) {
    float j = fract(sin(cycle * 37.7 + aSeed * 11.93) * 4375.3);
    return (cycle - aSeed * 0.137 + (uStrobe.x > 0.5 ? j * (1.0 - uStrobe.y) : 0.0)) * period;
  }
  float packetBirth(float clock, float slot) {
    #ifdef VIDEO_FLASH_TRACK
    if (uTracked) return aWispBirth[int(slot)];
    #endif
    float period = uStrobe.x > 0.5 ? max(0.001, aPeriod) : 0.53 + 0.13 * hh(aSeed);
    float beat = floor(clock / period + aSeed * 0.137);
    // At most one jittered onset per beat. Select *past* births, even before this beat fires.
    if (onset(beat, period) > clock) beat -= 1.0;
    float birth = onset(beat - slot, period);
    #ifdef VIDEO_FLASH_TRACK
    if (birth < uTrackEnd) {
      // The first fallback packets displace the oldest measured packets, never cutting the
      // measured tail short at the boundary. This branch is only needed during the transition.
      float n = step(uTrackEnd, onset(beat, period)) + step(uTrackEnd, onset(beat-1.0, period));
      return aWispBirth[int(max(0.0, slot-n))];
    }
    #endif
    return uShow >= 1e8 || birth >= aIgnite ? birth : -1e6;
  }
`;

// Reuses the ordinary flare vertex shader's ignition, dissolve and *exact* sampled/fallback pulse.
export const HANDHELD_POSITION = /* glsl */ `
  float clock = uShow < 1e8 ? uShow : uTime;
  float slot = position.z - 1.0;
  vec3 center = aOffset;
  float size = max(uSize, 0.001);
  // The lens footprint of an intense tip does not resolve down to the physical flame at
  // the far end of the pitch. Expand only its optical scatter for the wide shot. The
  // same source viewed from the aisle retains the original scale and raised-hand detail.
  float depth = max(0.01, -(modelViewMatrix * vec4(aOffset, 1.0)).z);
  float imageHeight = size * projectionMatrix[1][1] / (2.0 * depth);
  float glare = uBloom * (1.0 - smoothstep(0.025, 0.10, imageHeight));
  vec2 panel;
  float visible;
  if (slot < 0.0) {
    // UV (.5,.33) stays at the hand through ignition, flicker and camera motion.
    panel = (uv - vec2(0.5, 0.33)) * vec2(0.82, 0.86) * size * (1.0 + 1.65 * glare);
    vHand = vec3(aSeed, -1.0, 0.0);
    visible = vFlick;
  } else {
    float birth = packetBirth(clock, slot);
    float seed = hh(birth * 9.7 + aSeed);
    float age = clock - birth;
    float k = clamp(age / (1.38 + seed * 0.45), 0.0, 1.0);
    // A little common wind, independent side slip, and enough lift to separate the packet
    // from the hand. Drift is in the stadium frame: orbiting doesn't rotate the trail.
    center += size * vec3(
      k * (0.13 + 0.15 * seed) + 0.05 * k * sin(7.0 * k + seed * 19.0),
      0.035 + k * (0.54 + 0.22 * seed),
      k * (hh(seed + 3.0) - 0.43) * 0.33);
    panel = position.xy * size * vec2(0.13 + 0.39 * k, 0.19 + 0.40 * k) * (0.88 + 0.24 * seed);
    float density = smoothstep(0.0, 0.09, age) * (1.0 - smoothstep(0.50, 1.0, k)) * out_;
    vHand = vec3(seed, k, density);
    visible = density;
  }
  vec4 mv = modelViewMatrix * vec4(center, 1.0);
  vec3 up = modelViewMatrix[1].xyz;
  float projected = length(up.xy);
  vec2 y = projected > 0.001 ? up.xy / projected : vec2(0.0, 1.0);
  mv.xy += vec2(y.y, -y.x) * panel.x + y * max(projected, 0.32) * panel.y;
  mv.z += up.z * panel.y;
  gl_Position = visible > 0.0001 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
`;

export const HANDHELD_FS = /* glsl */ `
  ${FX_DEPTH_GLSL}
  uniform float uShow, uTime, uGain;
  uniform vec3 uColor;
  uniform vec2 uStrobe;
  varying vec2 vUv;
  varying float vFlick;
  varying vec3 vHand;
  float hash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float wispNoise(vec2 p) {
    vec2 i = floor(p), s = fract(p);
    s = s*s*(3.0-2.0*s);
    return mix(mix(hash(i), hash(i+vec2(1,0)), s.x), mix(hash(i+vec2(0,1)), hash(i+1.0), s.x), s.y);
  }
  void main() {
    float seed = vHand.x;
    if (vHand.y < 0.0) {
      vec2 p = vUv - vec2(0.5, 0.33);
      float clock = uShow < 1e8 ? uShow : uTime;

      if (uStrobe.x > 0.5) {
        // White magnesium / camera flash strobe: blinding cool-white core + sharp optical star spikes
        float r2 = dot(p, p);
        float core = exp(-r2 * 185.0);
        float halo = exp(-r2 * 26.0);
        float star = exp(-abs(p.x) * 46.0) * exp(-abs(p.y) * 9.0)
                   + exp(-abs(p.y) * 46.0) * exp(-abs(p.x) * 9.0);
        vec3 c = (vec3(22.0, 23.5, 27.0) * core + vec3(5.5, 6.2, 7.5) * star * 0.45 + vec3(0.85, 0.92, 1.05) * halo * 1.1)
               * vFlick * uGain * fxSoft(0.10);
        if (max(c.r, max(c.g, c.b)) < 0.003) discard;
        gl_FragColor = vec4(c, 0.0);
      } else {
        // Real marine boat distress flare (bengalo): white-hot nozzle + jagged saturated club-colored
        // flame jet + spitting hot sparks + rich colored scatter halo
        float wave = clock * 16.0 + seed * 15.0;
        float tip = 0.19 + 0.036 * sin(wave) + 0.018 * sin(1.73 * wave + seed);
        float h = clamp(p.y / tip, 0.0, 1.2);
        float axis = h*h * (0.036*sin(seed*4.1+1.1) + 0.028*sin(wave*0.72 + h*4.4));
        float x = p.x - axis;
        float rim = mix(0.038, 0.007, smoothstep(0.18, 1.12, h))
                  * (0.58 + 0.42*smoothstep(-0.006, 0.025, p.y))
                  + 0.007*h*sin(wave*1.35 + h*19.0);
        float edge = max(abs(x) - rim, max(-0.010 - p.y, p.y - tip - 0.014*sin(x*210.0 + wave)));
        float aa = max(fwidth(edge)*0.65, 0.0025);
        float tongue = 1.0 - smoothstep(-aa, aa, edge);

        // Hot spitting sparks spraying upward & outward from the burning chemical nozzle
        float sparks = 0.0;
        for (int s = 0; s < 4; s++) {
          float fi = float(s);
          float life = fract(clock * (1.85 + 0.37 * fi) + seed * (3.7 + fi * 2.13));
          float ang = (hash(vec2(seed * 19.1 + fi, floor(clock * (1.85 + 0.37 * fi) + seed * 3.7))) - 0.5) * 1.65;
          vec2 sp = vec2(sin(ang) * life * 0.24, 0.04 + cos(ang) * life * 0.28 - 0.14 * life * life);
          float sd = dot(p - sp, p - sp);
          sparks += exp(-sd * 2200.0) * (1.0 - life) * smoothstep(0.0, 0.08, life);
        }

        // Vivid club-colored flame: white-hot right at the nozzle, transitioning quickly into deep saturated uColor fire
        vec3 baseHot = vec3(1.0, 0.92, 0.80);
        vec3 flameCol = mix(baseHot * 11.5, uColor * 10.8 + vec3(0.30, 0.08, 0.02), smoothstep(0.08, 0.42, h));
        vec2 q = vec2(p.x - 0.22*max(p.y, 0.0), p.y - 0.06);
        float innerGlow = exp(-dot(q*q, vec2(115.0, 70.0)));
        q -= vec2(0.03*sin(seed+1.0), 0.028);
        float outerGlow = exp(-dot(q*q, vec2(24.0, 20.0)));
        vec3 spill = innerGlow * (uColor * 4.6 + vec3(0.38, 0.14, 0.05))
                   + outerGlow * uColor * 1.75;
        vec3 sparkCol = mix(vec3(11.0, 6.2, 2.2), uColor * 11.0 + vec3(2.2, 1.1, 0.4), 0.52) * sparks;

        vec3 c = (flameCol * tongue + spill + sparkCol) * vFlick * uGain * fxSoft(0.10);
        if (max(c.r, max(c.g, c.b)) < 0.003) discard;
        gl_FragColor = vec4(c, 0.0); // premultiplied additive emission without concealing the crowd
      }
    } else {
      vec2 p = vUv*2.0 - 1.0;
      float k = vHand.y;
      p.x += 0.26*sin(p.y*3.4 + 8.0*seed + 1.5*k);
      vec2 tex = p*2.3 + vec2(seed*43.0, seed*27.0 - 0.42*k);
      float n = wispNoise(tex)*0.67 + wispNoise(tex*2.13+3.1)*0.33;
      float body = 1.0 - smoothstep(0.12, 0.98, length(p) + 0.60*(n-0.5));
      float opacityScale = uStrobe.x > 0.5 ? 0.34 : 0.72;
      float a = body * smoothstep(0.22, 0.64, n) * vHand.z * opacityScale * fxSoft(0.28);
      if (a < 0.003) discard;
      // Realistic billowing pale grey-white smoke, intensely lit from beneath by the flare's true color
      vec3 dye = mix(vec3(0.54, 0.50, 0.52), vec3(0.46, 0.47, 0.50), k);
      if (uStrobe.x > 0.5) {
        dye += vec3(0.65, 0.70, 0.78) * vFlick * (1.0 - k) * (1.0 - k);
      } else {
        dye += uColor * 2.15 * vFlick * pow(1.0 - k, 1.55);
      }
      gl_FragColor = vec4(dye*(0.78+0.48*n), a);
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    if (vHand.y >= 0.0) gl_FragColor.rgb *= gl_FragColor.a;
  }
`;
