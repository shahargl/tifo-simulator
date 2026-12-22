import type { StandSide } from '../spec/types';
import type { BlueprintElement, TifoBlueprint } from '../tifo/primitives/schema';

type Kind = BlueprintElement['kind'];
const cues: Record<Kind, [number, string, RegExp]> = {
  fireworks: [10, 'זיקוקים', /fireworks?|זיקוק/],
  manuela: [9, 'מנואלה', /manuela|hoist|מנואל/],
  dropBanner: [9, 'דגל פריסה', /banner|פריסה/],
  pyro: [8, 'אבוקות', /pyro|flare|strobe|אבוק|פלאש/],
  cards: [7, 'פסיפס', /card|mosaic|פסיפס|פלקט/],
  frontBanner: [6, 'שלט חזית', /banner|sign|שלט|חזית/],
  handFlags: [6, 'דגלונים', /flag|דגל/],
  streamers: [5, 'סרטים', /streamer|סרטים/],
  drape: [5, 'בד', /drape|וילון/],
  seatCover: [5, 'כיסוי', /cover|כיסוי/],
  smoke: [4, 'עשן', /smoke|עשן/],
  supporterDress: [3, 'קהל', /crowd|fans|קהל/],
};

const sides = { north: /north|צפו/, south: /south|דרו/, east: /east|מזרח/, west: /west|מערב/ };
export const cameraNames = {
  push: 'כניסה',
  track: 'מעקב',
  rise: 'רחפן',
  wide: 'פנורמה',
  detail: 'תקריב',
  arc: 'סיבוב',
  pull: 'חשיפה',
};
export type Framing = keyof typeof cameraNames;
export const cuts: Record<string, [Framing, number][]> = {
  rush: [
    ['push', 1.5],
    ['detail', 0.5],
    ['track', 1],
    ['arc', 0.5],
    ['rise', 1],
    ['pull', 0.5],
    ['wide', 2],
  ],
  anthem: [
    ['push', 1.5],
    ['track', 1],
    ['rise', 1.5],
    ['detail', 1],
    ['arc', 1.5],
    ['wide', 2.5],
  ],
  cinema: [
    ['pull', 3],
    ['arc', 3],
    ['rise', 3],
    ['wide', 4],
  ],
};
export type Style = 'rush' | 'anthem' | 'cinema';
export type ReelShot = {
  id: string;
  stand: StandSide;
  kind: Kind;
  label: string;
  start: number;
  end: number;
  peak: number;
  seconds: number;
  framing: Framing;
};

function layerStand(el: BlueprintElement, bp: TifoBlueprint) {
  return el.stand ?? el.proceduralBanner?.stand ?? el.proceduralSeats?.stand ?? el.dress?.area.stand ?? bp.stands[0];
}

