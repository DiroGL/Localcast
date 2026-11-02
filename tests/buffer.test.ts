import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { mediaFixture } from './helpers/media-fixture.js';
import { addSubtitleGroups, playlistSegments } from '../packages/streaming/src/playlists.js';

test(
  'local and shared VOD run at playback speed and pause reception without preloading or reopening the source',
  { timeout: 90000 },
  async () => {
    const fixture = await mediaFixture(60);
    let engine: StreamEngine | undefined;
    try {
      for (const local of [true, false]) {
        engine = new StreamEngine(
          resolve('.'),
          resolve(fixture.dir, local ? 'local' : 'shared'),
          local,
        );
        await engine.start(
          {
            id: 'buffer',
            name: 'Búfer de prueba',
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
          },
          false,
          { paused: true },
        );
        await delay(500);
        let head = engine.state.playback!.encodedUntil;
        assert.ok(head < 8, `only startup fragments are prepared: ${head}`);
        await delay(3000);
        assert.equal(engine.state.playback!.encodedUntil, head);
        const generation = engine.state.generation!;
        const requests = fixture.requests();
        const pause = (paused: boolean) =>
          local
            ? engine!.reportLocal(generation, engine!.state.playback!.position, paused)
            : engine!.changePlayback({ paused });
        pause(false);
        const resumed = Date.now() + 10000;
        while (engine.state.playback!.encodedUntil <= head && Date.now() < resumed)
          await delay(100);
        assert.ok(engine.state.playback!.encodedUntil > head);
        pause(true);
        await delay(500);
        head = engine.state.playback!.encodedUntil;
        await delay(3000);
        assert.equal(engine.state.playback!.encodedUntil, head);
        const position = engine.state.playback!.position;
        pause(false);
        await delay(4000);
        assert.ok(engine.state.playback!.encodedUntil > head);
        assert.ok(
          engine.state.playback!.encodedUntil - head <= 6,
          'resume must not download/codify a catch-up burst',
        );
        const segments = playlistSegments(await engine.playlist('480p/index.m3u8'));
        assert.ok(segments.length > 0);
        if (!local) assert.ok(segments.length <= 6);
        if (!local) assert.ok(engine.state.playback!.position > position);
        assert.equal(engine.state.generation, generation);
        assert.equal(fixture.requests(), requests);
        await engine.stop();
      }
    } finally {
      await engine?.stop();
      await fixture.close();
    }
  },
);

test('streaming master playlist keeps text subtitle groups', () => {
  assert.match(
    addSubtitleGroups('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n480p/index.m3u8\n', [
      {
        index: 3,
        label: 'Español',
        language: 'spa',
        codec: 'subrip',
        default: false,
        supported: true,
      },
    ]),
    /sub3\/index.m3u8/,
  );
});
