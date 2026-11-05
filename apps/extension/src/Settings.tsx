import { useRef, useState } from 'react';
import { Import, RefreshCw, Download, Trash2, X } from 'lucide-react';
import { call } from './client.js';
import { allowNetwork } from './network.js';
import { parseXmltv } from './guide.js';
import { defaultPreferences, type Playlist, type Preferences } from './types.js';
import { PROGRESS_PREFIX, parseProgress } from '../../web/src/lib/playback-progress.js';
type Props = {
  lists: Playlist[];
  preferences: Preferences;
  onRefresh: () => Promise<void>;
  onPreferences: (preferences: Preferences) => Promise<void>;
  notify: (text: string, error?: boolean) => void;
};
export function Settings({ lists, preferences, onRefresh, onPreferences, notify }: Props) {
  const [url, setUrl] = useState(''),
    [guideUrl, setGuideUrl] = useState(preferences.guideUrl),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState(''),
    [deleting, setDeleting] = useState<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setStatus('Preparando…');
    try {
      await work(controller.signal);
      await onRefresh();
      notify('Datos guardados.');
    } catch (e) {
      notify(
        controller.signal.aborted
          ? 'Operación cancelada. El catálogo anterior se conserva.'
          : e instanceof Error
            ? e.message
            : 'No se pudo completar la operación.',
        !controller.signal.aborted,
      );
    } finally {
      setBusy(false);
      setStatus('');
      operation.current = null;
    }
  }
  async function importFile(file: File) {
    await run(async (signal) => {
      await call('import', { file }, signal, (p) => setStatus(p.message));
    });
  }
  async function importUrl(value: string, replace?: string) {
    try {
      await allowNetwork(value, true);
    } catch (e) {
      notify((e as Error).message, true);
      return;
    }
    await run(async (signal) => {
      await call('import', { url: value, replace }, signal, (p) => setStatus(p.message));
    });
  }
  async function guide(file?: File) {
    if (!file) {
      try {
        await allowNetwork(guideUrl);
      } catch (e) {
        notify((e as Error).message, true);
        return;
      }
    }
    await run(async (signal) => {
      const blob =
        file ??
        (await (async () => {
          const response = await fetch(guideUrl, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
          });
          if (!response.ok || !response.body)
            throw new Error(`No se pudo descargar la guía (HTTP ${response.status}).`);
          const reader = response.body.getReader(),
            chunks: Uint8Array[] = [];
          let bytes = 0;
          try {
            while (true) {
              const next = await reader.read();
              if (next.done) break;
              bytes += next.value.length;
              if (bytes > 32 * 1024 * 1024) throw new Error('La guía supera 32 MB.');
              chunks.push(next.value);
            }
          } finally {
            await reader.cancel().catch(() => {});
          }
          return new Blob(chunks as BlobPart[]);
        })());
      if (blob.size > 32 * 1024 * 1024) throw new Error('La guía supera 32 MB.');
      const parsed = parseXmltv(await blob.text());
      signal.throwIfAborted();
      await call('write', { key: 'guide', value: parsed }, signal);
      if (!file) await onPreferences({ ...preferences, guideUrl });
    });
  }
  async function exportData() {
    await run(async (signal) => {
      const backup = await call<Record<string, unknown>>('export', undefined, signal);
      const progress: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)!;
        if (key.startsWith(PROGRESS_PREFIX))
          progress[key.slice(PROGRESS_PREFIX.length)] = localStorage.getItem(key)!;
      }
      const objectUrl = URL.createObjectURL(
        new Blob([JSON.stringify({ ...backup, progress })], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = 'Localcast-copia.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    });
  }
  async function restore(file: File) {
    await run(async (signal) => {
      if (file.size > 128 * 1024 * 1024) throw new Error('La copia supera 128 MB.');
      const data = JSON.parse(await file.text());
      if (
        data.format !== 'localcast-extension' ||
        data.version !== 1 ||
        !Array.isArray(data.entries) ||
        !data.entries.length
      )
        throw new Error('La copia de Localcast no es válida.');
      const safe = (value: unknown) => String(value ?? '').replace(/[\r\n"]/g, ' ');
      const line = (value: unknown) => String(value ?? '').replace(/[\r\n]/g, ' ');
      const parts: string[] = ['#EXTM3U\n'];
      for (const entry of data.entries) {
        const url = new URL(entry.url);
        if (!['http:', 'https:'].includes(url.protocol) || /[\r\n]/.test(entry.url))
          throw new Error('La copia contiene una dirección no válida.');
        parts.push(
          `#EXTINF:-1 tvg-logo="${safe(entry.logo)}" tvg-id="${safe(entry.tvgId)}",${line(entry.name)}\n#EXTGRP:${line(entry.group)}\n${entry.userAgent ? '#EXTVLCOPT:http-user-agent=' + line(entry.userAgent) + '\n' : ''}${entry.referer ? '#EXTVLCOPT:http-referrer=' + line(entry.referer) + '\n' : ''}${entry.url}\n`,
        );
      }
      const restored = new File(parts, safe(data.list?.name || 'Lista recuperada'));
      await call('import', { file: restored }, signal, (p) => setStatus(p.message));
      const favorites = Array.isArray(data.favorites)
        ? data.favorites.filter((v: unknown) => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v))
        : [];
      await call('write', { key: 'favorites', value: favorites });
      for (const [id, value] of Object.entries(data.progress ?? {})) {
        if (
          !/^(?:[a-f0-9]{24}|catchup:[a-f0-9]{24}:\d+:\d+)$/.test(id) ||
          typeof value !== 'string'
        )
          continue;
        const parsed = parseProgress(value);
        if (
          parsed.local.seconds ||
          parsed.local.watched ||
          parsed.stream.seconds ||
          parsed.stream.watched
        )
          localStorage.setItem(PROGRESS_PREFIX + id, value);
      }
      const current = await call<Preferences>('read', 'preferences');
      await onPreferences({
        ...defaultPreferences,
        ...current,
        hideAdult: data.preferences?.hideAdult === true,
      });
    });
  }
  return (
    <div className="settings-page extension-settings">
      <div className="page-heading library-hero">
        <div>
          <h1>Ajustes</h1>
          <p>Tu biblioteca, guardada en este navegador.</p>
        </div>
      </div>
      <section className="settings-section">
        <h2>
          <Import size={19} /> Listas M3U
        </h2>
        <p>
          Importa un archivo o su enlace. Las listas y vídeos pueden usar distintos dominios; Chrome
          pedirá acceso a HTTP/HTTPS para descargarlos.
        </p>
        <label className="secondary upload-label">
          Seleccionar archivo M3U
          <input
            type="file"
            accept=".m3u,.m3u8,text/plain"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importFile(file);
              e.target.value = '';
            }}
          />
        </label>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void importUrl(url);
          }}
        >
          <label>
            Enlace de la lista M3U
            <input
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
              disabled={busy}
            />
          </label>
          <button className="primary" disabled={busy || !url}>
            Descargar e importar
          </button>
        </form>
        {busy && (
          <div className="notice" role="status">
            {status}
            <button className="text-button" onClick={() => operation.current?.abort()}>
              <X size={15} />
              Cancelar
            </button>
          </div>
        )}
        <div className="extension-lists">
          {lists.map((list) => (
            <div key={list.id} className="extension-list">
              <div>
                <strong>{list.name}</strong>
                <small>
                  {list.total.toLocaleString('es')} entradas ·{' '}
                  {new Date(list.updated).toLocaleString('es')} · {list.invalid} omitidas
                </small>
              </div>
              <button
                className="secondary compact"
                disabled={busy || list.id === preferences.active}
                onClick={() => void onPreferences({ ...preferences, active: list.id })}
              >
                {list.id === preferences.active ? 'Activa' : 'Usar lista'}
              </button>
              {list.url && (
                <button
                  className="icon-button"
                  disabled={busy}
                  onClick={() => void importUrl(list.url!, list.id)}
                  aria-label={`Actualizar ${list.name}`}
                >
                  <RefreshCw size={17} />
                </button>
              )}
              <button
                className="icon-button"
                disabled={busy}
                onClick={() => setDeleting(list.id)}
                aria-label={`Eliminar ${list.name}`}
              >
                <Trash2 size={17} />
              </button>
            </div>
          ))}
        </div>
        {deleting && (
          <div className="notice">
            ¿Eliminar esta lista de este navegador? Los favoritos y el progreso se conservan.
            <button className="secondary compact" onClick={() => setDeleting(null)}>
              Cancelar
            </button>
            <button
              className="secondary compact"
              onClick={() => {
                const id = deleting;
                setDeleting(null);
                void run(async () => {
                  await call('delete', id);
                });
              }}
            >
              Eliminar lista
            </button>
          </div>
        )}
      </section>
      <section className="settings-section">
        <h2>Biblioteca</h2>
        <label className="extension-check">
          <input
            type="checkbox"
            checked={preferences.hideAdult}
            onChange={(e) => void onPreferences({ ...preferences, hideAdult: e.target.checked })}
          />
          Ocultar contenido +18
        </label>
        <p>
          El buscador consulta únicamente tu catálogo local. Esta extensión no carga chat ni
          servicios de IA.
        </p>
      </section>
      <section className="settings-section">
        <h2>Guía de televisión</h2>
        <p>
          Importa XMLTV sin comprimir (hasta 32 MB). Los identificadores deben coincidir con tvg-id
          en la lista.
        </p>
        <label className="secondary upload-label">
          Importar archivo XMLTV
          <input
            type="file"
            accept=".xml,.xmltv"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void guide(file);
              e.target.value = '';
            }}
          />
        </label>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void guide();
          }}
        >
          <label>
            Enlace XMLTV
            <input
              type="url"
              required
              value={guideUrl}
              onChange={(e) => setGuideUrl(e.target.value)}
              disabled={busy}
            />
          </label>
          <button className="secondary" disabled={busy || !guideUrl}>
            Descargar guía
          </button>
        </form>
        {lists.find((l) => l.id === preferences.active)?.epg && (
          <button
            className="text-button"
            onClick={() => setGuideUrl(lists.find((l) => l.id === preferences.active)!.epg!)}
          >
            Usar enlace de guía de la lista
          </button>
        )}
      </section>
      <section className="settings-section">
        <h2>Trasladar a otro equipo</h2>
        <p>
          La copia incluye la lista activa, sus direcciones, favoritos y progreso. Puede contener
          contraseñas dentro de los enlaces: guárdala en un lugar privado. Las otras listas se
          exportan seleccionándolas antes.
        </p>
        <div className="extension-player-options">
          <button
            className="secondary"
            disabled={busy || !lists.length}
            onClick={() => void exportData()}
          >
            <Download size={17} />
            Exportar copia
          </button>
          <label className="secondary upload-label">
            Recuperar copia
            <input
              type="file"
              accept=".json"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void restore(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </section>
      <section className="settings-section">
        <h2>Compatibilidad</h2>
        <p>
          HLS, MPEG-TS/FLV y vídeo nativo. Adaptación de MKV y audio AC3/EAC3 por fragmentos,
          también en directos y Catch up, conservando el vídeo compatible. El modo automático
          intenta recuperar los fallos de formato. La conversión completa de vídeo está limitada a
          archivos de 128 MB. La compatibilidad depende de la fuente y del equipo. No se instalan
          programas ni se abren puertos. La reproducción termina al cerrar su pestaña.
        </p>
      </section>
    </div>
  );
}
