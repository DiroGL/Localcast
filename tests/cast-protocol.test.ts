import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeFrame, FrameDecoder } from '../apps/server/src/cast/protocol.js';
import { CastClient } from '../apps/server/src/cast/client.js';
import { fakeChromecast, until } from './helpers/fake-chromecast.js';

test('frames use the CASTV2 length prefix and protobuf field layout', () => {
  const frame = encodeFrame({ source: 'a', destination: 'b', namespace: 'n', payload: '{}' });
  assert.deepEqual(
    [...frame],
    [0, 0, 0, 17, 8, 0, 18, 1, 97, 26, 1, 98, 34, 1, 110, 40, 0, 50, 2, 123, 125],
  );
});

test('the decoder rebuilds fragmented and joined frames, including long UTF-8 payloads', () => {
  const messages = ['Señal de «Salón»'.repeat(40), '{"type":"PING"}'].map((payload) => ({
    source: 'sender-0',
    destination: 'receiver-0',
    namespace: 'urn:x-cast:test',
    payload,
  }));
  const bytes = Buffer.concat(messages.map(encodeFrame));
  const decoder = new FrameDecoder();
  const decoded = [];
  for (let i = 0; i < bytes.length; i += 7) decoded.push(...decoder.push(bytes.subarray(i, i + 7)));
  assert.deepEqual(decoded, messages);
  assert.deepEqual(new FrameDecoder().push(bytes), messages);
});

test('the decoder rejects oversized or truncated data instead of buffering it', () => {
  assert.throws(() => new FrameDecoder().push(Buffer.from([255, 255, 255, 255])));
  assert.throws(() => new FrameDecoder().push(Buffer.from([0, 0, 0, 2, 18, 50])));
});

test('the client launches the standard receiver, loads live HLS and stops only its own app', async () => {
  const fake = await fakeChromecast();
  const client = await CastClient.connect('192.0.2.1', 8009, fake.transport);
  const states: string[] = [];
  client.on('player', (status) => states.push(status.state));
  await client.launch();
  await client.load('http://192.0.2.2:3001/live/x/cast.m3u8', 'Canal');
  await until(() => states.includes('PLAYING'));
  const [load] = fake.loads();
  assert.equal(load.destination, 'transport-1');
  assert.equal(load.sessionId, 'session-1');
  assert.equal(load.autoplay, true);
  assert.equal(load.media.contentType, 'application/x-mpegURL');
  assert.equal(load.media.streamType, 'LIVE');
  assert.equal(load.media.metadata.title, 'Canal');
  assert.equal(fake.received.find((m) => m.type === 'LAUNCH')?.appId, 'CC1AD845');
  await client.stopApp();
  assert.equal(fake.stops()[0].sessionId, 'session-1');
  client.close();
  await fake.close();
});

test('a rejected load fails, and an application opened by someone else is never stopped', async () => {
  const fake = await fakeChromecast();
  const client = await CastClient.connect('192.0.2.1', 8009, fake.transport);
  await client.launch();
  fake.behaviour.failLoads = 1;
  await assert.rejects(client.load('http://192.0.2.2/a.m3u8', 'Canal'), /^Error: E804/);
  await client.load('http://192.0.2.2/a.m3u8', 'Canal');
  let taken = 0;
  client.on('taken', () => taken++);
  fake.takeOver();
  await until(() => taken === 1);
  await client.stopApp();
  assert.equal(fake.stops().length, 0);
  client.close();
  await fake.close();
});

test('a silent or unreachable receiver fails with a bounded wait', async () => {
  const fake = await fakeChromecast();
  fake.behaviour.silent = true;
  const client = await CastClient.connect('192.0.2.1', 8009, fake.transport, { timeoutMs: 150 });
  await assert.rejects(client.launch(), /^Error: E803/);
  client.close();
  await fake.close();
  await assert.rejects(
    CastClient.connect('192.0.2.1', 8009, () => Promise.reject(new Error('ECONNREFUSED'))),
    /^Error: E803/,
  );
});

test('heartbeats keep the link open and a mute connection is declared lost', async () => {
  const fake = await fakeChromecast();
  const client = await CastClient.connect('192.0.2.1', 8009, fake.transport, { heartbeatMs: 40 });
  let closed = 0;
  client.on('close', () => closed++);
  await until(() => fake.received.filter((m) => m.type === 'PING').length >= 6);
  assert.equal(closed, 0);
  fake.behaviour.silent = true;
  await until(() => closed === 1);
  await fake.close();
});
