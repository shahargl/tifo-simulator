import type { ReelShot, Style } from './reel-plan';
export const sampleRate = 48000;
export type Sound = 'stadium' | 'silent' | { buffer: AudioBuffer; offset: number };
const tau = 2 * Math.PI;

export async function decodeTrack(file: File) {
  if (file.size > 24 * 1024 * 1024) throw new Error('הקובץ גדול מ־24MB.');
  const context = new OfflineAudioContext(2, 1, sampleRate);
  const decoded = await context.decodeAudioData(await file.arrayBuffer());
  if (decoded.duration < 1) throw new Error('קטע השמע קצר מדי.');
  return decoded;
}

// A syncopated kick and bass, detuned brass, terrace claps, rolls and a stereo tail.
// Shot boundaries and the final panorama trigger accents independently of the rhythm.
export function mix(shots: ReelShot[], style: Style, sound: Exclude<Sound, 'silent'>) {
  const duration = shots.reduce((a, b) => a + b.seconds, 0);
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: Math.round(duration * sampleRate), sampleRate });
  const drop = duration - shots.at(-1)!.seconds;
  const cuts: number[] = [];
  for (const shot of shots) cuts.push((cuts.at(-1) ?? 0) + shot.seconds);
  for (let ch = 0; ch < 2; ch++) {
    const channel = buffer.getChannelData(ch);
    if (typeof sound === 'object') {
      const src = sound.buffer.getChannelData(ch % sound.buffer.numberOfChannels);
      const offset = Math.round(sound.offset * sampleRate);
      for (let i = 0; i < channel.length; i++) {
        channel[i] = src[(i + offset) % src.length] * Math.min(1, i / 480, (channel.length - i) / 6000);
      }
      continue;
    }
    let seed = 1415 + ch,
      low = 0,
      medium = 0,
      cut = 0;
    const echo = Math.round(sampleRate * (ch ? 0.322 : 0.249));
    const cinema = style === 'cinema';
    for (let i = 0; i < channel.length; i++) {
      const t = i / sampleRate;
      if (t >= cuts[cut]) cut++;
      const since = t - (cuts[cut - 1] ?? 0);
      const until = cuts[cut] - t;
      const beat = t % 0.5,
        bar = t % 2;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      low += (noise - low) * 0.026;
      medium += (noise - medium) * 0.21;
      const air = medium - low;
      const fill = t > drop - 0.5 && t < drop;
      const step = fill ? 0.0625 : style === 'rush' ? 0.125 : 0.25;
      const kick = Math.sin(tau * (51 * beat + 2.9 * (1 - Math.exp(-42 * beat)))) * Math.exp(-10 * beat);
      const clap = t % 1 >= 0.5 ? air * Math.exp(-15 * beat) : 0;
      const hat = (noise - medium) * Math.exp(-95 * (t % step));
      const root = [55, 43.65, 48.999, 41.203][Math.floor(t / 2) % 4];
      const pulse = bar % 0.25;
      const voice = Math.sin(tau * root * bar);
      const bass =
        (0.85 * voice + 0.31 * Math.sin(tau * root * 2 * bar)) *
        (1 - Math.exp(-25 * beat)) *
        Math.min(1, bar * 35, (2 - bar) * 17);
      const stab = Math.max(0, 1 - (bar % 1) * 1.9);
      const horn = Math.sin(tau * root * (ch ? 4.012 : 3.988) * bar) + 0.52 * Math.sin(tau * root * 6 * bar);
      const impact = Math.sin(tau * 62 * since) * Math.exp(-7 * since);
      const roll = Math.exp(-45 * (t % step));
      const sweep = air * (0.12 + 0.5 * Math.exp(-10 * until) + 0.52 * Math.exp(-8 * since));
      const drums = fill ? 0.75 * roll * air : kick * 0.62 + clap * 0.87 + hat * 0.072;
      const melody =
        bass * 0.4 +
        horn * stab * 0.16 * Math.min(1, beat * 30) +
        Math.sin(tau * root * 3 * bar) * 0.06 * Math.exp(-10 * pulse);
      const dry = drums * (cinema ? 0.44 : 1) + melody * (fill ? 0.2 : 1) + impact * 0.26 + sweep;
      const wet = dry + (i > echo ? 0.26 * channel[i - echo] : 0);
      channel[i] = 0.8 * Math.tanh(wet) * Math.min(1, i / 120, (channel.length - i) / 5700);
    }
  }
  return buffer;
}
