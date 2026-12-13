import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { capture } from '../packages/streaming/src/process.js';
import { mediaPaths } from '../packages/streaming/src/media.js';
import { mediaFixture } from './helpers/media-fixture.js';

test(
  'local compatibility converts MPEG-2 to H.264 at source dimensions and cadence, and survives seeks',
  { timeout: 60000 },
  async () => {
    const fixture = await mediaFixture(24, {
      width: 1280,
      height: 720,
      fps: 30,
      videoCodec: 'mpeg2video',
    });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'local'), true);
    const channel = {
      id: 'mpeg2',
      name: 'MPEG-2',
      group: 'Test',
      favorite: false,
      kind: 'vod' as const,
      url: fixture.url,
    };
    const settings = {
      networkAddress: '',
      encoder: 'libx264' as const,
      maxHeight: 360,
      sourceMode: 'auto' as const,
      preset: 'balanced' as const,
    };
    try {
      await engine.start(channel, settings);
      assert.equal(engine.state.encoder, 'copy');
      const generation = engine.state.generation!;
      assert.throws(() => engine.control({ maxHeight: 480, generation }), /reducir/);
      assert.throws(() => engine.control({ compatible: true, generation: 'stale' }), /actual/);
      assert.throws(() => engine.control({ compatible: false, generation }), /actual/);
      engine.changePlayback({ audio: 2, subtitle: 3, paused: true });
      engine.reportLocal(generation, 1, true);
      const input = { compatible: true, generation };
      assert.equal(engine.changePlayback(input), false);
      const options = engine.control(input);
      assert.equal(options.audio, 2);
      assert.equal(options.subtitle, 3);
      assert.equal(options.paused, true);
      assert.equal(options.offset, 1);
      await engine.stop(true);
      await engine.start(channel, settings, false, options);
      assert.equal(engine.state.encoder, 'libx264');
      assert.equal(engine.state.playback!.compatible, true);
      assert.equal(engine.state.playback!.audio, 2);
      assert.equal(engine.state.playback!.subtitle, 3);
      assert.equal(engine.state.playback!.paused, true);
      const list = await engine.playlist('720p/index.m3u8');
      const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(list)![1];
      const fragment = list.split(/\r?\n/).find((line) => line.endsWith('.m4s'))!;
      const sample = resolve(fixture.dir, 'compatible.mp4.tmp');
      await writeFile(
        sample,
        Buffer.concat(
          await Promise.all([init, fragment].map((name) => engine.localFragment('720p/' + name))),
        ),
      );
      const output = JSON.parse(
        await capture(mediaPaths(resolve('.')).ffprobe, [
          '-v',
          'error',
          '-show_streams',
          '-of',
          'json',
          sample,
        ]),
      ).streams[0];
      assert.equal(output.codec_name, 'h264');
      assert.equal(output.pix_fmt, 'yuv420p');
      assert.equal(output.width, 1280);
      assert.equal(output.height, 720);
      assert.equal(output.r_frame_rate, '30/1');
      // A conversion that cannot keep up is asked for again at a lower height.
      const lower = engine.control({ maxHeight: 480, generation: engine.state.generation! });
      await engine.stop(true);
      await engine.start(channel, settings, false, lower);
      assert.equal(engine.state.variants[0].name, '480p');
      assert.equal(engine.state.playback!.maxHeight, 480);
      assert.equal(engine.control({ seek: 8 }).maxHeight, 480);
      const seek = engine.control({ seek: 8, paused: false });
      assert.equal(seek.compatible, true);
      await engine.stop(true);
      await engine.start(channel, settings, false, seek);
      assert.equal(engine.state.playback!.compatible, true);
      assert.equal(engine.state.playback!.offset, 8);
      const broadcast = new StreamEngine(resolve('.'), resolve(fixture.dir, 'broadcast'));
      broadcast.state = engine.state;
      // Use the same already-probed source to check public control validation.
      await broadcast.start(channel, settings, false, { probe: options.probe });
      try {
        assert.throws(
          () => broadcast.control({ compatible: true, generation: broadcast.state.generation! }),
          /local actual/,
        );
      } finally {
        await broadcast.stop();
      }
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);
