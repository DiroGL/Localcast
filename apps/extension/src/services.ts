import { setApiTransport } from '../../web/src/lib/api.js';
import { call } from './client.js';
import { CatchupService } from './catchup.js';
import type { Entry } from './types.js';
let service: Promise<CatchupService> | undefined;
export function resetCatchup() {
  service = undefined;
}
export async function catchup() {
  if (!service) {
    service = call<Entry[]>('sources').then((entries) => new CatchupService(() => entries));
    void service.catch(() => {
      service = undefined;
    });
  }
  return service;
}
export function installTransport() {
  setApiTransport(async (path, signal) => {
    if (path.startsWith('/api/catchup/')) {
      const url = new URL(path, 'https://localcast.invalid');
      if (url.searchParams.has('refresh')) resetCatchup();
      const s = await catchup();
      signal?.throwIfAborted();
      const result = url.pathname.endsWith('/channels')
        ? await s.channels(false)
        : await s.guide(url.searchParams.get('channel') ?? '', false);
      signal?.throwIfAborted();
      return result;
    }
    return call('route', path, signal);
  });
}
