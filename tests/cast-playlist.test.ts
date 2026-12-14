import { test } from 'node:test';
import assert from 'node:assert/strict';
import { castMasterPlaylist, castMediaPlaylist } from '../apps/server/src/cast/playlist.js';

const stream = (height: number) =>
  `#EXT-X-STREAM-INF:BANDWIDTH=${height * 1000},RESOLUTION=${Math.round((height * 16) / 9)}x${height},CODECS="avc1.64002a,mp4a.40.2",AUDIO="group_audio",SUBTITLES="subs"\n${height}p/index.m3u8`;
const audio = (index: number, isDefault: boolean) =>
  `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_audio",NAME="audio_${index}",DEFAULT=${isDefault ? 'YES' : 'NO'},LANGUAGE="spa",URI="audio${index}/index.m3u8"`;
const master = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="es",DEFAULT=NO,URI="sub3/index.m3u8"',
  '#EXT-X-VERSION:6',
  audio(1, true),
  audio(2, false),
  stream(1080),
  '',
  stream(720),
  '',
  stream(480),
  '',
].join('\n');
const uris = (text: string) => text.split('\n').filter((line) => line && !line.startsWith('#'));

test('keeps only the best variant within the limit and the default audio track', () => {
  const text = castMasterPlaylist(master, { maxHeight: 720, audio: null });
  assert.deepEqual(uris(text), ['720p/index.m3u8']);
  assert.match(text, /URI="audio1\/index\.m3u8"/);
  assert.doesNotMatch(text, /audio2|1080|480p/);
  assert.match(text, /#EXT-X-VERSION:6/);
});

test('subtitle renditions are removed together with their stream attribute', () => {
  assert.doesNotMatch(
    castMasterPlaylist(master, { maxHeight: 720, audio: null }),
    /SUBTITLES|sub3/,
  );
});

test('the audio selected in the broadcast is the one sent and is marked as default', () => {
  const text = castMasterPlaylist(master, { maxHeight: 480, audio: 2 });
  assert.deepEqual(uris(text), ['480p/index.m3u8']);
  assert.match(text, /DEFAULT=YES,LANGUAGE="spa",URI="audio2\/index\.m3u8"/);
  assert.doesNotMatch(text, /audio1\//);
});

test('uses the smallest variant when every one exceeds the limit', () => {
  const text = castMasterPlaylist(['#EXTM3U', stream(1080), stream(900)].join('\n'), {
    maxHeight: 480,
    audio: null,
  });
  assert.deepEqual(uris(text), ['900p/index.m3u8']);
});

test('video without audio stays valid and a playlist without variants is rejected', () => {
  const silent = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360\n360p/index.m3u8\n';
  assert.equal(castMasterPlaylist(silent, { maxHeight: 720, audio: null }), silent);
  assert.throws(() => castMasterPlaylist('#EXTM3U\n', { maxHeight: 720, audio: null }));
});

// The starting point is for players that follow the shared clock; a television is given a list
// that ends near that point and starts by itself.
test('a television is not told where to start', () => {
  const started = master.replace('#EXTM3U', '#EXTM3U\n#EXT-X-START:TIME-OFFSET=42,PRECISE=NO');
  assert.doesNotMatch(castMasterPlaylist(started, { maxHeight: 720, audio: null }), /X-START/);
});

// Dated pieces kept a Chromecast stopping every few seconds; the dates only serve subtitles,
// which it is not sent.
test('a television gets the pieces without their dates', () => {
  const piece = (index: number) => ['#EXTINF:2.002000,', `segment_00000${index}.ts`];
  const date = '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:18.000Z';
  const head = ['#EXTM3U', '#EXT-X-MEDIA-SEQUENCE:8'];
  const lines = (list: string[]) => [...list, ''].join('\n');
  assert.equal(
    castMediaPlaylist(lines([...head, date, ...piece(8), date, ...piece(9)])),
    lines([...head, ...piece(8), ...piece(9)]),
  );
});

test('a 4K television gets the 4K or 2K rung when the broadcast has it, and 1080p when not', () => {
  const uhd = ['#EXTM3U', audio(1, true), stream(2160), '', stream(1080), '', stream(720), ''].join(
    '\n',
  );
  assert.deepEqual(uris(castMasterPlaylist(uhd, { maxHeight: 2160, audio: null })), [
    '2160p/index.m3u8',
  ]);
  assert.deepEqual(uris(castMasterPlaylist(uhd, { maxHeight: 1440, audio: null })), [
    '1080p/index.m3u8',
  ]);
  assert.deepEqual(uris(castMasterPlaylist(master, { maxHeight: 2160, audio: null })), [
    '1080p/index.m3u8',
  ]);
});
