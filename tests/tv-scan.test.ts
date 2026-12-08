import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import {
  discoverCasts,
  parseCastResponse,
  probeSubnet,
} from '../apps/server/src/cast/discovery.js';

const name = (value: string) =>
  Buffer.concat([
    ...value.split('.').map((label) => {
      const bytes = Buffer.from(label);
      return Buffer.concat([Buffer.from([bytes.length]), bytes]);
    }),
    Buffer.from([0]),
  ]);
function record(owner: Buffer, type: number, data: Buffer) {
  const header = Buffer.alloc(10);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(0x8001, 2);
  header.writeUInt32BE(120, 4);
  header.writeUInt16BE(data.length, 8);
  return Buffer.concat([owner, header, data]);
}
function fireTvReply() {
  const instance = name('amzn.dmgr.1._amzn-wplay._tcp.local');
  const srv = Buffer.alloc(6);
  srv.writeUInt16BE(40317, 4);
  const entry = Buffer.from('n=Fire TV del salón');
  return Buffer.concat([
    Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 2]),
    record(name('_amzn-wplay._tcp.local'), 12, instance),
    record(instance, 33, Buffer.concat([srv, name('fire.local')])),
    record(instance, 16, Buffer.concat([Buffer.from([entry.length]), entry])),
  ]);
}
const fire = { name: 'Fire TV del salón', address: '192.0.2.20', model: '', kind: 'firetv' };

test('a Fire TV announcement is recognised with its name', () => {
  assert.deepEqual(parseCastResponse(fireTvReply(), '192.0.2.20'), [fire]);
});

test('discovery asks for both kinds of television', async () => {
  const asked: string[] = [];
  const responder = createSocket('udp4');
  responder.on('message', (query, peer) => {
    asked.push(query.toString('latin1'));
    responder.send(fireTvReply(), peer.port, peer.address);
  });
  await new Promise<void>((ready) => responder.bind(0, '127.0.0.1', ready));
  try {
    await discoverCasts(['127.0.0.1'], {
      timeoutMs: 300,
      target: { address: '127.0.0.1', port: responder.address().port },
    });
    assert.ok(asked.some((query) => query.includes('_googlecast')));
    assert.ok(asked.some((query) => query.includes('_amzn-wplay')));
  } finally {
    responder.close();
  }
});

test('probing the subnet finds televisions that multicast missed', async () => {
  const open = new Set(['192.0.2.30:8009', '192.0.2.40:5555']);
  const tried: string[] = [];
  const devices = await probeSubnet(['192.0.2.2'], {
    connectable: async (host, port) => {
      tried.push(host);
      return open.has(`${host}:${port}`);
    },
    describe: async () => 'Cocina',
    speaksCast: async () => true,
  });
  assert.deepEqual(devices, [
    { name: 'Cocina', address: '192.0.2.30', model: 'Chromecast' },
    { name: 'Fire TV (192.0.2.40)', address: '192.0.2.40', model: 'ADB', kind: 'firetv' },
  ]);
  assert.ok(!tried.includes('192.0.2.2'), 'this computer is skipped');
  assert.ok(tried.every((host) => host.startsWith('192.0.2.')));
});

// A Fire TV also listens on the Cast port, but does not speak the protocol.
test('an open Cast port alone does not make a Chromecast', async () => {
  const open = new Set([
    '192.0.2.30:8009',
    '192.0.2.30:5555',
    '192.0.2.40:8009',
    '192.0.2.40:5555',
    '192.0.2.50:8009',
  ]);
  const devices = await probeSubnet(['192.0.2.2'], {
    connectable: async (host, port) => open.has(`${host}:${port}`),
    describe: async () => '',
    speaksCast: async (host) => host === '192.0.2.30',
  });
  assert.deepEqual(devices, [
    { name: 'Chromecast', address: '192.0.2.30', model: 'Chromecast' },
    { name: 'Fire TV (192.0.2.40)', address: '192.0.2.40', model: 'ADB', kind: 'firetv' },
  ]);
});
