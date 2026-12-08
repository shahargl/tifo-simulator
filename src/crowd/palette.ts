/** Named colours the crowd profiles refer to. Add entries freely; ids are what profiles use. */
export const HAIR_COLORS: Record<string, string> = {
  black: '#16120f',
  darkBrown: '#33251c',
  brown: '#563b29',
  lightBrown: '#86664a',
  blond: '#c09a62',
  ginger: '#8a3f22',
  grey: '#8b8883',
  white: '#d6d2ca',
};

export const PANTS_COLORS: Record<string, string> = {
  jeans: '#3a4d6b',
  darkJeans: '#232c40',
  black: '#19191c',
  grey: '#585b63',
  khaki: '#857a60',
  red: '#9c1424',
};

export const HAT_COLORS: Record<string, string> = {
  red: '#c8102e',
  black: '#141416',
  white: '#ecebe8',
  green: '#00753a',
};

/** Skin tones, lightest to darkest; a fan's `skin` (0..1) interpolates along them. */
export const SKIN_TONES = ['#f2d0bb', '#e0b394', '#c48c69', '#8b583a', '#583624'];
