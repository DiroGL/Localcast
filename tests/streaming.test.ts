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
  // 60 s of pieces: a television that hesitates still finds its place in the list.
  assert.equal(args[args.indexOf('-hls_list_size') + 1], '30');
  assert.ok(
    args.includes(
      'v:0,agroup:audio,name:720p v:1,agroup:audio,name:480p v:2,agroup:audio,name:360p a:0,agroup:audio,name:audio0,language:und,default:yes',
    ),
  );
  assert.ok(args.includes('delete_segments+independent_segments+temp_file'));
  assert.equal(args.filter((a) => a === 'expr:gte(t,n_forced*2)').length, 3);
});
test('the 60 s profile prepares a minute of a film and keeps pieces behind it', () => {
  const run = (kind: PrivateChannel['kind'], duration: number | null) => {
    const args = buildHlsArgs({
      channel: { ...channel, kind },
      probe: { ...info, duration },
      settings: { ...settings, bufferMode: 'max' },
      variants: makeVariants(info, 720),
      encoder: 'libx264',
      output: 'C:/output',
    });
    const value = (name: string) =>
      args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
    return { burst: value('-readrate_initial_burst'), pieces: value('-hls_list_size') };
  };
  // 90 s of pieces: the minute ahead plus the 30 s a device may still be behind.
  assert.deepEqual(run('vod', 7200), { burst: '60', pieces: '45' });
  assert.deepEqual(run('live', null), { burst: undefined, pieces: '30' }, 'live TV is unchanged');
});
test('the no-margin profile never reads ahead of playback, in a broadcast or in Ver yo', () => {
  const run = (bufferMode: Settings['bufferMode'], sourceQuality: boolean) => {
    const args = buildHlsArgs({
      channel,
      probe: info,
      settings: { ...settings, bufferMode },
      variants: sourceQuality ? [sourceVariant(info)] : makeVariants(info, 720),
      encoder: 'libx264',
      output: 'C:/output',
      sourceQuality,
    });
    const value = (name: string) => args[args.indexOf(name) + 1];
    return { burst: value('-readrate_initial_burst'), catchup: value('-readrate_catchup') };
  };
  assert.deepEqual(run('none', false), { burst: '0', catchup: '1' });
  assert.deepEqual(run('none', true), { burst: '3', catchup: '1' }, 'the floor of a reserve');
  // The profiles that keep a margin still refill a lost reserve faster than real time.
  assert.deepEqual(run('short', true), { burst: '12', catchup: '1.25' });
  assert.deepEqual(run('short', false), { burst: '3', catchup: '1' });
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

test('AMF declares the H.264 level each variant needs instead of 4.2 for all of them', () => {
  const levels = (fps: number) => {
    const probe = { ...info, fps };
    const variants = makeVariants(probe, 1080);
    const args = buildHlsArgs({
      channel,
      probe,
      settings,
      variants,
      encoder: 'h264_amf',
      output: 'C:/output',
    });
    return variants.map((_, i) => args[args.indexOf(`-level:v:${i}`) + 1]);
  };
  assert.deepEqual(levels(25), ['40', '31', '30'], '1080p, 720p and 480p at 25 fps');
  assert.deepEqual(levels(50), ['42', '32', '31'], '1080p, 720p and 480p at 50 fps');
  const software = buildHlsArgs({
    channel,
    probe: info,
    settings,
    variants: makeVariants(info, 720),
    encoder: 'libx264',
    output: 'C:/output',
  });
  assert.equal(
    software.some((arg) => arg.startsWith('-level')),
    false,
    'libx264 already works it out',
  );
});

test('a 4K or 2K source can be broadcast at its size, a smaller one is never enlarged', () => {
  const uhd = { ...info, width: 3840, height: 2160, fps: 50 };
  assert.deepEqual(
    makeVariants(uhd, 2160).map((v) => v.name),
    ['2160p', '1080p', '720p'],
  );
  assert.deepEqual(
    makeVariants(uhd, 1440).map((v) => v.name),
    ['1440p', '1080p', '720p'],
  );
  assert.deepEqual(
    makeVariants(info, 2160).map((v) => v.name),
    ['1080p', '720p', '480p'],
  );
  const qhd = { ...info, width: 2560, height: 1440 };
  assert.deepEqual(
    makeVariants(qhd, 2160).map((v) => v.height),
    [1440, 1080, 720],
  );
  // Fire TV plays H.264 above 1080p up to 20 Mbps; the peak is 1.15× the rate.
  for (const variant of [...makeVariants(uhd, 2160), ...makeVariants(qhd, 2160)])
    assert.ok(variant.bitrate * 1.15 <= 20_000_000, variant.name);
  assert.ok(makeVariants(uhd, 2160)[0].bitrate > makeVariants(qhd, 1440)[0].bitrate);
  assert.ok(makeVariants(qhd, 1440)[0].bitrate > makeVariants(info, 1080)[0].bitrate);

  // ...and decodes it at 30 frames a second at most, so only those rungs are reduced to 30.
  const variants = makeVariants(uhd, 2160);
  const args = buildHlsArgs({
    channel,
    probe: uhd,
    settings: { ...settings, maxHeight: 2160 },
    variants,
    encoder: 'h264_amf',
    output: 'C:/output',
  });
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /scale=3840:2160[^;]*fps=30\[out0\]/);
  assert.match(graph, /scale=1920:1080[^;]*fps=50\[out1\]/);
  assert.equal(args[args.indexOf('-g:v:0') + 1], '60');
  assert.equal(args[args.indexOf('-g:v:1') + 1], '100');
  assert.deepEqual(
    variants.map((_, i) => args[args.indexOf(`-level:v:${i}`) + 1]),
    ['51', '42', '32'],
  );
  const qhdArgs = buildHlsArgs({
    channel,
    probe: { ...qhd, fps: 50 },
    settings: { ...settings, maxHeight: 1440 },
    variants: makeVariants(qhd, 1440),
    encoder: 'h264_amf',
    output: 'C:/output',
  });
  assert.equal(qhdArgs[qhdArgs.indexOf('-level:v:0') + 1], '50');
});

test('only unpaced live inputs shorten the analysis that delays the first segment', () => {
  const build = (kind: PrivateChannel['kind'], sourceQuality = false) =>
    buildHlsArgs({
      channel: { ...channel, kind },
      probe: { ...info, duration: kind === 'live' ? null : 120 },
      settings,
      variants: makeVariants(info, 720),
      encoder: 'libx264',
      output: 'C:/output',
      sourceQuality,
    });
  const live = build('live');
  assert.ok(live.indexOf('-analyzeduration') < live.indexOf('-i'), 'it is an input option');
  assert.equal(live[live.indexOf('-analyzeduration') + 1], '2000000');
  assert.equal(live[live.indexOf('-probesize') + 1], '5000000');
  // Paced inputs (films and source quality) use the longer bound that also covers sparse subtitles.
  for (const paced of [build('vod'), build('live', true)]) {
    assert.equal(paced[paced.indexOf('-analyzeduration') + 1], '3000000');
    assert.equal(paced[paced.indexOf('-probesize') + 1], '5000000');
  }
});
