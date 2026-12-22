import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import type { StadiumController } from '../simulator/controller';
import type { ReelShot } from './reel-plan';
import { canvas2d, sequence, framesPerSecond as fps, type Look } from './reel-frames';
import { mix, sampleRate, type Sound } from './reel-audio';

export async function renderReel(
  controller: StadiumController,
  shots: ReelShot[],
  offsets: number[],
  look: Look,
  sound: Sound,
  hd: boolean,
  signal: AbortSignal,
  onFrame: (canvas: HTMLCanvasElement, progress: number) => void,
) {
  const width = hd ? 1080 : 720,
    height = hd ? 1920 : 1280;
  const ctx = canvas2d(width, height);
  const { canvas } = ctx;
  const config = { width, height, frameRate: fps, bitrate: hd ? 14_000_000 : 7_000_000 };
  const mp4 = await canEncodeVideo('avc', config);
  if (!mp4 && !(await canEncodeVideo('vp9', config))) throw new Error('unsupported');
  const audioCodec = mp4 ? 'aac' : 'opus';
  const audio =
    sound !== 'silent' && (await canEncodeAudio(audioCodec, { numberOfChannels: 2, sampleRate, bitrate: 160_000 }))
      ? new AudioBufferSource({ codec: audioCodec, bitrate: 160_000 })
      : undefined;
  if (!audio && typeof sound === 'object') throw new Error('audio');
  const output = new Output({
    format: mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  const video = new CanvasSource(canvas, { codec: mp4 ? 'avc' : 'vp9', bitrate: config.bitrate });
  output.addVideoTrack(video, { frameRate: fps });
  if (audio) output.addAudioTrack(audio);
  const total = shots.reduce((n, s) => n + s.seconds * fps, 0);
  signal.throwIfAborted();
  try {
    await output.start();
    if (audio && sound !== 'silent') {
      await audio.add(mix(shots, look.style, sound));
      audio.close();
    }
    await controller.captureFrames(async (capture) => {
      const draw = sequence(capture, ctx, shots, offsets, look);
      for (let frame = 0; frame < total; frame++) {
        signal.throwIfAborted();
        const { keyFrame } = draw(frame);
        await video.add(frame / fps, 1 / fps, { keyFrame });
        if (frame % 3 === 0) {
          onFrame(canvas, (frame + 1) / total);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
    });
    signal.throwIfAborted();
    await output.finalize();
  } finally {
    if (output.state === 'started') await output.cancel();
  }
  const ext = mp4 ? 'mp4' : 'webm';
  const file = new File([output.target.buffer!], `tifo-${controller.stadium}-${look.style}.${ext}`, {
    type: `video/${ext}`,
  });
  return { file, audio: !!audio };
}
