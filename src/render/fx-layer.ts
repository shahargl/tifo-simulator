/**
 * Translucent effects (smoke, flares) are drawn after ambient occlusion: GTAO darkens the finished
 * image in screen space, so anything drawn before it gets the creases of whatever stands behind it
 * stamped on top. Objects on FX_LAYER are skipped by the main and AO passes and drawn by
 * render/scene.ts's after-AO pass, which fills `fxUniforms` with the scene depth (GTAO's own depth
 * pre-pass, which includes the posed crowd and cloth through their AO stand-ins). Their shaders test
 * depth themselves, with a soft fade where they meet geometry (FX_DEPTH_GLSL).
 */
import * as THREE from 'three';

export const FX_LAYER = 5;

/** How many objects are on FX_LAYER; the after-AO pass skips the extra scene walk when none are. */
export const fxLayer = { users: 0 };

export const fxUniforms = {
  uSceneDepth: { value: null as THREE.Texture | null },
  uTargetSize: { value: new THREE.Vector2(1, 1) },
  uCamNear: { value: 0.1 },
  uCamFar: { value: 1000 },
};

/** `fxSoft(fadeMetres)`: 0 behind the scene, rising to 1 a fade distance in front of it. */
export const FX_DEPTH_GLSL = /* glsl */ `
  uniform sampler2D uSceneDepth;
  uniform vec2 uTargetSize;
  uniform float uCamNear;
  uniform float uCamFar;
  float fxLinear(float z) { return uCamNear * uCamFar / (uCamFar - z * (uCamFar - uCamNear)); }
  float fxSoft(float fade) {
    float scene = fxLinear(texture2D(uSceneDepth, gl_FragCoord.xy / uTargetSize).r);
    return clamp((scene - fxLinear(gl_FragCoord.z)) / fade, 0.0, 1.0);
  }`;
