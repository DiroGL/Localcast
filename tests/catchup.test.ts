import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PrivateChannel, Settings } from '../packages/shared/src/index.js';
import { archiveDate, archiveId } from '../packages/shared/src/catchup.js';
import { CatchupService } from '../apps/server/src/catchup.js';
import { buildHlsArgs } from '../packages/streaming/src/hls.js';

const now = Date.parse('2026-11-02T14:00:00Z');
const start = now / 1000 - 7200 + 11;
const end = start + 3600;
const channel: PrivateChannel = {
  id: 'a'.repeat(24),
  name: 'Canal de prueba',
  group: 'España',
  category: 'tv',
  kind: 'live',
  favorite: false,
  url: 'https://provider.example/live/private-user/private-password/157.ts',
};
const encode = (value: string) => Buffer.from(value).toString('base64');
const settings: Settings = {
  hideAdult: false,
  networkAddress: '',
  encoder: 'libx264',
  maxHeight: 720,
  sourceMode: 'live',
  preset: 'balanced',
};
function fixture(options: { noGuide?: boolean; fail?: boolean } = {}) {
  let time = now;
  const calls: URL[] = [];
  const request: typeof fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    assert.equal(url.origin, 'https://provider.example');
    assert.equal(url.searchParams.get('username'), 'private-user');
    assert.equal(url.searchParams.get('password'), 'private-password');
    if (options.fail) throw new Error('https://provider.example/private-user/private-password');
    const action = url.searchParams.get('action');
    if (action === 'get_live_streams')
      return Response.json([
        { stream_id: 157, tv_archive: '1', tv_archive_duration: '3' },
        { stream_id: 999, tv_archive: 1, tv_archive_duration: 3 },
      ]);
    if (!action)
      return Response.json({
        server_info: { timezone: 'Europe/Madrid' },
        user_info: { password: 'private-password' },
      });
    assert.equal(action, 'get_simple_data_table');
    assert.equal(url.searchParams.get('stream_id'), '157');
    return Response.json({
      epg_listings: options.noGuide
        ? []
        : [
            {
              title: encode('Programa de prueba'),
              description: encode('Descripción con acentos.'),
              start_timestamp: String(start),
              stop_timestamp: String(end),
              has_archive: 1,
            },
            {
              title: encode('Duplicado'),
              start_timestamp: start,
              stop_timestamp: end,
              has_archive: 1,
            },
            {
              title: 'Caducado',
              start_timestamp: start - 5 * 86400,
              stop_timestamp: end - 5 * 86400,
              has_archive: 1,
            },
            {
              title: 'Futuro',
              start_timestamp: now / 1000 + 3600,
              stop_timestamp: now / 1000 + 7200,
              has_archive: 1,
            },
            {
              title: 'Sin archivo',
              start_timestamp: start - 3600,
              stop_timestamp: start,
              has_archive: 0,
            },
            { title: 'Inválido', start_timestamp: 'oops', stop_timestamp: end, has_archive: 1 },
          ],
    });
  };
  const service = new CatchupService(
    (hideAdult) => (hideAdult ? [] : [channel]),
    request,
    () => time,
  );
  return {
    service,
    calls,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

test('catchup discovers only channels in the active list, decodes EPG and keeps credentials private', async () => {
  const { service, calls } = fixture();
  const [channels, same] = await Promise.all([service.channels(false), service.channels(false)]);
  assert.deepEqual(same, channels);
  assert.equal(calls.length, 2, 'concurrent channel requests share provider calls');
  assert.equal(channels.length, 1);
  assert.equal(channels[0].days, 3);
  const guide = await service.guide(channel.id, false);
  assert.equal(guide.timezone, 'Europe/Madrid');
  assert.equal(guide.programmes.length, 1);
  assert.equal(guide.programmes[0].name, 'Programa de prueba');
  assert.equal(guide.programmes[0].description, 'Descripción con acentos.');
  const serialized = JSON.stringify({ channels, guide });
  assert.doesNotMatch(serialized, /private-user|private-password|provider\.example|"url"/);
  const resolved = await service.resolve(guide.programmes[0].id, false);
  assert.equal(
    new URL(resolved.url).pathname,
    '/timeshift/private-user/private-password/61/2026-11-02:13-00/157.ts',
  );
  assert.equal(resolved.kind, 'vod');
  assert.equal(resolved.name, 'Programa de prueba');
  assert.equal(calls.length, 3);
  await assert.rejects(service.resolve(guide.programmes[0].id, true), /no está disponible/);
});

test('manual catchup works without EPG, validates expiry, duration and rejects arbitrary IDs', async () => {
  const { service } = fixture({ noGuide: true });
  assert.equal((await service.guide(channel.id, false)).programmes.length, 0);
  assert.ok((await service.resolve(archiveId(channel.id, start, end), false)).catchup);
  for (const id of [
    archiveId(channel.id, start - 4 * 86400, end - 4 * 86400),
    archiveId(channel.id, start, now / 1000 + 60),
    archiveId(channel.id, end, start),
    archiveId(channel.id, now / 1000 - 14 * 3600, now / 1000),
    'catchup:bad:1:2',
    'https://attacker.invalid/',
  ])
    await assert.rejects(service.resolve(id, false));
});

test('metadata caches expire, reset on import, and failed requests retry with sanitized errors', async () => {
  const { service, calls, advance } = fixture();
  await service.channels(false);
  await service.channels(false);
  assert.equal(calls.length, 2);
  advance(300001);
  await service.channels(false);
  assert.equal(calls.length, 4);
  service.clear();
  await service.channels(false);
  assert.equal(calls.length, 6);
  const failed = fixture({ fail: true });
  for (let i = 0; i < 2; i++)
    await assert.rejects(
      failed.service.channels(false),
      (e: Error) =>
        /proveedor/.test(e.message) && !/private-user|private-password|https:/.test(e.message),
    );
  assert.equal(failed.calls.length, 2);
});

test('timeshift timestamps respect Madrid DST and seeking asks the provider for the new minute', async () => {
  assert.equal(
    archiveDate(Date.parse('2026-10-25T00:30:00Z') / 1000, 'Europe/Madrid'),
    '2026-10-25:02-30',
  );
  assert.equal(
    archiveDate(Date.parse('2026-10-25T02:30:00Z') / 1000, 'Europe/Madrid'),
    '2026-10-25:03-30',
  );
  const { service } = fixture();
  const resolved = await service.resolve(archiveId(channel.id, start, end), false);
  const args = buildHlsArgs({
    channel: resolved,
    probe: { width: 1280, height: 720, fps: 25, audio: true, duration: 3600, interlaced: false },
    settings,
    variants: [{ name: '720p', width: 1280, height: 720, bitrate: 3000000 }],
    encoder: 'libx264',
    output: 'output',
    offset: 1200,
    sourceQuality: true,
  });
  assert.equal(
    new URL(args[args.indexOf('-i') + 1]).pathname,
    '/timeshift/private-user/private-password/41/2026-11-02:13-20/157.ts',
  );
  assert.equal(args[args.indexOf('-ss') + 1], '11');
  assert.ok(
    args.indexOf('-ss') > args.indexOf('-i'),
    'trim the residual minute on output, never binary-seek a generated TS',
  );
  assert.equal(args[args.indexOf('-seekable') + 1], '0');
  assert.equal(args[args.indexOf('-t') + 1], '2400');
  assert.ok(args.includes('-re'));
  assert.equal(args[args.indexOf('-c:v:0') + 1], 'copy');
});
