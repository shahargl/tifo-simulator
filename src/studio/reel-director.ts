import { z } from 'zod';
import { cameraNames, cuts, type ReelShot } from './reel-plan';

export const reelRequest = z.object({
  mode: z.literal('reel'),
  direction: z.string().trim().min(1).max(300),
  layers: z
    .array(
      z.object({
        kind: z.string().max(32),
        label: z.string().max(80),
        stand: z.enum(['north', 'south', 'east', 'west']),
        peak: z.number().min(0).max(125),
      }),
    )
    .min(1)
    .max(32),
});

export const reelResponse = z.object({
  style: z.enum(['rush', 'anthem', 'cinema']),
  shots: z.array(
    z.object({
      layer: z.number().int(),
      camera: z.enum(Object.keys(cameraNames) as [keyof typeof cameraNames, ...(keyof typeof cameraNames)[]]),
    }),
  ),
});

export type Layer = Omit<ReelShot, 'framing' | 'seconds'>;

export function applyDirection(input: unknown, options: Layer[]) {
  const edit = reelResponse.parse(input);
  const recipe = cuts[edit.style];
  if (edit.shots.length !== recipe.length) throw new Error('Wrong edit length');
  const shots = edit.shots.map(({ layer, camera }, index) => {
    if (!options[layer]) throw new Error('Unknown subject');
    return { ...options[layer], framing: camera, seconds: recipe[index][1] };
  });
  return { style: edit.style, shots };
}
