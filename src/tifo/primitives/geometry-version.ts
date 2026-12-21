import type { SeatStore } from '../../geometry/seatplan';
import type { StadiumSpec } from '../../spec/types';

/**
 * Deterministic fingerprint of a stadium's seat-plan geometry.
 * Stamped onto every saved Studio blueprint so re-laid blocks or updated seat plans
 * can be detected rather than silently shifting community displays.
 */
export function stadiumGeometryVersion(spec: StadiumSpec, store: SeatStore): string {
  let h = 2166136261;
  const mix = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  };
  mix(spec.id);
  mix('|');
  mix(spec.specVersion);
  mix('|');
  mix(spec.status?.asOf ?? '');
  mix('|');
  mix(String(store.count));
  for (let s = 0; s < store.sections.length; s++) {
    const sec = store.sections[s];
    mix('|');
    mix(sec.name);
    mix(':');
    mix(store.sectionStand[s]);
  }
  // Sample seat positions deterministically so geometry shifts invalidate the hash.
  const step = Math.max(1, Math.floor(store.count / 256));
  for (let i = 0; i < store.count; i += step) {
    mix('|');
    mix(String(Math.round(store.position[i * 3] * 10)));
    mix(',');
    mix(String(Math.round(store.position[i * 3 + 1] * 10)));
    mix(',');
    mix(String(Math.round(store.position[i * 3 + 2] * 10)));
  }
  const hex = (h >>> 0).toString(16).padStart(8, '0');
  const asOf = (spec.status?.asOf ?? 'unknown').replace(/[^0-9a-z-]/gi, '');
  return `${spec.id}@${asOf}#${hex}`;
}
