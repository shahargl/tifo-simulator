import {
  CubeCamera, HalfFloatType, LinearFilter, Matrix3, Mesh, OrthographicCamera,
  PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector3,
  WebGLCubeRenderTarget, type WebGLRenderer,
} from 'three';

/** Foot_32_2324.jpg (2048 × 932), in Bloomfield's +X north, +Z east frame.
 * The ordinary camera is optimized for the pitch, at the same physical eye as
 * the panorama. It cannot match both the paint and the wide peripheral stands.
 * Angles are degrees; target is a point 50 m along the fallback optical axis. */
export const referenceCamera = {
  position: [84.76909, 15.25543, 27.69099] as [number, number, number],
  target: [37.942252, 5.056771, 13.434953] as [number, number, number],
  vfov: 62.943411,
  roll: -2.08699,
  aspect: 2048 / 932,
  panorama: {
    projection: 'mercator' as const,
    width: 2048, height: 932,
    centerX: 1024, centerY: 302.18687, focalPx: 756.60977,
    yaw: 16.97037, pitch: 0.85507, roll: -0.84234,
  },
};

/** Preserve vertical framing; at other aspects, crop/extend the horizontal field. */
export function applyReferenceCamera(camera: PerspectiveCamera, aspect = referenceCamera.aspect) {
  camera.position.fromArray(referenceCamera.position);
  camera.up.set(0, 1, 0);
  camera.lookAt(...referenceCamera.target);
  camera.rotateZ(referenceCamera.roll * Math.PI / 180);
  camera.aspect = aspect;
  camera.fov = referenceCamera.vfov;
  camera.zoom = 1;
  camera.filmOffset = 0;
  camera.clearViewOffset();
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

const pano = referenceCamera.panorama;
const rad = Math.PI / 180;
const a = pano.yaw * rad, b = pano.pitch * rad, c = pano.roll * rad;
const forward = new Vector3(-Math.cos(a)*Math.cos(b), Math.sin(b), -Math.sin(a)*Math.cos(b));
const levelRight = new Vector3(Math.sin(a), 0, -Math.cos(a));
const levelUp = new Vector3().crossVectors(levelRight, forward);
const right = levelRight.clone().multiplyScalar(Math.cos(c)).addScaledVector(levelUp, Math.sin(c));
const up = levelUp.clone().multiplyScalar(Math.cos(c)).addScaledVector(levelRight, -Math.sin(c));
const basis = new Matrix3().set(right.x, up.x, forward.x, right.y, up.y, forward.y, right.z, up.z, forward.z);
const eye = new Vector3(...referenceCamera.position);

/** Source pixels, origin top-left. Useful for comparing annotation/model overlays.
 * This is the Mercator panorama projection, not Vector3.project(camera). */
export function projectReferencePoint(world: Vector3): Vector2 {
  const q = world.clone().sub(eye);
  const x = q.dot(right), z = q.dot(forward);
  return new Vector2(pano.centerX + pano.focalPx*Math.atan2(x, z),
    pano.centerY - pano.focalPx*Math.asinh(q.dot(up)/Math.hypot(x, z)));
}

/** Inverse map: one direction in world space per source pixel. */
export function referenceRay(u: number, v: number): Vector3 {
  const lon = (u - pano.centerX) / pano.focalPx;
  return new Vector3(Math.sin(lon), Math.sinh((pano.centerY - v) / pano.focalPx), Math.cos(lon))
    .applyMatrix3(basis).normalize();
}

/** Optional still/reference pass. No stadium reshaping or modified materials.
 * capture() costs six scene draws; cache it while the scene is static, then
 * present() is one fullscreen draw. Use 1536–2048 px faces for a full-res still.
 * Ordinary preview/orbit rendering does not need this pass. */
export function createReferencePanorama(faceSize = 1024, near = 0.045, far = 700) {
  const target = new WebGLCubeRenderTarget(faceSize, {
    type: HalfFloatType, magFilter: LinearFilter, minFilter: LinearFilter, generateMipmaps: false,
  });
  const cube = new CubeCamera(near, far, target);
  cube.position.copy(eye);
  const material = new ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      image: { value: target.texture }, basis: { value: basis },
      optical: { value: new Vector3(pano.centerX, pano.centerY, pano.focalPx) },
      frame: { value: new Vector2(pano.width, pano.height) },
    },
    vertexShader: `varying vec2 vUv;
      void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
    fragmentShader: `varying vec2 vUv; uniform samplerCube image;
      uniform mat3 basis; uniform vec3 optical; uniform vec2 frame;
      void main() {
        float lon=(vUv.x-0.5)*frame.x/optical.z;
        float s=(optical.y-(1.0-vUv.y)*frame.y)/optical.z;
        vec3 ray=basis*vec3(sin(lon),0.5*(exp(s)-exp(-s)),cos(lon));
        gl_FragColor=textureCube(image,ray);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const geometry = new PlaneGeometry(2, 2);
  const quad = new Mesh(geometry, material);
  quad.frustumCulled = false;
  const scene = new Scene(); scene.add(quad);
  const output = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const size = new Vector2();
  return {
    capture(renderer: WebGLRenderer, source: Scene) {
      cube.update(renderer, source);
    },
    /** Default: full canvas with original vertical framing. For a subviewport
     * or offscreen destination, pass its actual width/height aspect. */
    present(renderer: WebGLRenderer, aspect?: number) {
      renderer.getDrawingBufferSize(size);
      material.uniforms.frame.value.set((aspect ?? size.x/size.y)*pano.height, pano.height);
      renderer.render(scene, output);
    },
    dispose() { target.dispose(); material.dispose(); geometry.dispose(); },
  };
}
