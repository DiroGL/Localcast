import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describeError } from '../../../packages/shared/src/errors.js';

export function json(res: ServerResponse, value: unknown, status = 200) {
  if (value && typeof value === 'object' && 'error' in value && typeof value.error === 'string')
    value = { ...value, error: describeError(value.error) };
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(value));
}
export async function body(
  req: IncomingMessage,
  maxBytes = 16384,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error('La petición es demasiado grande.');
    chunks.push(chunk);
  }
  try {
    const value = Buffer.concat(chunks).toString('utf8');
    const parsed = JSON.parse(value || '{}');
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error();
    return parsed;
  } catch {
    throw new Error('Petición JSON no válida.');
  }
}
export function security(res: ServerResponse) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
}
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.mp4': 'video/mp4',
  '.m4s': 'video/iso.segment',
  '.vtt': 'text/vtt; charset=utf-8',
};
export async function sendFile(
  res: ServerResponse,
  root: string,
  name: string,
  cache = false,
  temporary = false,
) {
  const path = resolve(root, temporary ? `${name}.tmp` : name);
  if (!path.startsWith(resolve(root) + sep)) {
    json(res, { error: 'Ruta no permitida.' }, 403);
    return;
  }
  try {
    const info = await stat(path);
    if (!info.isFile()) throw new Error();
    res.writeHead(200, {
      'Content-Type': types[extname(name)] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': cache ? 'public, max-age=31536000, immutable' : 'no-store',
    });
    const stream = createReadStream(path);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch {
    json(res, { error: 'Recurso no disponible.' }, 404);
  }
}
