import type {
  AppStatus,
  Settings,
  NetworkOption,
  MediaInfo,
  CatalogStats,
} from '../../../../packages/shared/src/index.js';
export type Bootstrap = {
  token: string;
  status: AppStatus;
  settings: Settings;
  networks: NetworkOption[];
  media: MediaInfo;
  stats: CatalogStats;
  playlists: string[];
};
type Transport = (path: string, signal?: AbortSignal) => Promise<unknown>;
let transport: Transport | undefined;
export function setApiTransport(value: Transport) {
  transport = value;
}
export function hasApiTransport() {
  return !!transport;
}
export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (transport) return transport(path, signal) as Promise<T>;
  const res = await fetch(path, { signal });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error || 'No se pudo conectar con el servidor.');
  return value;
}
