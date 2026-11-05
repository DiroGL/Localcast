import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { build } from 'esbuild';
import { patchAvcHeight } from '../scripts/patch-mediabunny-avc.mjs';
import { parseM3u, lines } from '../apps/extension/src/parser.js';
import { searchMatcher } from '../apps/extension/src/search.js';
import { entryMetadata } from '../packages/catalog/src/metadata.js';
import { xmltvTime } from '../apps/extension/src/guide.js';
import { allowNetwork } from '../apps/extension/src/network.js';
import { bufferedStart, requestPlayback } from '../apps/extension/src/playback-start.js';
import {
  hlsAlternative,
  recoveryRoute,
  archivePlaybackSource,
  type PlaybackRoute,
} from '../apps/extension/src/playback-routes.js';

test('AVC parser preserves full interlaced height, cropping and pixel aspect ratio', async () => {
  const path = resolve('node_modules/mediabunny/dist/modules/src/codec-data.js');
  const bundled = await build({
    stdin: {
      contents: patchAvcHeight(await readFile(path, 'utf8')),
      resolveDir: dirname(path),
      loader: 'js',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
  });
  const { parseAvcSps } = await import(
    'data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64')
  );
  function sps(width: number, mapRows: number, frameOnly: number, bottom: number, sar = [1, 1]) {
    let bits = '';
    const value = (v: number, n: number) => {
      bits += v.toString(2).padStart(n, '0');
    };
    const ue = (v: number) => {
      const b = (v + 1).toString(2);
      bits += '0'.repeat(b.length - 1) + b;
    };
    value(66, 8);
    value(0, 8);
    value(40, 8);
    ue(0);
    ue(0);
    ue(0);
    ue(0);
    ue(1);
    value(0, 1);
    ue(width / 16 - 1);
    ue(mapRows - 1);
    value(frameOnly, 1);
    if (!frameOnly) value(1, 1);
    value(1, 1);
    value(1, 1);
    ue(0);
    ue(0);
    ue(0);
    ue(bottom);
    value(1, 1);
    value(1, 1);
    value(255, 8);
    value(sar[0], 16);
    value(sar[1], 16);
    value(0, 8);
    value(1, 1);
    while (bits.length % 8) bits += '0';
    const bytes = [0x67];
    let zeros = 0;
    for (let i = 0; i < bits.length; i += 8) {
      const byte = parseInt(bits.slice(i, i + 8), 2);
      if (zeros === 2 && byte <= 3) {
        bytes.push(3);
        zeros = 0;
      }
      bytes.push(byte);
      zeros = byte === 0 ? zeros + 1 : 0;
    }
    return new Uint8Array(bytes);
  }
  const interlaced = parseAvcSps(sps(1920, 34, 0, 2));
  assert.equal(interlaced.codedHeight, 1088);
  assert.equal(interlaced.displayHeight, 1080);
  const progressive = parseAvcSps(sps(1920, 68, 1, 4));
  assert.equal(progressive.displayHeight, 1080);
  const anamorphic = parseAvcSps(sps(720, 18, 0, 0, [64, 45]));
  assert.equal(anamorphic.displayHeight, 576);
  assert.deepEqual(anamorphic.pixelAspectRatio, { num: 64, den: 45 });
  assert.equal(((anamorphic.displayWidth / anamorphic.displayHeight) * 64) / 45, 16 / 9);
  const fourThree = parseAvcSps(sps(640, 30, 1, 0));
  assert.equal(fourThree.displayWidth / fourThree.displayHeight, 4 / 3);
});

test('playback starts inside available data, skipping isolated leading fragments', () => {
  const ranges = (items: number[][]): TimeRanges => ({
    length: items.length,
    start: (i) => items[i][0],
    end: (i) => items[i][1],
  });
  assert.equal(bufferedStart(ranges([]), 0), null);
  assert.equal(
    bufferedStart(
      ranges([
        [0, 0.04],
        [0.13352, 8],
      ]),
      0,
    ),
    0.13352,
  );
  assert.equal(bufferedStart(ranges([[0.8, 8]]), 0), 0.8);
  assert.equal(bufferedStart(ranges([[60, 70]]), 62), 62);
  assert.equal(bufferedStart(ranges([[0, 10]]), 62), null);
});

