/**
 * What the two LED screens show: the match, laid out as Bloomfield's screens show it before kickoff
 * (observed on the north screen in tifo 2026-27-r09-vs-maccabi-haifa, youtube-t8VSZHUR5lA
 * t0017–t0034): a red field with faint vertical bands and thin white strokes, the score in tall
 * narrow white digits at both edges, the two crests as white badges between them, the clock under
 * the crests and a line of sponsors along the bottom. The home side is on the right (the right-hand
 * crest is Hapoel's). Club marks and sponsors are not reproduced: the badges carry the clubs'
 * initials and the bottom line generic words.
 *
 * That is Hapoel's screen (the red theme). At a Maccabi Tel Aviv home match the screen is a dark blue
 * panel instead (the blue theme: a blue field with a darker panel edge, white digits, the same layout
 * skeleton). THE BLUE THEME IS AN ESTIMATE from one small, low-resolution aerial photo of the south
 * screen at a Maccabi home game (supplied by the owner): the hues (about #0b3a9a to #1445b8), the
 * darker edge and the two round crests are read from it, the rest is the measured Hapoel layout
 * recoloured. The photo's finer detail (a green ring round each 0, a dash between the scores, small
 * text above them) is too small to read and is not reproduced; the red screen's decorative strokes
 * are left out because the photo shows none. Replace it when a sharper photo or a frame is available.
 *
 * Tifos go up before kickoff, so a match shows 0 : 0 and 00:00, which is what the footage shows
 * while they are up. Without a match they show the cheer they show between scores.
 */
import * as THREE from 'three';

export interface ScreenMatch {
  home?: string;
  away?: string;
}

/** Initials in the stand-in crests; anything else shows its first letters. */
const INITIALS: Record<string, string> = {
  'Hapoel Tel Aviv': 'הפ״ת',
  'Maccabi Tel Aviv': 'מכ״ת',
  'Beitar Jerusalem': 'בית״ר',
  'Maccabi Haifa': 'מ״ח',
  'Ironi Kiryat Shmona': 'ק״ש',
  'Hapoel Jerusalem': 'הפ״י',
};
const HOME = 'Hapoel Tel Aviv';

/** The screens' look per home club. Red is measured (the Haifa video); blue is an estimate (see the header). */
interface Theme {
  field: string;
  /** Darker panel edge, drawn round the field (none on the measured red screen). */
  edge?: string;
  /** Thin white diagonal strokes, as measured on the red screen. */
  strokes: boolean;
  /** Crest ring and initials. */
  crestInk: string;
}
const RED: Theme = { field: '#d01b23', strokes: true, crestInk: '#d01b23' };
const BLUE: Theme = { field: '#0f3fa8', edge: '#082a73', strokes: false, crestInk: '#0f3fa8' };
const themeOf = (home?: string): Theme => (home === 'Maccabi Tel Aviv' ? BLUE : RED);

const W = 1024;
const H = 576;
const FONT = '-apple-system, "Helvetica Neue", Arial, sans-serif';
/** The screens' digits are tall, narrow and heavy (a pill-shaped 0 with a slit inside). */
const CONDENSED = 'Impact, "Haettenschweiler", "Arial Narrow Bold", "Arial Narrow", sans-serif';

/** Text stretched to fill a box: centred on (cx, cy), `w` wide and `h` from the top of its ink to the bottom. */
function fit(c: CanvasRenderingContext2D, text: string, cx: number, cy: number, w: number, h: number, font: string, heavy = 0) {
  c.save();
  // the weight, if any, goes before the size ("900 200px …"): canvas ignores a font string otherwise
  c.font = font.replace(/^((?:\d{3}|bold)\s+)?/, (w) => `${w}200px `);
  c.direction = /[\u0590-\u05ff]/.test(text) ? 'rtl' : 'ltr';
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const m = c.measureText(text);
  const asc = m.actualBoundingBoxAscent, desc = m.actualBoundingBoxDescent;
  c.translate(cx, cy);
  c.scale(w / (m.actualBoundingBoxLeft + m.actualBoundingBoxRight || m.width), h / (asc + desc));
  const x = (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, y = (asc - desc) / 2;
  // system Hebrew faces stop at bold: a matching outline thickens the strokes to the screens' block letters
  if (heavy) {
    c.strokeStyle = c.fillStyle;
    c.lineWidth = heavy;
    c.lineJoin = 'round';
    c.strokeText(text, x, y);
  }
  c.fillText(text, x, y);
  c.restore();
}

// Positions are fractions of the screen, read off the north screen in 18 frames of the Haifa video
// (t0017–t0034): digits centred at 18% and 81% across, 21–77% down, 17% wide; crests at 41% and 60%
// across, 38% down, 23% of the height across; the clock under them at 64%; a line of text along
// the bottom at 88%.
function background(c: CanvasRenderingContext2D, t: Theme) {
  c.fillStyle = t.field;
  c.fillRect(0, 0, W, H);
  // faint vertical bands
  for (let x = 0; x < W; x += 36) {
    c.fillStyle = (x / 36) % 2 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)';
    c.fillRect(x, 0, 36, H);
  }
  if (t.edge) {
    c.strokeStyle = t.edge;
    c.lineWidth = 24;
    c.strokeRect(0, 0, W, H);
  }
  if (!t.strokes) return;
  // thin white strokes running down to the right: along the right side and at the bottom left
  c.strokeStyle = 'rgba(255,255,255,0.45)';
  c.lineWidth = 4;
  const strokes: [number, number, number][] = [
    [868, 0, 175], [915, 0, 150], [960, 0, 95], [935, 215, 105], [968, 300, 70], [0, 320, 160], [0, 410, 120], [40, 505, 80],
  ];
  const dx = Math.cos(0.84), dy = Math.sin(0.84);
  for (const [x, y, len] of strokes) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + dx * len, y + dy * len);
    c.stroke();
  }
}

