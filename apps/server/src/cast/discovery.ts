// A one-shot mDNS query for `_googlecast._tcp.local`. Sent from an ephemeral port with the
// unicast-reply bit, so it neither competes for port 5353 nor needs a resident mDNS library.
import { createSocket, type Socket } from 'node:dgram';
import type { CastDevice } from '../../../../packages/shared/src/index.js';
import { CAST_PORT } from './client.js';

const SERVICE = '_googlecast._tcp.local';
const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33 };

export function castQuery(): Buffer {
  const labels = SERVICE.split('.').flatMap((label) => [
    Buffer.from([label.length]),
    Buffer.from(label),
  ]);
  return Buffer.concat([
    Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
    ...labels,
    Buffer.from([0, 0, TYPE.PTR, 0x80, 1]),
  ]);
}

function readName(packet: Buffer, start: number): { name: string; end: number } {
  const labels: string[] = [];
  let offset = start,
    end = 0;
  for (let steps = 0; steps < 128; steps++) {
    const length = packet.readUInt8(offset);
    if (!length) return { name: labels.join('.'), end: end || offset + 1 };
    if ((length & 0xc0) === 0xc0) {
      end ||= offset + 2;
      offset = packet.readUInt16BE(offset) & 0x3fff;
    } else {
      labels.push(packet.toString('utf8', offset + 1, offset + 1 + length));
      offset += 1 + length;
    }
  }
  throw new Error('Nombre DNS no válido.');
}

export function parseCastResponse(packet: Buffer, sender: string): CastDevice[] {
  try {
    if (!(packet.readUInt8(2) & 0x80)) return [];
    let offset = 12;
    for (let i = packet.readUInt16BE(4); i > 0; i--) offset = readName(packet, offset).end + 4;
    const count = packet.readUInt16BE(6) + packet.readUInt16BE(8) + packet.readUInt16BE(10);
    const instances = new Set<string>();
    const services = new Map<string, { port: number; host: string }>();
    const texts = new Map<string, Record<string, string>>();
    const addresses = new Map<string, string>();
    for (let i = 0; i < count; i++) {
      const owner = readName(packet, offset);
      const type = packet.readUInt16BE(owner.end);
      const length = packet.readUInt16BE(owner.end + 8);
      const data = owner.end + 10;
      offset = data + length;
      if (offset > packet.length) return [];
      const key = owner.name.toLowerCase();
      if (type === TYPE.PTR && key === SERVICE)
        instances.add(readName(packet, data).name.toLowerCase());
      else if (type === TYPE.SRV)
        services.set(key, {
          port: packet.readUInt16BE(data + 4),
          host: readName(packet, data + 6).name.toLowerCase(),
        });
      else if (type === TYPE.TXT) {
        const values: Record<string, string> = {};
        for (let at = data; at < offset; at += 1 + packet[at]) {
          const entry = packet.toString('utf8', at + 1, at + 1 + packet[at]);
          const split = entry.indexOf('=');
          if (split > 0) values[entry.slice(0, split)] = entry.slice(split + 1);
        }
        texts.set(key, values);
      } else if (type === TYPE.A && length === 4)
        addresses.set(key, [...packet.subarray(data, data + 4)].join('.'));
    }
    return [...instances].flatMap((instance) => {
      const service = services.get(instance);
      // Speaker groups advertise other ports and have no screen of their own.
      if (service?.port !== CAST_PORT) return [];
      const values = texts.get(instance) ?? {};
      return [
        {
          name: (values.fn || instance.split('.')[0]).slice(0, 80),
          address: addresses.get(service.host) ?? sender,
          model: (values.md || '').slice(0, 80),
        },
      ];
    });
  } catch {
    return [];
  }
}

/** Queries each local interface address once and gathers replies until the timeout. */
export async function discoverCasts(
  interfaces: string[],
  { timeoutMs = 3000, target = { address: '224.0.0.251', port: 5353 } } = {},
): Promise<CastDevice[]> {
  const found = new Map<string, CastDevice>();
  const sockets: Socket[] = [];
  const query = castQuery();
  const timers: NodeJS.Timeout[] = [];
  for (const address of interfaces) {
    const socket = createSocket('udp4');
    sockets.push(socket);
    socket.on('error', () => {});
    socket.on('message', (packet, peer) => {
      for (const device of parseCastResponse(packet, peer.address))
        found.set(device.address, device);
    });
    socket.bind(0, address, () => {
      const send = () => socket.send(query, target.port, target.address, () => {});
      try {
        if (target.address === '224.0.0.251') socket.setMulticastInterface(address);
        send();
        // Multicast is lossy on Wi-Fi; one repetition covers a dropped query.
        timers.push(setTimeout(send, Math.min(1000, timeoutMs / 2)));
      } catch {
        /* This interface does not support multicast. */
      }
    });
  }
  await new Promise((ready) => setTimeout(ready, timeoutMs));
  timers.forEach(clearTimeout);
  for (const socket of sockets) socket.close();
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
