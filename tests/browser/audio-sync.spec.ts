import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { mp4Box, mp4Timescale, mp4DecodeTime } from '../../packages/streaming/src/mp4.js';
import { mediaFixture } from '../helpers/media-fixture.js';
import { mockCatalogImages } from './images.js';

for (const { codec, offset } of [
  { codec: 'ac3' as const, offset: 0 },
  { codec: 'ac3' as const, offset: 5 },
  { codec: 'eac3' as const, offset: 5 },
]) {
  test(`source video with B frames and converted ${codec} keep a common audio/video clock from ${offset}s`, async ({
    page,
    request,
  }) => {
    test.setTimeout(90000);
    await expect
      .poll(async () => (await (await request.get('/api/status')).json()).importing, {
        timeout: 60000,
      })
      .toBe(false);
    const fixture = await mediaFixture(40, { audioCodec: codec, bFrames: 2, keyframeSeconds: 3 });
    const db = new DatabaseSync(resolve('runtime/test-3110/data/catalog.db'));
    const id = 'av-sync-ac3';
    db.prepare(
      'INSERT INTO channels(id,name,group_name,url,kind,category,sort_name) VALUES(?,?,?,?,?,?,?)',
    ).run(id, 'AV sync', 'Prueba', fixture.url, 'vod', 'movies', 'AV sync');
    const boot = await (await request.get('/api/bootstrap')).json();
    const headers = { 'X-Localcast-Token': boot.token };
    try {
      await page.addInitScript({
        content: `
      const __name = fn => fn;
      const mp4Box = ${mp4Box.toString()};
      const mp4Timescale = ${mp4Timescale.toString()};
      const decodeTime = ${mp4DecodeTime.toString()};
      window.avAppends = {};
      window.avErrors = [];
      const add = MediaSource.prototype.addSourceBuffer;
      MediaSource.prototype.addSourceBuffer = function (mime) {
        const sb = add.call(this, mime), append = sb.appendBuffer;
        const type = mime.startsWith('audio/') ? 'audio' : 'video';
        let init;
        sb.appendBuffer = function (data) {
          try {
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          const time = decodeTime(init || bytes, bytes);
          if (time === null) init = bytes.slice();
          else if (window.avAppends[type] === undefined) window.avAppends[type] = time + this.timestampOffset;
          } catch (e) { window.avErrors.push(String(e)); }
          return append.call(this, data);
        };
        return sb;
      };
    `,
      });
      const start = await request.post('/api/local/start', {
        headers,
        data: { id, position: offset },
      });
      expect(start.ok()).toBe(true);
      await expect
        .poll(async () => (await (await request.get('/api/status')).json()).local.phase, {
          timeout: 30000,
        })
        .toBe('live');
      const state = (await (await request.get('/api/status')).json()).local;
      const serverClock = async (track: string) => {
        const folder = resolve('runtime/test-3110/local-hls', state.generation, track);
        const list = await readFile(resolve(folder, 'index.m3u8.tmp'), 'utf8');
        const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(list)![1];
        const frag = list.split(/\r?\n/).find((line) => line.endsWith('.m4s.tmp'))!;
        return mp4DecodeTime(
          await readFile(resolve(folder, init)),
          await readFile(resolve(folder, frag)),
          true,
        )!;
      };
      const expected = (await serverClock('audio1')) - (await serverClock('480p'));
      if (offset)
        expect(expected).toBeGreaterThan(1.5); // Video includes keyframe preroll.
      else expect(Math.abs(expected)).toBeLessThan(0.1);
      await mockCatalogImages(page);
      await page.goto('/');
      await page.getByRole('button', { name: 'Abrir reproductor', exact: true }).click();
      await expect
        .poll(
          () =>
            page.evaluate(() => ({
              count: Object.keys((window as any).avAppends).length,
              errors: (window as any).avErrors,
            })),
          {
            timeout: 20000,
          },
        )
        .toEqual({ count: 2, errors: [] });
      const appended = await page.evaluate(
        () => (window as any).avAppends as { audio: number; video: number },
      );
      expect(Math.abs(appended.audio - appended.video - expected)).toBeLessThan(0.1);
      const video = page
        .getByRole('dialog', { name: 'Ver yo · reproductor local' })
        .locator('video');
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15000 })
        .toBeGreaterThan(expected + 0.5);
      // Check real browser cue times, in addition to merely discovering a text track.
      const subtitleList = await (
        await request.get(`/local/${state.generation}/sub3/index.m3u8`)
      ).text();
      const cueTimes = new Map<string, number>();
      for (const file of subtitleList
        .split(/\r?\n/)
        .filter((line) => line.endsWith('.vtt'))
        .slice(0, 5)) {
        const text = await (await request.get(`/local/${state.generation}/sub3/${file}`)).text();
        for (const block of text.split(/\r?\n\r?\n/)) {
          const cue = /([\d:.]+) --> [^\r\n]+\r?\n([^\r\n]+)/.exec(block);
          if (cue)
            cueTimes.set(
              cue[2],
              cue[1].split(':').reduce((total, part) => total * 60 + Number(part), 0),
            );
        }
      }
      await request.post('/api/local/control', { headers, data: { subtitle: 3 } });
      await expect
        .poll(async () => {
          const cues = await video.evaluate((v: HTMLVideoElement) =>
            Array.from(v.textTracks).flatMap((track) =>
              Array.from(track.cues ?? []).map((cue) => ({
                text: (cue as VTTCue).text,
                start: cue.startTime,
              })),
            ),
          );
          const matching = cues.filter((cue) => cueTimes.has(cue.text));
          return (
            matching.length > 0 &&
            matching.every((cue) => Math.abs(cue.start - cueTimes.get(cue.text)!) < 0.01)
          );
        })
        .toBe(true);
      await request.post('/api/local/control', { headers, data: { audio: 2, paused: true } });
      await expect(video).toHaveJSProperty('paused', true);
      const paused = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
      await page.waitForTimeout(1000);
      expect(await video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(paused, 2);
      await request.post('/api/local/control', { headers, data: { paused: false } });
      // The private player resumes through its own play control.
      await video.evaluate((v: HTMLVideoElement) => v.play());
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15000 })
        .toBeGreaterThan(paused + 1);
    } finally {
      await request.post('/api/local/stop', { headers, data: {} });
      db.prepare('DELETE FROM channels WHERE id=?').run(id);
      db.close();
      await fixture.close();
    }
  });
}
