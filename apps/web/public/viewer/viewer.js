/* Classic ES5 entry point: the viewer must draw even without JavaScript modules. */
(function () {
  'use strict';
  var video = document.getElementById('video');
  var surface = document.getElementById('player-surface');
  var box = document.getElementById('video-container');
  var overlay = document.getElementById('video-overlay');
  var title = document.getElementById('content-title');
  var message = document.getElementById('viewer-message');
  var overlayTitle = document.getElementById('overlay-title');
  var playButton = document.getElementById('start-play');
  var chrome = document.getElementById('player-chrome');
  var details = document.getElementById('player-details');
  var quality = document.getElementById('quality');
  var volume = document.getElementById('volume');
  var mute = document.getElementById('mute-button');
  var notice = document.getElementById('browser-error');
  var retry = document.getElementById('retry');
  var info = document.getElementById('player-info');
  var state = null,
    generation = null,
    hls = null,
    events = null;
  var switching = false,
    nativeMode = false,
    nativeFailed = false;
  var needsPlay = false,
    fatal = false,
    disposed = false,
    pollBusy = false;
  var timeline = 0,
    timelineReady = false,
    lastAudio = undefined;
  var hideTimer = null,
    held = false,
    keyboard = false,
    lastVolume = 1;
  var hlsLoading = false,
    hlsCallbacks = [],
    nextPoll = 0,
    failures = 0;
  var isTV =
    /webos|web0s|netcast|smarttv|smart-tv|hbbtv|lg browser/i.test(navigator.userAgent || '') ||
    /(?:\?|&)tv=[12](?:&|$)/.test(window.location.search);
  var nativeHls = Boolean(
    video.canPlayType('application/vnd.apple.mpegurl') || video.canPlayType('application/x-mpegURL')
  );
  var chromiumVersion = /(?:Chrome|Chromium)\/(\d+)/.exec(navigator.userAgent || '');
  var legacyTV =
    /(?:\?|&)tv=2(?:&|$)/.test(window.location.search) ||
    (isTV &&
      (/(?:netcast)/i.test(navigator.userAgent || '') ||
        (chromiumVersion && Number(chromiumVersion[1]) < 53)));
  // Sent by Localcast to a television: nothing but the video.
  var solo = /(?:\?|&)solo=1(?:&|$)/.test(window.location.search);
  var legacyAudio = null;
  var compatibilityStream = false;
  var progressedAt = Date.now(),
    previousVideoTime = -1;
  var lastSeekAt = 0;
  var diagnosticId = (Math.random().toString(36).slice(2) + '000000000000').slice(0, 12);
  var diagnosticAt = 0,
    seeks = 0,
    waiting = 0;
  var viewportFullscreen = false;
  function selectedAudio() {
    var p = state && state.playback;
    return p && p.audio !== null
      ? p.audio
      : p && p.audioTracks && p.audioTracks.length
        ? p.audioTracks[0].index
        : -1;
  }
  function sourceUrl() {
    return compatibilityStream
      ? '/tv/' + generation + '/a' + selectedAudio() + '/index.m3u8'
      : '/live/' + generation + '/master.m3u8';
  }

  function live() {
    return state && state.phase === 'live';
  }
  function paused() {
    return Boolean(state && state.playback && state.playback.paused);
  }
  function text(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }
  function controls(show) {
    surface.className = 'player-surface ' + (show ? 'controls-visible' : 'controls-hidden');
    chrome.setAttribute('aria-hidden', show ? 'false' : 'true');
    details.setAttribute('aria-hidden', show ? 'false' : 'true');
  }
  function wake(delay) {
    controls(true);
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(
      function () {
        if (
          held ||
          video.paused ||
          paused() ||
          needsPlay ||
          fatal ||
          (keyboard && surface.contains(document.activeElement))
        )
          return;
        controls(false);
      },
      typeof delay === 'number' ? delay : 2800
    );
  }
  function showOverlay(heading, description, canPlay) {
    overlay.hidden = false;
    text(overlayTitle, heading);
    text(message, description || '');
    playButton.hidden = !canPlay;
    wake();
  }
  function error(description, code) {
    code =
      code === 'LC-FORMATO' || code === 'LC-VIDEO'
        ? 'E104'
        : code.indexOf('LC-HLS-') === 0
          ? 'E304'
          : 'E001';
    description =
      code === 'E104'
        ? 'Formato no compatible. Prueba otro contenido.'
        : 'No se pudo cargar el vídeo. Reintenta.';
    fatal = true;
    notice.hidden = false;
    retry.hidden = false;
    text(notice, code + ' · ' + description);
    showOverlay('No se pudo reproducir la señal', description, false);
  }
  function attemptPlay() {
    if (!live() || paused() || switching) return;
    try {
      var result = video.play();
      if (result && typeof result.catch === 'function')
        result.catch(function () {
          if (!live() || switching || fatal) return;
          needsPlay = true;
          showOverlay('Dale al play.', 'Pulsa para reproducir con sonido en este navegador.', true);
        });
    } catch (e) {
      needsPlay = true;
      showOverlay('Dale al play.', 'Pulsa para iniciar la reproducción.', true);
    }
  }
  function applyTracks() {
    var p = state && state.playback,
      i,
      selected = -1,
      tracks;
    if (!p) return;
    try {
      if (hls) {
        tracks = p.audioTracks || [];
        for (i = 0; i < tracks.length; i++) if (tracks[i].index === p.audio) selected = i;
        if (selected >= 0 && selected < hls.audioTracks.length && hls.audioTrack !== selected)
          hls.audioTrack = selected;
        tracks = p.subtitleTracks || [];
        selected = -1;
        var ordinal = 0;
        for (i = 0; i < tracks.length; i++) {
          if (!tracks[i].supported || tracks[i].bitmap) continue;
          if (tracks[i].index === p.subtitle) selected = ordinal;
          ordinal++;
        }
        if (hls.subtitleTrack !== selected) hls.subtitleTrack = selected;
        hls.subtitleDisplay = selected >= 0;
      } else {
        tracks = video.audioTracks;
        if (tracks)
          for (i = 0; i < tracks.length; i++) {
            var enabled = compatibilityStream
              ? p.audio !== null
              : Boolean(p.audioTracks[i] && p.audioTracks[i].index === p.audio);
            if (tracks[i].enabled !== enabled) tracks[i].enabled = enabled;
          }
        tracks = p.subtitleTracks || [];
        var available = [];
        for (i = 0; i < tracks.length; i++)
          if (tracks[i].supported && !tracks[i].bitmap) available.push(tracks[i]);
        tracks = video.textTracks;
        var subtitleOrdinal = 0;
        if (tracks)
          for (i = 0; i < tracks.length; i++)
            if (tracks[i].kind === 'subtitles') {
              var subtitle = available[subtitleOrdinal++];
              var mode = subtitle && subtitle.index === p.subtitle ? 'showing' : 'disabled';
              if (tracks[i].mode !== mode) tracks[i].mode = mode;
            }
      }
      if (p.audio === null) video.muted = true;
      else if (lastAudio === null) video.muted = false;
      lastAudio = p.audio;
    } catch (e) {
      /* Some native players expose read-only audio tracks. */
    }
  }
  function sync(force) {
    if (!live() || switching || fatal) return;
    if (paused()) {
      video.pause();
      if (hls) hls.stopLoad();
      wake();
      return;
    }
    if (hls && !hls.loadingEnabled) hls.startLoad();
    if (video.playbackRate !== 1) video.playbackRate = 1;
    if (video.paused && !needsPlay) attemptPlay();
    // Live channels retain a small delay after a stall. Only the live button resynchronizes.
    if (!force && (!state.playback || !state.playback.seekable)) return;
    if (video.readyState < 2 || !video.seekable.length || video.seeking) return;
    if (!force && (video.readyState < 3 || Date.now() - lastSeekAt < 6000)) return;
    var p = state.playback,
      target;
    if (hls && !compatibilityStream && p && p.seekable && timelineReady)
      target = p.position - p.offset - timeline;
    else if (hls) target = hls.liveSyncPosition;
    else target = video.seekable.end(video.seekable.length - 1) - 4;
    if (typeof target !== 'number' || !isFinite(target)) return;
    var safe = Math.max(
      video.seekable.start(0),
      Math.min(target, video.seekable.end(video.seekable.length - 1) - 0.2)
    );
    if (
      force ||
      Math.abs(video.currentTime - safe) > (compatibilityStream ? 10 : nativeMode ? 4 : 6)
    ) {
      try {
        lastSeekAt = Date.now();
        video.currentTime = safe;
      } catch (e) {
        /* Metadata can change during seeking. */
      }
    }
  }
  function clearPlayer() {
    switching = true;
    if (hls) {
      hls.destroy();
      hls = null;
    }
    try {
      video.pause();
      video.removeAttribute('src');
      while (video.firstChild) video.removeChild(video.firstChild);
      video.load();
    } catch (e) {}
    switching = false;
    generation = null;
    timelineReady = false;
    timeline = 0;
  }
  function loadHls(callback) {
    if (window.Hls) {
      callback();
      return;
    }
    hlsCallbacks.push(callback);
    if (hlsLoading) return;
    hlsLoading = true;
    var script = document.createElement('script');
    script.src = legacyTV ? '/viewer/hls.legacy.min.js' : '/viewer/hls.min.js';
    script.onload = function () {
      hlsLoading = false;
      var callbacks = hlsCallbacks;
      hlsCallbacks = [];
      for (var i = 0; i < callbacks.length; i++) callbacks[i]();
    };
    script.onerror = function () {
      hlsLoading = false;
      hlsCallbacks = [];
      error('No se pudo cargar el reproductor del servidor. Vuelve a cargar esta página.', 'LC-JS');
    };
    document.head.appendChild(script);
  }
  function useNative(source) {
    if (legacyTV && !compatibilityStream) {
      compatibilityStream = true;
      source = sourceUrl();
      legacyAudio = selectedAudio();
    }
    nativeMode = true;
    needsPlay = true;
    showOverlay('Pulsa para reproducir', 'Inicia la señal con el mando o tocando el botón.', true);
    quality.disabled = true;
    quality.options[0].text = 'Automática (nativa)';
    video.removeAttribute('src');
    while (video.firstChild) video.removeChild(video.firstChild);
    var nativeSource = document.createElement('source');
    nativeSource.type = 'application/x-mpegurl';
    nativeSource.src = source;
    nativeSource.onerror = function () {
      if (!live() || switching || !nativeMode || nativeFailed) return;
      nativeFailed = true;
      useHls(source, generation);
    };
    video.appendChild(nativeSource);
    video.load();
    attemptPlay();
  }
  function useHls(source, expected) {
    loadHls(function () {
      if (disposed || generation !== expected || !live() || source !== sourceUrl()) return;
      var Hls = window.Hls;
      try {
        if (!Hls || !Hls.isSupported()) {
          if ((nativeHls || legacyTV) && !nativeFailed) {
            useNative(source);
            return;
          }
          error('Este navegador no ofrece un reproductor HLS compatible.', 'LC-FORMATO');
          return;
        }
        nativeMode = false;
        quality.disabled = false;
        quality.options[0].text = 'Automática';
        hls = new Hls({
          enableWorker: typeof window.Worker === 'function',
          workerPath: legacyTV ? window.LocalcastHlsWorker : undefined,
          capLevelToPlayerSize: true,
          capLevelOnFPSDrop: true,
          startLevel: -1,
          lowLatencyMode: false,
          maxLiveSyncPlaybackRate: 1,
          backBufferLength: 2,
          liveSyncDurationCount: 2,
          liveMaxLatencyDurationCount: Infinity,
          maxBufferLength: 4,
          maxMaxBufferLength: 4,
        });
        hls.on(Hls.Events.MANIFEST_PARSED, function () {
          if (!hls) return;
          quality.options.length = 1;
          for (var i = 0; i < hls.levels.length; i++) {
            var option = document.createElement('option');
            option.value = String(i);
            option.text = hls.levels[i].height + 'p';
            quality.appendChild(option);
          }
          applyTracks();
          attemptPlay();
        });
        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, applyTracks);
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, applyTracks);
        hls.on(Hls.Events.CUES_PARSED, function (event, data) {
          for (var i = 0; i < data.cues.length; i++) {
            var cue = data.cues[i];
            if (cue.line === 'auto' || Number(cue.line) < 0) cue.line = -4;
          }
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, function (event, data) {
          if (hls && hls.levels[data.level])
            text(info, 'Emisión sincronizada · ' + hls.levels[data.level].height + 'p');
        });
        hls.on(Hls.Events.FRAG_CHANGED, function (event, data) {
          var frag = data.frag;
          if (frag.type !== 'main' || typeof frag.sn !== 'number') return;
          timeline =
            (typeof frag.programDateTime === 'number'
              ? (frag.programDateTime - 946684800000) / 1000
              : frag.sn * 2) - frag.start;
          timelineReady = true;
        });
        var recovered = false;
        hls.on(Hls.Events.ERROR, function (event, data) {
          if (!data.fatal || !hls) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
            recovered = true;
            hls.recoverMediaError();
          } else if ((nativeHls || legacyTV) && !nativeFailed) {
            hls.destroy();
            hls = null;
            useNative(source);
          } else
            error('No se pudo abrir el vídeo. Pulsa Volver a intentar.', 'LC-HLS-' + data.details);
        });
        hls.loadSource(source);
        hls.attachMedia(video);
      } catch (e) {
        if ((nativeHls || legacyTV) && !nativeFailed) useNative(source);
        else
          error(
            'El navegador no pudo iniciar el reproductor. ' + String(e.message || e),
            'LC-INICIO'
          );
      }
    });
  }
  function start(stream) {
    clearPlayer();
    generation = stream.generation;
    compatibilityStream = false;
    progressedAt = Date.now();
    previousVideoTime = -1;
    lastSeekAt = 0;
    legacyAudio = selectedAudio();
    nativeFailed = false;
    fatal = false;
    needsPlay = false;
    notice.hidden = true;
    retry.hidden = true;
    quality.options.length = 1;
    quality.value = '-1';
    chrome.hidden = false;
    details.hidden = false;
    showOverlay('Preparando vídeo…', 'Conectando con la señal de tu ordenador.', false);
    var source = sourceUrl();
    if (window.MediaSource || window.WebKitMediaSource) useHls(source, generation);
    else useNative(source);
  }
  function update(value) {
    failures = 0;
    var wasPaused = paused();
    state = value.stream;
    if (!state) {
      error('El servidor no ha enviado un estado válido.', 'LC-ESTADO');
      return;
    }
    text(title, state.channel ? state.channel.name : 'La emisión está en pausa.');
    text(document.getElementById('signal-label'), live() ? 'EN DIRECTO' : 'ESPERANDO SEÑAL');
    if (live() && state.generation) {
      if (
        generation !== state.generation ||
        (compatibilityStream && (legacyAudio !== selectedAudio() || (wasPaused && !paused())))
      )
        start(state);
      else {
        applyTracks();
        sync(false);
      }
    } else {
      if (generation) clearPlayer();
      chrome.hidden = true;
      details.hidden = true;
      showOverlay(
        'Esperando la próxima emisión',
        state.message || 'Selecciona contenido en el ordenador servidor.',
        false
      );
    }
  }
  function poll() {
    if (disposed || pollBusy) return;
    pollBusy = true;
    var request = new XMLHttpRequest();
    request.open('GET', '/view-api/status', true);
    request.timeout = 6000;
    request.onload = function () {
      pollBusy = false;
      try {
        if (request.status !== 200) throw new Error('HTTP ' + request.status);
        update(JSON.parse(request.responseText));
      } catch (e) {
        connectionFailed();
      }
    };
    request.onerror = request.ontimeout = function () {
      pollBusy = false;
      connectionFailed();
    };
    request.send();
  }
  function connectionFailed() {
    failures++;
    if (failures >= 3)
      showOverlay(
        'No se puede conectar con el servidor',
        'Comprueba que la emisión siga activa. Se volverá a intentar automáticamente.',
        false
      );
  }
  video.addEventListener('loadedmetadata', function () {
    if (nativeMode) {
      applyTracks();
      attemptPlay();
    }
  });
  video.addEventListener('playing', function () {
    needsPlay = false;
    fatal = false;
    notice.hidden = true;
    retry.hidden = true;
    overlay.hidden = true;
    wake();
  });
  video.addEventListener('play', function () {
    needsPlay = false;
    overlay.hidden = true;
    wake();
  });
  video.addEventListener('timeupdate', function () {
    if (Math.abs(video.currentTime - previousVideoTime) > 0.05) {
      progressedAt = Date.now();
      previousVideoTime = video.currentTime;
    }
  });
  video.addEventListener('seeking', function () {
    seeks++;
  });
  video.addEventListener('waiting', function () {
    waiting++;
  });
  function reportPlayback() {
    if (!live() || !generation || Date.now() - diagnosticAt < 5000) return;
    diagnosticAt = Date.now();
    try {
      var frames = video.webkitDecodedFrameCount || 0;
      if (video.getVideoPlaybackQuality) frames = video.getVideoPlaybackQuality().totalVideoFrames;
      var query =
        '?id=' +
        diagnosticId +
        '&generation=' +
        generation +
        '&mode=' +
        (nativeMode ? 'native' : 'hls') +
        '&time=' +
        video.currentTime +
        '&ready=' +
        video.readyState +
        '&seeking=' +
        (video.seeking ? '1' : '0') +
        '&bufferEnd=' +
        (video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0) +
        '&frames=' +
        frames +
        '&seeks=' +
        seeks +
        '&waiting=' +
        waiting +
        '&error=' +
        encodeURIComponent(fatal ? notice.textContent : '');
      var report = new XMLHttpRequest();
      report.open('GET', '/view-api/playback' + query, true);
      report.timeout = 3000;
      report.send();
    } catch (e) {
      /* Diagnostics must never interrupt playback. */
    }
  }
  video.addEventListener('pause', function () {
    if (!switching && live() && !paused() && !needsPlay && !fatal) attemptPlay();
  });
  video.addEventListener('ratechange', function () {
    if (video.playbackRate !== 1) video.playbackRate = 1;
  });
  video.addEventListener('volumechange', function () {
    volume.value = video.muted ? '0' : String(video.volume);
    mute.setAttribute(
      'aria-label',
      video.muted || video.volume === 0 ? 'Activar sonido' : 'Silenciar'
    );
    if (video.volume > 0) lastVolume = video.volume;
  });
  video.addEventListener('error', function () {
    if (switching || !live() || !generation) return;
    if (nativeMode && !nativeFailed) {
      nativeFailed = true;
      useHls(sourceUrl(), generation);
    } else if (!hls)
      error(
        'El dispositivo rechazó el formato de vídeo. Código ' +
          (video.error ? video.error.code : '?') +
          '.',
        'LC-VIDEO'
      );
  });
  if (video.textTracks && video.textTracks.addEventListener)
    video.textTracks.addEventListener('addtrack', applyTracks);
  playButton.onclick = function () {
    fatal = false;
    needsPlay = false;
    attemptPlay();
  };
  retry.onclick = function () {
    clearPlayer();
    fatal = false;
    notice.hidden = true;
    retry.hidden = true;
    poll();
  };
  document.getElementById('live-button').onclick = function () {
    sync(true);
    wake();
  };
  quality.onchange = function () {
    if (hls) hls.currentLevel = Number(quality.value);
    wake();
  };
  volume.oninput = volume.onchange = function () {
    video.volume = Number(volume.value);
    video.muted = false;
    wake();
  };
  mute.onclick = function () {
    if (video.volume === 0) {
      video.volume = lastVolume;
      video.muted = false;
    } else video.muted = !video.muted;
    wake();
  };
  function fullscreenActive() {
    return Boolean(
      viewportFullscreen ||
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.webkitIsFullScreen ||
      video.webkitDisplayingFullscreen
    );
  }
  function fullscreenChanged() {
    var button = document.getElementById('fullscreen');
    button.setAttribute(
      'aria-label',
      fullscreenActive() ? 'Salir de pantalla completa' : 'Pantalla completa'
    );
    button.title = fullscreenActive() ? 'Salir de pantalla completa' : 'Pantalla completa';
    wake();
  }
  document.addEventListener('fullscreenchange', fullscreenChanged);
  document.addEventListener('webkitfullscreenchange', fullscreenChanged);
  video.addEventListener('webkitbeginfullscreen', fullscreenChanged);
  video.addEventListener('webkitendfullscreen', fullscreenChanged);
  function expandViewport(active) {
    viewportFullscreen = active;
    var classes = document.body.className.replace(/(?:^|\s)tv-fullscreen(?=\s|$)/g, '');
    document.body.className = classes + (active ? ' tv-fullscreen' : '');
    fullscreenChanged();
  }
  document.getElementById('fullscreen').onclick = function () {
    try {
      var result;
      if (viewportFullscreen) expandViewport(false);
      else if (legacyTV && !fullscreenActive()) expandViewport(true);
      else if (fullscreenActive()) {
        if (document.exitFullscreen) result = document.exitFullscreen();
        else if (document.webkitExitFullscreen) result = document.webkitExitFullscreen();
        else if (document.webkitCancelFullScreen) result = document.webkitCancelFullScreen();
        else if (video.webkitExitFullscreen) video.webkitExitFullscreen();
      } else if (box.requestFullscreen) result = box.requestFullscreen();
      else if (box.webkitRequestFullscreen) result = box.webkitRequestFullscreen();
      else if (box.webkitRequestFullScreen) result = box.webkitRequestFullScreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      if (result && result.catch) result.catch(function () {});
    } catch (e) {}
  };
  document.addEventListener('keydown', function (event) {
    var code = event.keyCode || event.which;
    if (viewportFullscreen && (code === 27 || code === 8 || code === 461)) {
      event.preventDefault();
      event.stopPropagation();
      expandViewport(false);
    }
  });
  if (solo) {
    expandViewport(true);
    document.body.className += ' tv-solo';
    // One press anywhere starts the video and takes the browser's own bars away.
    surface.onclick = function () {
      if (needsPlay || video.paused) playButton.onclick();
      if (document.fullscreenElement || document.webkitFullscreenElement) return;
      try {
        var request = box.requestFullscreen || box.webkitRequestFullscreen;
        var result = request && request.call(box);
        if (result && result.catch) result.catch(function () {});
      } catch (e) {}
    };
  }
  surface.onmousemove = function () {
    wake();
  };
  surface.onmouseleave = function () {
    if (!held) wake(300);
  };
  surface.onmousedown = function () {
    keyboard = false;
    held = true;
    wake();
  };
  document.addEventListener('mouseup', function () {
    if (held) {
      held = false;
      wake();
    }
  });
  surface.ontouchstart = function () {
    held = true;
    wake();
  };
  surface.ontouchend = function () {
    held = false;
    wake();
  };
  surface.onkeydown = function () {
    keyboard = true;
    wake();
  };
  surface.onfocus = function () {
    keyboard = true;
    wake();
  };
  if (window.EventSource) {
    try {
      events = new EventSource('/view-api/events');
      events.onmessage = function (event) {
        try {
          update(JSON.parse(event.data));
          nextPoll = Date.now() + 15000;
        } catch (e) {
          error('No se pudo leer la información del servidor.', 'LC-DATOS');
        }
      };
      events.onerror = function () {
        nextPoll = 0;
        poll();
      };
    } catch (e) {
      events = null;
    }
  }
  var timer = setInterval(function () {
    if (
      nativeMode &&
      live() &&
      !paused() &&
      !needsPlay &&
      !fatal &&
      !nativeFailed &&
      Date.now() - progressedAt > 14000
    ) {
      nativeFailed = true;
      useHls(sourceUrl(), generation);
    }
    sync(false);
    reportPlayback();
    if (Date.now() >= nextPoll) {
      nextPoll = Date.now() + 2000;
      poll();
    }
  }, 1000);
  poll();
  window.addEventListener('pagehide', function () {
    disposed = true;
    clearInterval(timer);
    if (hideTimer) clearTimeout(hideTimer);
    if (events) events.close();
    clearPlayer();
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) window.location.reload();
  });
  window.addEventListener('error', function (event) {
    error(
      'El navegador no pudo completar la carga. ' + (event.message || 'Error de JavaScript.'),
      'LC-PAGINA'
    );
  });
})();
