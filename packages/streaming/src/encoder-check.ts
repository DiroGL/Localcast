import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Encoder, Settings } from '../../shared/src/index.js';
import { mediaPaths } from './media.js';
import { buildHlsArgs, makeVariants } from './hls.js';
import { capture } from './process.js';

/** Whether this encoder takes a picture of this size: graphics cards differ in their limits. */
export async function encoderTakes(
  root: string,
  encoder: Encoder,
  sample: { width: number; height: number },
  signal?: AbortSignal,
) {
  try {
    await capture(
      mediaPaths(root).ffmpeg,
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `color=size=${sample.width}x${sample.height}:rate=1`,
        '-frames:v',
        '1',
        '-c:v',
        encoder,
        '-f',
        'null',
        '-',
      ],
      { timeout: 5000, signal },
    );
    return true;
  } catch {
    if (signal?.aborted) throw new Error('Operación cancelada.');
    return false;
  }
}

/** Automatic: the first graphics card encoder that works, else the processor. */
export async function pickEncoder(
  root: string,
  setting: Encoder,
  sample: { width: number; height: number },
  signal?: AbortSignal,
): Promise<Encoder> {
  if (setting !== 'auto') return setting;
  for (const encoder of ['h264_nvenc', 'h264_qsv', 'h264_amf'] as Encoder[])
    if (await encoderTakes(root, encoder, sample, signal)) return encoder;
  return 'libx264';
}

export interface EncodingCheck {
  height: number;
  encoder: Encoder;
  /** Seconds of broadcast prepared per second; under 1 it cannot keep real time. */
  speed: number;
  realtime: boolean;
  /** Set when the graphics card refuses this size (the broadcast then stays at 1080p). */
  unsupported?: boolean;
}

const SECONDS = 4;

/**
 * How fast this computer prepares a broadcast at this maximum resolution: the same encoding as a
 * real one (every rung of the ladder, sound included), from a moving test picture and without
 * pacing. A real source also has to be decoded, so a result close to 1 is not enough.
 */
export async function checkEncoding(
  root: string,
  settings: Settings,
  height: number,
  scratch: string,
  signal?: AbortSignal,
): Promise<EncodingCheck> {
  const probe = {
    width: Math.round((height * 16) / 9 / 2) * 2,
    height,
    fps: 30,
    audio: true,
    duration: null,
    interlaced: false,
  };
  const variants = makeVariants(probe, height);
  const encoder = await pickEncoder(root, settings.encoder, variants[variants.length - 1], signal);
  if (encoder !== 'libx264' && !(await encoderTakes(root, encoder, variants[0], signal)))
    return { height, encoder, speed: 0, realtime: false, unsupported: true };
  const output = resolve(scratch, `check-${randomUUID()}`).replace(/\\/g, '/');
  for (const variant of variants) await mkdir(resolve(output, variant.name), { recursive: true });
  await mkdir(resolve(output, 'audio0'), { recursive: true });
  const args = buildHlsArgs({
    demo: true,
    probe,
    settings: { ...settings, maxHeight: height },
    variants,
    encoder,
    output,
  })
    .filter((arg) => arg !== '-re')
    .map((arg) =>
      arg.startsWith('testsrc2=')
        ? `testsrc2=size=${probe.width}x${probe.height}:rate=${probe.fps}:duration=${SECONDS}`
        : arg.startsWith('sine=')
          ? `${arg}:duration=${SECONDS}`
          : arg,
    );
  const started = performance.now();
  try {
    await capture(mediaPaths(root).ffmpeg, args, { timeout: 60000, signal });
  } finally {
    await rm(output, { recursive: true, force: true }).catch(() => {});
  }
  const speed = Math.round((SECONDS / ((performance.now() - started) / 1000)) * 100) / 100;
  // A real source must also be decoded and arrives unevenly: ask for a margin.
  return { height, encoder, speed, realtime: speed >= 1.3 };
}
