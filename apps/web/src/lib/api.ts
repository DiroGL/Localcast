import type {
  AppStatus,
  Settings,
  NetworkOption,
  MediaInfo,
  CatalogStats,
} from '../../../../packages/shared/src/index.js';
import { describeError } from '../../../../packages/shared/src/errors.js';
export type Bootstrap = {
  token: string;
  version?: string;
  status: AppStatus;
  settings: Settings;
  networks: NetworkOption[];
  media: MediaInfo;
  stats: CatalogStats;
  playlists: string[];
};
export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(describeError(error));
  }
  const value = await res.json();
  if (!res.ok)
    throw new Error(describeError(value.error || 'No se pudo conectar con el servidor.'));
  return value;
}
