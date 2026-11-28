import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { castQuery, parseCastResponse, discoverCasts } from '../apps/server/src/cast/discovery.js';

const name = (value: string) =>
  Buffer.concat([
    ...value.split('.').map((label) => {
      const bytes = Buffer.from(label);
      return Buffer.concat([Buffer.from([bytes.length]), bytes]);
    }),
    Buffer.from([0]),
  ]);
const pointer = (offset: number) => Buffer.from([0xc0 | (offset >> 8), offset & 0xff]);
function record(owner: Buffer, type: number, data: Buffer) {
  const header = Buffer.alloc(10);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(0x8001, 2);
  header.writeUInt32BE(120, 4);
  header.writeUInt16BE(data.length, 8);
  return Buffer.concat([owner, header, data]);
}
const txt = (...entries: string[]) =>
  Buffer.concat(
    entries.map((entry) => {
      const bytes = Buffer.from(entry);
      return Buffer.concat([Buffer.from([bytes.length]), bytes]);
    }),
  );

/** One answer shaped like a Chromecast reply, using DNS name compression. */
function response(port = 8009, address: number[] | null = [192, 0, 2, 10]) {
  const header = Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, address ? 3 : 2]);
  const service = name('_googlecast._tcp.local');
  const instance = Buffer.concat([Buffer.from([9]), Buffer.from('device-id'), pointer(12)]);
  const answer = record(service, 12, instance);
  const instanceAt = header.length + answer.length - instance.length;
  const srvData = Buffer.alloc(6);
  srvData.writeUInt16BE(port, 4);
  const host = name('cast-host.local');
  const srv = record(pointer(instanceAt), 33, Buffer.concat([srvData, host]));
  const hostAt = header.length + answer.length + srv.length - host.length;
  const details = record(pointer(instanceAt), 16, txt('id=abc', 'md=Chromecast', 'fn=Salón'));
  return Buffer.concat([
    header,
    answer,
    srv,
    details,
    ...(address ? [record(pointer(hostAt), 1, Buffer.from(address))] : []),
  ]);
}
const salon = { name: 'Salón', address: '192.0.2.10', model: 'Chromecast' };

test('the query asks for Cast receivers and requests a unicast reply', () => {
  const query = castQuery();
  assert.equal(query.readUInt16BE(4), 1);
  assert.deepEqual(query.subarray(12, -4), name('_googlecast._tcp.local'));
  assert.equal(query.readUInt16BE(query.length - 4), 12);
  assert.equal(query.readUInt16BE(query.length - 2), 0x8001);
});

test('a reply yields the friendly name, model and address', () => {
  assert.deepEqual(parseCastResponse(response(), '192.0.2.99'), [salon]);
  assert.deepEqual(parseCastResponse(response(8009, null), '192.0.2.99'), [
    { ...salon, address: '192.0.2.99' },
  ]);
});

test('speaker groups, unrelated traffic and malformed packets are ignored', () => {
  assert.deepEqual(parseCastResponse(response(32100), '192.0.2.10'), []);
  assert.deepEqual(parseCastResponse(castQuery(), '192.0.2.10'), []);
  assert.deepEqual(parseCastResponse(response().subarray(0, 40), '192.0.2.10'), []);
  const loop = Buffer.concat([Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0]), pointer(12)]);
  assert.deepEqual(parseCastResponse(loop, '192.0.2.10'), []);
});

test('discovery collects each receiver once from the queried interfaces', async () => {
  const responder = createSocket('udp4');
  responder.on('message', (_query, peer) => {
    responder.send(response(), peer.port, peer.address);
    responder.send(response(), peer.port, peer.address);
  });
  await new Promise<void>((ready) => responder.bind(0, '127.0.0.1', ready));
  try {
    const devices = await discoverCasts(['127.0.0.1', '203.0.113.250'], {
      timeoutMs: 300,
      target: { address: '127.0.0.1', port: responder.address().port },
    });
    assert.deepEqual(devices, [salon]);
  } finally {
    responder.close();
  }
});
