import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import http from 'node:http';
import https from 'node:https';

// Some networks answer 127.0.0.1 for a provider's domain at DNS level. Only in that case,
// ask a public DNS-over-HTTPS resolver (by IP, so it needs no DNS) for the real address.
const LOCAL_ADDRESS = /^(127\.|0\.0\.0\.0$)|^::1?$/;
const PRIVATE_ADDRESS =
  /^(127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

export function isPrivateAddress(address: string) {
  return (
    PRIVATE_ADDRESS.test(address) || /^(::1?$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i.test(address)
  );
}

export async function blockedLocally(host: string) {
  if (isIP(host)) return false;
  const addresses = await lookup(host, { all: true }).catch(() => []);
  return addresses.length > 0 && addresses.every((a) => LOCAL_ADDRESS.test(a.address));
}

export async function resolveOverHttps(host: string, signal?: AbortSignal) {
  for (const server of ['1.1.1.1', '8.8.8.8']) {
    try {
      const timeout = AbortSignal.timeout(8000);
      const reply = await fetch(
        `https://${server}/dns-query?name=${encodeURIComponent(host)}&type=A`,
        {
          headers: { accept: 'application/dns-json' },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        },
      );
      if (!reply.ok) continue;
      const body = (await reply.json()) as { Answer?: { type: number; data: string }[] };
      const address = body.Answer?.find(
        (a) => a.type === 1 && isIP(a.data) === 4 && !PRIVATE_ADDRESS.test(a.data),
      )?.data;
      if (address) return address;
    } catch {
      // try the next resolver
    }
  }
  return null;
}

export function requestAt(
  url: URL,
  address: string,
  signal: AbortSignal,
  headers: Record<string, string> = { 'user-agent': 'node', accept: '*/*' },
) {
  return new Promise<Response>((resolveResponse, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(
      url,
      {
        method: 'GET',
        signal,
        // Same client identity as the regular download: providers behind Cloudflare reject requests without it.
        headers,
        // Connect to the resolved address; TLS keeps validating the certificate for the real host name.
        lookup: (_host: string, options: { all?: boolean }, callback: Function) =>
          options.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4),
      },
      (incoming) => {
        const headers = new Headers();
        for (let i = 0; i < incoming.rawHeaders.length; i += 2)
          headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
        resolveResponse(
          new Response(Readable.toWeb(incoming) as ReadableStream, {
            status: incoming.statusCode ?? 502,
            headers,
          }),
        );
      },
    );
    request.once('error', reject);
    request.end();
  });
}

/** fetch(), except that a host the local DNS blocks is reached at its real address. */
export async function fetchBypassingDns(
  url: URL,
  init: { headers?: Record<string, string>; signal: AbortSignal; redirect?: 'follow' | 'error' | 'manual' },
) {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (init.signal.aborted || !(await blockedLocally(url.hostname))) throw error;
    const address = await resolveOverHttps(url.hostname, init.signal);
    if (!address) throw error;
    // Redirects are never followed here: the caller sees the 3xx status, as with redirect: 'manual'.
    return requestAt(url, address, init.signal, init.headers);
  }
}