/** A white badge standing in for the club's crest (club marks are not reproduced). */
function crest(c: CanvasRenderingContext2D, t: Theme, x: number, y: number, initials: string) {
  const r = 0.115 * H;
  c.fillStyle = '#fff';
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = t.crestInk;
  c.lineWidth = 4;
  c.beginPath();
  c.arc(x, y, r * 0.8, 0, Math.PI * 2);
  c.stroke();
  if (!initials) return;
  c.fillStyle = t.crestInk;
  fit(c, initials, x, y, Math.min(r * 1.15, initials.length * r * 0.32), r * 0.5, `900 ${FONT}`, 4);
}

/** Between scores the screens cheer the home club on: Hapoel's measured red "יאללה הפועל!" or
 * Maccabi Tel Aviv's blue-and-yellow "יאללה מכבי!". */
function cheer(c: CanvasRenderingContext2D, homeClub?: string) {
  if (homeClub === 'Maccabi Tel Aviv') {
    c.fillStyle = BLUE.field;
    c.fillRect(0, 0, W, H);
    if (BLUE.edge) {
      c.strokeStyle = BLUE.edge;
      c.lineWidth = 24;
      c.strokeRect(0, 0, W, H);
    }
    c.fillStyle = '#ffd100';
    fit(c, 'יאללה', 0.5 * W, 0.3 * H, 0.6 * W, 0.28 * H, `900 ${FONT}`, 6);
    fit(c, 'מכבי!', 0.5 * W, 0.7 * H, 0.66 * W, 0.28 * H, `900 ${FONT}`, 6);
    return;
  }
  c.fillStyle = '#d01b23';
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#fff';
  fit(c, 'יאללה', 0.5 * W, 0.3 * H, 0.6 * W, 0.28 * H, `900 ${FONT}`, 6);
  fit(c, 'הפועל!', 0.5 * W, 0.7 * H, 0.72 * W, 0.28 * H, `900 ${FONT}`, 6);
}

function paint(c: CanvasRenderingContext2D, m: ScreenMatch | null, defaultHome?: string) {
  if (!m || (!m.home && !m.away)) return cheer(c, defaultHome);
  const homeClub = m.home ?? defaultHome ?? HOME;
  const t = themeOf(homeClub);
  background(c, t);
  const home = INITIALS[homeClub] ?? homeClub.slice(0, 3);
  const away = m.away ? (INITIALS[m.away] ?? m.away.slice(0, 3)) : '';
  c.fillStyle = '#fff';
  // away score on the left, home on the right
  fit(c, '0', 0.18 * W, 0.49 * H, 0.17 * W, 0.56 * H, CONDENSED);
  fit(c, '0', 0.815 * W, 0.49 * H, 0.17 * W, 0.56 * H, CONDENSED);
  crest(c, t, 0.41 * W, 0.38 * H, away);
  crest(c, t, 0.6 * W, 0.38 * H, home);
  c.fillStyle = '#fff';
  fit(c, '00:00', 0.505 * W, 0.645 * H, 0.28 * W, 0.15 * H, CONDENSED);
  // the sponsors' line, in generic words
  fit(c, 'BLOOMFIELD  ·  TEL AVIV–YAFO', 0.5 * W, 0.875 * H, 0.66 * W, 0.065 * H, `800 ${FONT}`);
}

export function createScoreboard(venue?: string, defaultHome?: string) {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!;
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace;
  let key = '';
  const show = (m: ScreenMatch | null | undefined) => {
    const k = `${m?.home ?? ''}|${m?.away ?? ''}|${defaultHome ?? ''}`;
    if (k === key) return;
    key = k;
    if (venue) {
      // Generic venue slate when no broadcast screen design or match clock was sourced.
      c.fillStyle = '#18202a';
      c.fillRect(0, 0, W, H);
      c.fillStyle = '#fff';
      fit(c, venue.toUpperCase(), W * 0.5, H * (m?.away ? 0.32 : 0.5), W * 0.84, H * 0.15, `800 ${FONT}`);
      if (m?.away) fit(c, `${m.home ?? defaultHome ?? ''}  ·  ${m.away}`, W * 0.5, H * 0.65, W * 0.87, H * 0.09, `700 ${FONT}`);
    } else paint(c, m ?? null, defaultHome);
    texture.needsUpdate = true;
  };
  show(null);
  return { texture, show };
}