test('cancelled play requests do not tell the user to grant autoplay', async () => {
  let blocked = 0;
  const controller = new AbortController();
  await requestPlayback(
    {
      play: async () => {
        throw new DOMException('', 'AbortError');
      },
    },
    controller.signal,
    () => blocked++,
  );
  assert.equal(blocked, 0);
  await requestPlayback(
    {
      play: async () => {
        throw new DOMException('', 'NotAllowedError');
      },
    },
    controller.signal,
    () => blocked++,
  );
  assert.equal(blocked, 1);
  controller.abort();
  await requestPlayback(
    {
      play: async () => {
        throw new DOMException('', 'NotAllowedError');
      },
    },
    controller.signal,
    () => blocked++,
  );
  assert.equal(blocked, 1);
});

test('catchup seeks by provider time instead of byte offsets and preserves the playback timeline', () => {
  const start = Date.UTC(2026, 10, 3, 10) / 1000,
    end = start + 3600;
  const entry = {
    id: 'recorded',
    name: 'MotoGP',
    group: 'TV',
    favorite: false,
    kind: 'vod' as const,
    url: 'https://example.test/timeshift/user/password/60/2026-11-03:11-00/456.ts?token=1',
    catchup: { channelId: 'channel', start, end, timezone: 'Europe/Madrid' },
  };
  const source = archivePlaybackSource(entry, 125)!;
  assert.equal(source.offset, 120);
  const url = new URL(source.url);
  assert.equal(url.pathname, '/timeshift/user/password/58/2026-11-03:11-02/456.ts');
  assert.equal(url.search, '?token=1');
  assert.equal(archivePlaybackSource(entry, 0)?.offset, 0);
  assert.equal(archivePlaybackSource(entry, 3600), null);
  assert.equal(archivePlaybackSource({ ...entry, catchup: undefined }, 125), null);
});

test('extension parses chunked UTF8 M3U with desktop-compatible identities and metadata', async () => {
  const url = 'https://example.test/series/user/key/1.mkv',
    name = 'Una série S02E03',
    group = 'Series España';
  const input = `\uFEFF#EXTM3U x-tvg-url="https://example.test/guide.xml"\r\n#EXTINF:-1 group-title="${group}" tvg-id="example",${name}\r\n${url}\r\n#EXTINF:-1,Inválido\nfile:///private\n`;
  const bytes = new TextEncoder().encode(input);
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7));
      c.close();
    },
  });
  let epg = '';
  const entries = await Array.fromAsync(
    parseM3u(lines(stream, new AbortController().signal), 'generation', (value) => {
      epg = value;
    }),
  );
  assert.equal(entries.length, 2);
  assert.equal(entries[1], null);
  const entry = entries[0]!;
  assert.equal(
    entry.id,
    createHash('sha256').update(`${url}\0${name}\0${group}\0${0}`).digest('hex').slice(0, 24),
  );
  const metadata = entryMetadata(name, group, url, 'vod');
  for (const [key, value] of Object.entries(metadata))
    assert.deepEqual(entry[key as keyof typeof entry], value);
  assert.equal(epg, 'https://example.test/guide.xml');
});
test('extension keeps duplicates distinct and rejects non HTTP protocols', async () => {
  async function* input() {
    for (const line of [
      '#EXTINF:-1,Canal',
      'https://example.test/live/1.ts',
      '#EXTINF:-1,Canal',
      'https://example.test/live/1.ts',
      '#EXTINF:-1,Otro',
      'javascript:alert(1)',
    ])
      yield line;
  }
  const items = await Array.fromAsync(parseM3u(input(), 'g'));
  assert.notEqual(items[0]?.id, items[1]?.id);
  assert.equal(items[2], null);
});
test('stream reader enforces byte limit and aborts an outstanding read', async () => {
  const limit = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new Uint8Array(16));
    },
  });
  await assert.rejects(async () => {
    for await (const line of lines(limit, new AbortController().signal, 8)) void line;
  }, /512 MB/);
  const controller = new AbortController(),
    hanging = new ReadableStream<Uint8Array>();
  const result = (async () => {
    for await (const line of lines(hanging, controller.signal)) void line;
  })();
  controller.abort();
  await assert.rejects(result);
});
test('local search retains aliases and categories without an AI service', () => {
  assert.equal(
    searchMatcher('casa de papel').match('La casa de papel', 'Series', 'series'),
    'direct',
  );
  assert.equal(
    searchMatcher('money heist').match('La casa de papel', 'Series', 'series'),
    'related',
  );
  assert.equal(
    searchMatcher('peliculas de ciencia ficcion').match('Alien', 'Ciencia ficción', 'movies'),
    'related',
  );
  assert.equal(
    searchMatcher('peliculas de ciencia ficcion').match('Alien', 'Ciencia ficción', 'tv'),
    false,
  );
  assert.equal(searchMatcher('zzzzzzzz').match('Noticias', 'TV', 'tv'), false);
});
test('XMLTV offset is independent of operating-system timezone', () => {
  assert.equal(xmltvTime('20261103210000 +0100'), Date.UTC(2026, 10, 3, 20) / 1000);
  assert.equal(xmltvTime('20261103170000 -0300'), Date.UTC(2026, 10, 3, 20) / 1000);
  assert.ok(Number.isNaN(xmltvTime('invalid')));
});

