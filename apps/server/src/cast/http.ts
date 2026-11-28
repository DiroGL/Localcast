import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * The Default Media Receiver loads HLS with cross-origin requests. Relax the viewer policy only
 * for live video requested by the receiver being cast to; everything else stays same-origin.
 * Call after `security()`. `handled` means the preflight has already been answered.
 */
export function castAccess(
  allows: (peer: string | undefined) => boolean,
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
): 'viewer' | 'cast' | 'handled' {
  if (
    !path.startsWith('/live/') ||
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method ?? '') ||
    !allows(req.socket.remoteAddress)
  )
    return 'viewer';
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, Accept-Encoding');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (req.method !== 'OPTIONS') return 'cast';
  res.writeHead(204);
  res.end();
  return 'handled';
}
