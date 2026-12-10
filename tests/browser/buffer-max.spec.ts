import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { capture } from '../../packages/streaming/src/process.js';
import { mediaPaths } from '../../packages/streaming/src/media.js';
import { mediaFixture } from '../helpers/media-fixture.js';
import { admin, cut, meter, watch, type Headers } from './viewer-meter';

/**
 * The 60 s profile with a real film: the margin is filled, a device that joins a running broadcast
 * starts where everyone else is and not a minute ahead, and a 40 s cut does not stop the picture.
 */
async function film(request: APIRequestContext, headers: Headers) {
  const fixture = await mediaFixture(240);
  const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
  const id = 'buffer-max-fixture';
  // A run cut short may have left its row behind.
  db.prepare('DELETE FROM channels WHERE id=?').run(id);
  db.prepare(
    'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
  ).run(id, 'Película larga', 'Prueba local', fixture.url, 'vod', 'movies', 'Película larga');
  const saved = await request.post('/api/settings', {
    headers,
    data: { encoder: 'libx264', maxHeight: 480 },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  return {
    id,
    close: async () => {
      await request.post('/api/stop', { headers, data: {} });
      await request.post('/api/local/stop', { headers, data: {} });
      await request.post('/api/settings', { headers, data: { bufferMode: 'auto' } });
      db.prepare('DELETE FROM channels WHERE id=?').run(id);
      db.close();
      await fixture.close();
    },
  };
}

/** Chosen as a person would, in Ajustes. */
async function chooseMaximum(page: Page, request: APIRequestContext) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Margen', exact: true }).selectOption('max');
  await expect
    .poll(async () => (await (await request.get('/api/bootstrap')).json()).settings.bufferMode)
    .toBe('max');
}

const loaded = (video: Locator) =>
  video.evaluate((v: HTMLVideoElement) => {
    for (let i = 0; i < v.buffered.length; i++)
      if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) > v.currentTime)
        return v.buffered.end(i) - v.currentTime;
    return 0;
  });

/** Where in the film the picture is, read from the numbered subtitle on screen. */
const shown = (page: Page) =>
  page.locator('video').evaluate((video: HTMLVideoElement) => {
    for (const track of Array.from(video.textTracks))
      for (const cue of Array.from(track.activeCues ?? []) as VTTCue[]) {
        const number = /prueba (\d+)/.exec(cue.text)?.[1];
        if (number) return (Number(number) - 1) * 2 + 1;
      }
    return null;
  });

for (const [name, television] of [
  ['web viewer', false],
  ['television page', true],
] as const) {
  test(`${name}: a minute of a film is loaded and survives a 40 s cut`, async ({
    page: panel,
    browser,
    request,
  }) => {
    test.setTimeout(240000);
    const headers = await admin(request);
    const status = async () => (await request.get('/api/status')).json();
    const source = await film(request, headers);
    let device: Awaited<ReturnType<typeof watch>> | undefined;
    try {
      await request.post('/api/stop', { headers, data: {} });
      await chooseMaximum(panel, request);
      await request.post('/api/start', { headers, data: { id: source.id } });
      await expect.poll(async () => (await status()).stream.phase, { timeout: 60000 }).toBe('live');
      await request.post('/api/control', { headers, data: { subtitle: 3 } });
      // The device joins a broadcast already under way, with the minute prepared.
      await panel.waitForTimeout(20000);
      const url = new URL((await status()).viewerUrl);
      if (television) url.searchParams.set('tv', '1');
      device = await watch(browser, url.toString(), undefined, (opened) =>
        opened.addInitScript(() => {
          const jumps: number[] = [];
          (window as unknown as { __jumps: number[] }).__jumps = jumps;
          let last = 0;
          const video = (event: Event) => event.target as HTMLVideoElement;
          document.addEventListener(
            'timeupdate',
            (event) => {
              if (!video(event).seeking) last = video(event).currentTime;
            },
            true,
          );
          document.addEventListener(
            'seeking',
            (event) => {
              const moved = video(event).currentTime - last;
              if (last > 0.5 && Math.abs(moved) > 10) jumps.push(Math.round(moved));
            },
            true,
          );
        }),
      );
      const viewer = device.page;
      const picture = viewer.locator('video');
      const filled = Date.now();
      await expect.poll(() => loaded(picture), { timeout: 60000 }).toBeGreaterThan(52);
      const filledIn = (Date.now() - filled) / 1000;

      const apart = async () => {
        await expect.poll(() => shown(viewer), { timeout: 10000 }).not.toBeNull();
        const at = await shown(viewer);
        const shared = (await status()).stream.playback.position;
        return Math.round((at! - shared) * 10) / 10;
      };
      const joined = await apart();
      expect(Math.abs(joined), `${joined} s from everyone else`).toBeLessThanOrEqual(4);

      await expect(viewer.getByText(/Búfer \d+ s/)).toBeAttached();
      const before = await meter(viewer);
      await cut(viewer, 40);
      const after = await meter(viewer);
      await viewer.waitForTimeout(8000);
      const recovered = await meter(viewer);
      const jumps = await viewer.evaluate(
        () => (window as unknown as { __jumps: number[] }).__jumps,
      );
      console.log(
        `${name}: cargado ${before.ahead} s (${filledIn} s en llenarse), tras 40 s sin red ` +
          `quedan ${after.ahead} s; 8 s después ${recovered.ahead} s; paradas ${recovered.stalls}; ` +
          `separación al entrar ${joined} s, al final ${await apart()} s; saltos ${JSON.stringify(jumps)}`,
      );
      expect(recovered.stalls, `stopped for ${recovered.stalledSeconds} s`).toBe(0);
      expect(after.time - before.time).toBeGreaterThan(36);
      expect(recovered.time - after.time).toBeGreaterThan(6);
      expect(recovered.ahead).toBeGreaterThan(45);
      expect(jumps).toEqual([]);
      expect(Math.abs(await apart())).toBeLessThanOrEqual(4);
      await viewer.mouse.move(300, 300);
      await viewer.screenshot({ path: `artifacts/bufer-60s-${television ? 'tv' : 'web'}.png` });
    } finally {
      await device?.context.close();
      await source.close();
    }
  });
}

