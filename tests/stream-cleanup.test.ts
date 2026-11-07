import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, stat, utimes } from 'node:fs/promises';
import { resolve } from 'node:path';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { mediaFixture } from './helpers/media-fixture.js';
import { mediaStorageName, playlistSegments } from '../packages/streaming/src/playlists.js';

test(
  'an old subtitle file still held by FFmpeg must not stop video/audio progress checks',
  { timeout: 45000 },
  async () => {
    const fixture = await mediaFixture(90, { width: 320, height: 180, subtitleInterval: 30 });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'hls'), true);
    try {
      await engine.start(
        {
          id: 'locked-subtitle',
          name: 'Synthetic subtitle lock',
          group: 'Test',
          kind: 'vod',
          favorite: false,
          url: fixture.url,
        },
        {
          hideAdult: false,
          networkAddress: '',
          encoder: 'libx264',
          maxHeight: 360,
          sourceMode: 'auto',
          preset: 'balanced',
        },
        false,
        { paused: true },
      );
      const output = resolve(fixture.dir, 'hls', engine.state.generation!);
      const folder = resolve(output, 'sub3');
      const retained = new Set(
        playlistSegments(await engine.playlist('sub3/index.m3u8')).map((s) =>
          mediaStorageName(s.uri),
        ),
      );
      const active = (await readdir(folder)).find(
        (name) => name.endsWith('.vtt.tmp') && !retained.has(name),
      );
      assert.ok(
        active,
        'the FFmpeg segment writer must still have an unlisted subtitle fragment open',
      );
      const file = resolve(folder, active);
      const old = new Date(Date.now() - 60000);
      await utimes(file, old, old);
      const prepared = engine.state.playback!.encodedUntil;
      assert.ok(prepared > 2);
      engine.state.playback!.encodedUntil = 0;
      await (engine as unknown as { checkOutput(path: string): Promise<void> }).checkOutput(output);
      assert.ok(
        engine.state.playback!.encodedUntil >= prepared - 0.1,
        'temporary-file cleanup must not prevent reading healthy media playlists',
      );
      assert.ok(
        (await stat(file)).isFile(),
        'a subtitle fragment still being written must be preserved',
      );
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);
