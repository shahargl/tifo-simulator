// Public API. Importing the engine does not create a canvas, start timers or fetch assets.
export { generateRow, generateSupporter, sampleMotion } from './identity';
export type { Appearance, Cue, Placement, Supporter } from './identity';
export { loadCharacters, createHeroRow } from './hero-row';
export type { CharacterLibrary } from './hero-row';
export { selectHeroes } from './select-heroes';
export type { Candidate } from './select-heroes';
