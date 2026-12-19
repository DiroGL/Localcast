import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { blockedLocally, isPrivateAddress, resolveOverHttps } from '../../shared/src/dns-bypass.js';

// FFmpeg resolves names with the system DNS. When that DNS blocks a provider's domain, FFmpeg is
// pointed at this loopback proxy (http_proxy). It tunnels HTTPS with CONNECT to the address a
// public DNS-over-HTTPS resolver gives, so TLS is still validated against the real host name.
let started: Promise<{ port: number }> | undefined;
let server: Server | undefined;

function start() {
  started ??= new Promise((resolveStart, reject) => {
    server = createServer((_request, response) => {
      response.writeHead(405).end();
    });
    server.on('connect', async (request, socket, head) => {
      socket.on('error', () => socket.destroy());
      const fail = (status: string) =>
        socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      const match = /^([^:\s]+|\[[0-9a-f:]+\]):(\d{1,5})$/i.exec(request.url ?? '');
      if (!match) return fail('400 Bad Request');
      const host = match[1];
      const port = Number(match[2]);
      const name = host.replace(/^\[|\]$/g, '');
      let address: string | null | undefined = isIP(name) ? name : undefined;
      if (!address) {
        if (await blockedLocally(name)) address = await resolveOverHttps(name);
        else address = (await lookup(name).catch(() => undefined))?.address;
      }
      // Only the public internet: the proxy is reachable by any local program, so it must
      // not open the way to this machine or to the local network.
      if (!address || isPrivateAddress(address)) return fail('403 Forbidden');
      const upstream = connect({ host: address, port });
      upstream.setTimeout(30000, () => upstream.destroy());
      let opened = false;
      upstream.once('connect', () => {
        opened = true;
        upstream.setTimeout(0);
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        upstream.pipe(socket);
        socket.pipe(upstream);
      });
      upstream.on('error', () => {
        if (opened) socket.destroy();
        else fail('502 Bad Gateway');
      });
      socket.on('close', () => upstream.destroy());
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server!.unref();
      resolveStart({ port: (server!.address() as AddressInfo).port });
    });
  });
  return started;
}

const checked = new Map<string, { blocked: boolean; until: number }>();

/** Environment for FFmpeg/ffprobe: unchanged, unless the system DNS blocks the source's host. */
export async function mediaEnv(url: string): Promise<NodeJS.ProcessEnv | undefined> {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return undefined;
    host = parsed.hostname;
  } catch {
    return undefined;
  }
  let entry = checked.get(host);
  if (!entry || entry.until <= Date.now()) {
    entry = { blocked: await blockedLocally(host), until: Date.now() + 60_000 };
    checked.set(host, entry);
  }
  if (!entry.blocked) return undefined;
  const { port } = await start();
  return { ...process.env, http_proxy: `http://127.0.0.1:${port}` };
}
