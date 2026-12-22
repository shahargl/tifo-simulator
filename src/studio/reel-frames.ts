import { type Box3, Vector3, MathUtils } from 'three';
import type { FrameCapture, StadiumController } from '../simulator/controller';
import { standFrame, viewerLeftIsMinS } from '../tifo/primitives/stand-address';
import { shotTime, type ReelShot, type Style } from './reel-plan';

export type Look = { title: string; venue: string; color: string; style: Style };
type Lens = { shot: ReelShot; box: Box3; offset: number };
type Context = CanvasRenderingContext2D;
const { clamp, smoothstep } = MathUtils;
export const framesPerSecond = 30;

export function canvas2d(width: number, height: number, read = false) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d', { alpha: false, willReadFrequently: read })!;
}

// Score small real renders. Reward texture in the middle of a phone screen and bright
// sparks against the sky. A smooth field, empty aisle or unlit sky has very few edges.
export function subjectScore(data: Uint8ClampedArray, width: number, sky: boolean) {
  let detail = 0,
    light = 0;
  for (let i = 4 * width; i < data.length; i += 4) {
    const y = i / data.length;
    const weight = 1 - Math.abs(y - 0.5) * 1.4;
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    const contrast = Math.abs(r - data[i - width * 4]) + Math.abs(g - data[i - 3]) + Math.abs(b - data[i - 2]);
    const pitch = g > r * 1.35 && g > b * 1.35 && g < 175;
    detail += weight * Math.min(185, contrast) * (pitch ? 0.25 : 1);
    if (Math.max(r, g, b) > 205 && (!sky || y < 0.55)) light += weight;
  }
  return (detail + Math.min(light, data.length * 0.018) * (sky ? 300 : 60)) / data.length;
}

function pose({ shot, box, offset }: Lens, p: number, style: Style, panel: boolean) {
  const { axis, lat, sign } = standFrame(shot.stand);
  const side = viewerLeftIsMinS(shot.stand) ? 1 : -1;
  const size = box.getSize(new Vector3());
  const span = size.getComponent(lat);
  const target = box.getCenter(new Vector3());
  const sky = shot.kind === 'fireworks';
  const u =
    style === 'cinema'
      ? p
      : 0.46 * p + 0.54 * (p < 0.5 ? (1 - Math.pow(1 - 2 * p, 3)) / 2 : 0.5 + Math.pow(2 * p - 1, 3) / 2);
  const across = 2 * u - 1;
  const wide = shot.framing === 'wide';
  let distance = 42,
    lift = 6,
    lateral = 0,
    shift = 0,
    field = 20;
  // Horizontal field in metres, measured at the layer plane.
  switch (shot.framing) {
    case 'push':
      distance = 48 - 23 * u;
      lift = 7 - u * 5;
      lateral = -9 + 12 * u;
      field = clamp(span * 0.83, 13, 27) * (1 - 0.4 * u);
      break;
    case 'pull':
      distance = 24 + 37 * u;
      lift = 5 + 18 * u;
      lateral = 6 - 10 * u;
      field = 11 + clamp(span * 0.75, 12, 32) * u;
      break;
    case 'track':
      distance = 24;
      lift = 2;
      lateral = -14;
      shift = across * Math.min(8, span * 0.24);
      field = 13;
      break;
    case 'rise':
      distance = 36;
      lift = -5 + 39 * u;
      lateral = 10 - 15 * u;
      field = 16 + 10 * u;
      break;
    case 'detail':
      distance = 23;
      lift = 3;
      lateral = 12 - 8 * u;
      field = 6.8 + 2.5 * u;
      break;
    case 'arc':
      lateral = 24 * Math.sin(across * 0.94);
      distance = 30 * Math.cos(across * 0.94);
      lift = 14 - 8 * u;
      field = clamp(span * 0.5, 11, 22);
      break;
    case 'wide':
      distance = axis === 0 ? 101 : 78;
      lift = 6 + 9 * u;
      lateral = across * 4;
      field = clamp(span * 1.03, 45, 128) * (0.85 + 0.15 * u);
      break;
  }
  const banner = ['dropBanner', 'manuela', 'cards'].includes(shot.kind);
  if (banner && panel && !wide) {
    field = clamp(span * 1.16, 22, 100);
    lift = shot.kind === 'manuela' ? 7 : 19 + 16 * u;
    distance = 49;
  } else if (banner && shot.framing === 'detail') {
    field = clamp(span * 0.67, 15, 23);
    lift = 18;
  } else if (!wide && shot.kind === 'pyro') {
    lift = Math.max(1, lift * 0.4);
    field = Math.min(field, 13);
    target.y += 1.3;
  }
  if (sky) {
    target.y = wide ? 24 : 29;
    distance = wide ? 95 : 66;
    field = wide ? 103 : panel ? 68 : shot.framing === 'detail' ? 23 : 36 - 7 * u;
    lift = -17 + 4 * u;
    if (!wide && shot.framing === 'detail') target.y = 36;
    if (panel && !wide) target.y = 38;
  } else if (shot.kind === 'smoke') target.y += 4;
  else if (wide) target.y = Math.max(10, target.y);
  if (!wide && !sky && shot.kind === 'frontBanner') target.y += 1.6;
  target.setComponent(lat, target.getComponent(lat) + side * (shift + offset * Math.min(span, 64)));
  const pos = target.clone();
  pos.setComponent(axis, sign * Math.max(-(axis === 0 ? 48 : 30), target.getComponent(axis) * sign - distance));
  pos.setComponent(lat, clamp(target.getComponent(lat) + side * lateral, axis === 0 ? -32 : -48, axis === 0 ? 32 : 48));
  pos.y = Math.max(2.4, target.y + lift);
  const fov = clamp(
    (2 * Math.atan((field * (panel ? 0.59 : 16 / 9)) / (2 * pos.distanceTo(target))) * 180) / Math.PI,
    7,
    78,
  );
  return { pos, target, fov };
}

