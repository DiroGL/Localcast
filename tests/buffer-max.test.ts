import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { playlistSegments, withoutTail } from '../packages/streaming/src/playlists.js';
import { mediaFixture } from './helpers/media-fixture.js';

test('a list can be handed out without its last seconds', () => {
  const list = (count: number, end: boolean) =>
    [
      '#EXTM3U',
      '#EXT-X-MEDIA-SEQUENCE:8',
      ...Array.from({ length: count }, (_, i) => [
        '#EXTINF:2.000000,',
        `segment_${8 + i}.ts`,
      ]).flat(),
      ...(end ? ['#EXT-X-ENDLIST'] : []),
      '',
    ].join('\n');
  assert.equal(withoutTail(list(5, false), 5), list(3, false), 'whole pieces only');
  assert.equal(withoutTail(list(5, true), 4), list(3, false), 'a shortened list has not ended');
  assert.equal(withoutTail(list(5, true), 1.9), list(5, true), 'less than a piece changes nothing');
  assert.equal(withoutTail(list(3, false), 60), list(1, false), 'one piece always stays');
});

const seconds = (list: string) =>
  playlistSegments(list).reduce((total, piece) => total + piece.duration, 0);

// A film with text subtitles is paced by the engine and one without them by FFmpeg.
for (const container of ['matroska', 'mpegts'] as const)
  test(
    `the 60 s profile prepares a minute ahead of a shared film (${container})`,
    { timeout: 180000 },
    async () => {
      const fixture = await mediaFixture(150, { container });
      const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'shared'), false);
      try {
        await engine.start(
          {
            id: 'max',
            name: 'Largo',
            group: 'Pruebas',
            favorite: false,
            kind: 'vod',
            url: fixture.url,
          },
          {
            networkAddress: '',
            encoder: 'libx264',
            maxHeight: 480,
            sourceMode: 'auto',
            preset: 'quality',
            bufferMode: 'max',
          },
          false,
        );
        const ahead = () => engine.state.playback!.encodedUntil - engine.state.playback!.position;
        const deadline = Date.now() + 60000;
        while (ahead() < 55 && Date.now() < deadline) await delay(250);
        assert.ok(ahead() >= 55, `prepared only ${ahead()} s ahead`);

        // Long enough for the pace to settle: it holds the reserve and does not run away.
        await delay(8000);
        assert.ok(ahead() <= 68, `ran ${ahead()} s ahead`);

        const playback = engine.state.playback!;
        const shared = playback.position - playback.offset;
        const full = await engine.playlist('480p/index.m3u8');
        const first = playlistSegments(full)[0].sequence * 2;
        assert.ok(first <= shared, `the shared position is still listed (${first} / ${shared})`);

        // Players that follow the shared clock are told where it is.
        const master = await engine.playlist('master.m3u8');
        const start = Number(/#EXT-X-START:TIME-OFFSET=([\d.]+)/.exec(master)?.[1]);
        assert.ok(
          Math.abs(start - (shared - first)) < 2,
          `start ${start}, shared ${shared - first}`,
        );

        // Players that start at the end of a list by themselves get one that ends near it.
        const near = await engine.ownPaceList('480p/index.m3u8');
        const reach = first + seconds(near) - shared;
        assert.ok(reach >= 9 && reach <= 18, `their list ends ${reach} s ahead`);
        assert.ok(first + seconds(full) - shared >= 50);

        // Nothing is prepared while the broadcast is paused.
        engine.changePlayback({ paused: true });
        await delay(2000);
        const head = engine.state.playback!.encodedUntil;
        await delay(4000);
        assert.equal(engine.state.playback!.encodedUntil, head);
      } finally {
        await engine.stop();
        await fixture.close();
      }
    },
  );

test(
  'a film prepared long before it is watched still plays to its end',
  { timeout: 180000 },
  async () => {
    const fixture = await mediaFixture(30, { container: 'matroska' });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'shared'), false);
    let ended: { error: string | null; at: number } | null = null;
    engine.on('ended', ({ error }) => {
      ended ??= { error, at: engine.state.playback!.position };
    });
    try {
      await engine.start(
        {
          id: 'end',
          name: 'Corta',
          group: 'Pruebas',
          favorite: false,
          kind: 'vod',
          url: fixture.url,
        },
        {
          networkAddress: '',
          encoder: 'libx264',
          maxHeight: 480,
          sourceMode: 'auto',
          preset: 'quality',
          bufferMode: 'max',
        },
        false,
      );
      const playback = () => engine.state.playback!;
      const deadline = Date.now() + 30000;
      while (playback().encodedUntil < 29 && Date.now() < deadline) await delay(250);
      assert.ok(playback().encodedUntil >= 29, 'the whole film is prepared');
      assert.ok(playback().position < 15, `already at ${playback().position} s`);
      await delay(3000);
      assert.equal(ended, null);
      assert.equal(engine.state.phase, 'live');
      assert.doesNotMatch(await engine.ownPaceList('480p/index.m3u8'), /#EXT-X-ENDLIST/);

      while (!ended && Date.now() < deadline + 60000) await delay(500);
      const finished = ended as { error: string | null; at: number } | null;
      assert.ok(finished, 'the broadcast ends');
      assert.equal(finished.error, null);
      assert.ok(finished.at >= 29, `ended at ${finished.at} s of 30`);
      assert.match(await engine.ownPaceList('480p/index.m3u8'), /#EXT-X-ENDLIST/);
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);
