import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

/** GTAO and its denoiser sample depth/normals by UV. Keep that buffer at
 * native resolution: smoke and flares also test it at full-resolution edges. */
export class StageAO extends GTAOPass {
  scale = 1;

  override setSize(width: number, height: number) {
    super.setSize(width, height);
    if (this.scale === 1) return;
    const w = Math.max(1, Math.round(width * this.scale));
    const h = Math.max(1, Math.round(height * this.scale));
    this.gtaoRenderTarget.setSize(w, h);
    this.pdRenderTarget.setSize(w, h);
    this.gtaoMaterial.uniforms.resolution.value.set(w, h);
    this.pdMaterial.uniforms.resolution.value.set(w, h);
  }
}