export function planReel(bp: TifoBlueprint, direction = '', choice?: Style) {
  const prompt = direction.trim().toLowerCase();
  const fast = /fast|quick|hype|מהיר|קצבי/.test(prompt);
  const slow = /slow|cinematic|איטי|קולנוע/.test(prompt);
  const style = choice ?? (fast ? 'rush' : slow ? 'cinema' : 'anthem');
  const excluded = prompt
    .split(/[,.;]|\b(?:then|and|but)\b|ואז/)
    .filter((part) => /\b(no|without|skip|avoid)\b|בלי|ללא/.test(part));
  const focus = prompt.replace(/(?:without|skip|avoid|\bno|בלי|ללא)[^,.;]*/g, '');
  const skip = (re: RegExp) =>
    excluded.some((part) => re.test(part.slice(part.search(/\b(no|without|skip|avoid)\b|בלי|ללא/))));

  const candidates = bp.elements.flatMap((el) => {
    if (el.hidden) return [];
    const stand = layerStand(el, bp);
    const [weight, label, words] = cues[el.kind];
    if (skip(words) || skip(sides[stand])) return [];
    const start = bp.show ? (el.from ?? 0) : 0;
    const end = Math.min(bp.show?.end ?? Infinity, bp.show ? (el.to ?? Infinity) : Infinity);
    if (start >= end) return [];
    const shells = el.fireworks?.shells.map((s) => s.t) ?? [];
    // The effect shader loops from two seconds before the first shell on untimed displays.
    const offset = bp.show || !shells.length ? 0 : Math.min(...shells) - 2;
    const bursts = shells.map((t) => t - offset).filter((t) => t >= start && t < end);
    if (shells.length && !bursts.length) return [];
    const chapters = bp.show?.chapters?.map((c) => c.t).filter((t) => t >= start && t < end && t > 0) ?? [];
    // Prefer the densest salvo. For a persistent layer, look for a chapter where several effects overlap.
    let event = start || bp.show?.rest || 0;
    let delay = bursts.length ? 0.35 : 1;
    let energy = -1;
    if (bursts.length) {
      for (const t of bursts) {
        const count = bursts.filter((other) => Math.abs(other - t) <= 1).length;
        if (count > energy) {
          energy = count;
          event = t;
        }
      }
    } else if (bp.show && !start) {
      for (const t of chapters) {
        const active = bp.elements.filter(
          (other) =>
            !other.hidden && layerStand(other, bp) === stand && (other.from ?? 0) <= t && (other.to ?? Infinity) > t,
        );
        const intensity = active.reduce((sum, other) => sum + cues[other.kind][0], 0);
        if (intensity > energy) {
          energy = intensity;
          delay = Math.min(1, ...active.map((other) => ((other.to ?? end) - t) / 2));
          event = t;
        }
      }
    }
    const peak = Math.min(end, Math.max(start, event + delay));
    const text = [
      el.label,
      el.text,
      el.slogan,
      el.proceduralBanner?.artwork.source === 'text' && el.proceduralBanner.artwork.text,
    ];
    const positions = [
      focus.search(words),
      ...text.map((t) => (t && t.length >= 2 ? focus.indexOf(t.toLowerCase()) : -1)),
    ];
    const mention = Math.min(...positions.filter((p) => p >= 0));
    const scale = el.placement?.seats?.length ?? el.placement?.count;
    const salience =
      el.kind === 'pyro' && scale && scale < 3
        ? -3
        : el.proceduralBanner?.artwork.source === 'image' || el.proceduralSeats?.mode === 'rleMosaic'
          ? 3
          : 0;
    const score = weight + salience + (start > 0 ? 2 : 0) + (sides[stand].test(prompt) ? 20 : 0);
    return [{ id: el.id, kind: el.kind, stand, start, end, peak, label: el.label || label, mention, score }];
  });

  const shots: ReelShot[] = [];
  if (candidates.length) {
    const ranked = candidates.sort((a, b) => a.mention - b.mention || b.score - a.score);
    const ordered = ranked.filter(
      (c, i) => Number.isFinite(c.mention) && ranked.findIndex((r) => r.mention === c.mention) === i,
    );
    const hero = ranked[0];
    const finishAt = focus.search(/end (with|on)|finish (with|on)|סיים|לסיום|סוף/);
    const finish = finishAt >= 0 && (ordered.at(-1)?.mention ?? -1) > finishAt ? ordered.pop() : undefined;
    const score = (c: typeof hero) =>
      c.score -
      shots.filter((s) => s.id === c.id).length * 40 -
      (shots.at(-1)?.id === c.id ? 50 : 0) -
      (shots.some((s) => s.kind === c.kind) ? 5 : 0) -
      (shots.some((s) => s.stand === c.stand) ? 3 : 0) -
      (finish === c ? 30 : 0);
    for (const [framing, seconds] of cuts[style]) {
      const last = framing === 'wide';
      const chosen = last
        ? (finish ?? hero)
        : (ordered.shift() ?? candidates.reduce((a, b) => (score(a) >= score(b) ? a : b)));
      const { id, kind, stand, start, end, peak, label } = chosen;
      shots.push({ id, kind, stand, start, end, peak, label, framing, seconds });
    }
  }
  return {
    shots,
    style,
    options: candidates.map(({ mention, score, ...layer }) => layer),
    duration: shots.reduce((sum, s) => sum + s.seconds, 0),
    understood:
      fast ||
      slow ||
      excluded.length > 0 ||
      candidates.some((c) => Number.isFinite(c.mention) || sides[c.stand].test(prompt)),
  };
}

// A short visibility window plays in slow motion rather than showing a blank layer after it disappears.
export function shotTime(shot: ReelShot, progress: number) {
  const span = Math.min(shot.seconds, shot.end - shot.start);
  const from = Math.max(shot.start, Math.min(shot.peak - span * 0.45, shot.end - span));
  return from + span * Math.min(0.999, progress);
}
