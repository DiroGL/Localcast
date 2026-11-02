import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { mediaTracks } from '../packages/streaming/src/media.js';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { mediaFixture } from './helpers/media-fixture.js';

test(
  'real VOD detects two audio tracks, switches tracks and WebVTT subtitles, and seeks without reprobe',
  { timeout: 90000 },
  async () => {
    const fixture = await mediaFixture();
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'hls'));
    try {
      const channel = {
        id: 'fixture',
        name: 'Película de prueba',
        group: 'Prueba',
        favorite: false,
        kind: 'vod' as const,
        url: fixture.url,
      };
      const settings = {
        networkAddress: '',
        encoder: 'libx264' as const,
        maxHeight: 480,
        sourceMode: 'auto' as const,
        preset: 'balanced' as const,
      };
      await engine.start(channel, settings);
      const playback = engine.state.playback!;
      assert.equal(playback.audioTracks.length, 2);
      assert.equal(playback.subtitleTracks.length, 1);
      assert.equal(playback.seekable, true);
      assert.ok(playback.duration! >= 79);
      assert.throws(() => engine.control({ audio: 999 }), /pista/);
      assert.throws(() => engine.control({ seek: NaN }), /posición/);
      const generation = engine.state.generation;
      assert.equal(
        engine.changePlayback({
          audio: playback.audioTracks[1].index,
          subtitle: playback.subtitleTracks[0].index,
        }),
        true,
      );
      assert.equal(engine.state.generation, generation);
      const options = engine.control({
        seek: 30,
        audio: playback.audioTracks[1].index,
        subtitle: playback.subtitleTracks[0].index,
      });
      assert.ok(options.probe);
      await engine.stop();
      const previous = fixture.requests();
      await engine.start(channel, settings, false, options);
      assert.equal(engine.state.playback!.audio, playback.audioTracks[1].index);
      assert.equal(engine.state.playback!.offset, 30);
      const output = resolve(fixture.dir, 'hls', engine.state.generation!);
      const master = await engine.playlist('master.m3u8');
      assert.match(master, /TYPE=SUBTITLES/);
      assert.match(master, /SUBTITLES="subs"/);
      const subtitlePlaylist = await engine.playlist('sub3/index.m3u8', true);
      const segment = subtitlePlaylist.split(/\r?\n/).find((line) => line.endsWith('.vtt'))!;
      assert.match(
        await readFile(resolve(output, 'sub3', segment + '.tmp'), 'utf8'),
        /Subtítulos de prueba/,
      );
      assert.ok(fixture.requests() > previous);
      assert.equal(JSON.stringify(engine.state).includes(channel.url), false);
      const tail = engine.control({ seek: 1000, subtitle: null });
      assert.ok(tail.offset! < playback.duration!);
      await engine.stop();
      await engine.start(channel, settings, false, tail);
      await delay(2500);
      assert.equal(
        engine.state.phase,
        'live',
        'final HLS segments remain available while playback drains',
      );
      assert.ok(
        await readFile(
          resolve(fixture.dir, 'hls', engine.state.generation!, 'master.m3u8.tmp'),
          'utf8',
        ),
      );
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);

test(
  'fast local startup reports completed media before pausing and replaces the owned process safely',
  { timeout: 30000 },
  async () => {
    const fixture = await mediaFixture(20, { width: 640, height: 360 });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'fast-local'), true);
    const channel = {
      id: 'fast',
      name: 'Fast fixture',
      group: 'Test',
      favorite: false,
      kind: 'vod' as const,
      url: fixture.url,
    };
    const settings = {
      hideAdult: false,
      networkAddress: '',
      encoder: 'libx264' as const,
      maxHeight: 360,
      sourceMode: 'auto' as const,
      preset: 'balanced' as const,
    };
    try {
      await engine.start(channel, settings);
      assert.ok(
        engine.state.playback!.encodedUntil > 0,
        'completed HLS must be seekable before the next FFmpeg progress tick',
      );
      const first = engine.state.generation;
      assert.equal(engine.changePlayback({ paused: true }), true);
      engine.reportLocal(first!, 0.5, true);
      assert.equal(engine.state.playback!.position, 0.5);
      const options = engine.control({ seek: 7, paused: false });
      const phases: string[] = [];
      const record = () => phases.push(engine.state.phase);
      engine.on('state', record);
      await engine.stop(true);
      engine.off('state', record);
      assert.ok(
        !phases.includes('idle'),
        'replacement must not tell the player to release its current media',
      );
      await engine.start(channel, settings, false, options);
      assert.notEqual(engine.state.generation, first);
      assert.equal(engine.state.playback!.offset, 7);
      assert.ok(engine.state.playback!.encodedUntil > 7);
      assert.equal(engine.state.encoder, 'copy');
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);

test('track discovery labels unknown and bitmap subtitle formats without claiming unsupported codecs', () => {
  const tracks = mediaTracks(
    [
      { index: 4, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle' },
      { index: 5, codec_type: 'subtitle', codec_name: 'unknown_codec' },
    ],
    'subtitle',
  );
  assert.equal(tracks[0].bitmap, true);
  assert.equal(tracks[0].supported, true);
  assert.equal(tracks[1].supported, false);
});
