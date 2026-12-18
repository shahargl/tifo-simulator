/**
 * Interactive 360° stadium turntable preview backed by a 4×4 pre-rendered WebP sprite sheet
 * (rendered with full matchday crowd). Zero WebGL on the landing page, 60fps drag-to-orbit on
 * desktop and mobile, and clean click-vs-drag discrimination so tapping opens the stadium page.
 */
import { withBase } from '../base-path';

const COLS = 4;
const ROWS = 4;
const FRAMES = COLS * ROWS;
const DRAG_PX_PER_FRAME = 22;
const CLICK_TOLERANCE = 6;

export interface TurntableOptions {
  poster?: string;
  turntable?: string;
  alt: string;
  badgeText: string;
  countText?: string;
  arrowSvg?: string;
  onOpen: () => void;
}

export function createStadiumTurntable(opts: TurntableOptions): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'ms-stage';
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', `${opts.alt} — גרור לסיבוב 360°`);

  const posterImg = document.createElement('img');
  posterImg.className = 'ms-stage-poster';
  posterImg.alt = opts.alt;
  posterImg.draggable = false;
  if (opts.poster) posterImg.src = withBase(opts.poster);
  wrap.append(posterImg);

  const spriteLayer = document.createElement('div');
  spriteLayer.className = 'ms-stage-sprite';
  spriteLayer.setAttribute('aria-hidden', 'true');
  wrap.append(spriteLayer);

  const numBadge = document.createElement('span');
  numBadge.className = 'ms-num-badge';
  numBadge.textContent = opts.badgeText;
  wrap.append(numBadge);

  const hint = document.createElement('span');
  hint.className = 'ms-orbit-hint';
  hint.textContent = '↻ 360°';
  if (opts.turntable) wrap.append(hint);

  if (opts.countText) {
    const countBadge = document.createElement('span');
    countBadge.className = 'ms-stage-count';
    countBadge.textContent = opts.countText;
    wrap.append(countBadge);
  }

  if (opts.arrowSvg) {
    const arrowBtn = document.createElement('button');
    arrowBtn.type = 'button';
    arrowBtn.className = 'ms-stage-arrow';
    arrowBtn.setAttribute('aria-label', opts.alt);
    arrowBtn.innerHTML = opts.arrowSvg;
    arrowBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    arrowBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      opts.onOpen();
    });
    wrap.append(arrowBtn);
  }

  let spriteUrl = '';
  let spriteReady = false;
  let spriteLoading = false;
  let spriteRevealed = false;
  let frame = 0;
  let dragging = false;
  let moved = 0;
  let startX = 0;
  let startFrame = 0;
  let lastX = 0;
  let velocity = 0;
  let rafId = 0;

  function revealSprite() {
    if (spriteRevealed || !spriteReady) return;
    spriteRevealed = true;
    spriteLayer.classList.add('active');
  }

  function applyFrame(f: number) {
    frame = ((f % FRAMES) + FRAMES) % FRAMES;
    const idx = Math.round(frame) % FRAMES;
    const col = idx % COLS;
    const row = Math.floor(idx / COLS);
    const xPct = (col / (COLS - 1)) * 100;
    const yPct = (row / (ROWS - 1)) * 100;
    spriteLayer.style.backgroundPosition = `${xPct}% ${yPct}%`;
  }

  function ensureSprite() {
    if (!opts.turntable || spriteReady || spriteLoading) return;
    spriteLoading = true;
    spriteUrl = withBase(opts.turntable);
    const loader = new Image();
    loader.onload = () => {
      spriteReady = true;
      spriteLoading = false;
      spriteLayer.style.backgroundImage = `url("${spriteUrl}")`;
      spriteLayer.dataset.loaded = '1';
      applyFrame(frame);
      if (dragging && moved > CLICK_TOLERANCE) revealSprite();
    };
    loader.onerror = () => {
      spriteLoading = false;
    };
    loader.src = spriteUrl;
  }

  function stopGlide() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function startGlide() {
    stopGlide();
    const tick = () => {
      if (Math.abs(velocity) < 0.015) {
        velocity = 0;
        rafId = 0;
        return;
      }
      applyFrame(frame + velocity);
      velocity *= 0.91;
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  wrap.addEventListener('pointerenter', () => {
    ensureSprite();
  });

  wrap.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    ensureSprite();
    stopGlide();
    dragging = true;
    moved = 0;
    startX = ev.clientX;
    lastX = ev.clientX;
    startFrame = frame;
    velocity = 0;
    wrap.classList.add('dragging');
    try {
      wrap.setPointerCapture(ev.pointerId);
    } catch {
      /* ignore synthetic events */
    }
  });

  wrap.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const dxTotal = ev.clientX - startX;
    const dxStep = ev.clientX - lastX;
    lastX = ev.clientX;
    moved = Math.max(moved, Math.abs(dxTotal));
    if (moved > CLICK_TOLERANCE && spriteReady) {
      revealSprite();
      hint.classList.add('interacted');
      applyFrame(startFrame - dxTotal / DRAG_PX_PER_FRAME);
      velocity = -dxStep / DRAG_PX_PER_FRAME;
    }
  });

  function endDrag(ev: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    wrap.classList.remove('dragging');
    try {
      wrap.releasePointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
    if (moved <= CLICK_TOLERANCE) {
      opts.onOpen();
    } else if (spriteReady && Math.abs(velocity) > 0.03) {
      startGlide();
    }
  }

  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', (ev) => {
    dragging = false;
    wrap.classList.remove('dragging');
    try {
      wrap.releasePointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  });

  wrap.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      ensureSprite();
      if (spriteReady) {
        revealSprite();
        hint.classList.add('interacted');
        applyFrame(frame + (ev.key === 'ArrowRight' ? 1 : -1));
      }
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      opts.onOpen();
    }
  });

  return wrap;
}
