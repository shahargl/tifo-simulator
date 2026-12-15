export const QUALITIES = ['auto', 'performance', 'high', 'ultra'] as const;
export type Quality = (typeof QUALITIES)[number];
export const QUALITY_KEY = 'tifo:quality';

function valid(value: string | null): Quality | undefined {
  return QUALITIES.find((q) => q === value);
}

/** A shared link can override the preference for this visit without changing it. */
export function readQuality(search = window.location.search, stored = () => window.localStorage.getItem(QUALITY_KEY)): Quality {
  const query = valid(new URLSearchParams(search).get('quality'));
  if (query) return query;
  try {
    return valid(stored()) ?? 'auto';
  } catch {
    return 'auto'; // storage may be blocked, including the localStorage getter itself
  }
}

/** Only scale the costly screen-space shading, not the crowd's geometry or animation. */
export function qualitySettings(quality: Quality, devicePixelRatio: number, coarse: boolean) {
  const fast = quality === 'performance';
  const auto = quality === 'auto';
  const pixelRatio = Math.min(devicePixelRatio, fast ? 1 : coarse ? 1.5 : 2);
  // The composer passes physical pixels to setSize. Keep the full colour and depth
  // resolution for silhouettes/FX, but don't pay for 4 AO pixels per CSS pixel.
  const aoScale = fast ? 0.75 : Math.min(1, (auto ? 1 : quality === 'high' ? 1.5 : 2) / pixelRatio);
  return {
    pixelRatio,
    msaa: fast ? 0 : 4,
    aoScale,
    aoSamples: fast ? 9 : auto && coarse ? 12 : 16,
    denoiseSamples: fast ? 8 : auto && coarse ? 12 : 16,
    sunSize: fast || (auto && coarse) ? 2048 : 4096,
    spotSize: fast || (auto && coarse) ? 1024 : 2048,
  };
}