test('network permission is requested directly, before asynchronous preparation', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const calls: string[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      chrome: {
        permissions: {
          request: async () => {
            calls.push('request');
            return true;
          },
          contains: async () => {
            throw new Error('must not await contains before requesting');
          },
        },
        runtime: {
          sendMessage: async (message: { type: string }) => {
            calls.push(message.type);
            return { ok: true };
          },
        },
      },
    },
  });
  try {
    const task = allowNetwork('https://example.test', true);
    assert.deepEqual(calls, ['request']);
    await task;
    assert.deepEqual(calls, ['request', 'localcast-prepare-network']);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('media recovery tries HLS and audio adaptation once without converting network failures', () => {
  const entry = {
    id: 'test',
    name: 'Liga',
    url: 'https://example.test/live/user/password/123.ts?token=1',
    group: 'TV',
    kind: 'live' as const,
    favorite: false,
  };
  const ts: PlaybackRoute = { engine: 'mpegts', url: entry.url, live: true, normalize: false };
  const tried = new Set(['mpegts\0' + entry.url]);
  const direct = recoveryRoute(entry, ts, tried, 'media')!;
  assert.equal(direct.engine, 'adaptive');
  assert.equal(direct.url, entry.url);
  tried.add('adaptive\0' + direct.url);
  const hls = recoveryRoute(entry, direct, tried, 'media')!;
  assert.equal(hls.engine, 'hls');
  assert.equal(new URL(hls.url).pathname, '/live/user/password/123.m3u8');
  assert.equal(new URL(hls.url).search, '?token=1');
  tried.add('hls\0' + hls.url);
  const adaptive = recoveryRoute(entry, hls, tried, 'media')!;
  assert.equal(adaptive.engine, 'adaptive');
  assert.equal(adaptive.url, hls.url);
  assert.equal(adaptive.live, true);
  tried.add('adaptive\0' + adaptive.url);
  assert.equal(recoveryRoute(entry, adaptive, tried, 'media'), null);
  assert.equal(recoveryRoute(entry, ts, new Set(), 'network', 403), null);
  assert.equal(recoveryRoute(entry, ts, new Set(), 'network'), null);
  assert.equal(recoveryRoute(entry, hls, new Set(), 'network', 404)?.url, entry.url);
  assert.equal(
    hlsAlternative('https://example.test/timeshift/user/password/60/2026-11-03:10-00/123.ts'),
    null,
  );
  const archive = {
    ...entry,
    url: 'https://example.test/timeshift/user/password/60/date/123.ts',
    kind: 'vod' as const,
  };
  const archiveRoute = recoveryRoute(
    archive,
    { ...ts, url: archive.url, live: false },
    new Set(),
    'media',
  )!;
  assert.equal(archiveRoute.engine, 'adaptive');
  assert.equal(archiveRoute.live, false);
  assert.equal(archiveRoute.url, archive.url);
});
