import * as THREE from 'three';
import type { StadiumSpec } from '../spec/types';

/** Grass with mowing stripes and Law-1 markings, drawn to scale on a canvas. */
export function buildPitch(spec: StadiumSpec, renderer: THREE.WebGLRenderer): THREE.Group {
  const { pitch } = spec;
  const G = pitch.grass;
  const ppm = 40; // pixels per metre
  const W = Math.round(G.length * ppm);
  const H = Math.round(G.width * ppm);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!;

  // base + stripes (transverse = across the pitch, i.e. bands along X)
  const n = pitch.mowing.stripes;
  const stripeW = pitch.length / n;
  const x0 = (G.length - pitch.length) / 2;
  c.fillStyle = '#3d6f31';
  c.fillRect(0, 0, W, H);
  for (let i = -2; i < n + 2; i++) {
    c.fillStyle = i % 2 === 0 ? '#43773a' : '#3a6c31';
    c.fillRect((x0 + i * stripeW) * ppm, 0, stripeW * ppm + 1, H);
  }
  // fine grain
  const img = c.getImageData(0, 0, W, H);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < img.data.length; i += 4) {
    const k = (rnd() - 0.5) * 16;
    img.data[i] += k * 0.6;
    img.data[i + 1] += k;
    img.data[i + 2] += k * 0.4;
  }
  c.putImageData(img, 0, 0);

  // markings
  const lw = pitch.lineWidth * ppm;
  const P = (x: number, z: number): [number, number] => [(G.length / 2 + x) * ppm, (G.width / 2 + z) * ppm];
  c.strokeStyle = 'rgba(250,250,245,0.95)';
  c.fillStyle = 'rgba(250,250,245,0.95)';
  c.lineWidth = lw;
  const L = pitch.length / 2;
  const Wd = pitch.width / 2;
  const rect = (xa: number, za: number, xb: number, zb: number) => {
    const [ax, az] = P(xa, za);
    const [bx, bz] = P(xb, zb);
    c.strokeRect(ax, az, bx - ax, bz - az);
  };
  rect(-L, -Wd, L, Wd);
  c.beginPath();
  c.moveTo(...P(0, -Wd));
  c.lineTo(...P(0, Wd));
  c.stroke();
  const circle = (x: number, z: number, r: number, a0 = 0, a1 = Math.PI * 2) => {
    c.beginPath();
    c.arc(...P(x, z), r * ppm, a0, a1);
    c.stroke();
  };
  circle(0, 0, 9.15);
  for (const s of [-1, 1]) {
    const gx = s * L;
    rect(gx, -20.16, gx - s * 16.5, 20.16); // penalty area
    rect(gx, -9.16, gx - s * 5.5, 9.16); // goal area
    const spot = gx - s * 11;
    c.beginPath();
    c.arc(...P(spot, 0), 0.11 * ppm, 0, Math.PI * 2);
    c.fill();
    // penalty arc: part of r=9.15 circle outside the area
    const a = Math.acos(5.5 / 9.15);
    if (s > 0) circle(spot, 0, 9.15, Math.PI - a, Math.PI + a);
    else circle(spot, 0, 9.15, -a, a);
    // corner arcs
    circle(gx, -Wd, 1, s > 0 ? Math.PI / 2 : 0, s > 0 ? Math.PI : Math.PI / 2);
    circle(gx, Wd, 1, s > 0 ? Math.PI : -Math.PI / 2, s > 0 ? Math.PI * 1.5 : 0);
  }
  c.beginPath();
  c.arc(...P(0, 0), 0.11 * ppm, 0, Math.PI * 2);
  c.fill();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;

  const group = new THREE.Group();
  group.name = 'pitch';
  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(G.length, G.width),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0, envMapIntensity: 0.4 }),
  );
  // PlaneGeometry lies in XY; rotating -90° about X sends plane +Y → world -Z,
  // so the canvas top (z = -width/2 in P()) lands at world -Z as drawn.
  grass.rotation.x = -Math.PI / 2;
  grass.position.y = 0.01;
  grass.receiveShadow = true;
  group.add(grass);
  return group;
}
