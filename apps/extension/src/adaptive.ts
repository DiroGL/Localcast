import {
  Input,
  ALL_FORMATS,
  UrlSource,
  Output,
  Mp4OutputFormat,
  StreamTarget,
  Conversion,
  type StreamTargetChunk,
} from 'mediabunny';
import { registerAc3 } from './ac3-decoder.js';
import { writeSequentialTracks } from './sequential-tracks.js';
import { bufferedStart, requestPlayback } from './playback-start.js';

function waitEvent(target: EventTarget, name: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const done = () => {
        cleanup();
        resolve();
      },
      abort = () => {
        cleanup();
        reject(signal.reason);
      },
      error = () => {
        cleanup();
        reject(
          new Error(
            'El navegador rechazó un fragmento de vídeo/audio. La fuente puede contener datos dañados o un formato aún no compatible.',
          ),
        );
      };
    const cleanup = () => {
      target.removeEventListener(name, done);
      target.removeEventListener('error', error);
      signal.removeEventListener('abort', abort);
    };
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    target.addEventListener(name, done, { once: true });
    target.addEventListener('error', error, { once: true });
    signal.addEventListener('abort', abort, { once: true });
  });
}
function delay(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 150);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}
export function adaptInBrowser(
  video: HTMLVideoElement,
  url: string,
  position: number,
  parent: AbortSignal,
  notice: (message: string) => void,
  fail: (error: Error) => void,
  options: {
    live?: boolean;
    play?: () => void;
    normalizeTimestamps?: boolean;
    duration?: number;
    sequential?: boolean;
    sourceOffset?: number;
    sourceForPosition?: (position: number) => { url: string; offset: number } | null;
  } = {},
) {
  let active: AbortController | undefined,
    input: Input | undefined,
    conversion: Conversion | undefined,
    objectUrl: string | undefined,
    serial = 0,
    initializing = true;
  const stop = () => {
    active?.abort();
    input?.dispose();
    if (conversion) void conversion.cancel().catch(() => {});
    input = undefined;
    conversion = undefined;
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
    }
  };
  async function start(from: number) {
    stop();
    if (parent.aborted) return;
    const generation = ++serial,
      controller = new AbortController();
    active = controller;
    const signal = controller.signal;
    initializing = true;
    const startup = setTimeout(() => {
      if (initializing && serial === generation && !signal.aborted) {
        fail(
          new Error(
            'La fuente no ha entregado vídeo reproducible en 30 segundos. Prueba otra variante del canal.',
          ),
        );
        stop();
      }
    }, 30000);
    signal.addEventListener('abort', () => clearTimeout(startup), { once: true });
    const ready = () => {
      initializing = false;
      clearTimeout(startup);
    };
    video.addEventListener('playing', ready, { once: true });
    video.addEventListener('loadeddata', ready, { once: true });
    signal.addEventListener(
      'abort',
      () => {
        video.removeEventListener('playing', ready);
        video.removeEventListener('loadeddata', ready);
      },
      { once: true },
    );
    try {
      registerAc3();
      notice('Preparando adaptación por fragmentos · sin descargar el archivo completo…');
      const resolved = options.sourceForPosition?.(from);
      const source = new Input({
        formats: ALL_FORMATS,
        source: new UrlSource(resolved?.url ?? url, {
          requestInit: { cache: 'no-store' },
          maxCacheSize: 8 * 1024 * 1024,
          parallelism: 1,
          getRetryDelay: (attempt) => (attempt < 2 ? 1 : null),
          handleUnhandledError: () => {},
        }),
      });
      input = source;
      const [v, a, duration] = await Promise.all([
        source.getPrimaryVideoTrack(),
        source.getPrimaryAudioTrack(),
        options.live
          ? Promise.resolve(null)
          : source.getDurationFromMetadata(undefined, { skipLiveWait: true }),
      ]);
      signal.throwIfAborted();
      notice('Preparando pistas y audio de la fuente…');
      if (!v) throw new Error('No se ha encontrado una pista de vídeo compatible.');
      video.dataset.adaptationPhase = 'video-codec';
      const vc = await v.getCodecParameterString();
      video.dataset.adaptationPhase = 'audio-codec';
      const ac = await a?.getCodec();
      const convertAudio = !!a && !['aac', 'opus', 'mp3'].includes(ac ?? '');
      const acString = convertAudio ? null : await a?.getCodecParameterString();
      video.dataset.adaptationPhase = 'timestamps';
      const origin = options.normalizeTimestamps
        ? Math.max(0, await source.getFirstTimestamp([v, ...(a ? [a] : [])]))
        : 0;
      const displayDuration =
        options.duration ?? (duration === null ? null : Math.max(0, duration - origin));
      video.dataset.adaptationPhase = 'audio-decoder';
      if (convertAudio && !(await a!.canDecode()))
        throw new Error(`El audio ${ac ?? 'desconocido'} no puede adaptarse en este navegador.`);
      const codecs = [vc, ...(a ? [convertAudio ? 'opus' : acString] : [])]
        .filter(Boolean)
        .join(',');
      const mime = `video/mp4; codecs="${codecs}"`;
      if (!MediaSource.isTypeSupported(mime))
        throw new Error(
          `Este equipo no admite el códec de vídeo ${await v.getCodec()}. Cambiar el contenedor no puede corregirlo.`,
        );
      const media = new MediaSource();
      video.dataset.adaptationPhase = 'media-source';
      objectUrl = URL.createObjectURL(media);
      const opened = waitEvent(media, 'sourceopen', signal);
      video.src = objectUrl;
      await opened;
      signal.throwIfAborted();
      const buffer = media.addSourceBuffer(mime);
      buffer.timestampOffset = resolved?.offset ?? options.sourceOffset ?? from;
      if (options.live) media.duration = Infinity;
      else if (displayDuration && Number.isFinite(displayDuration))
        media.duration = displayDuration;
      let positioned = false;
      const output = new Output({
        format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 1 }),
        target: new StreamTarget(
          new WritableStream<StreamTargetChunk>({
            async write({ data }) {
              signal.throwIfAborted();
              while (
                positioned &&
                buffer.buffered.length &&
                buffer.buffered.end(buffer.buffered.length - 1) - video.currentTime >
                  (video.paused ? 4 : 12)
              )
                await delay(signal);
              if (buffer.updating) await waitEvent(buffer, 'updateend', signal);
              if (
                video.currentTime > 30 &&
                buffer.buffered.length &&
                buffer.buffered.start(0) < video.currentTime - 15
              ) {
                const removed = waitEvent(buffer, 'updateend', signal);
                buffer.remove(0, video.currentTime - 10);
                await removed;
              }
              const appended = waitEvent(buffer, 'updateend', signal);
              buffer.appendBuffer(new Uint8Array(data));
              await appended;
              if (!positioned) {
                const start = bufferedStart(video.buffered, from);
                if (start !== null) {
                  positioned = true;
                  if (Math.abs(video.currentTime - start) > 0.001) video.currentTime = start;
                  if (options.play) options.play();
                  else
                    void requestPlayback(video, signal, () =>
                      notice('Pulsa reproducir para empezar.'),
                    );
                  if (video.readyState >= 2) ready();
                }
              }
            },
          }),
        ),
      });
      if (options.live || options.sequential || (options.normalizeTimestamps && from === 0)) {
        video.dataset.adaptationPhase = 'sequential';
        notice(
          convertAudio
            ? 'Vídeo original · audio adaptado por fragmentos'
            : 'Contenedor adaptado por fragmentos · calidad fuente',
        );
        await writeSequentialTracks(output, v, a, convertAudio, signal, (value) => {
          video.dataset.adaptationPhase = value;
        });
        signal.throwIfAborted();
        if (media.readyState === 'open') {
          if (buffer.updating) await waitEvent(buffer, 'updateend', signal);
          media.endOfStream();
        }
        return;
      }
      video.dataset.adaptationPhase = 'conversion';
      const task = await Conversion.init({
        input: source,
        output,
        tracks: 'primary',
        trim: { start: origin + from },
        audio: convertAudio ? { codec: 'opus', numberOfChannels: 2, forceTranscode: true } : {},
        showWarnings: false,
      });
      conversion = task;
      if (
        !task.isValid ||
        !task.utilizedTracks.some((track) => track.type === 'video') ||
        (a && !task.utilizedTracks.some((track) => track.type === 'audio'))
      )
        throw new Error('No se pudieron preparar todas las pistas para la adaptación.');
      notice(
        convertAudio
          ? 'Vídeo original · audio adaptado por fragmentos'
          : 'Contenedor adaptado por fragmentos · calidad fuente',
      );
      video.dataset.adaptationPhase = 'running';
      await task.execute();
      signal.throwIfAborted();
      if (media.readyState === 'open') {
        if (buffer.updating) await waitEvent(buffer, 'updateend', signal);
        if (displayDuration && Number.isFinite(displayDuration)) media.duration = displayDuration;
        media.endOfStream();
      }
    } catch (error) {
      if (!signal.aborted && generation === serial) {
        fail(
          video.error?.code === MediaError.MEDIA_ERR_DECODE
            ? new Error(
                'El navegador no ha podido decodificar el vídeo de esta variante. Prueba otra variante del canal, como HD o SD.',
              )
            : error instanceof Error
              ? error
              : new Error('No se pudo adaptar esta fuente.'),
        );
        stop();
      }
    } finally {
      if (!initializing || signal.aborted) clearTimeout(startup);
    }
  }
  const seek = () => {
    if (initializing || parent.aborted || options.live) return;
    const t = video.currentTime;
    for (let i = 0; i < video.buffered.length; i++)
      if (t >= video.buffered.start(i) && t < video.buffered.end(i) - 0.1) return;
    void start(t);
  };
  video.addEventListener('seeking', seek);
  parent.addEventListener('abort', stop, { once: true });
  void start(position);
  return () => {
    serial++;
    video.removeEventListener('seeking', seek);
    parent.removeEventListener('abort', stop);
    stop();
  };
}
