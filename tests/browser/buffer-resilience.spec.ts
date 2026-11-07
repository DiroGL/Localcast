import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { mediaFixture } from '../helpers/media-fixture.js';
import { mockCatalogImages } from './images.js';

test('a seven-second interruption is hidden by the local VOD reserve without a seek or restart', async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  await expect
    .poll(async () => (await (await request.get('/api/status')).json()).importing, {
      timeout: 60000,
    })
    .toBe(false);
  const fixture = await mediaFixture(50, { width: 320, height: 180, audioCodec: 'eac3' });
  const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
  const id = 'vod-reserve';
  const boot = await (await request.get('/api/bootstrap')).json();
  const headers = { 'X-Localcast-Token': boot.token };
  let release = () => {};
  try {
    db.prepare(
      'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
    ).run(id, 'Reserve fixture', 'Test', fixture.url, 'vod', 'movies', id);
    await request.post('/api/local/start', { headers, data: { id } });
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).local.phase, {
        timeout: 30000,
      })
      .toBe('live');
    const generation = (await (await request.get('/api/status')).json()).local.generation;
    await mockCatalogImages(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Abrir reproductor', exact: true }).click();
    const video = page.getByRole('dialog', { name: 'Ver yo · reproductor local' }).locator('video');
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(5);
    const gate = new Promise<void>((done) => {
      release = done;
    });
    let blocked = 0;
    await page.route(`**/local/${generation}/**/*.m4s`, async (route) => {
      blocked++;
      await gate;
      await route.continue().catch(() => {});
    });
    const measurement = await video.evaluate(async (v: HTMLVideoElement) => {
      const context = new AudioContext();
      const source = context.createMediaElementSource(v);
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      analyser.connect(context.destination);
      await context.resume();
      const samples = new Float32Array(analyser.fftSize);
      let waiting = 0,
        seeks = 0;
      const wait = () => waiting++,
        seek = () => seeks++;
      v.addEventListener('waiting', wait);
      v.addEventListener('seeking', seek);
      const start = v.currentTime;
      let ahead = 0;
      for (let i = 0; i < v.buffered.length; i++)
        if (v.buffered.start(i) <= start && v.buffered.end(i) >= start)
          ahead = v.buffered.end(i) - start;
      let minAudioRms = Infinity;
      for (let i = 0; i < 70; i++) {
        await new Promise((done) => setTimeout(done, 100));
        analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(
          samples.reduce((sum, value) => sum + value * value, 0) / samples.length,
        );
        minAudioRms = Math.min(minAudioRms, rms);
      }
      v.removeEventListener('waiting', wait);
      v.removeEventListener('seeking', seek);
      await context.close();
      return {
        waiting,
        seeks,
        ahead,
        advance: v.currentTime - start,
        paused: v.paused,
        rate: v.playbackRate,
        minAudioRms,
      };
    });
    release();
    expect(blocked).toBeGreaterThan(0);
    expect(measurement, JSON.stringify(measurement)).toMatchObject({
      waiting: 0,
      seeks: 0,
      paused: false,
      rate: 1,
    });
    expect(measurement.advance).toBeGreaterThan(6.5);
    expect(measurement.minAudioRms).toBeGreaterThan(0.001);
    expect((await (await request.get('/api/status')).json()).local.generation).toBe(generation);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await request.post('/api/local/stop', { headers });
    db.prepare('DELETE FROM channels WHERE id=?').run(id);
    db.close();
    await fixture.close();
  }
});
