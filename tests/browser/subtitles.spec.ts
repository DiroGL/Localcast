import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { mediaFixture } from '../helpers/media-fixture.js';
import { admin, watch } from './viewer-meter';

/**
 * A subtitle has to be in its place before it is ever on screen: the web viewer used to draw each
 * one at the very bottom and move it up a moment later, and the television page left it there.
 */
const lines = (page: Page) =>
  page.locator('video').evaluate((video: HTMLVideoElement) =>
    Array.from(video.textTracks)
      .filter((track) => track.mode === 'showing')
      .flatMap((track) => Array.from(track.cues ?? []) as VTTCue[])
      .map((cue) => cue.line),
  );

for (const [name, television] of [
  ['web viewer', false],
  ['television page', true],
] as const) {
  test(`${name}: every subtitle is placed before it is shown`, async ({ browser, request }) => {
    test.setTimeout(180000);
    const headers = await admin(request);
    const { settings } = await (await request.get('/api/bootstrap')).json();
    const status = async () => (await request.get('/api/status')).json();
    const fixture = await mediaFixture(80);
    const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
    const id = 'subtitle-position-fixture';
    db.prepare(
      'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
    ).run(id, 'Subtítulos', 'Prueba local', fixture.url, 'vod', 'movies', 'Subtítulos');
    let device: Awaited<ReturnType<typeof watch>> | undefined;
    try {
      await request.post('/api/stop', { headers, data: {} });
      await request.post('/api/settings', {
        headers,
        data: { ...settings, encoder: 'libx264', maxHeight: 480 },
      });
      await request.post('/api/start', { headers, data: { id } });
      await expect.poll(async () => (await status()).stream.phase, { timeout: 60000 }).toBe('live');
      // The device joins afterwards: it has to get the audio and the subtitles already chosen.
      const chosen = await request.post('/api/control', {
        headers,
        data: { audio: 2, subtitle: 3 },
      });
      expect(chosen.ok(), await chosen.text()).toBeTruthy();
      const url = new URL((await status()).viewerUrl);
      if (television) url.searchParams.set('tv', '1');
      device = await watch(browser, url.toString());
      const { page } = device;
      const audio: string[] = [];
      page.on('request', (sent) => {
        const track = /\/(audio\d+)\/segment_/.exec(sent.url())?.[1];
        if (track) audio.push(track);
      });
      await expect
        .poll(async () => (await lines(page)).length, { timeout: 30000 })
        .toBeGreaterThan(3);
      // Shown or still to come, each one already has its line: two clear lines under one of text.
      for (let sample = 0; sample < 8; sample++) {
        expect([...new Set(await lines(page))]).toEqual([-3]);
        await page.waitForTimeout(700);
      }
      await expect
        .poll(() =>
          page
            .locator('video')
            .evaluate((video: HTMLVideoElement) =>
              Array.from(video.textTracks).some((track) => (track.activeCues?.length ?? 0) > 0),
            ),
        )
        .toBe(true);
      expect(audio.at(-1)).toBe('audio2');
      await page.screenshot({ path: `artifacts/subtitulos-${television ? 'tv' : 'web'}.png` });
      // A jump in the film loads the tracks again: the choice and the placement hold.
      const before = (await status()).stream.generation;
      await request.post('/api/control', { headers, data: { seek: 30 } });
      await expect
        .poll(
          async () => {
            const { stream } = await status();
            return stream.phase === 'live' && stream.generation !== before;
          },
          { timeout: 60000 },
        )
        .toBe(true);
      audio.length = 0;
      await expect.poll(() => audio.at(-1), { timeout: 30000 }).toBe('audio2');
      await expect
        .poll(async () => [...new Set(await lines(page))], { timeout: 30000 })
        .toEqual([-3]);
    } finally {
      await device?.context.close();
      await request.post('/api/stop', { headers, data: {} }).catch(() => {});
      await request.post('/api/settings', { headers, data: settings });
      db.prepare('DELETE FROM channels WHERE id=?').run(id);
      db.close();
      await fixture.close();
    }
  });
}
