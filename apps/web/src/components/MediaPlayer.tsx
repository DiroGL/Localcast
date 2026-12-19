import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { describeError } from '../../../../packages/shared/src/errors.js';
import {
  hlsBuffering,
  nextBufferLevel,
  type Stall,
} from '../../../../packages/shared/src/playback-buffer.js';
import { planFor, saveBufferLevel, savedBufferLevel, trackStalls } from '../lib/buffer-level.js';
import {
  AlertCircle,
  Play,
  Pause,
  Radio,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import type { StreamState, PlaybackControl } from '../../../../packages/shared/src/index.js';
import { PHASE_LABELS } from '../../../../packages/shared/src/index.js';
import { timeLabel } from './PlaybackControls.js';
import { BufferMeter, SeekBar } from './BufferMeter.js';
import { isLocalFormatError } from '../lib/local-compatibility.js';
import { placeCues } from '../lib/subtitles.js';

export function MediaPlayer({
  stream,
  connected = true,
  local = false,
  onControl,
  onRetry,
  onProgress,
  onError,
}: {
  stream: StreamState | null;
  connected?: boolean;
  local?: boolean;
  onControl?: (input: PlaybackControl) => Promise<unknown>;
  onRetry?: (automatic: boolean, generation?: string) => Promise<unknown>;
  onProgress?: (input: {
    generation: string;
    position: number;
    paused: boolean;
  }) => Promise<unknown>;
  onError?: (message: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null),
    container = useRef<HTMLDivElement>(null),
    player = useRef<Hls | null>(null);
  const latest = useRef({ stream, connected, onControl, onRetry, onProgress, onError });
  latest.current = { stream, connected, onControl, onRetry, onProgress, onError };
  const networkRetry = useRef<string | null>(null);
  const loadedGeneration = useRef<string | null>(null);
  const frameGeneration = useRef<string | null>(null);
  const recovered = useRef(false);
  const compatibilityAttempt = useRef<string | null>(null);
  const loweredFor = useRef<string | null>(null);
  // This device's own margin against a bad connection: which of the server's levels it uses.
  const bufferState = useRef<{ level: number; changedAt: number } | null>(null);
  const stalls = useRef<Stall[]>([]);
  const buffer = () => (bufferState.current ??= savedBufferLevel());
  const bufferConfig = () => {
    const current = latest.current.stream;
    return hlsBuffering(planFor(current?.buffer, buffer().level), {
      local,
      seekable: Boolean(current?.playback?.seekable),
      bitrate: current?.variants[0]?.bitrate,
    });
  };
  const applyBuffer = (hls: Hls) => {
    Object.assign(hls.config, bufferConfig());
  };
  const [switchingCompatible, setSwitchingCompatible] = useState(false);
  const [levels, setLevels] = useState<{ height: number; index: number }[]>([]);
  const [quality, setQuality] = useState(-1),
    [height, setHeight] = useState(0),
    [needsPlay, setNeedsPlay] = useState(false),
    [error, setError] = useState(''),
    [native, setNative] = useState(false);
  const [position, setPosition] = useState(0),
    [preview, setPreview] = useState<number | null>(null),
    [muted, setMuted] = useState(false),
    [controlBusy, setControlBusy] = useState(false);
  const lastReport = useRef(0),
    suppress = useRef(false);
  const previousAudio = useRef<number | null | undefined>(undefined);
  const timeline = useRef(0),
    timelineReady = useRef(false);
  const lastSync = useRef(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [volume, setVolume] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const requestPlay = (element: HTMLVideoElement) => {
    const generation = loadedGeneration.current;
    void element.play().catch((reason: unknown) => {
      // Loading a new minute interrupts pending play promises with AbortError.
      // Only a policy rejection needs a user gesture; ignore stale generations.
      if (
        loadedGeneration.current === generation &&
        latest.current.stream?.phase === 'live' &&
        reason instanceof DOMException &&
        reason.name === 'NotAllowedError'
      )
        setNeedsPlay(true);
    });
  };
  const fullscreenActive = () =>
    Boolean(
      document.fullscreenElement ||
      (document as Document & { webkitFullscreenElement?: Element; webkitIsFullScreen?: boolean })
        .webkitFullscreenElement ||
      (document as Document & { webkitIsFullScreen?: boolean }).webkitIsFullScreen ||
      (video.current as (HTMLVideoElement & { webkitDisplayingFullscreen?: boolean }) | null)
        ?.webkitDisplayingFullscreen,
    );
  useEffect(() => {
    const update = () => {
      setFullscreen(fullscreenActive());
      wakeControls();
    };
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update);
    const element = video.current;
    element?.addEventListener('webkitbeginfullscreen', update);
    element?.addEventListener('webkitendfullscreen', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('webkitfullscreenchange', update);
      element?.removeEventListener('webkitbeginfullscreen', update);
      element?.removeEventListener('webkitendfullscreen', update);
    };
  }, []);
  const toggleFullscreen = async () => {
    const doc = document as Document & {
      webkitExitFullscreen?: () => void;
      webkitCancelFullScreen?: () => void;
    };
    const element = container.current as
      | (HTMLDivElement & {
          webkitRequestFullscreen?: () => void;
          webkitRequestFullScreen?: () => void;
        })
      | null;
    const media = video.current as
      | (HTMLVideoElement & {
          webkitEnterFullscreen?: () => void;
          webkitExitFullscreen?: () => void;
        })
      | null;
    try {
      if (fullscreenActive()) {
        const exit: (() => void | Promise<void>) | undefined =
          doc.exitFullscreen || doc.webkitExitFullscreen || doc.webkitCancelFullScreen;
        if (exit) await exit.call(doc);
        else media?.webkitExitFullscreen?.();
      } else {
        const enter: (() => void | Promise<void>) | undefined =
          element?.requestFullscreen ||
          element?.webkitRequestFullscreen ||
          element?.webkitRequestFullScreen;
        if (enter && element) await enter.call(element);
        else media?.webkitEnterFullscreen?.();
      }
    } catch {
      /* The browser may deny fullscreen outside a user gesture. */
    }
    setFullscreen(fullscreenActive());
    wakeControls();
  };
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interacting = useRef(false),
    lastVolume = useRef(1),
    keyboardMode = useRef(false);
  const wakeControls = (delay = 2800) => {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (
        interacting.current ||
        video.current?.paused ||
        (keyboardMode.current && container.current?.parentElement?.querySelector(':focus'))
      )
        return;
      setControlsVisible(false);
    }, delay);
  };
  const live = stream?.phase === 'live' && connected;
  useEffect(() => {
    if (local || !live || !stream?.generation || !video.current) return;
    const element = video.current,
      generation = stream.generation;
    const id = (Math.random().toString(36).slice(2) + '000000000000').slice(0, 12);
    let seeks = 0,
      waiting = 0;
    const onSeek = () => seeks++;
    const onWaiting = () => waiting++;
    element.addEventListener('seeking', onSeek);
    element.addEventListener('waiting', onWaiting);
    const timer = setInterval(() => {
      const query = new URLSearchParams({
        id,
        generation,
        mode: player.current ? 'hls' : 'native',
        time: String(element.currentTime),
        ready: String(element.readyState),
        seeking: element.seeking ? '1' : '0',
        bufferEnd: String(
          element.buffered.length ? element.buffered.end(element.buffered.length - 1) : 0,
        ),
        frames: String(element.getVideoPlaybackQuality?.().totalVideoFrames ?? 0),
        seeks: String(seeks),
        waiting: String(waiting),
        error: String(element.error?.code ?? ''),
      });
      void fetch('/view-api/playback?' + query, { cache: 'no-store' }).catch(() => {});
    }, 5000);
    return () => {
      clearInterval(timer);
      element.removeEventListener('seeking', onSeek);
      element.removeEventListener('waiting', onWaiting);
    };
  }, [local, live, stream?.generation]);
  const seekable = Boolean(local && stream?.playback?.seekable);
  useEffect(() => {
    wakeControls();
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [stream?.generation, stream?.phase, stream?.playback?.paused]);
  const report = (force = false) => {
    // A browser playing HLS by itself gives no notice of new cues: place them as time passes.
    if (!player.current && video.current) placeCues(video.current.textTracks);
    const element = video.current,
      state = latest.current.stream;
    if (
      !element ||
      !state?.generation ||
      state.phase !== 'live' ||
      state.generation !== loadedGeneration.current ||
      !local ||
      suppress.current ||
      !timelineReady.current ||
      // Source replacement pauses the media element internally. Only explicit
      // pause controls own the shared pause state; a loading pause must not
      // suspend FFmpeg and leave the new generation black.
      (element.paused && !state.playback?.paused)
    )
      return;
    const absolute = (state.playback?.offset ?? 0) + timeline.current + element.currentTime;
    setPosition(absolute);
    if (force || Date.now() - lastReport.current > 1200) {
      lastReport.current = Date.now();
      void latest.current
        .onProgress?.({ generation: state.generation, position: absolute, paused: element.paused })
        .catch(() => {});
    }
  };
  useEffect(() => {
    if (!local) return;
    const flush = () => report(true);
    const hidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [local]);
  const applyTracks = () => {
    const hls = player.current,
      state = latest.current.stream?.playback,
      element = video.current;
    if (!state || !element) return;
    if (hls) {
      const audio = state.audioTracks.findIndex((track) => track.index === state.audio);
      if (audio >= 0 && audio < hls.audioTracks.length && hls.audioTrack !== audio)
        hls.audioTrack = audio;
      const tracks = state.subtitleTracks.filter((track) => track.supported && !track.bitmap);
      const subtitle = tracks.findIndex((track) => track.index === state.subtitle);
      if (hls.subtitleTrack !== subtitle) hls.subtitleTrack = subtitle;
      hls.subtitleDisplay = subtitle >= 0;
    } else {
      const tracks = Array.from(element.textTracks).filter((track) => track.kind === 'subtitles');
      const subtitles = state.subtitleTracks.filter((track) => track.supported && !track.bitmap);
      tracks.forEach(
        (track, index) =>
          (track.mode = subtitles[index]?.index === state.subtitle ? 'showing' : 'disabled'),
      );
      const audios = (element as unknown as { audioTracks?: ArrayLike<{ enabled: boolean }> })
        .audioTracks;
      if (audios)
        Array.from(audios).forEach(
          (track, index) => (track.enabled = state.audioTracks[index]?.index === state.audio),
        );
    }
  };
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const useCompatible = () => {
      const current = latest.current;
      const state = current.stream;
      if (
        !local ||
        !current.connected ||
        state?.phase !== 'live' ||
        !state.generation ||
        state.playback?.compatible ||
        !current.onControl
      )
        return false;
      const generation = state.generation;
      // Repeated decoder events must not queue several source replacements.
      if (compatibilityAttempt.current === generation) return true;
      if (loadedGeneration.current !== generation) return false;
      compatibilityAttempt.current = generation;
      setSwitchingCompatible(true);
      setError('');
      suppress.current = true;
      player.current?.stopLoad();
      if (player.current?.media) player.current.detachMedia();
      element.pause();
      void current.onControl({ compatible: true, generation }).catch((error: Error) => {
        if (latest.current.stream?.generation !== generation || !latest.current.connected) return;
        setSwitchingCompatible(false);
        setError(`No se pudo activar el modo compatible. ${error.message}`);
      });
      return true;
    };
    const retryNetwork = () => {
      const current = latest.current;
      const generation = current.stream?.generation;
      if (!local || !current.connected || !current.onRetry || !generation) return false;
      if (networkRetry.current === generation) return true;
      networkRetry.current = generation;
      player.current?.stopLoad();
      void current.onRetry(true, generation).catch((error: Error) => {
        if (latest.current.stream?.generation === generation) setError(describeError(error));
      });
      return true;
    };
    const nativeError = () => {
      if (latest.current.connected && latest.current.stream?.phase === 'live') {
        if (element.error?.code === 2 && retryNetwork()) return;
        if ([3, 4].includes(element.error?.code ?? 0) && useCompatible()) return;
        if (!player.current)
          setError(
            element.error?.code === 2
              ? 'E304 · No se pudo cargar el vídeo. Reintenta.'
              : 'El navegador no pudo reproducir esta fuente.',
          );
      }
    };
    element.addEventListener('error', nativeError);
    // Ver yo, converting: a stall with nothing prepared ahead means the conversion is too slow.
    const lowerQuality = () => {
      const { stream: state, onControl: control } = latest.current;
      const generation = state?.generation;
      const playback = state?.playback;
      if (!local || state?.phase !== 'live' || state.encoder === 'copy') return;
      if (!generation || !playback || loweredFor.current === generation) return;
      const height = [1080, 720, 480].find((value) => value < (state.variants[0]?.height ?? 0));
      if (!height || playback.encodedUntil - playback.position > 6) return;
      loweredFor.current = generation;
      void control?.({ maxHeight: height, generation }).catch(() => {});
    };
    // A stall on this device moves it up one level, never past what the server allows.
    const stopTracking = trackStalls(element, (stall) => {
      const hls = player.current,
        current = latest.current.stream;
      if (!hls || current?.phase !== 'live') return;
      lowerQuality();
      stalls.current = [...stalls.current, stall].slice(-8);
      const state = buffer(),
        now = Date.now(),
        level = nextBufferLevel({
          level: state.level,
          levels: current.buffer?.levels.length ?? 1,
          stalls: stalls.current,
          now,
          changedAt: state.changedAt,
        });
      if (level === state.level) return;
      stalls.current = [];
      bufferState.current = { level, changedAt: now };
      saveBufferLevel(level, now);
      applyBuffer(hls);
      // A live channel only gains margin by sitting further behind the broadcast.
      const target = hls.liveSyncPosition;
      if (
        !local &&
        !current.playback?.seekable &&
        target != null &&
        element.currentTime > target + 1
      )
        element.currentTime = target;
    });
    const play = () => {
      const current = latest.current;
      if (
        !current.connected ||
        current.stream?.phase !== 'live' ||
        current.stream.generation !== loadedGeneration.current
      )
        return;
      applyTracks();
      if (!current.stream.playback?.paused) requestPlay(element);
    };
    const ready = () => {
      const current = latest.current;
      if (
        current.stream?.phase !== 'live' ||
        current.stream.generation !== loadedGeneration.current ||
        element.readyState < 2
      )
        return;
      frameGeneration.current = current.stream.generation;
      if (current.stream.playback?.paused) {
        element.pause();
        player.current?.stopLoad();
      } else if (element.paused) play();
    };
    element.addEventListener('loadeddata', ready);
    element.addEventListener('canplay', ready);
    if (Hls.isSupported()) {
      const hls = new Hls({
        capLevelToPlayerSize: !local,
        capLevelOnFPSDrop: !local,
        startLevel: local ? 0 : -1,
        startPosition: local ? 0 : -1,
        lowLatencyMode: false,
        maxLiveSyncPlaybackRate: 1,
        // Match the retained local files so short backward seeks can stay in
        // MSE instead of reopening the source after just two seconds.
        backBufferLength: local ? 8 : 2,
        liveSyncDurationCount: 3,
        // Keep a small delay after a stall instead of skipping forward to recover latency.
        liveMaxLatencyDurationCount: Infinity,
        maxBufferLength: 4,
        maxMaxBufferLength: 4,
      });
      player.current = hls;
      setNative(false);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (local) hls.currentLevel = 0;
        setLevels(hls.levels.map((level, index) => ({ height: level.height, index })));
        play();
      });
      // hls.js sets its own default track right after announcing the tracks, so the chosen
      // ones are applied once it has finished.
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => queueMicrotask(applyTracks));
      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => queueMicrotask(applyTracks));
      // The cues of a piece have just been added and none has been drawn yet.
      hls.on(Hls.Events.SUBTITLE_FRAG_PROCESSED, () => placeCues(element.textTracks));
      hls.on(Hls.Events.LEVEL_SWITCHED, (_, data) =>
        setHeight(hls.levels[data.level]?.height ?? 0),
      );
      hls.on(Hls.Events.FRAG_CHANGED, (_, { frag }) => {
        if (latest.current.stream?.phase !== 'live') return;
        if (frag.type !== 'main' || typeof frag.sn !== 'number') return;
        timeline.current = local
          ? 0
          : (frag.programDateTime !== null
              ? (frag.programDateTime - 946684800000) / 1000
              : frag.sn * 2) - frag.start;
        timelineReady.current = true;
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (latest.current.stream?.phase !== 'live' || !latest.current.connected) return;
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retryNetwork()) return;
        if (isLocalFormatError(data) && useCompatible()) return;
        if (
          data.type === Hls.ErrorTypes.MEDIA_ERROR &&
          !isLocalFormatError(data) &&
          !recovered.current
        ) {
          recovered.current = true;
          hls.recoverMediaError();
        } else {
          setError(
            data.type === Hls.ErrorTypes.NETWORK_ERROR
              ? 'E304 · No se pudo cargar el vídeo. Reintenta.'
              : local
                ? latest.current.stream?.playback?.compatible
                  ? 'El navegador tampoco pudo reproducir esta fuente en modo compatible.'
                  : 'No se pudo reproducir la fuente. Comprueba la conexión o vuelve a intentarlo.'
                : 'No se pudo reproducir la señal. Comprueba la fuente o vuelve a intentarlo.',
          );
          hls.stopLoad();
          hls.detachMedia();
          loadedGeneration.current = null;
        }
      });
    } else if (element.canPlayType('application/vnd.apple.mpegurl')) {
      setNative(true);
      element.addEventListener('loadedmetadata', play);
      element.textTracks.addEventListener('addtrack', applyTracks);
    } else
      setError('Este navegador no admite el formato de emisión. Prueba un navegador actualizado.');
    return () => {
      suppress.current = true;
      player.current?.destroy();
      player.current = null;
      loadedGeneration.current = null;
      stopTracking();
      element.removeEventListener('error', nativeError);
      element.removeEventListener('loadeddata', ready);
      element.removeEventListener('canplay', ready);
      element.removeEventListener('loadedmetadata', play);
      element.textTracks.removeEventListener('addtrack', applyTracks);
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, [local]);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const hls = player.current;
    if (!connected || stream?.phase !== 'live' || !stream.generation) {
      suppress.current = true;
      hls?.stopLoad();
      element.pause();
      // Keep the player and its last frame during preparation. An explicit stop
      // releases media buffers; the Hls controller remains ready for another source.
      if (!connected || stream?.phase === 'idle' || stream?.phase === 'error') {
        setSwitchingCompatible(false);
        if (hls?.media) hls.detachMedia();
        else if (!hls && element.hasAttribute('src')) {
          element.removeAttribute('src');
          element.load();
        }
        loadedGeneration.current = null;
      }
      return;
    }
    if (loadedGeneration.current === stream.generation) return;
    suppress.current = false;
    recovered.current = false;
    setSwitchingCompatible(false);
    setLevels([]);
    setQuality(local ? 0 : -1);
    setError('');
    setNeedsPlay(false);
    setHeight(0);
    setPreview(null);
    timeline.current = 0;
    lastSync.current = 0;
    timelineReady.current = !stream.playback?.seekable;
    setPosition(stream.playback?.offset ?? 0);
    loadedGeneration.current = stream.generation;
    frameGeneration.current = null;
    const source = `/${local ? 'local' : 'live'}/${stream.generation}/master.m3u8`;
    if (hls) {
      // A device that has been quiet for a while goes back a level before the next broadcast.
      const now = Date.now(),
        state = buffer(),
        level = nextBufferLevel({
          level: state.level,
          levels: stream.buffer?.levels.length ?? 1,
          stalls: stalls.current,
          now,
          changedAt: state.changedAt,
        });
      if (level !== state.level) {
        bufferState.current = { level, changedAt: now };
        saveBufferLevel(level, now);
      }
      applyBuffer(hls);
      hls.config.startPosition = local
        ? Math.max(0, (stream.playback?.position ?? 0) - (stream.playback?.offset ?? 0))
        : -1;
      hls.loadSource(source);
      if (!hls.media) hls.attachMedia(element);
    } else if (element.canPlayType('application/vnd.apple.mpegurl')) {
      timelineReady.current = true;
      element.src = source;
    }
  }, [stream?.generation, stream?.phase, connected, local]);
  useEffect(() => {
    applyTracks();
  }, [stream?.playback?.audio, stream?.playback?.subtitle, stream?.generation]);
  useEffect(() => {
    const hls = player.current;
    if (!hls || !connected || !live) return;
    // A paused seek still needs its first frame. Stopping before it arrives
    // leaves the new MediaSource black until another click restarts loading.
    if (stream?.playback?.paused && frameGeneration.current === stream?.generation) hls.stopLoad();
    else if (!hls.loadingEnabled) hls.startLoad();
  }, [stream?.playback?.paused, stream?.generation, live, connected]);
  useEffect(() => {
    const selected = stream?.playback?.audio;
    if (video.current && selected !== undefined) {
      if (selected === null) {
        video.current.muted = true;
        setMuted(true);
      } else if (previousAudio.current === null) {
        video.current.muted = false;
        setMuted(false);
      }
      previousAudio.current = selected;
    }
  }, [stream?.playback?.audio]);
  useEffect(() => {
    const element = video.current,
      state = stream?.playback;
    if (!element || !live || !state) return;
    if (state.paused) element.pause();
    else if (!state.paused && element.paused && !needsPlay) requestPlay(element);
    if (!local && !state.paused) {
      // Movies follow the administrator's shared clock; live channels keep their own pace.
      const target =
        state.seekable && timelineReady.current
          ? state.position - state.offset - timeline.current
          : undefined;
      if (
        target !== undefined &&
        target !== null &&
        !element.seeking &&
        element.readyState >= 3 &&
        Date.now() - lastSync.current > 10000 &&
        element.seekable.length
      ) {
        const safe = Math.max(
          element.seekable.start(0),
          Math.min(target, element.seekable.end(element.seekable.length - 1) - 0.3),
        );
        if (Math.abs(element.currentTime - safe) > 3) {
          lastSync.current = Date.now();
          element.currentTime = safe;
        }
      }
      if (element.playbackRate !== 1) element.playbackRate = 1;
    }
  }, [stream?.playback?.position, stream?.playback?.paused, local, live, needsPlay]);
  const command = async (input: PlaybackControl) => {
    const state = latest.current.stream;
    const element = video.current;
    if (
      local &&
      input.seek !== undefined &&
      state?.phase === 'live' &&
      state.playback?.seekable &&
      timelineReady.current &&
      element &&
      Object.keys(input).length === 1
    ) {
      const target = input.seek - state.playback.offset - timeline.current;
      // A seek already in the browser's buffer needs no new provider connection,
      // FFmpeg process, generation or playlist. Report it through the usual clock.
      for (let i = 0; i < element.buffered.length; i++) {
        if (target >= element.buffered.start(i) && target < element.buffered.end(i) - 0.25) {
          element.currentTime = target;
          setPosition(input.seek);
          setPreview(null);
          report(true);
          return;
        }
      }
    }
    setControlBusy(true);
    try {
      await latest.current.onControl?.(input);
    } catch (e) {
      latest.current.onError?.((e as Error).message);
    } finally {
      setControlBusy(false);
    }
  };
  const sharedPaused = Boolean(stream?.playback?.paused);
  const playButton = () => {
    if (video.current) requestPlay(video.current);
  };
  const resync = () => {
    const element = video.current,
      state = latest.current.stream?.playback,
      hls = player.current;
    if (!element) return;
    const target =
      state?.seekable && timelineReady.current
        ? state.position - state.offset - timeline.current
        : (hls?.liveSyncPosition ??
          (element.seekable.length
            ? element.seekable.end(element.seekable.length - 1) - 2
            : undefined));
    if (typeof target === 'number' && element.seekable.length) {
      lastSync.current = Date.now();
      element.currentTime = Math.max(
        element.seekable.start(0),
        Math.min(target, element.seekable.end(element.seekable.length - 1) - 0.15),
      );
    } else hls?.startLoad(-1);
    element.playbackRate = 1;
    if (!state?.paused) playButton();
    wakeControls();
  };
  const chromeVisible =
    controlsVisible ||
    sharedPaused ||
    needsPlay ||
    Boolean(error) ||
    preview !== null ||
    controlBusy;
  return (
    <div
      className={`player-surface ${chromeVisible ? 'controls-visible' : 'controls-hidden'}`}
      tabIndex={0}
      onPointerMove={() => wakeControls()}
      onPointerDownCapture={() => {
        keyboardMode.current = false;
        interacting.current = true;
        wakeControls();
      }}
      onPointerUpCapture={() => {
        interacting.current = false;
        wakeControls();
      }}
      onPointerCancel={() => {
        interacting.current = false;
        wakeControls();
      }}
      onPointerLeave={() => {
        if (!interacting.current) wakeControls(300);
      }}
      onFocusCapture={() => wakeControls()}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          keyboardMode.current = false;
          wakeControls();
        }
      }}
      onKeyDownCapture={() => {
        keyboardMode.current = true;
        wakeControls();
      }}
    >
      <div
        className={`video-container managed-player ${local ? 'private-player' : 'live-player'}`}
        ref={container}
      >
        <video
          ref={video}
          controls={false}
          preload="none"
          playsInline
          autoPlay
          disablePictureInPicture
          disableRemotePlayback
          tabIndex={-1}
          onContextMenu={(event) => event.preventDefault()}
          onTimeUpdate={() => report()}
          onEnded={() => report(true)}
          onPlay={() => {
            setNeedsPlay(false);
            wakeControls();
            report(true);
          }}
          onVolumeChange={() => {
            if (video.current) {
              setVolume(video.current.volume);
              setMuted(video.current.muted || video.current.volume === 0);
              if (video.current.volume > 0) lastVolume.current = video.current.volume;
            }
          }}
          onPause={() => {
            if (suppress.current) return;
            if (seekable) report(true);
            else if (live && !sharedPaused && !needsPlay) playButton();
          }}
          onRateChange={() => {
            if (!local && video.current && video.current.playbackRate !== 1)
              video.current.playbackRate = 1;
          }}
          aria-label={local ? 'Reproducción local' : 'Emisión compartida'}
        />
        {(!live || error || needsPlay || switchingCompatible) && (
          <div className="video-overlay">
            {error ? (
              <AlertCircle size={38} />
            ) : needsPlay ? (
              <button
                className="viewer-play"
                aria-label={local ? 'Reproducir localmente' : 'Reproducir emisión'}
                onClick={playButton}
              >
                <Play size={38} fill="currentColor" />
              </button>
            ) : (
              <Radio size={46} />
            )}
            <h2>
              {switchingCompatible
                ? 'Adaptando el vídeo a tu navegador…'
                : error || stream?.phase === 'error'
                  ? 'No podemos reproducir la señal'
                  : needsPlay
                    ? 'Dale al play.'
                    : stream && !['idle', 'error'].includes(stream.phase) && connected
                      ? PHASE_LABELS[stream.phase]
                      : local
                        ? 'Elige contenido para verlo aquí'
                        : 'Esperando la próxima emisión'}
            </h2>
            <p>
              {(switchingCompatible
                ? 'Preparando el modo compatible automáticamente.'
                : error
                  ? describeError(error)
                  : '') ||
                (needsPlay
                  ? 'Tu navegador necesita una pulsación para reproducir con sonido.'
                  : connected
                    ? stream?.phase === 'error'
                      ? describeError(stream.message)
                      : stream?.message
                    : 'Esperando a que el servidor vuelva a emitir.')}
            </p>
            {local && onRetry && (error || stream?.phase === 'error') && (
              <button
                className="button primary"
                onClick={() => {
                  setError('');
                  setControlBusy(true);
                  void onRetry(false)
                    .catch((error: Error) => setError(describeError(error)))
                    .finally(() => setControlBusy(false));
                }}
                disabled={controlBusy}
              >
                Reintentar
              </button>
            )}
          </div>
        )}
        {live && (
          <div className="player-chrome" aria-hidden={!chromeVisible}>
            {seekable && (
              <div className="player-seek">
                <SeekBar
                  video={video}
                  start={(stream?.playback?.offset ?? 0) + timeline.current}
                  position={position}
                  value={preview ?? position}
                  max={Math.max(0, (stream?.playback?.duration ?? 0) - 2)}
                  disabled={controlBusy}
                  active={chromeVisible}
                  onSeek={setPreview}
                />
                {preview !== null && (
                  <button
                    onClick={() => {
                      void command({ seek: preview });
                      setPreview(null);
                    }}
                  >
                    Ir a {timeLabel(preview)}
                  </button>
                )}
              </div>
            )}
            <div className="player-buttons">
              {seekable && (
                <>
                  <button
                    aria-label={
                      sharedPaused ? 'Reanudar reproducción local' : 'Pausar reproducción local'
                    }
                    onClick={() => {
                      if (sharedPaused) {
                        void command({ paused: false });
                        playButton();
                      } else {
                        video.current?.pause();
                        void command({ paused: true });
                      }
                    }}
                  >
                    {sharedPaused ? <Play size={17} /> : <Pause size={17} />}
                  </button>
                  <button
                    className="player-skip"
                    aria-label="Retroceder 30 segundos en local"
                    disabled={controlBusy}
                    onClick={() => void command({ seek: Math.max(0, position - 30) })}
                  >
                    <RotateCcw size={16} />
                  </button>
                  <button
                    className="player-skip"
                    aria-label="Adelantar 30 segundos en local"
                    disabled={controlBusy}
                    onClick={() =>
                      void command({
                        seek: Math.min((stream?.playback?.duration ?? Infinity) - 2, position + 30),
                      })
                    }
                  >
                    <RotateCw size={16} />
                  </button>
                  <span className="player-time">
                    {timeLabel(position)} / {timeLabel(stream?.playback?.duration ?? 0)}
                  </span>
                </>
              )}
              {!seekable && (
                <button
                  className="player-live"
                  aria-label="Ir al directo"
                  title="Resincronizar con el punto actual de la emisión"
                  onClick={resync}
                >
                  <i />
                  EN DIRECTO
                </button>
              )}
              {!seekable && stream?.buffer?.mode !== 'none' && (
                <BufferMeter
                  video={video}
                  target={() =>
                    player.current?.config.maxBufferLength ?? bufferConfig().maxBufferLength
                  }
                  active={chromeVisible}
                />
              )}
              <span className="player-spacer" />
              <div className="player-volume">
                <button
                  aria-label={muted ? 'Activar sonido' : 'Silenciar'}
                  onClick={() => {
                    if (video.current) {
                      if (video.current.volume === 0) {
                        video.current.volume = lastVolume.current;
                        video.current.muted = false;
                      } else video.current.muted = !video.current.muted;
                      setMuted(video.current.muted);
                    }
                  }}
                >
                  {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
                <input
                  type="range"
                  aria-label="Volumen"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(event) => {
                    if (video.current) {
                      video.current.volume = Number(event.target.value);
                      video.current.muted = false;
                    }
                    wakeControls();
                  }}
                />
              </div>
              <button
                aria-label={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
                onClick={() => void toggleFullscreen()}
              >
                {fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="viewer-controls player-details" aria-hidden={!chromeVisible}>
        <span>
          {local
            ? stream?.playback?.maxHeight
              ? 'Calidad reducida para que no se corte · vídeo convertido a H.264'
              : stream?.playback?.compatible
                ? 'Modo compatible · resolución fuente · vídeo convertido a H.264'
                : stream?.encoder === 'copy'
                  ? 'Calidad fuente · solo en este ordenador'
                  : 'Resolución fuente · vídeo procesado'
            : live
              ? 'Emisión sincronizada'
              : 'Esperando conexión'}
          {height > 0 && ` · ${height}p`}
        </span>
        <label>
          Calidad
          <select
            value={quality}
            onChange={(event) => {
              const value = Number(event.target.value);
              setQuality(value);
              if (player.current) player.current.currentLevel = value;
            }}
            disabled={local || native || !levels.length || Boolean(error)}
          >
            {!local && <option value={-1}>{native ? 'Automática (nativa)' : 'Automática'}</option>}
            {levels.map((level) => (
              <option key={level.index} value={level.index}>
                {local ? (stream?.playback?.compatible ? 'Compatible · ' : 'Fuente · ') : ''}
                {level.height}p
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
