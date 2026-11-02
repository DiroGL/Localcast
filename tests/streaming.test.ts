import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHlsArgs, makeVariants, sourceVariant } from '../packages/streaming/src/hls.js';
import { redact } from '../packages/streaming/src/process.js';
import type { Settings, PrivateChannel } from '../packages/shared/src/index.js';

const settings: Settings = {
  hideAdult: false,
  networkAddress: '192.168.1.20',
  encoder: 'libx264',
  maxHeight: 720,
  sourceMode: 'auto',
  preset: 'balanced',
};
const info = { width: 1920, height: 1080, fps: 25, audio: true, duration: 120, interlaced: false };
const channel: PrivateChannel = {
  id: 'test',
  name: 'Test',
  group: 'Test',
  favorite: false,
  kind: 'vod',
  url: 'https://source.invalid/movie.mkv?token=secret',
};
test('adaptive variants never upscale or use odd dimensions', () => {
  assert.deepEqual(
    makeVariants({ ...info, width: 1024, height: 576 }, 720).map((v) => v.height),
    [576, 480, 360],
  );
  assert.deepEqual(
    makeVariants(info, 720).map((v) => v.height),
    [720, 480, 360],
  );
  const small = makeVariants({ ...info, width: 426, height: 240 }, 1080);
  assert.equal(small.length, 1);
  assert.equal(small[0].height, 240);
  for (const v of makeVariants({ ...info, width: 853, height: 479 }, 1080)) {
    assert.equal(v.width % 2, 0);
    assert.equal(v.height % 2, 0);
    assert.ok(v.height <= 479);
  }
});
test('one source feeds all aligned HLS outputs with bounded fragment retention', () => {
  const args = buildHlsArgs({
    channel,
    probe: info,
    settings,
    variants: makeVariants(info, 720),
    encoder: 'libx264',
    output: 'C:/output',
  });
  assert.equal(args.filter((a) => a === '-i').length, 1);
  assert.equal(args.filter((a) => a === channel.url).length, 1);
  assert.ok(args.includes('-re'));
  assert.equal(args[args.indexOf('-readrate_catchup') + 1], '1');
  assert.equal(args[args.indexOf('-hls_list_size') + 1], '6');
  assert.ok(
    args.includes(
      'v:0,agroup:audio,name:720p v:1,agroup:audio,name:480p v:2,agroup:audio,name:360p a:0,agroup:audio,name:audio0,language:und,default:yes',
    ),
  );
  assert.ok(args.includes('delete_segments+independent_segments+temp_file'));
  assert.equal(args.filter((a) => a === 'expr:gte(t,n_forced*2)').length, 3);
});
test('sources without audio produce valid video-only maps and diagnostics redact private URLs', () => {
  const noAudio = { ...info, audio: false, duration: null };
  const args = buildHlsArgs({
    channel: { ...channel, kind: 'live' },
    probe: noAudio,
    settings,
    variants: makeVariants(noAudio, 480),
    encoder: 'libx264',
    output: 'C:/output',
  });
  assert.equal(args.includes('-re'), false);
  assert.ok(args.includes('v:0,name:480p v:1,name:360p'));
  const diagnostic = redact(
    'Unable to read https://user:pass@source.invalid/live/id?token=secret\nAuthorization: Bearer secret',
  );
  assert.equal(diagnostic.includes('source.invalid'), false);
  assert.equal(diagnostic.includes('secret'), false);
});

test('local source quality preserves video without resolution, frame-rate or bitrate limits', () => {
  const source = { ...info, width: 7680, height: 4320, fps: 120, bitrate: 60_000_000 };
  const variant = sourceVariant(source);
  assert.deepEqual(variant, { name: '4320p', width: 7680, height: 4320, bitrate: 60_000_000 });
  const args = buildHlsArgs({
    channel: { ...channel, kind: 'live' },
    probe: { ...source, duration: null },
    settings,
    variants: [variant],
    encoder: 'libx264',
    output: 'C:/output',
    sourceQuality: true,
  });
  assert.equal(args[args.indexOf('-c:v:0') + 1], 'copy');
  for (const option of ['-filter_complex', '-maxrate:v:0', '-bufsize:v:0', '-g:v:0'])
    assert.equal(args.includes(option), false, option);
  assert.ok(args.includes('-re'), 'even live sources must not burst-read in local mode');
  assert.equal(args[args.indexOf('-hls_playlist_type') + 1], 'event');
  assert.equal(args[args.indexOf('-hls_segment_type') + 1], 'fmp4');
});
