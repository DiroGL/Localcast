// One-shot mDNS queries for Chromecast and Fire TV, plus a subnet probe for networks that drop
// multicast. The queries are Sent from an ephemeral port with the
// unicast-reply bit, so it neither competes for port 5353 nor needs a resident mDNS library.
import { createSocket, type Socket } from 'node:dgram';
import { get } from 'node:http';
import { connect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { CastDevice } from '../../../../packages/shared/src/index.js';
import { CAST_PORT } from './client.js';
import { ADB_PORT } from './adb.js';

const SERVICE = '_googlecast._tcp.local';
const FIRE_SERVICE = '_amzn-wplay._tcp.local';
const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33 };

export function castQuery(name = SERVICE): Buffer {
  const labels = name
    .split('.')
    .flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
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
      if (type === TYPE.PTR && (key === SERVICE || key === FIRE_SERVICE))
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
      const values = texts.get(instance) ?? {};
      if (instance.endsWith(`.${FIRE_SERVICE}`)) {
        const address = (service && addresses.get(service.host)) ?? sender;
        const name = (values.n || 'Fire TV').slice(0, 80);
        return [{ name, address, model: '', kind: 'firetv' as const }];
      }
      // Speaker groups advertise other ports and have no screen of their own.
      if (service?.port !== CAST_PORT) return [];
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
  const queries = [castQuery(), castQuery(FIRE_SERVICE)];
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
      const send = () =>
        queries.forEach((query) => socket.send(query, target.port, target.address, () => {}));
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

const reachable = (host: string, port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect({ host, port });
    const end = (open: boolean) => {
      socket.destroy();
      done(open);
    };
    socket.setTimeout(900, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });

/** The Cast protocol is TLS. A Fire TV opens the same port but resets the handshake. */
const answersCast = (host: string) =>
  new Promise<boolean>((done) => {
    // Receivers present a self-signed certificate; nothing is sent over this connection.
    const socket = tlsConnect({ host, port: CAST_PORT, rejectUnauthorized: false });
    const end = (cast: boolean) => {
      socket.destroy();
      done(cast);
    };
    socket.setTimeout(1500, () => end(false));
    socket.once('secureConnect', () => end(true));
    socket.once('error', () => end(false));
  });

/** The name a Chromecast shows in Google Home, from its local setup service. */
const castName = (host: string) =>
  new Promise<string>((done) => {
    const url = `http://${host}:8008/setup/eureka_info?params=name`;
    const request = get(url, { timeout: 1500 }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
        if (body.length > 4096) request.destroy();
      });
      response.on('end', () => {
        try {
          done(String(JSON.parse(body).name ?? '').slice(0, 80));
        } catch {
          done('');
        }
      });
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => done(''));
    request.on('close', () => done(''));
  });

/**
 * Tries the Cast and ADB ports on every address of each interface's /24. This finds televisions
 * when the router does not forward multicast between cable and Wi-Fi. A Fire TV only appears
 * here once ADB debugging is switched on.
 */
export async function probeSubnet(
  interfaces: string[],
  { connectable = reachable, describe = castName, speaksCast = answersCast } = {},
): Promise<CastDevice[]> {
  const own = new Set(interfaces);
  const hosts = new Set<string>();
  for (const address of interfaces) {
    const prefix = address.slice(0, address.lastIndexOf('.'));
    for (let i = 1; i < 255; i++) if (!own.has(`${prefix}.${i}`)) hosts.add(`${prefix}.${i}`);
  }
  const found = await Promise.all(
    [...hosts].map(async (address): Promise<CastDevice | null> => {
      const [cast, adb] = await Promise.all([
        connectable(address, CAST_PORT),
        connectable(address, ADB_PORT),
      ]);
      // A Google TV may expose both ports; it is best handled as a Chromecast.
      if (cast && (await speaksCast(address)))
        return { name: (await describe(address)) || 'Chromecast', address, model: 'Chromecast' };
      if (adb) return { name: `Fire TV (${address})`, address, model: 'ADB', kind: 'firetv' };
      return null;
    }),
  );
  return found.filter((device): device is CastDevice => device !== null);
}

/** Both searches at once. A multicast reply carries the better name, so it wins. */
export async function findTelevisions(interfaces: string[]): Promise<CastDevice[]> {
  const [announced, probed] = await Promise.all([
    discoverCasts(interfaces),
    probeSubnet(interfaces),
  ]);
  const found = new Map([...probed, ...announced].map((device) => [device.address, device]));
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