test('Ver yo loads a minute of a light film', async ({ page, request }) => {
  test.setTimeout(180000);
  const headers = await admin(request);
  const current = async () => (await (await request.get('/api/status')).json()).local;
  const source = await film(request, headers);
  try {
    await request.post('/api/local/stop', { headers, data: {} });
    await chooseMaximum(page, request);
    await request.post('/api/local/start', { headers, data: { id: source.id } });
    await expect.poll(async () => (await current()).phase, { timeout: 30000 }).toBe('live');
    await page.goto('/');
    await page.getByRole('button', { name: 'Abrir reproductor', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Ver yo · reproductor local' });
    const video = dialog.locator('video');
    await expect.poll(() => loaded(video), { timeout: 60000 }).toBeGreaterThan(52);
    // The server's own count of what is prepared catches up a moment later.
    await page.waitForTimeout(5000);
    const playback = (await current()).playback;
    const prepared = Math.round(playback.encodedUntil - playback.position);
    console.log(
      `Ver yo: cargado ${Math.round(await loaded(video))} s; preparado ${prepared} s por delante`,
    );
    expect(prepared).toBeGreaterThan(50);
    expect(prepared).toBeLessThan(75);
  } finally {
    await source.close();
  }
});

test('televisions with their own player stay near everyone else', async ({ request }) => {
  test.setTimeout(180000);
  const headers = await admin(request);
  const status = async () => (await request.get('/api/status')).json();
  const source = await film(request, headers);
  const base = 'http://127.0.0.1:3111';
  const startOf = async (url: string) =>
    Number(
      await capture(
        mediaPaths(resolve('.')).ffprobe,
        ['-v', 'error', '-show_entries', 'format=start_time', '-of', 'csv=p=0', url],
        { timeout: 12000 },
      ),
    );
  /** The first and last piece of a list, with the number of the first. */
  const pieces = async (path: string) => {
    const text = await (await request.get(base + path, { timeout: 40000 })).text();
    const names = text.split(/\r?\n/).filter((line) => line.endsWith('.ts'));
    return {
      first: base + path.replace('index.m3u8', names[0]),
      last: base + path.replace('index.m3u8', names.at(-1)!),
      sequence: Number(/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(text)?.[1] ?? 0),
    };
  };
  try {
    await request.post('/api/stop', { headers, data: {} });
    await request.post('/api/settings', { headers, data: { bufferMode: 'max' } });
    await request.post('/api/start', { headers, data: { id: source.id } });
    await expect.poll(async () => (await status()).stream.phase, { timeout: 60000 }).toBe('live');
    await new Promise((done) => setTimeout(done, 15000));
    const { stream } = await status();
    const audio = stream.playback.audio ?? stream.playback.audioTracks[0].index;
    const television = `/tv/${stream.generation}/a${audio}/index.m3u8`;
    // Asked for twice, a few seconds apart, as a television does.
    await pieces(television);
    await new Promise((done) => setTimeout(done, 6000));
    const own = await pieces(television);
    const full = await pieces(`/live/${stream.generation}/480p/index.m3u8`);
    const zero = (await startOf(full.first)) - full.sequence * 2;
    const shared = (await status()).stream.playback.position;
    const lead = async (url: string) => Math.round((await startOf(url)) + 2 - zero - shared);
    const ahead = await lead(own.last);
    const everyone = await lead(full.last);
    console.log(`Televisores: su lista llega ${ahead} s por delante; la completa, ${everyone} s`);
    expect(everyone).toBeGreaterThan(48);
    expect(ahead).toBeGreaterThan(2);
    expect(ahead).toBeLessThan(22);
  } finally {
    await source.close();
  }
});
