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
      float wave = clock * 14.0 + seed * 15.0;
      float tip = 0.167 + 0.030 * sin(wave) + 0.016 * sin(1.73 * wave + seed);
      float h = clamp(p.y / tip, 0.0, 1.2);
      // Only the upper stroke leans, tears and splits. The lower white notch is pinned at p=0.
      float axis = h*h * (0.033*sin(seed*4.1+1.1) + 0.026*sin(wave*0.68 + h*4.0));
      float x = p.x - axis;
      float rim = mix(0.034, 0.006, smoothstep(0.19, 1.13, h))
                * (0.55 + 0.45*smoothstep(-0.006, 0.025, p.y))
                + 0.006*h*sin(wave*1.3 + h*18.0);
      float edge = max(abs(x) - rim, max(-0.008 - p.y, p.y - tip - 0.012*sin(x*210.0 + wave)));
      float aa = max(fwidth(edge)*0.65, 0.0025);
      float tongue = 1.0 - smoothstep(-aa, aa, edge);
      vec2 q = vec2(p.x - 0.28*max(p.y, 0.0), p.y - 0.055);
      float amber = exp(-dot(q*q, vec2(145.0, 86.0)));
      q -= vec2(0.034*sin(seed+1.0), 0.028);
      float rose = exp(-dot(q*q, vec2(34.0, 28.0)));
      vec3 hot = mix(vec3(16.0, 13.5, 11.4), vec3(5.2, 1.85, 0.57), smoothstep(0.42, 1.0, h));
      vec3 spill = amber*vec3(2.4, 0.81, 0.32) + rose*vec3(0.36, 0.055, 0.11);
      vec3 c = (hot*tongue + spill*mix(vec3(1), uColor, 0.3)) * vFlick*uGain*fxSoft(0.10);
      if (max(c.r, max(c.g,c.b)) < 0.003) discard;
      gl_FragColor = vec4(c, 0.0); // premultiplied blend: emission adds without concealing the crowd
    } else {
      vec2 p = vUv*2.0 - 1.0;
      float k = vHand.y;
      p.x += 0.24*sin(p.y*3.4 + 8.0*seed + 1.5*k);
      vec2 tex = p*2.3 + vec2(seed*43.0, seed*27.0 - 0.42*k);
      float n = wispNoise(tex)*0.67 + wispNoise(tex*2.13+3.1)*0.33;
      float body = 1.0 - smoothstep(0.12, 0.98, length(p) + 0.60*(n-0.5));
      float a = body * smoothstep(0.24, 0.66, n) * vHand.z * 0.63 * fxSoft(0.28);
      if (a < 0.003) discard;
      // Low packets catch warm light only during a pulse. In the gap the same packet persists
      // as finite-opacity dyed grey smoke, never an additive star or a permanent lit socket.
      vec3 dye = mix(vec3(0.40, 0.29, 0.33), vec3(0.37, 0.38, 0.43), k);
      dye += vec3(0.88, 0.32, 0.18)*vFlick*(1.0-k)*(1.0-k);
      gl_FragColor = vec4(dye*(0.78+0.48*n), a);
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    if (vHand.y >= 0.0) gl_FragColor.rgb *= gl_FragColor.a;
  }
`;
