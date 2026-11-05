import { useEffect, useRef, useState } from 'react';
import type Hls from 'hls.js';
import type mpegts from 'mpegts.js';
import { X, MonitorPlay, LoaderCircle } from 'lucide-react';
import type { Entry } from './types.js';
import { saveProgress } from '../../web/src/lib/playback-progress.js';
import { mediaAsset } from './network.js';
import { requestPlayback } from './playback-start.js';
import {
  hlsAlternative,
  recoveryRoute,
  archivePlaybackSource,
  type PlaybackRoute,
} from './playback-routes.js';
type Mode = 'auto' | 'native' | 'hls' | 'mpegts' | 'adaptive' | 'remux' | 'audio' | 'video';
export function Player({
  entry,
  position,
  onClose,
}: {
  entry: Entry;
  position: number;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    video = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<Mode>('auto'),
    [message, setMessage] = useState('Preparando reproducción…'),
    [error, setError] = useState('');
  const [fallback, setFallback] = useState<PlaybackRoute | null>(null);
  const [activeEngine, setActiveEngine] = useState<Mode | null>(null);
  const attempts = useRef(new Set<string>());
  const [audio, setAudio] = useState<{ id: number; name: string }[]>([]),
    [subtitles, setSubtitles] = useState<{ id: number; name: string }[]>([]),
    [levels, setLevels] = useState<{ id: number; name: string }[]>([]);
  const hlsRef = useRef<Hls | null>(null),
    saved = useRef(position),
    lastSave = useRef(0);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    const element = video.current!;
    const controller = new AbortController();
    let hls: Hls | undefined,
      ts: ReturnType<typeof mpegts.createPlayer> | undefined,
      objectUrl: string | undefined;
    let alive = true,
      recovered = false;
    let adaptive = false,
      stopAdaptive: (() => void) | undefined;
    let adaptiveMessage = '';
    let route: PlaybackRoute | undefined;
    let switching = false;

    setError('');
    setMessage('Preparando reproducción…');
    setAudio([]);
    setSubtitles([]);
    setLevels([]);
    const fail = (text: string) => {
      if (alive) {
        setError(text);
        setMessage('No se pudo reproducir la fuente.');
      }
    };
    const recover = (reason: 'media' | 'network', status?: number) => {
      if (switching) return true;
      if (
        !alive ||
        mode !== 'auto' ||
        !route ||
        !['mpegts', 'hls', 'adaptive'].includes(route.engine)
      )
        return false;
      const next = recoveryRoute(entry, route, attempts.current, reason, status);
      if (!next) return false;

      switching = true;
      setMessage(
        next.engine === 'hls'
          ? 'Probando la alternativa HLS del canal…'
          : 'Adaptando las pistas dentro del navegador…',
      );
      setFallback(next);
      return true;
    };
    const play = () => {
      if (alive)
        void requestPlayback(element, controller.signal, () => {
          if (alive && !switching) setMessage('Pulsa reproducir para empezar.');
        });
    };
    const metadata = () => {
      if (adaptive) return;
      if (entry.kind !== 'live' && saved.current > 0 && Number.isFinite(element.duration))
        element.currentTime = Math.min(saved.current, Math.max(0, element.duration - 1));
      play();
    };
    const update = () => {
      if (Date.now() - lastSave.current < 2000) return;
      lastSave.current = Date.now();
      saved.current = element.currentTime;
      saveProgress(
        entry,
        'local',
        element.currentTime,
        Number.isFinite(element.duration) ? element.duration : null,
      );
    };
    const playing = () => {
      if (alive && adaptive) setMessage(adaptiveMessage);
      else if (alive)
        setMessage(
          mode === 'video'
            ? 'Vídeo y audio convertidos localmente · H.264/AAC'
            : mode === 'audio'
              ? 'Vídeo original · audio convertido a AAC'
              : mode === 'remux'
                ? 'Contenedor adaptado · calidad original'
                : 'Reproducción en el navegador · calidad fuente',
        );
    };
    const nativeError = () => {
      if (!element.error || element.error.code === MediaError.MEDIA_ERR_ABORTED) return;
      if (recover(element.error?.code === 2 ? 'network' : 'media')) return;
      fail(
        element.error?.code === 2
          ? 'Error de red. Comprueba permisos, conexión y acceso a la fuente.'
          : 'Formato o códec no admitido. Prueba otro motor o la adaptación local si es un archivo pequeño.',
      );
    };
    const pause = () => hls?.stopLoad();
    const resume = () => hls?.startLoad(-1);
    element.addEventListener('loadedmetadata', metadata);
    element.addEventListener('timeupdate', update);
    element.addEventListener('ended', update);
    element.addEventListener('playing', playing);
    element.addEventListener('error', nativeError);
    element.addEventListener('pause', pause);
    element.addEventListener('play', resume);
    async function start() {
      let selected = fallback?.engine ?? mode;
      let sourceUrl = fallback?.url ?? entry.url;
      if (selected === 'auto') {
        const path = new URL(entry.url).pathname.toLowerCase();
        selected = path.endsWith('.m3u8')
          ? 'hls'
          : /\.(ts|flv)$/.test(path)
            ? 'mpegts'
            : path.endsWith('.mkv')
              ? 'adaptive'
              : 'native';
        if (!/\.(mp4|webm|m4v|mov|mkv|avi|m3u8|ts|flv)$/.test(path)) {
          try {
            const response = await fetch(entry.url, {
              headers: { Range: 'bytes=0-4095' },
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
            });
            if (!response.ok) {
              await response.body?.cancel();
              throw new Error(`La fuente respondió HTTP ${response.status}.`);
            }
            const reader = response.body?.getReader(),
              chunk = await reader?.read();
            await reader?.cancel();
            const bytes = chunk?.value;
            const mime = response.headers.get('content-type') ?? '';
            if (
              /mpegurl/i.test(mime) ||
              (bytes &&
                new TextDecoder().decode(bytes.slice(0, 128)).trimStart().startsWith('#EXTM3U'))
            )
              selected = 'hls';
            else if (
              /mp2t|video\/x-flv/i.test(mime) ||
              (bytes && bytes[0] === 0x47 && bytes[188] === 0x47)
            )
              selected = 'mpegts';
          } catch (e) {
            if (controller.signal.aborted) return;
            throw e;
          }
        }
      }
      if (selected === 'hls' && mode === 'hls') sourceUrl = hlsAlternative(entry.url) ?? entry.url;
      route = {
        engine: selected,
        url: sourceUrl,
        live: fallback?.live ?? entry.kind === 'live',
        normalize: fallback?.normalize ?? false,
      };
      attempts.current.add(selected + '\0' + sourceUrl);
      if (!alive) return;
      setActiveEngine(selected);
      element.dataset.playbackEngine = selected;
      delete element.dataset.adaptationPhase;
      if (selected === 'hls') {
        const { default: Hls } = await import('hls.js');
        if (!alive) return;
        if (!Hls.isSupported()) {
          element.src = sourceUrl;
          return;
        }
        hls = new Hls({
          enableWorker: true,
          workerPath: mediaAsset('media/hls.worker.js'),
          maxBufferLength: 12,
          maxMaxBufferLength: 24,
          backBufferLength: 8,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: Infinity,
          maxLiveSyncPlaybackRate: 1,
        });
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          setLevels(hls!.levels.map((l, id) => ({ id, name: `${l.height || '?'}p` })));
          play();
        });
        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_, data) =>
          setAudio(
            data.audioTracks.map((t) => ({
              id: t.id,
              name: t.name || t.lang || `Audio ${t.id + 1}`,
            })),
          ),
        );
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_, data) =>
          setSubtitles(
            data.subtitleTracks.map((t) => ({
              id: t.id,
              name: t.name || t.lang || `Subtítulo ${t.id + 1}`,
            })),
          ),
        );
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && recover('media')) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && recover('network', data.response?.code))
            return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
            recovered = true;
            hls!.recoverMediaError();
            return;
          }
          fail(
            data.type === Hls.ErrorTypes.NETWORK_ERROR
              ? 'No se pudo cargar el HLS. Comprueba permisos para el servidor, sus redirecciones y segmentos.'
              : 'No se pudo decodificar el HLS. Puede contener un códec no admitido por este equipo.',
          );
          hls?.stopLoad();
        });
        hls.loadSource(sourceUrl);
        hls.attachMedia(element);
      } else if (selected === 'mpegts') {
        const { default: mpegts } = await import('mpegts.js');
        if (!alive) return;
        if (!mpegts.isSupported()) throw new Error('Este navegador no admite el motor MPEG-TS.');
        mpegts.LoggingControl.enableAll = false;
        ts = mpegts.createPlayer(
          {
            type: new URL(entry.url).pathname.endsWith('.flv') ? 'flv' : 'mpegts',
            url: sourceUrl,
            isLive: entry.kind === 'live',
          },
          {
            enableWorker: false,
            enableStashBuffer: false,
            lazyLoad: true,
            lazyLoadMaxDuration: 20,
            lazyLoadRecoverDuration: 5,
            autoCleanupSourceBuffer: true,
            autoCleanupMaxBackwardDuration: 15,
            autoCleanupMinBackwardDuration: 8,
            liveBufferLatencyChasing: false,
          },
        );
        ts.on(mpegts.Events.ERROR, (type, detail, info) => {
          const code = Number(info?.code);
          if (recover(type === mpegts.ErrorTypes.NETWORK_ERROR ? 'network' : 'media', code)) return;
          fail(
            code >= 400
              ? `El proveedor rechazó el vídeo (HTTP ${code}). Comprueba que la extensión está actualizada y tiene acceso a las fuentes.`
              : type === mpegts.ErrorTypes.NETWORK_ERROR
                ? 'Se interrumpió la descarga del vídeo. Comprueba conexión, permisos y acceso del proveedor.'
                : `No se pudo decodificar MPEG-TS/FLV (${String(detail)
                    .replace(/[^a-zA-Z0-9_ -]/g, '')
                    .slice(0, 80)}). No se encontró otra ruta compatible.`,
          );
        });
        ts.attachMediaElement(element);
        ts.load();
        play();
      } else if (selected === 'adaptive') {
        adaptive = true;
        const { adaptInBrowser } = await import('./adaptive.js');
        if (!alive) return;
        const archive = archivePlaybackSource({ ...entry, url: sourceUrl }, saved.current);
        stopAdaptive = adaptInBrowser(
          element,
          archive?.url ?? sourceUrl,
          entry.kind === 'live' ? 0 : saved.current,
          controller.signal,
          (value) => {
            adaptiveMessage = value;
            if (alive) setMessage(value);
          },
          (error) => {
            if (!recover('media')) fail(error.message);
          },
          {
            live: route?.live,
            play,
            normalizeTimestamps:
              route?.normalize ||
              /\.ts(?:\?|$)/i.test(sourceUrl) ||
              /\.m3u8(?:\?|$)/i.test(sourceUrl),
            duration: entry.catchup ? entry.catchup.end - entry.catchup.start : undefined,
            sequential: !!archive,
            sourceOffset: archive?.offset,
            sourceForPosition: entry.catchup
              ? (position) => archivePlaybackSource({ ...entry, url: sourceUrl }, position)
              : undefined,
          },
        );
      } else if (selected === 'remux' || selected === 'audio' || selected === 'video') {
        if (entry.kind === 'live')
          throw new Error('La conversión de archivos no admite directos. Usa Auto, HLS o MPEG-TS.');
        const { convert } = await import('./conversion.js');
        objectUrl = await convert(entry.url, selected, controller.signal, (value) => {
          if (alive) setMessage(value);
        });
        if (!alive) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        element.src = objectUrl;
      } else element.src = entry.url;
    }
    void start().catch((e) => {
      if (!controller.signal.aborted)
        fail(e instanceof Error ? e.message : 'No se pudo preparar la reproducción.');
    });
    return () => {
      alive = false;
      controller.abort();
      stopAdaptive?.();
      hlsRef.current = null;
      if (element.currentTime > 0) saved.current = element.currentTime;
      saveProgress(
        entry,
        'local',
        element.currentTime,
        Number.isFinite(element.duration) ? element.duration : null,
      );
      for (const [event, fn] of [
        ['loadedmetadata', metadata],
        ['timeupdate', update],
        ['ended', update],
        ['playing', playing],
        ['error', nativeError],
        ['pause', pause],
        ['play', resume],
      ] as const)
        element.removeEventListener(event, fn);
      element.pause();
      hls?.destroy();
      ts?.destroy();
      element.removeAttribute('src');
      element.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry.id, mode, fallback]);
  return (
    <dialog
      ref={dialog}
      className="extension-player"
      onCancel={onClose}
      onClose={onClose}
      aria-label={`Reproductor: ${entry.name}`}
    >
      <header>
        <div>
          <MonitorPlay size={19} />
          <strong>{entry.name}</strong>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Cerrar reproductor">
          <X />
        </button>
      </header>
      <video ref={video} controls playsInline preload="metadata" />
      <div className="extension-player-details">
        <p role="status">{message}</p>
        {activeEngine && (
          <small aria-label="Motor activo">
            Motor activo:{' '}
            {activeEngine === 'mpegts'
              ? 'MPEG-TS / FLV'
              : activeEngine === 'adaptive'
                ? 'Adaptación por fragmentos'
                : activeEngine === 'hls'
                  ? 'HLS'
                  : activeEngine === 'native'
                    ? 'Vídeo nativo'
                    : 'Conversión de archivo'}
          </small>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="extension-player-options">
          <label>
            Motor
            <select
              aria-label="Motor"
              value={mode}
              onChange={(e) => {
                attempts.current.clear();
                setFallback(null);
                setMode(e.target.value as Mode);
              }}
            >
              <option value="auto">Automático</option>
              <option value="native">Vídeo nativo</option>
              <option value="hls">HLS</option>
              <option value="mpegts">MPEG-TS / FLV</option>
              <option value="adaptive">Adaptar pistas por fragmentos</option>
              {entry.kind !== 'live' && (
                <>
                  <option value="remux">Adaptar contenedor · archivo ≤128 MB</option>
                  <option value="audio">Convertir audio · archivo ≤128 MB</option>
                  <option value="video">Convertir vídeo y audio · archivo ≤128 MB</option>
                </>
              )}
            </select>
          </label>
          {!!levels.length && (
            <label>
              Calidad
              <select
                aria-label="Calidad"
                defaultValue="-1"
                onChange={(e) => {
                  if (hlsRef.current) hlsRef.current.currentLevel = Number(e.target.value);
                }}
              >
                <option value="-1">Automática</option>
                {levels.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!!audio.length && (
            <label>
              Audio
              <select
                aria-label="Audio"
                onChange={(e) => {
                  if (hlsRef.current) hlsRef.current.audioTrack = Number(e.target.value);
                }}
              >
                {audio.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!!subtitles.length && (
            <label>
              Subtítulos
              <select
                aria-label="Subtítulos"
                defaultValue="-1"
                onChange={(e) => {
                  if (hlsRef.current) hlsRef.current.subtitleTrack = Number(e.target.value);
                }}
              >
                <option value="-1">Desactivados</option>
                {subtitles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {['remux', 'audio', 'video'].includes(mode) && (
          <small>
            Esta opción descarga y procesa el archivo completo en memoria, hasta 128 MB. Puede
            aumentar el consumo y tardar varios minutos.
          </small>
        )}
        {(mode === 'adaptive' || fallback?.engine === 'adaptive') && (
          <small>
            El vídeo mantiene la calidad de la fuente. La adaptación de audio puede aumentar el
            consumo del equipo.
          </small>
        )}
      </div>
    </dialog>
  );
}
