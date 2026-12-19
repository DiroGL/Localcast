import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { mediaFixture } from './helpers/media-fixture.js';
import { capture } from '../packages/streaming/src/process.js';
import { mediaPaths } from '../packages/streaming/src/media.js';
import { retimeWebVtt } from '../packages/streaming/src/playlists.js';

const settings = {
  hideAdult: false,
  networkAddress: '',
  encoder: 'libx264' as const,
  maxHeight: 360,
  sourceMode: 'auto' as const,
  preset: 'balanced' as const,
};
const channel = (url: string) => ({
  id: 'track-edge',
  name: 'Synthetic track edge case',
  group: 'Test',
  favorite: false,
  kind: 'vod' as const,
  url,
});

test(
  'seeking past an unused audio track starts without waiting for that track',
  { timeout: 25000 },
  async () => {
    const fixture = await mediaFixture(24, { width: 320, height: 180, secondAudioDuration: 4 });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'seek-hls'), true);
    try {
      await engine.start(channel(fixture.url), settings);
      const options = engine.control({ seek: 12 });
      await engine.stop(true);
      const started = performance.now();
      await engine.start(channel(fixture.url), settings, false, options);
      assert.equal(engine.state.phase, 'live');
      assert.equal(engine.state.playback!.offset, 12);
      assert.ok(
        performance.now() - started < 10000,
        'an absent alternative must not exhaust the preparation timeout',
      );
      assert.ok(engine.state.playback!.encodedUntil > 12);
    } finally {
      await engine.stop(true);
      await fixture.close();
    }
  },
);

test(
  'an unused short audio track must not cap the active audio/video buffer',
  { timeout: 45000 },
  async () => {
    const fixture = await mediaFixture(20, { width: 320, height: 180, secondAudioDuration: 4 });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'hls'), true);
    try {
      await engine.start(channel(fixture.url), settings);
      assert.equal(engine.state.playback!.audio, 1);
      await delay(8000);
      assert.ok(
        engine.state.playback!.encodedUntil > 6,
        `unselected audio must not restrict playback: ${engine.state.playback!.encodedUntil}`,
      );
      const generation = engine.state.generation;
      engine.changePlayback({ audio: null });
      await delay(2000);
      assert.ok(
        engine.state.playback!.encodedUntil > 8,
        'muting audio must leave the video buffer usable',
      );
      engine.changePlayback({ audio: 1 });
      await delay(2000);
      assert.ok(engine.state.playback!.encodedUntil > 8);
      assert.equal(engine.state.generation, generation);
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);

test(
  'text subtitles retain their source timing relative to copied video after a non-keyframe seek',
  { timeout: 45000 },
  async () => {
    const fixture = await mediaFixture(18, {
      width: 320,
      height: 180,
      audioCodec: 'eac3',
      bFrames: 2,
      keyframeSeconds: 3,
    });
    const engine = new StreamEngine(resolve('.'), resolve(fixture.dir, 'hls'), true);
    try {
      await engine.start(channel(fixture.url), settings, false, { offset: 5, paused: true });
      const list = await engine.playlist('sub3/index.m3u8', true);
      const file = list.split(/\r?\n/).find((line) => line.endsWith('.vtt'));
      assert.ok(file);
      const body = await engine.subtitleSegment(`sub3/${file}`);
      const number = Number(/Subtítulos de prueba (\d+)/.exec(body)![1]);
      const cue = /([\d:.]+) --> ([\d:.]+)/.exec(body)!;
      const cueTime = cue[1].split(':').reduce((total, part) => total * 60 + Number(part), 0);
      const videoList = await engine.playlist('180p/index.m3u8');
      const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(videoList)![1];
      const segment = videoList.split(/\r?\n/).find((line) => line.endsWith('.m4s'))!;
      const served = resolve(fixture.dir, 'served-video.mp4.tmp');
      await writeFile(
        served,
        Buffer.concat(
          await Promise.all([init, segment].map((name) => engine.localFragment(`180p/${name}`))),
        ),
      );
      const packets = async (path: string, select: string) =>
        JSON.parse(
          await capture(mediaPaths(resolve('.')).ffprobe, [
            '-v',
            'error',
            '-select_streams',
            select,
            '-show_packets',
            '-show_data_hash',
            'sha256',
            '-of',
            'json',
            path,
          ]),
        ).packets;
      const [originalVideo, originalSubtitles, servedVideo] = await Promise.all([
        packets(fixture.file, 'v:0'),
        packets(fixture.file, 's:0'),
        packets(served, 'v:0'),
      ]);
      const matchingVideo = originalVideo.find(
        (packet: any) => packet.data_hash === servedVideo[0].data_hash,
      );
      assert.ok(
        matchingVideo,
        'compare the identical video packet on the original and served timelines',
      );
      const shift = Number(servedVideo[0].pts_time) - Number(matchingVideo.pts_time);
      const expected = Number(originalSubtitles[number - 1].pts_time) + shift;
      assert.ok(
        Math.abs(cueTime - expected) < 0.002,
        `subtitle ${cueTime} must align with original video at ${expected}`,
      );
    } finally {
      await engine.stop();
      await fixture.close();
    }
  },
);

test('WebVTT retiming preserves settings and text, clips overlapping cues and removes earlier cues', () => {
  const input =
    'WEBVTT\n\n1\n00:00.000 --> 00:01.000\npast\n\n2\n00:01.000 --> 00:03.000 align:start\noverlap\n\n3\n01:02:03.004 --> 01:02:04.005\nfuture\n';
  const output = retimeWebVtt(input, -2);
  assert.ok(output.startsWith('WEBVTT'));
  assert.ok(!output.includes('past'));
  assert.match(output, /00:00:00.000 --> 00:00:01.000 align:start\noverlap/);
  assert.match(output, /01:02:01.004 --> 01:02:02.005\nfuture/);
});
