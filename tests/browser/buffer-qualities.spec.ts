import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  admin,
  broadcast,
  cut,
  downloaded,
  MAXIMUM,
  meter,
  MINIMUM,
  pause,
  watch,
  type Conditions,
} from './viewer-meter';

/**
 * Performance across playback qualities with the best and the worst device the margin has to
 * serve, using the real viewer page and the real hls.js:
 *
 * - maximum: nothing limited (a modern computer on a wired network);
 * - minimum: 2.5 Mbit/s with 150 ms of delay and a processor four times slower, like a basic
 *   television on a weak Wi-Fi.
 *
 * For each quality (the test source is 720p, so 360, 480 and 720) and each of the short and long
 * margins it records the start-up time, the margin held, what it downloads, the quality hls.js
 * settles on, the frames dropped and what a 5 second cut of the connection costs. The results
 * are written to artifacts/buffer-quality-perf.json.
 */
const QUALITIES = [360, 480, 720];
const DEVICES: [string, Conditions][] = [
  ['maximum', MAXIMUM],
  ['minimum', MINIMUM],
];
const MARGINS = ['short', 'long'];
const results: Record<string, unknown> = {};
const round1 = (value: number) => Math.round(value * 10) / 10;

for (const quality of QUALITIES)
  for (const [device, conditions] of DEVICES)
    for (const mode of MARGINS)
      test(`${quality}p, ${device} device, ${mode} margin`, async ({ browser, request }) => {
        test.setTimeout(240000);
        const headers = await admin(request);
        const status = await broadcast(request, headers, { mode, maxHeight: quality });
        expect(status.stream.variants[0].height).toBe(quality);
        const viewer = await watch(browser, status.viewerUrl, conditions);
        try {
          await pause(10);
          const before = await downloaded(viewer.page);
          const started = await meter(viewer.page);
          await pause(20);
          const bytes = (await downloaded(viewer.page)) - before;
          const steady = await meter(viewer.page);
          const advanced = steady.time - started.time;

          await cut(viewer.page, 5, conditions);
          await pause(15);
          const end = await meter(viewer.page);

          const key = `${quality}p/${device}/${mode}`;
          results[key] = {
            startupSeconds: round1(viewer.startup),
            marginSeconds: steady.ahead,
            playedHeight: end.height,
            megabytesPer20s: Math.round((bytes / 1024 / 1024) * 100) / 100,
            playedPer20s: round1(advanced),
            steadyStalls: steady.stalls,
            steadyStalledSeconds: steady.stalledSeconds,
            droppedFrames: end.dropped,
            totalFrames: end.frames,
            cut5s: {
              stalls: end.stalls - steady.stalls,
              stalledSeconds: round1(end.stalledSeconds - steady.stalledSeconds),
            },
          };
          // The picture keeps moving on every device and quality: the weakest may adapt down or
          // stop briefly, but it never freezes for good.
          expect(advanced, 'the picture keeps advancing').toBeGreaterThan(10);
          expect(end.time, 'playback resumes after the cut').toBeGreaterThan(steady.time + 10);
        } finally {
          await viewer.context.close();
          await request.post('/api/stop', { headers, data: {} }).catch(() => {});
          // Back to the defaults for whoever runs next.
          await request.post('/api/settings', {
            headers,
            data: { bufferMode: 'auto', maxHeight: 720 },
          });
        }
      });

test.afterAll(() => {
  mkdirSync('artifacts', { recursive: true });
  // Merge with an earlier run so repeating only some cases (-g minimum) keeps the others.
  const file = 'artifacts/buffer-quality-perf.json';
  const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  writeFileSync(file, JSON.stringify({ ...previous, ...results }, null, 2));
  console.log(JSON.stringify(results, null, 2));
});
