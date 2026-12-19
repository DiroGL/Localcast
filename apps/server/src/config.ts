import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import type { NetworkOption, Settings } from '../../../packages/shared/src/index.js';

export function projectRoot(start = dirname(fileURLToPath(import.meta.url))): string {
  let cursor = resolve(start);
  for (let i = 0; i < 10; i++) {
    if (
      existsSync(resolve(cursor, 'localcast.package.json')) ||
      (existsSync(resolve(cursor, 'package.json')) &&
        existsSync(resolve(cursor, 'PLAN_IMPLEMENTACION.md')))
    )
      return cursor;
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  throw new Error('No se encuentra la carpeta de Localcast.');
}
export const ROOT = projectRoot();
export const ADMIN_PORT = Number(process.env.LOCALCAST_ADMIN_PORT || 3000);
export const VIEWER_PORT = Number(process.env.LOCALCAST_VIEWER_PORT || 3001);
export const TEST_MODE = process.env.LOCALCAST_TEST === '1';
if (
  ![ADMIN_PORT, VIEWER_PORT].every(
    (port) => Number.isInteger(port) && port >= 1024 && port <= 65535,
  ) ||
  ADMIN_PORT === VIEWER_PORT
)
  throw new Error('Puertos de aplicación no válidos.');
// The packaged launcher keeps user data outside its extracted application files.
// Existing development installations retain their current directories.
const storage = process.env.LOCALCAST_STORAGE_DIR
  ? resolve(process.env.LOCALCAST_STORAGE_DIR)
  : ROOT;
export const RUNTIME = TEST_MODE
  ? resolve(storage, `runtime/test-${ADMIN_PORT}`)
  : resolve(storage, 'runtime');
export const DATA = TEST_MODE ? resolve(RUNTIME, 'data') : resolve(storage, 'data');
export const HLS = resolve(RUNTIME, 'hls');
export const WEB = resolve(ROOT, 'dist/web');
export const DB = resolve(DATA, 'catalog.db');
export const AUTO_EXIT =
  process.env.LOCALCAST_AUTO_EXIT === '1' ||
  (!TEST_MODE && process.env.LOCALCAST_AUTO_EXIT !== '0');
export const PANEL_GRACE_MS = TEST_MODE
  ? Math.max(100, Math.min(60000, Number(process.env.LOCALCAST_PANEL_GRACE_MS) || 12000))
  : 12000;
for (const folder of [DATA, RUNTIME, HLS, resolve(RUNTIME, 'logs')])
  mkdirSync(folder, { recursive: true });

export function networks(): NetworkOption[] {
  return Object.entries(networkInterfaces())
    .flatMap(([name, addresses]) =>
      (addresses ?? [])
        .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
        .map((a) => ({
          name,
          address: a.address,
          netmask: a.netmask,
          cidr: a.cidr ?? `${a.address}/24`,
        })),
    )
    .sort((a, b) => {
      const rank = (name: string) =>
        /^(ethernet|wi-fi|wlan)$/i.test(name) ? 0 : /hamachi/i.test(name) ? 1 : 2;
      return rank(a.name) - rank(b.name) || a.name.localeCompare(b.name);
    });
}
export function loadSettings(): Settings {
  const defaults: Settings = {
    managementLan: true,
    hideAdult: false,
    networkAddress: 'all',
    encoder: 'auto',
    maxHeight: 720,
    sourceMode: 'auto',
    preset: 'balanced',
    bufferMode: 'auto',
  };
  try {
    return { ...defaults, ...JSON.parse(readFileSync(resolve(DATA, 'settings.json'), 'utf8')) };
  } catch {
    return defaults;
  }
}
