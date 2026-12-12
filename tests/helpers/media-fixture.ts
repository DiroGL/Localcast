import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdtemp, writeFile, stat, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { capture } from '../../packages/streaming/src/process.js';
import { mediaPaths } from '../../packages/streaming/src/media.js';

export async function mediaFixture(
  duration = 80,
  options: {
    width?: number;
    height?: number;
    fps?: number;
    keyframeSeconds?: number;
    audioCodec?: 'aac' | 'ac3' | 'eac3';
    videoCodec?: 'libx264' | 'mpeg2video';
    bFrames?: number;
    container?: 'matroska' | 'mpegts';
    subtitleInterval?: number;
    secondAudioDuration?: number;
    movingVideo?: boolean;
  } = {},
) {
  const {
    width = 720,
    height = 480,
    fps = 25,
    keyframeSeconds = 2,
    audioCodec = 'aac',
    videoCodec = 'libx264',
    bFrames = 0,
    container = 'matroska',
    subtitleInterval = 2,
    secondAudioDuration = duration,
    movingVideo = false,
  } = options;
  const runtime = resolve('runtime');
  const dir = await mkdtemp(resolve(runtime, 'test-playback-'));
  const extension = container === 'mpegts' ? 'ts' : 'mkv';
  const file = resolve(dir, `fixture.${extension}.tmp`);
  const subtitles = resolve(dir, 'fixture.srt.tmp');
  let requests = 0;
  let unavailable = 0;
  const server = createServer(async (req, res) => {
    try {
      requests++;
      if (unavailable > 0) {
        unavailable--;
        res.writeHead(503);
        res.end();
        return;
      }
      const size = (await stat(file)).size;
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(range ? 206 : 200, {
        'Content-Type': container === 'mpegts' ? 'video/mp2t' : 'video/x-matroska',
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
      });
      const source = createReadStream(file, { start, end });
      source.on('error', () => res.destroy());
      source.pipe(res);
      res.on('close', () => source.destroy());
    } catch {
      res.destroy();
    }
  });
  const close = async () => {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    if (!dir.startsWith(runtime + sep)) throw Error('Unsafe test path');
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  };
  try {
    const stamp = (seconds: number) =>
      `00:${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')},000`;
    await writeFile(
      subtitles,
      Array.from(
        { length: Math.ceil(duration / subtitleInterval) },
        (_, i) =>
          `${i + 1}\n${stamp(i * subtitleInterval)} --> ${stamp(Math.min(duration, i * subtitleInterval + 2))}\nSubtítulos de prueba ${i + 1}\n`,
      ).join('\n'),
    );
    await capture(
      mediaPaths(resolve('.')).ffmpeg,
      [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        `${movingVideo ? 'testsrc2=' : 'color=c=blue:'}size=${width}x${height}:rate=${fps}:duration=${duration}`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=440:duration=${duration}`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=880:duration=${secondAudioDuration}`,
        '-f',
        'srt',
        '-i',
        subtitles,
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-map',
        '2:a',
        ...(container === 'matroska' ? ['-map', '3:s'] : []),
        '-c:v',
        videoCodec,
        ...(videoCodec === 'libx264' ? ['-preset', 'ultrafast'] : []),
        '-bf',
        String(bFrames),
        '-g',
        String(Math.round(fps * keyframeSeconds)),
        '-sc_threshold',
        '0',
        '-c:a',
        audioCodec,
        '-c:s',
        'srt',
        '-metadata:s:a:0',
        'language=spa',
        '-metadata:s:a:1',
        'language=eng',
        '-metadata:s:s:0',
        'language=spa',
        '-f',
        container,
        file,
      ],
      { timeout: 30000 },
    );
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as { port: number };
    return {
      dir,
      file,
      url: `http://127.0.0.1:${port}/fixture.${extension}`,
      close,
      requests: () => requests,
      failRequests: (count: number) => {
        unavailable = count;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
