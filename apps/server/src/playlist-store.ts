import { portalConfig, resolvePortals, type PortalConfig, type PortalCache } from './portal-api.js';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, rename, open, readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { pipeline } from 'node:stream/promises';
import { parsePlaylist } from '../../../packages/catalog/src/m3u.js';

type Source = { url: string; api?: PortalConfig; cache?: PortalCache };

export const MAX_PLAYLIST_BYTES = 512 * 1024 * 1024;
export const MAX_PLAYLIST_URL_LENGTH = 65536;

function downloadUrl(value: string) {
  if (!value || value.length > MAX_PLAYLIST_URL_LENGTH)
    throw new Error('Pega un enlace HTTP/HTTPS de hasta 65.536 caracteres.');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('El enlace no es válido. Pega la dirección completa HTTP/HTTPS.');
  }
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error('El enlace debe empezar por http:// o https://.');
  if (url.username || url.password)
    throw new Error('Utiliza un enlace sin usuario ni contraseña delante del servidor.');
  return url;
}

class TemporaryDownloadError extends Error {}

export class PlaylistStore {
  constructor(
    readonly originalRoot: string,
    readonly uploadedRoot: string,
  ) {}

  async list() {
    const names = new Set<string>();
    for (const folder of [this.originalRoot, this.uploadedRoot]) {
      const entries = await readdir(folder, { withFileTypes: true }).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      for (const entry of entries)
        if (entry.isFile() && /\.m3u$/i.test(entry.name)) names.add(entry.name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }

  path(name: string) {
    const uploaded = this.uploadedPath(name);
    return existsSync(uploaded) ? uploaded : resolve(this.originalRoot, name);
  }

  private uploadedPath(name: string) {
    if (name !== basename(name) || /[\\/:\x00-\x1f]/.test(name) || !/\.m3u$/i.test(name))
      throw new Error('Selecciona un archivo M3U de tus listas guardadas.');
    return resolve(this.uploadedRoot, name);
  }

  async download(link: string, cancellation?: AbortSignal, api?: unknown) {
    const source: Source = { url: link.trim(), api: portalConfig(api) };
    const filename = await this.retrieve(source, cancellation);
    try {
      await this.saveSource(filename, source);
      return filename;
    } catch (error) {
      await rm(this.uploadedPath(filename), { force: true });
      throw error;
    }
  }

  private async saveSource(filename: string, source: Source) {
    const metadata = this.uploadedPath(filename) + '.source.json';
    const temporary = metadata + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporary, JSON.stringify(source), { mode: 0o600, flag: 'wx' });
      await rename(temporary, metadata);
    } catch {
      throw new Error('No se pudo guardar el enlace de la lista. Vuelve a intentarlo.');
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async source(filename: string) {
    return (await this.details(filename))?.url ?? null;
  }

  async details(filename: string): Promise<Source | null> {
    const destination = this.uploadedPath(filename);
    // Original files and local uploads have no remote source and are only reimported.
    if (!existsSync(destination)) return null;
    let source: Source;
    try {
      source = JSON.parse(await readFile(destination + '.source.json', 'utf8'));
      if (!source || typeof source.url !== 'string') throw new Error();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new Error('No se pudo leer el enlace guardado de esta lista.');
    }
    return { ...source, api: portalConfig(source.api) };
  }

  async refresh(filename: string, cancellation?: AbortSignal, api?: unknown) {
    const source = await this.details(filename);
    if (!source) return filename;
    if (api !== undefined) {
      const updated = portalConfig(api);
      if (updated?.endpoint !== source.api?.endpoint) delete source.cache;
      source.api = updated;
    }
    const result = await this.retrieve(source, cancellation, filename);
    if (source.api || api !== undefined) await this.saveSource(filename, source);
    return result;
  }

  private async retrieve(source: Source, cancellation?: AbortSignal, filename?: string) {
    const link = source.url;
    if (source.api) {
      const original = downloadUrl(link);
      if (original.protocol !== 'https:')
        throw new Error('Usa un enlace M3U HTTPS con API-servidor.');
      const { cache, origins } = await resolvePortals(source.api, source.cache, cancellation);
      source.cache = cache;
      const candidates = [...new Set([...origins, original.origin])];
      for (const origin of candidates) {
        cancellation?.throwIfAborted();
        const target = origin + original.pathname + original.search;
        try {
          return await this.fetchPlaylist(target, cancellation, filename, true);
        } catch (error) {
          if (!(error instanceof TemporaryDownloadError) || origin === candidates.at(-1))
            throw error;
        }
      }
    }
    if (!filename) return this.fetchPlaylist(link, cancellation);
    try {
      return await this.fetchPlaylist(link, cancellation, filename);
    } catch (error) {
      if (!(error instanceof TemporaryDownloadError) || cancellation?.aborted) throw error;
      await delay(1200, undefined, { signal: cancellation });
      return this.fetchPlaylist(link, cancellation, filename);
    }
  }

  private async fetchPlaylist(
    link: string,
    cancellation?: AbortSignal,
    filename?: string,
    portable = false,
  ) {
    let url = downloadUrl(link.trim());
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(5 * 60 * 1000);
    const signal = AbortSignal.any([
      controller.signal,
      timeout,
      ...(cancellation ? [cancellation] : []),
    ]);
    const connectionError = () =>
      new (timeout.aborted || cancellation?.aborted ? Error : TemporaryDownloadError)(
        timeout.aborted
          ? 'La descarga ha superado los 5 minutos. Vuelve a intentarlo.'
          : cancellation?.aborted
            ? 'Se ha cancelado la descarga de la lista.'
            : 'No se pudo descargar la lista. Comprueba el enlace y la conexión.',
      );
    try {
      for (let redirects = 0; ; redirects++) {
        // Limit the wait for headers without cutting short a large playlist transfer.
        const deadline = portable ? setTimeout(() => controller.abort(), 15000) : undefined;
        const response = await fetch(url, { redirect: 'manual', signal })
          .catch(() => {
            // Provider URLs may contain credentials: never return fetch errors or the URL.
            throw connectionError();
          })
          .finally(() => clearTimeout(deadline));
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel();
          if (redirects >= 5) throw new Error('El enlace tiene demasiadas redirecciones.');
          const location = response.headers.get('location');
          if (!location) throw new Error('El servidor no ha indicado el destino de la descarga.');
          let next: string;
          try {
            next = new URL(location, url).href;
          } catch {
            throw new Error('El servidor ha devuelto una redirección no válida.');
          }
          if (portable && new URL(next).origin !== url.origin)
            throw new TemporaryDownloadError(
              'El portal intentó redirigir la lista a otro servidor.',
            );
          url = downloadUrl(next);
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          const Failure = [408, 500, 502, 503, 504].includes(response.status)
            ? TemporaryDownloadError
            : Error;
          throw new Failure(`No se pudo descargar la lista (HTTP ${response.status}).`);
        }
        if (Number(response.headers.get('content-length') ?? 0) > MAX_PLAYLIST_BYTES)
          throw new Error('La lista supera el máximo de 512 MB.');
        if (!response.body) throw new Error('El servidor ha devuelto una lista vacía.');
        const stream = response.body;
        async function* chunks() {
          try {
            for await (const chunk of stream) yield chunk;
          } catch {
            throw connectionError();
          }
        }
        // The endpoint need not end in .m3u. Reuse streaming limits, validation and cleanup;
        // keep provider names, query parameters and credentials out of saved filenames.
        return filename
          ? await this.receive(chunks(), filename)
          : await this.upload(chunks(), 'enlace.m3u');
      }
    } finally {
      controller.abort();
    }
  }

  async upload(source: AsyncIterable<Uint8Array>, originalName: string) {
    if (!/\.m3u$/i.test(originalName) || /[\\/\x00-\x1f]/.test(originalName))
      throw new Error('Selecciona un archivo con extensión .m3u.');
    const stem = originalName
      .slice(0, -4)
      .replace(/[^\p{L}\p{N} ._-]/gu, '_')
      .slice(0, 80);
    const filename = `Lista-${stem || 'importada'}-${randomUUID().slice(0, 8)}.m3u`;
    return this.receive(source, filename);
  }

  private async receive(source: AsyncIterable<Uint8Array>, filename: string) {
    await mkdir(this.uploadedRoot, { recursive: true });
    const destination = this.uploadedPath(filename);
    const temporary = destination + '.' + randomUUID() + '.tmp';
    try {
      async function* bounded() {
        let bytes = 0;
        for await (const chunk of source) {
          bytes += chunk.byteLength;
          if (bytes > MAX_PLAYLIST_BYTES) throw new Error('La lista supera el máximo de 512 MB.');
          yield chunk;
        }
      }
      // Finish opening the file before consuming input, so an immediately rejected
      // upload cannot recreate it after the cleanup has already run.
      const target = await open(temporary, 'wx', 0o600);
      try {
        await pipeline(bounded(), target.createWriteStream());
      } finally {
        await target.close();
      }
      let valid = false;
      for await (const entry of parsePlaylist(temporary)) {
        if (entry) {
          valid = true;
          break;
        }
      }
      if (!valid)
        throw new Error(
          'La lista no contiene entradas HTTP/HTTPS válidas. Se conserva el catálogo anterior.',
        );
      // Publish only after a complete upload and validation; partial files never appear in the UI.
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(temporary, destination);
          break;
        } catch (error) {
          if (
            attempt >= 4 ||
            !['EPERM', 'EBUSY'].includes((error as NodeJS.ErrnoException).code || '')
          )
            throw error;
          await delay(100 * (attempt + 1));
        }
      }
      return filename;
    } finally {
      await rm(temporary, { force: true });
    }
  }
}