function drawView(capture: FrameCapture, lens: Lens, p: number, style: Style, panel = false) {
  const { pos, target, fov } = pose(lens, p, style, panel);
  return capture.render(shotTime(lens.shot, p), pos, target, fov);
}

function lensFor(capture: FrameCapture, shot: ReelShot, offset = 0): Lens {
  const box = capture.bounds(shot.id);
  if (!box || box.isEmpty()) throw new Error('Missing layer');
  return { shot, box, offset };
}

// In the final split screen, keep the whole stand readable between two independent angles.
function panels(shots: ReelShot[], offsets: number[], index: number) {
  if (shots[index].framing !== 'wide') return [{ shot: shots[index], offset: offsets[index] }];
  const alternatives = shots.map((s, i) => ({ s, i })).filter(({ s, i }) => i !== index && s.kind !== 'fireworks');
  const top =
    alternatives.find(({ s }) => ['manuela', 'dropBanner', 'cards', 'frontBanner'].includes(s.kind)) ?? alternatives[0];
  const bottom =
    alternatives.find(({ s }) => s.id !== top?.s.id && s.kind === 'pyro') ??
    alternatives.find(({ s }) => s.id !== top?.s.id && s.kind === 'handFlags') ??
    alternatives.at(-1);
  return [
    { shot: { ...shots[top?.i ?? 0], framing: 'rise' as const }, offset: offsets[top?.i ?? 0] },
    { shot: shots[index], offset: 0 },
    { shot: { ...shots[bottom?.i ?? 1], framing: 'track' as const }, offset: offsets[bottom?.i ?? 1] },
  ];
}

export function composeShot(
  capture: FrameCapture,
  ctx: Context,
  shots: ReelShot[],
  offsets: number[],
  index: number,
  look: Look,
) {
  const views = panels(shots, offsets, index).map(({ shot, offset }) => lensFor(capture, shot, offset));
  const { width, height } = ctx.canvas;
  const band = views.length > 1;
  const h = band ? Math.round(height * 0.33125) : height;
  capture.resize(width, h);
  const scale = width / 720;
  const shade = ctx.createRadialGradient(360, 622, 150, 360, 622, 755);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(3,5,14,.38)');
  return (p: number) => {
    ctx.save();
    if (band) {
      ctx.fillStyle = '#080a0e';
      ctx.fillRect(0, 0, width, height);
    }
    views.forEach((lens, i) => {
      const view = drawView(capture, lens, p, look.style, band);
      const y = Math.round((i * (height - h)) / 2);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y, width, h);
      ctx.clip();
      ctx.translate(width / 2, y + h / 2);
      if (!band && look.style !== 'cinema') {
        const angle = (index % 2 ? 1 : -1) * (1 - p) * 0.04;
        const punch = 1.08 + 0.11 * Math.pow(1 - p, 5);
        ctx.rotate(angle);
        ctx.scale(punch, punch);
      }
      ctx.filter = 'brightness(1.13) contrast(1.06) saturate(1.13)';
      ctx.drawImage(view, -width / 2, -h / 2, width, h);
      ctx.restore();
    });
    ctx.scale(scale, scale);
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 720, 1280);
    if (index === 0 && look.title) drawTitle(ctx, look, p, shots[index].kind === 'fireworks');
    ctx.restore();
  };
}

