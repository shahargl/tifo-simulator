// Shared by the offline seat fit, concrete, stairs, railings and match cloths.
// d is radius from the corner centre. u is angle in radians on the turn;
// negative u continues in metres along the tangent into south block 2.
export const turn = Math.PI / 2;
export const run = .744;
export const radius = (i: number) => 4.74 + i * run; // zero-based course
export const nose = (i: number) => radius(i - .5);
export const height = (i: number) => 1.45 + i * .42;
export const tunnel = [.47, 1.11] as const;
export const stairs = [.25, .76, 1.22];
export const southEdge = -4.65;
export const southSeats = -2.85;
export const westEdge = (d: number) => turn - 1.55 / d;

export function corner(d: number, u: number, y: number): [number, number, number] {
  const a = Math.max(0, u);
  return [-54.6 - d * Math.cos(a), y, -34.65 - d * Math.sin(a) - Math.min(0, u)];
}

export function facing(u: number): [number, number] {
  return [Math.cos(Math.max(0, u)), Math.sin(Math.max(0, u))];
}

export function course(i: number) {
  const d = radius(i);
  const end = i < 8 ? tunnel[0] : i < 15 ? tunnel[1] : westEdge(d);
  const portal = i >= 16 && i < 22;
  const half = portal ? .078 : .65 / d;
  const gaps = stairs.filter(a => a < end).map(a => ({a, left: a-half, right: a+half}));
  const runs = [southSeats, ...gaps.map(g => g.right)].map((left,k) =>
    ({left, right: gaps[k]?.left ?? end}));
  return {d, end, gaps, runs, portal};
}
