/**
 * Sponsor LED screens standing in front of the stands (stadium.json structures.sponsorScreens): a
 * dark frame, a header panel with the stadium's name in two scripts, and a lit face with the
 * advertiser's picture. The pictures are drawn here, not copied from a photograph.
 */
import * as THREE from 'three';
import type { SponsorScreenSpec } from '../spec/types';

const FONT_LATIN = 'bold 54px Helvetica, Arial, sans-serif';
const FONT_HEBREW = 'bold 58px "Arial Hebrew", "Noto Sans Hebrew", Arial, sans-serif';

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A red face with fries standing up out of the top and golden arches below them. */
function friesFace(w: number, h: number): THREE.CanvasTexture {
  return canvasTexture(w, h, (c) => {
    c.fillStyle = '#d8281c';
    c.fillRect(0, 0, w, h);
    // fries: soft yellow sticks of several lengths, fanned a little, from the top edge down
    const n = 15;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const x = w * (0.12 + 0.76 * u);
      const len = h * (0.34 + 0.2 * Math.abs(Math.sin(i * 2.3 + 1)));
      const lean = (u - 0.5) * 0.28 + Math.sin(i * 5.1) * 0.05;
      c.save();
      c.translate(x, 0);
      c.rotate(lean);
      const g = c.createLinearGradient(-w * 0.02, 0, w * 0.02, 0);
      g.addColorStop(0, '#f4b81f');
      g.addColorStop(0.5, '#ffd34a');
      g.addColorStop(1, '#e8a317');
      c.fillStyle = g;
      c.beginPath();
      c.roundRect(-w * 0.021, -h * 0.05, w * 0.042, len + h * 0.05, w * 0.008);
      c.fill();
      c.restore();
    }
    // the carton's lip
    c.fillStyle = '#c3201a';
    c.fillRect(0, h * 0.5, w, h * 0.03);
    // golden arches
    const cx = w / 2, top = h * 0.58, bot = h * 0.93, half = w * 0.135;
    c.strokeStyle = '#ffc72c';
    c.lineWidth = w * 0.05;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const k of [-1, 1]) {
      c.beginPath();
      c.moveTo(cx + k * half * 1.05, bot);
      c.bezierCurveTo(cx + k * half * 1.05, top - (bot - top) * 0.28, cx + k * half * 0.05, top - (bot - top) * 0.28, cx + k * half * 0.02, (top + bot) / 2.3);
      c.stroke();
      c.beginPath();
      c.moveTo(cx + k * half * 0.02, (top + bot) / 2.3);
      c.lineTo(cx + k * half * 0.02, bot);
      c.stroke();
    }
  });
}

function headerFace(w: number, h: number, lines: string[]): THREE.CanvasTexture {
  return canvasTexture(w, h, (c) => {
    c.fillStyle = '#5b6064';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#e9edef';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    lines.forEach((line, i) => {
      c.font = /[֐-׿]/.test(line) ? FONT_HEBREW : FONT_LATIN;
      c.direction = /[֐-׿]/.test(line) ? 'rtl' : 'ltr';
      c.fillText(line, w / 2, (h * (i + 0.5)) / lines.length);
    });
  });
}

export function buildSponsorScreens(screens: SponsorScreenSpec[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'sponsor-screens';
  const dark = new THREE.MeshStandardMaterial({ color: '#2d3033', roughness: 0.6, metalness: 0.2 });
  for (const sc of screens) {
    const g = new THREE.Group();
    g.name = sc.id;
    const hh = sc.header?.height ?? 0;
    const fw = sc.width + 0.5;
    const totalH = sc.height + hh + 0.4;
    const midY = (hh - 0.0) / 2; // frame centre relative to the face centre
    const frame = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.4, totalH, 0.5), dark);
    frame.position.set(0, midY, -0.27);
    frame.castShadow = true;
    g.add(frame);
    // Mounted on the wall, not floating: a concrete backing from the frame's back into the terrace behind
    // it (the part under the rake is hidden), reaching 2.5 m below the frame
    if (sc.backM) {
      const concrete = new THREE.MeshStandardMaterial({ color: '#8d8c87', roughness: 0.9 });
      const hBack = totalH + 2.5;
      const back = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.4, hBack, sc.backM), concrete);
      back.position.set(0, midY + totalH / 2 - hBack / 2, -0.52 - sc.backM / 2 + 0.05);
      back.castShadow = back.receiveShadow = true;
      g.add(back);
    }
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(sc.width, sc.height),
      new THREE.MeshStandardMaterial({ map: friesFace(1024, Math.round(1024 * sc.height / sc.width)), emissive: '#ffffff', emissiveIntensity: 0.55, roughness: 0.4 }),
    );
    face.name = `${sc.id}-face`;
    face.material.emissiveMap = face.material.map;
    g.add(face);
    if (sc.header) {
      const hp = new THREE.Mesh(
        new THREE.PlaneGeometry(sc.width, hh),
        new THREE.MeshStandardMaterial({ map: headerFace(1024, Math.round(1024 * hh / sc.width), sc.header.lines), emissive: '#ffffff', emissiveIntensity: 0.35, roughness: 0.5 }),
      );
      hp.material.emissiveMap = hp.material.map;
      hp.position.set(0, sc.height / 2 + hh / 2 + 0.2, 0);
      g.add(hp);
    }
    g.position.set(sc.at[0], sc.at[1], sc.at[2]);
    g.rotation.y = Math.atan2(sc.facing[0], sc.facing[1]);
    group.add(g);
  }
  return group;
}
