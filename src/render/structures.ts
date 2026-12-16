import * as THREE from 'three';
import type { ArchSpec, StadiumSpec } from '../spec/types';
import type { SeatStore } from '../geometry/seatplan';
import { buildSponsorScreens } from './sponsor-screen';

const UP = new THREE.Vector3(0, 1, 0);

/** Collects cylinder members (start → end, radius) into one InstancedMesh. */
export class Members {
  private items: { a: THREE.Vector3; b: THREE.Vector3; r: number }[] = [];
  add(a: THREE.Vector3, b: THREE.Vector3, r: number) {
    this.items.push({ a: a.clone(), b: b.clone(), r });
  }
  build(material: THREE.Material): THREE.InstancedMesh {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, false);
    const mesh = new THREE.InstancedMesh(geo, material, this.items.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const d = new THREE.Vector3();
    const mid = new THREE.Vector3();
    this.items.forEach(({ a, b, r }, i) => {
      d.subVectors(b, a);
      const len = d.length();
      q.setFromUnitVectors(UP, d.normalize());
      mid.addVectors(a, b).multiplyScalar(0.5);
      m.compose(mid, q, new THREE.Vector3(r, len, r));
      mesh.setMatrixAt(i, m);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

export interface Floodlights {
  heads: THREE.InstancedMesh;
  /** Positions + aim points of a representative subset, for real SpotLights. */
  rigs: { pos: THREE.Vector3; target: THREE.Vector3 }[];
}

function archGeometry(a: ArchSpec) {
  const from = new THREE.Vector3(a.from[0], 0, a.from[1]);
  const to = new THREE.Vector3(a.to[0], 0, a.to[1]);
  const span = from.distanceTo(to);
  const dir = to.clone().sub(from).normalize();
  // horizontal perpendicular pointing toward the pitch centre
  let side = new THREE.Vector3(-dir.z, 0, dir.x);
  const mid = from.clone().add(to).multiplyScalar(0.5);
  if (side.dot(mid.clone().negate()) < 0) side = side.negate();
  const sa = 0.5 - a.flatLength / span / 2;
  const height = (s: number) => {
    const u = s < sa ? s / sa : s > 1 - sa ? (1 - s) / sa : 1;
    const e = 1 - Math.pow(1 - u, 1.7);
    return a.springHeight + (a.crownHeight - a.springHeight) * e;
  };
  const depth = (s: number) => {
    const u = Math.min(s, 1 - s) / 0.1;
    return 1.6 + (a.depth - 1.6) * Math.min(1, u);
  };
  const at = (s: number, off: number, up: number) => from.clone().lerp(to, s).addScaledVector(side, off).setY(height(s) + up);
  return { span, side, at, depth };
}

export function buildStructures(spec: StadiumSpec, store: SeatStore) {
  const group = new THREE.Group();
  group.name = 'structures';
  const S = spec.structures;
  const white = new THREE.MeshStandardMaterial({ color: '#f1f1ef', roughness: 0.42, metalness: 0.15 });
  const concrete = new THREE.MeshStandardMaterial({ color: '#ecebe7', roughness: 0.75 });

  // pylons
  for (const p of S.pylons) {
    const g = new THREE.CylinderGeometry(p.diameter / 2 * 0.95, p.diameter / 2, p.height, 40);
    g.translate(0, p.height / 2, 0);
    const mesh = new THREE.Mesh(g, concrete);
    mesh.position.set(p.at[0], 0, p.at[1]);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(p.diameter / 2 + 0.25, p.diameter / 2 + 0.25, 0.6, 40), white);
    cap.position.set(p.at[0], p.height + 0.3, p.at[1]);
    group.add(cap);
  }

  // arches: triangular trusses (two bottom chords = lighting bridge, one top chord)
  const members = new Members();
  const lights: { pos: THREE.Vector3; aim: THREE.Vector3 }[] = [];
  for (const a of S.arches) {
    const { span, at, depth } = archGeometry(a);
    const N = Math.max(8, Math.round(span / a.panel));
    const w = a.width / 2;
    const BL: THREE.Vector3[] = [];
    const BR: THREE.Vector3[] = [];
    const T: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) {
      const s = i / N;
      BL.push(at(s, w, 0));
      BR.push(at(s, -w, 0));
      if (i < N) {
        const sm = (i + 0.5) / N;
        T.push(at(sm, 0, depth(sm)));
      }
    }
    for (let i = 0; i < N; i++) {
      members.add(BL[i], BL[i + 1], 0.32);
      members.add(BR[i], BR[i + 1], 0.32);
      if (i < N - 1) members.add(T[i], T[i + 1], 0.42);
      members.add(BL[i], T[i], 0.16);
      members.add(BR[i], T[i], 0.16);
      members.add(T[i], BL[i + 1], 0.16);
      members.add(T[i], BR[i + 1], 0.16);
      members.add(BL[i], BR[i], 0.12);
    }
    members.add(BL[N], BR[N], 0.12);
    // feet onto the pylons
    members.add(T[0], BL[0], 0.42);
    members.add(T[N - 1], BL[N], 0.42);
    // floodlights along the pitch-side chord
    for (let k = 0; k < a.floodlights; k++) {
      const s = 0.1 + (0.8 * (k + 0.5)) / a.floodlights;
      const p = at(s, w + 0.5, -0.4);
      lights.push({ pos: p, aim: new THREE.Vector3(p.x * 0.25, 0, 0) });
    }
  }

  // canopy (hung from the west arch)
  for (const c of S.canopies) {
    const [x0, x1] = c.x;
    const [zf, zb] = c.z;
    const [hf, hb] = c.height;
    const shape = new THREE.BufferGeometry();
    const t = 0.35;
    const v = [
      [x0, hf, zf], [x1, hf, zf], [x1, hb, zb], [x0, hb, zb],
    ];
    const p: number[] = [];
    const quad = (a: number[], b: number[], cc: number[], d: number[]) => p.push(...a, ...b, ...cc, ...a, ...cc, ...d);
    const lift = (q: number[], dy: number) => [q[0], q[1] + dy, q[2]];
    quad(v[0], v[1], v[2], v[3]);
    quad(lift(v[0], -t), lift(v[3], -t), lift(v[2], -t), lift(v[1], -t));
    quad(lift(v[0], -t), lift(v[1], -t), v[1], v[0]);
    shape.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    shape.computeVertexNormals();
    const roof = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color: c.color ?? '#f4f4f2', roughness: 0.5, metalness: 0.2, side: THREE.DoubleSide }));
    roof.castShadow = roof.receiveShadow = true;
    roof.userData.cameraOverhang = true; // the camera may pass under it (render/camera-bounds.ts)
    group.add(roof);
    // space-frame underside
    const frame = new Members();
    const hz = (z: number) => hf + ((z - zf) / (zb - zf)) * (hb - hf);
    const nx = Math.round((x1 - x0) / 4.5);
    const nz = Math.round(Math.abs(zb - zf) / 4.5);
    for (let i = 0; i <= nx; i++) {
      const x = x0 + ((x1 - x0) * i) / nx;
      frame.add(new THREE.Vector3(x, hf - t - c.depth, zf), new THREE.Vector3(x, hb - t - c.depth, zb), 0.09);
    }
    for (let j = 0; j <= nz; j++) {
      const z = zf + ((zb - zf) * j) / nz;
      frame.add(new THREE.Vector3(x0, hz(z) - t - c.depth, z), new THREE.Vector3(x1, hz(z) - t - c.depth, z), 0.09);
      for (let i = 0; i < nx; i++) {
        const xa = x0 + ((x1 - x0) * i) / nx;
        const xb = x0 + ((x1 - x0) * (i + 1)) / nx;
        frame.add(new THREE.Vector3(xa, hz(z) - t - c.depth, z), new THREE.Vector3((xa + xb) / 2, hz(z) - t, z), 0.06);
        frame.add(new THREE.Vector3(xb, hz(z) - t - c.depth, z), new THREE.Vector3((xa + xb) / 2, hz(z) - t, z), 0.06);
      }
    }
    // hangers from the arch bottom chord
    const arch = S.arches.find((a) => a.side === c.side);
    if (arch) {
      const { at } = archGeometry(arch);
      const fx0 = arch.from[0];
      const fx1 = arch.to[0];
      for (let i = 0; i <= nx; i += 2) {
        const x = x0 + ((x1 - x0) * i) / nx;
        const s = (x - fx0) / (fx1 - fx0);
        const top = at(s, 0, 0);
        members.add(top, new THREE.Vector3(top.x, hz(top.z), top.z), 0.07);
      }
    }
    const frameMesh = frame.build(white);
    frameMesh.userData.cameraOverhang = true;
    group.add(frameMesh);
    // canopy-edge floodlights
    if (spec.id === 'teddy') {
      // Only the innermost of the three end-roof strips faces the pitch.
      const end = c.side === 'south' || c.side === 'north';
      if (end && !c.id.endsWith('-front')) continue;
      const edge = c.side === 'south' ? x1 : x0;
      for (let i = 0; i < 18; i++) {
        const u = (i + .5) / 18;
        const x = end ? edge : x0 + (x1-x0)*u;
        const z = end ? zf + (zb-zf)*u : zf;
        const pos = new THREE.Vector3(x, hf - t - .4, z);
        lights.push({pos, aim: new THREE.Vector3(x * .3, 0, z * .3)});
      }
      continue;
    }
    for (let i = 0; i < 18; i++) {
      const x = x0 + 1 + ((x1 - x0 - 2) * i) / 17;
      const pos = new THREE.Vector3(x, hf - t - 0.4, zf + 0.6);
      lights.push({ pos, aim: new THREE.Vector3(x * 0.4, 0, 8) });
    }
  }
  const trusses = members.build(white);
  trusses.userData.cameraSolid = false; // see-through: the camera may pass between the members
  group.add(trusses);

  const floodlights = floodlightHeads(lights);
  group.add(floodlights.heads);

  // screens: white frame on legs, emissive LED face
  const screens: THREE.Mesh[] = [];
  for (const sc of S.screens) {
    // stand top near the screen
    let top = 0;
    for (let i = 0; i < store.count; i++) {
      const dx = store.position[i * 3] - sc.at[0];
      const dz = store.position[i * 3 + 2] - sc.at[2];
      if (dx * dx + dz * dz < 18 * 18) top = Math.max(top, store.position[i * 3 + 1]);
    }
    // at[1] > 0 is the measured face-centre height; otherwise stand the screen on the stand top
    const bottom = sc.at[1] > 0 ? sc.at[1] - sc.height / 2 : top + 3.2;
    const legLen = Math.max(3.6, bottom - top + 0.4);
    const g = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(sc.width + 0.3, sc.height + 0.3, 0.9), white); // a thin frame, as in photos
    frame.castShadow = true;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(sc.width, sc.height), new THREE.MeshStandardMaterial({ color: '#050507', emissive: '#ffffff', emissiveIntensity: 0.0, roughness: 0.3 }));
    face.position.z = 0.46;
    face.name = sc.id;
    screens.push(face);
    g.add(frame, face);
    if (sc.hung) {
      for (const lx of [-sc.width / 2 + 1, sc.width / 2 - 1]) {
        const hanger = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.5, 0.12), white);
        hanger.position.set(lx, sc.height / 2 + 1.25, 0);
        hanger.userData.cameraSolid = false;
        g.add(hanger);
      }
    }
    for (const lx of sc.hung ? [] : [-sc.width / 2 + 1, -sc.width / 6, sc.width / 6, sc.width / 2 - 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.35, legLen, 0.35), white);
      leg.position.set(lx, -sc.height / 2 - legLen / 2, 0);
      leg.castShadow = true;
      g.add(leg);
    }
    g.position.set(sc.at[0], bottom + sc.height / 2, sc.at[2]);
    g.rotation.y = Math.atan2(sc.facing[0], sc.facing[1]);
    group.add(g);
  }

  if (S.sponsorScreens?.length) group.add(buildSponsorScreens(S.sponsorScreens));

  // goals
  const goals = spec.structures.goals;
  const postMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.3 });
  for (const s of [-1, 1]) {
    const gx = s * spec.pitch.length / 2;
    const gp = new THREE.Group();
    const post = (a: THREE.Vector3, b: THREE.Vector3, r = 0.06) => {
      const d = b.clone().sub(a);
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 12), postMat);
      mesh.position.copy(a.clone().add(b).multiplyScalar(0.5));
      mesh.quaternion.setFromUnitVectors(UP, d.normalize());
      mesh.castShadow = true;
      gp.add(mesh);
    };
    const hw = goals.width / 2;
    post(new THREE.Vector3(gx, 0, -hw), new THREE.Vector3(gx, goals.height, -hw));
    post(new THREE.Vector3(gx, 0, hw), new THREE.Vector3(gx, goals.height, hw));
    post(new THREE.Vector3(gx, goals.height, -hw), new THREE.Vector3(gx, goals.height, hw));
    const back = gx + s * goals.depth;
    post(new THREE.Vector3(back, 0, -hw), new THREE.Vector3(back, goals.height * 0.55, -hw), 0.03);
    post(new THREE.Vector3(back, 0, hw), new THREE.Vector3(back, goals.height * 0.55, hw), 0.03);
    // net
    const net: number[] = [];
    const step = 0.12;
    const P = (u: number, v: number, face: 'top' | 'back' | 'l' | 'r') => {
      if (face === 'top') return [gx + s * u * goals.depth, goals.height - u * goals.height * 0.45, -hw + v * goals.width];
      if (face === 'back') return [back, v * goals.height * 0.55, -hw + u * goals.width];
      const z = face === 'l' ? -hw : hw;
      return [gx + s * u * goals.depth, v * (goals.height - u * goals.height * 0.45), z];
    };
    for (const face of ['top', 'back', 'l', 'r'] as const) {
      const nu = Math.round((face === 'back' ? goals.width : goals.depth) / step);
      const nv = Math.round((face === 'top' ? goals.width : goals.height) / step);
      for (let i = 0; i <= nu; i++) net.push(...P(i / nu, 0, face), ...P(i / nu, 1, face));
      for (let j = 0; j <= nv; j++) net.push(...P(0, j / nv, face), ...P(1, j / nv, face));
    }
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.Float32BufferAttribute(net, 3));
    gp.add(new THREE.LineSegments(ng, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35 })));
    group.add(gp);
  }

  // LED advertising boards round the pitch
  const boards = buildBoards(spec);
  group.add(boards.mesh);

  // dugouts: built into the front of the stand (a glazed booth with a fascia over it), or acrylic
  // shells standing on the touchline
  const booth = {
    glass: new THREE.MeshPhysicalMaterial({ color: '#dbe6ee', transparent: true, opacity: 0.22, roughness: 0.05, depthWrite: false }),
    shell: new THREE.MeshStandardMaterial({ color: '#d9d8d4', roughness: 0.75 }),
    inside: new THREE.MeshStandardMaterial({ color: '#25262b', roughness: 0.9 }),
    fascia: new THREE.MeshStandardMaterial({ color: '#16161b', roughness: 0.6 }),
    seat: new THREE.MeshStandardMaterial({ color: '#2a2540', roughness: 0.6 }),
    roof: new THREE.MeshStandardMaterial({ color: '#aeaba5', roughness: 0.85 }),
  };
  for (const d of S.dugouts) {
    if (d.builtIn) {
      const { depth, height } = d.builtIn;
      const s = Math.sign(d.z); // away from the pitch, into the stand
      const back = d.z + s * depth;
      const zc = (d.z + back) / 2;
      const add = (m: THREE.Material, g: THREE.BufferGeometry, x: number, y: number, z: number) => {
        const mesh = new THREE.Mesh(g, m);
        mesh.position.set(x, y, z);
        mesh.receiveShadow = true;
        group.add(mesh);
      };
      // the dark interior: floor, back wall and ends; the roof slab and its fascia
      add(booth.inside, new THREE.BoxGeometry(d.length, height, 0.2), d.centreX, height / 2, back - s * 0.1);
      for (const e of [-1, 1]) add(booth.shell, new THREE.BoxGeometry(0.25, height, depth), d.centreX + e * (d.length / 2 - 0.125), height / 2, zc);
      add(booth.roof, new THREE.BoxGeometry(d.length, 0.3, depth), d.centreX, height - 0.15, zc);
      add(booth.fascia, new THREE.BoxGeometry(d.length, 0.45, 0.06), d.centreX, height - 0.25, d.z - s * 0.03);
      // two rows of bucket seats, the back one raised
      for (const [k, zz] of [[0, 0.62], [1, 0.3]] as const) {
        add(booth.seat, new THREE.BoxGeometry(d.length - 0.8, 0.45 + k * 0.3, 0.5), d.centreX, (0.45 + k * 0.3) / 2, back - s * (depth * zz));
      }
      add(booth.glass, new THREE.PlaneGeometry(d.length - 0.5, height - 0.5), d.centreX, (height - 0.5) / 2, d.z + s * 0.08);
      continue;
    }
    // half-cylinder (θ∈[0,π] is the x≥0 half); rotating about Z lays its axis
    // along X with the open side down.
    const sg = new THREE.CylinderGeometry(1.6, 1.6, d.length, 24, 1, true, 0, Math.PI);
    sg.rotateZ(Math.PI / 2);
    const shell = new THREE.Mesh(
      sg,
      new THREE.MeshPhysicalMaterial({ color: '#dbe6ee', transparent: true, opacity: 0.28, roughness: 0.05, side: THREE.DoubleSide, depthWrite: false }),
    );
    shell.position.set(d.centreX, 0, d.z);
    group.add(shell);
    const bench = new THREE.Mesh(new THREE.BoxGeometry(d.length - 0.6, 0.5, 0.6), new THREE.MeshStandardMaterial({ color: '#2a2540' }));
    bench.position.set(d.centreX, 0.25, d.z - 0.7);
    group.add(bench);
  }

  return { group, floodlights, screens, boards };
}

