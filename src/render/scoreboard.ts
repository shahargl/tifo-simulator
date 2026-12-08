/**
 * What the two LED screens show: the match, laid out as Bloomfield's screens show it before kickoff
 * (observed in tifo 2026-27-r09-vs-maccabi-haifa, youtube-t8VSZHUR5lA t0021, north screen):
 * a red field with a few thin light streaks, the score in big white digits at both edges, the two
 * crests in white between them and the clock under the crests. The home side is on the right (the
 * right-hand crest in that frame is Hapoel's), in Hebrew reading order. The sponsor line along the
 * bottom is left off, and the crests are drawn as a white ring with the club's name: club marks
 * are not reproduced.
 *
 * Tifos go up before kickoff, so a match shows 0 : 0 and 00:00, which is what the footage shows
 * while they are up. Without a match the home club is shown against an unnamed guest.
 */
import * as THREE from 'three';

export interface ScreenMatch {
  home?: string;
  away?: string;
}

/** Short Hebrew names as the screens and the press write them; anything else shows as given. */
const SHORT: Record<string, string> = {
  'Hapoel Tel Aviv': 'הפועל ת״א',
  'Maccabi Tel Aviv': 'מכבי ת״א',
  'Beitar Jerusalem': 'בית״ר ירושלים',
  'Maccabi Haifa': 'מכבי חיפה',
  'Ironi Kiryat Shmona': 'עירוני ק״ש',
};
const HOME = 'Hapoel Tel Aviv';
const GUEST = 'אורחת';

const W = 1024;
const H = 576;
const FONT = '-apple-system, "Helvetica Neue", Arial, sans-serif';

function streaks(c: CanvasRenderingContext2D) {
  c.strokeStyle = 'rgba(255,255,255,0.32)';
  c.lineWidth = 5;
  // 50° strokes running down to the right, in the top-right and bottom-left corners: [start x, y, length]
  const lines: [number, number, number][] = [[880, 0, 150], [940, 0, 210], [990, 45, 110], [15, 450, 140], [70, 500, 110]];
  const dx = Math.cos(0.87), dy = Math.sin(0.87);
  for (const [x, y, len] of lines) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + dx * len, y + dy * len);
    c.stroke();
  }
}

function crest(c: CanvasRenderingContext2D, x: number, y: number, name: string) {
  const r = 74;
  c.strokeStyle = '#fff';
  c.lineWidth = 9;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.stroke();
  const words = name.split(' ');
  const lines = words.length > 1 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [name];
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let size = 40;
  c.font = `800 ${size}px ${FONT}`;
  const widest = Math.max(...lines.map((l) => c.measureText(l).width));
  if (widest > r * 1.6) size = Math.floor((size * r * 1.6) / widest);
  c.font = `800 ${size}px ${FONT}`;
  lines.forEach((l, k) => c.fillText(l, x, y + (k - (lines.length - 1) / 2) * size * 1.05, r * 1.7));
}

function paint(c: CanvasRenderingContext2D, m: ScreenMatch | null) {
  const g = c.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#e2282e');
  g.addColorStop(1, '#c81a22');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  streaks(c);
  const home = SHORT[m?.home ?? HOME] ?? m?.home ?? HOME;
  const away = m?.away ? (SHORT[m.away] ?? m.away) : GUEST;
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.font = `900 330px ${FONT}`;
  // away score on the left, home on the right
  c.fillText('0', 175, 430);
  c.fillText('0', W - 175, 430);
  crest(c, 405, 225, away);
  crest(c, W - 405, 225, home);
  c.font = `800 92px ${FONT}`;
  c.fillText('00:00', W / 2, 420);
}

export function createScoreboard() {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!;
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace;
  let key = '';
  const show = (m: ScreenMatch | null | undefined) => {
    const k = `${m?.home ?? ''}|${m?.away ?? ''}`;
    if (k === key) return;
    key = k;
    paint(c, m ?? null);
    texture.needsUpdate = true;
  };
  show(null);
  return { texture, show };
}
