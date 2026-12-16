/** Club logo assets (public/clubs/*.svg) and crisp UI arrow SVG. */
import { withBase } from '../base-path';

const CLUB_LOGO_FILES: Record<string, string> = {
  'hapoel-tel-aviv': '/clubs/hapoel-tel-aviv.svg',
  'maccabi-tel-aviv': '/clubs/maccabi-tel-aviv.svg',
  'beitar-jerusalem': '/clubs/beitar-jerusalem.svg',
  'hapoel-jerusalem': '/clubs/hapoel-jerusalem.svg',
  'maccabi-haifa': '/clubs/maccabi-haifa.svg',
  'hapoel-haifa': '/clubs/hapoel-haifa.svg',
  'hapoel-beer-sheva': '/clubs/hapoel-beer-sheva.svg',
  'maccabi-netanya': '/clubs/maccabi-netanya.svg',
  'ironi-kiryat-shmona': '/clubs/ironi-kiryat-shmona.svg',
};

function normalizeClubKey(club: string): string {
  return club
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function clubCrestUrl(club: string): string | undefined {
  const key = normalizeClubKey(club);
  const path = CLUB_LOGO_FILES[key];
  return path ? withBase(path) : undefined;
}

export function createClubCrestEl(club: string, alt: string, size: number): HTMLElement {
  const url = clubCrestUrl(club);
  if (url) {
    const img = document.createElement('img');
    img.className = 'ms-crest-img';
    img.src = url;
    img.alt = alt;
    img.width = size;
    img.height = size;
    img.decoding = 'async';
    img.draggable = false;
    return img;
  }

  const fallback = document.createElement('span');
  fallback.className = 'ms-crest-fallback';
  fallback.textContent = club
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();
  return fallback;
}

export function arrowDiagSvg(rtl = true): string {
  // Points top-left in RTL (↖) and top-right in LTR (↗)
  return rtl
    ? `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 14.5L5.5 5.5M5.5 13V5.5H13"/></svg>`
    : `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 14.5L14.5 5.5M7 5.5H14.5V13"/></svg>`;
}

export function expandFullExperienceSvg(): string {
  return `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 3.5h4v4M16.5 3.5L11.5 8.5M7.5 16.5h-4v-4M3.5 16.5L8.5 11.5"/></svg>`;
}