/** Emissive floodlight heads aimed at the pitch, and the subset that casts real light. */
export function floodlightHeads(lights: { pos: THREE.Vector3; aim: THREE.Vector3 }[]): Floodlights {
  const headGeo = new THREE.BoxGeometry(0.75, 0.55, 0.28);
  const headMat = new THREE.MeshStandardMaterial({ color: '#2a2a2e', emissive: new THREE.Color('#fff6e8'), emissiveIntensity: 0.0, roughness: 0.4, metalness: 0.6 });
  const heads = new THREE.InstancedMesh(headGeo, headMat, lights.length);
  const m = new THREE.Matrix4();
  const o = new THREE.Object3D();
  lights.forEach((l, i) => {
    o.position.copy(l.pos);
    o.lookAt(l.aim);
    o.updateMatrix();
    heads.setMatrixAt(i, m.copy(o.matrix));
  });
  heads.userData.cameraSolid = false;
  const rigs = lights.filter((_, i) => i % Math.ceil(lights.length / 14) === 0).map((l) => ({ pos: l.pos, target: l.aim }));
  return { heads, rigs };
}

function buildBoards(spec: StadiumSpec) {
  const { height, offset, lightNorthEnd, words = ['BLOOMFIELD', 'TEL AVIV–YAFO', 'אצטדיון בלומפילד', 'SPORT PALACES'] } = spec.structures.boards;
  const L = spec.pitch.length / 2 + offset;
  const W = spec.pitch.width / 2 + offset;
  // canvas: repeating generic venue graphics (no third-party brands)
  const cv = document.createElement('canvas');
  cv.width = 2048;
  cv.height = lightNorthEnd ? 128 : 64;
  const c = cv.getContext('2d')!;
  const grad = c.createLinearGradient(0, 0, 2048, 0);
  grad.addColorStop(0, '#3b2a8f');
  grad.addColorStop(0.5, '#6b4fd8');
  grad.addColorStop(1, '#3b2a8f');
  c.fillStyle = grad;
  c.fillRect(0, 0, 2048, 64);
  c.fillStyle = '#ffffff';
  c.font = 'bold 38px -apple-system, Helvetica, Arial';
  c.textBaseline = 'middle';
  let x = 20;
  for (let i = 0; x < 2048; i++) {
    const wd = words[i % words.length];
    c.fillText(wd, x, 34);
    x += c.measureText(wd).width + 90;
  }
  if(lightNorthEnd) {
    // The match still has a separate pale LED strip in front of the dark
    // printed cloths. Leave its copy venue-neutral; sponsors change per game.
    c.fillStyle='#f7f3f1'; c.fillRect(0,64,2048,64);
    c.fillStyle='#343233'; c.fillRect(0,64,2048,2); c.fillRect(0,125,2048,3);
    c.textAlign='center'; c.font='500 32px Arial, sans-serif';
    for(let i=0;i<4;i++) {
      c.fillStyle='#bcb8b7'; c.fillRect(i*512,66,2,59);
      c.fillStyle=i%2?'#49272c':'#352f31';
      c.fillText(i%2?'תל אביב–יפו':'אצטדיון בלומפילד',i*512+256,97);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  const runs: [THREE.Vector3, THREE.Vector3][] = [
    [new THREE.Vector3(-L + 4, 0, -W), new THREE.Vector3(L - 4, 0, -W)],
    [new THREE.Vector3(L - 4, 0, W), new THREE.Vector3(-L + 4, 0, W)],
    [new THREE.Vector3(L, 0, -W + 6), new THREE.Vector3(L, 0, W - 6)],
    [new THREE.Vector3(-L, 0, W - 6), new THREE.Vector3(-L, 0, -W + 6)],
  ];
  // Each run gets a pitch-facing LED face and a plain dark back (one-sided, so text never mirrors).
  const pos: number[] = [];
  const uv: number[] = [];
  const g = new THREE.BufferGeometry();
  let v = 0;
  for (const [a, b] of runs) {
    const len = a.distanceTo(b);
    const u = len / 32;
    // triangle normal of (a, b, b+up) is (b-a) x up; flip so the face looks at the centre spot
    const d = b.clone().sub(a);
    const nrm = new THREE.Vector3(-d.z, 0, d.x);
    const toC = a.clone().add(b).multiplyScalar(-0.5);
    const [p, q] = nrm.dot(toC) < 0 ? [b, a] : [a, b];
    const [u0, u1] = nrm.dot(toC) < 0 ? [u, 0] : [0, u];
    // face
    pos.push(p.x, 0, p.z, q.x, 0, q.z, q.x, height, q.z, p.x, 0, p.z, q.x, height, q.z, p.x, height, p.z);
    // Canvas top is texture V=1. Use half-texel insets on the two-row atlas.
    const home=lightNorthEnd && a.x===L && b.x===L;
    const v0=lightNorthEnd ? (home ? 0.5 : 64.5)/128 : 0;
    const v1=lightNorthEnd ? (home ? 63.5 : 127.5)/128 : 1;
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    g.addGroup(v, 6, 0);
    v += 6;
    // back (reverse winding), slightly behind
    const o = toC.clone().normalize().multiplyScalar(-0.12);
    pos.push(q.x + o.x, 0, q.z + o.z, p.x + o.x, 0, p.z + o.z, p.x + o.x, height, p.z + o.z, q.x + o.x, 0, q.z + o.z, p.x + o.x, height, p.z + o.z, q.x + o.x, height, q.z + o.z);
    uv.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    g.addGroup(v, 6, 1);
    v += 6;
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: '#111', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.6, roughness: 0.4 });
  const back = new THREE.MeshStandardMaterial({ color: '#1c1c22', roughness: 0.8 });
  const mesh = new THREE.Mesh(g, [mat, back]);
  return { mesh, material: mat };
}