// Editor preview and high-resolution export use the same camera decisions.
export async function storyboard(controller: StadiumController, shots: ReelShot[], look: Look, signal: AbortSignal) {
  const frames: string[] = [];
  const offsets: number[] = [];
  const probe = canvas2d(54, 96, true);
  const poster = canvas2d(270, 480);
  await controller.captureFrames(async (capture) => {
    capture.resize(162, 288);
    for (const shot of shots) {
      signal.throwIfAborted();
      const lens = lensFor(capture, shot);
      const fixed = shot.framing === 'wide' || ['dropBanner', 'manuela', 'frontBanner', 'cards'].includes(shot.kind);
      let best = -Infinity,
        chosen = 0;
      for (const offset of fixed ? [0] : [0, -0.23, 0.23]) {
        probe.drawImage(drawView(capture, { ...lens, offset }, 0.45, look.style), 0, 0, 54, 96);
        const score = subjectScore(probe.getImageData(0, 0, 54, 96).data, 54, shot.kind === 'fireworks');
        if (score > best) {
          best = score;
          chosen = offset;
        }
      }
      offsets.push(chosen);
    }
    for (let i = 0; i < shots.length; i++) {
      signal.throwIfAborted();
      composeShot(capture, poster, shots, offsets, i, look)(0.45);
      frames.push(poster.canvas.toDataURL('image/jpeg', 0.94));
    }
  });
  return { frames, offsets };
}

function drawTitle(ctx: Context, look: Look, p: number, sky: boolean) {
  const [headline, ...rest] = look.title.split(/\s+·\s+/);
  const caption = rest.join(' · ') || look.venue;
  const y = sky ? 842 : 225;
  const a = 1 - smoothstep(p, 0.79, 1);
  ctx.globalAlpha = a;
  const bg = ctx.createLinearGradient(0, sky ? 1110 : 0, 0, sky ? 740 : 520);
  bg.addColorStop(0, 'rgba(3,4,7,.9)');
  bg.addColorStop(1, 'rgba(3,4,7,0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 720, 1280);
  ctx.translate(346, y + 20 * Math.pow(1 - p, 9) - 26 * (1 - a));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = /[א-ת]/.test(headline) ? 'rtl' : 'ltr';
  const hero = headline.trim().toUpperCase();
  const lines = [hero];
  if (hero.length > 16 && hero.includes(' ')) {
    const mid = hero.length / 2;
    const split = hero
      .split('')
      .reduce((best, c, i) => (c === ' ' && Math.abs(i - mid) < Math.abs(best - mid) ? i : best), 0);
    if (split > 0) lines.splice(0, 1, hero.slice(0, split), hero.slice(split + 1));
  }
  const size = lines.length === 1 ? 112 : 78;
  ctx.save();
  if (look.style !== 'cinema') ctx.transform(1, -0.045, -0.12, 1, 0, 0);
  ctx.font = '1000 ' + size + 'px system-ui, sans-serif';
  ctx.fillStyle = '#fffdf5';
  ctx.shadowColor = 'rgba(0,0,0,.8)';
  ctx.shadowBlur = 9;
  lines.forEach((line, i) => ctx.fillText(line, 0, (i - (lines.length - 1) / 2) * size, 574));
  ctx.restore();
  const lineY = lines.length === 1 ? 77 : 99;
  ctx.fillStyle = look.color;
  const length = 70 + 210 * smoothstep(p, 0, 0.28);
  ctx.fillRect(-length / 2, lineY, length, 7);
  ctx.font = '800 30px system-ui';
  ctx.fillStyle = '#fff';
  ctx.fillText(caption, 0, lineY + 40, 520);
}

// The encoder visits every frame. Live playback can skip late frames to stay on the audio clock.
export function sequence(capture: FrameCapture, ctx: Context, shots: ReelShot[], offsets: number[], look: Look) {
  const { canvas } = ctx;
  const { width, height } = canvas;
  const opening = canvas2d(width, height),
    previous = canvas2d(width, height);
  const total = shots.reduce((sum, s) => sum + s.seconds * framesPerSecond, 0);
  let index = -1,
    start = 0,
    end = 0;
  let draw: (p: number) => void;
  return (frame: number) => {
    if (frame >= end) {
      if (index >= 0) previous.drawImage(canvas, 0, 0);
      do {
        start = end;
        index++;
        end += shots[index].seconds * framesPerSecond;
      } while (frame >= end);
      draw = composeShot(capture, ctx, shots, offsets, index, look);
    }
    const local = frame - start;
    draw(local / (end - start));
    if (frame === 0) opening.drawImage(canvas, 0, 0);
    // Short push through each cut. The final frames resolve back into the opening.
    const loop = total - frame <= 9;
    const cinema = look.style === 'cinema';
    const fade = cinema ? 10 : 4;
    if (loop || (index && local < fade)) {
      const k = loop ? (total - frame - 1) / 9 : local / fade;
      const zoom = cinema ? 1 : 1 + 0.21 * (loop ? k : 1 - k);
      ctx.save();
      ctx.globalAlpha = loop ? 1 - k * k : Math.pow(1 - k, 2) * 0.65;
      ctx.drawImage(
        loop ? opening.canvas : previous.canvas,
        (width * (1 - zoom)) / 2,
        (height * (1 - zoom)) / 2,
        width * zoom,
        height * zoom,
      );
      ctx.restore();
    }
    return { index, keyFrame: local === 0 };
  };
}
