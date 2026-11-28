// The catalogue's full screen player: on-screen controls, seeking, resuming and channel changes,
// on top of Samsung's AVPlay. Plain ES5 for the 2015 engine. Loads before catalog.js.
(function () {
  var STORE = 'localcast.progress';
  var KEPT = 100;
  var HIDE_AFTER = 5000;
  // Short presses move in small steps; keeping the key down makes them longer.
  var COMMIT_AFTER = 900;
  var LIST_ROWS = 9;
  var CODE = {
    back: 10009,
    ok: 13,
    left: 37,
    up: 38,
    right: 39,
    down: 40,
    playPause: 10252,
    play: 415,
    pause: 19,
    stop: 413,
    forward: 417,
    rewind: 412,
    channelUp: 427,
    channelDown: 428,
  };
  var root = document.getElementById('player');
  var video = null;
  var parts = null;

  // These buttons of the remote only reach the application once they are registered.
  var NAMES = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop'];
  NAMES = NAMES.concat(['MediaFastForward', 'MediaRewind', 'ChannelUp', 'ChannelDown']);
  function register(name) {
    try {
      tizen.tvinputdevice.registerKey(name);
    } catch (error) {
      /* The on-screen buttons do the same. */
    }
  }
  for (var n = 0; n < NAMES.length; n++) register(NAMES[n]);

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function two(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function clock(milliseconds) {
    var seconds = Math.max(0, Math.floor(milliseconds / 1000));
    var hours = Math.floor(seconds / 3600);
    return (
      (hours ? hours + ':' : '') + two(Math.floor(seconds / 60) % 60) + ':' + two(seconds % 60)
    );
  }

  // Where each film was left, in this television only. Keys never contain addresses.
  function readProgress() {
    try {
      return JSON.parse(localStorage.getItem(STORE)) || {};
    } catch (error) {
      return {};
    }
  }

  function writeProgress(all) {
    var ids = Object.keys(all).sort(function (a, b) {
      return all[b].t - all[a].t;
    });
    for (var i = KEPT; i < ids.length; i++) delete all[ids[i]];
    try {
      localStorage.setItem(STORE, JSON.stringify(all));
    } catch (error) {
      /* A full storage only means that this position is not remembered. */
    }
  }

  function saved(id) {
    var entry = readProgress()[id];
    return entry && entry.p > 0 ? entry : null;
  }

  function keep(id, position, duration) {
    // The first minute is not worth resuming and must not replace an earlier position.
    if (position < 60000) return;
    var all = readProgress();
    if (duration && position > duration * 0.95) delete all[id];
    else all[id] = { p: Math.floor(position), d: Math.floor(duration), t: Date.now() };
    writeProgress(all);
  }

  function drop(id) {
    var all = readProgress();
    delete all[id];
    writeProgress(all);
  }

  function quiet(action) {
    try {
      webapis.avplay[action]();
    } catch (error) {
      /* The player was already in that state. */
    }
  }

  function number(action) {
    try {
      var value = Number(webapis.avplay[action]());
      return value > 0 ? value : 0;
    } catch (error) {
      return 0;
    }
  }

  function item() {
    return video.items[video.index];
  }

  function save() {
    if (video && !video.live && video.ready && !video.seeking && !video.resumeAt)
      keep(item().id, video.position, video.duration);
  }

  function release() {
    clearTimeout(video.watchdog);
    clearTimeout(video.hideTimer);
    clearTimeout(video.seekTimer);
    clearTimeout(video.seekGuard);
    clearTimeout(video.noticeTimer);
    clearInterval(video.ticker);
    quiet('stop');
    quiet('close');
  }

  function build() {
    root.textContent = '';
    parts = { buttons: [] };
    parts.loading = element('div', 'loading');
    parts.loading.appendChild(element('div', 'spinner'));
    parts.status = element('p', 'status');
    parts.loading.appendChild(parts.status);
    root.appendChild(parts.loading);

    parts.osd = element('div', 'osd');
    var top = element('div', 'osd-top');
    parts.picture = element('img');
    parts.picture.alt = '';
    parts.picture.onerror = function () {
      parts.picture.style.display = 'none';
    };
    top.appendChild(parts.picture);
    parts.title = element('h2');
    top.appendChild(parts.title);
    parts.subtitle = element('p');
    top.appendChild(parts.subtitle);
    parts.osd.appendChild(top);

    var bottom = element('div', 'osd-bottom');
    parts.notice = element('p', 'notice');
    bottom.appendChild(parts.notice);
    parts.timeline = element('button', 'timeline');
    parts.timeline.type = 'button';
    var track = element('span', 'track');
    parts.fill = element('span', 'fill');
    track.appendChild(parts.fill);
    parts.timeline.appendChild(track);
    parts.time = element('span', 'time');
    parts.timeline.appendChild(parts.time);
    parts.timeline.addEventListener('click', function (event) {
      event.preventDefault();
      video.zone = 'bar';
      if (video.pending !== null) commit();
      else toggle();
      reveal();
    });
    bottom.appendChild(parts.timeline);
    parts.controls = element('div', 'controls');
    bottom.appendChild(parts.controls);
    parts.hint = element('p', 'hint');
    bottom.appendChild(parts.hint);
    parts.osd.appendChild(bottom);
    root.appendChild(parts.osd);

    parts.panel = element('div', 'panel');
    root.appendChild(parts.panel);
  }

  var ACTIONS = {
    back30: {
      label: 'Retroceder 30 s',
      run: function () {
        move(-30000);
      },
    },
    toggle: {
      label: 'Pausa',
      run: function () {
        toggle();
      },
    },
    forward30: {
      label: 'Adelantar 30 s',
      run: function () {
        move(30000);
      },
    },
    restart: {
      label: 'Desde el principio',
      run: function () {
        move(-Infinity);
      },
    },
    previous: {
      label: 'Canal anterior',
      run: function () {
        zap(-1);
      },
    },
    next: {
      label: 'Canal siguiente',
      run: function () {
        zap(1);
      },
    },
    channels: {
      label: 'Lista de canales',
      run: function () {
        openList();
      },
    },
    exit: {
      label: 'Salir',
      run: function () {
        leave();
      },
    },
  };

  function addButton(name, position) {
    var node = element('button', 'control', ACTIONS[name].label);
    node.type = 'button';
    node.setAttribute('data-action', name);
    node.addEventListener('click', function (event) {
      event.preventDefault();
      video.zone = 'buttons';
      video.button = position;
      reveal();
      ACTIONS[name].run();
    });
    parts.controls.appendChild(node);
    parts.buttons.push({ name: name, node: node });
  }

  function describe() {
    var current = item();
    parts.title.textContent = current.title;
    parts.subtitle.textContent =
      (video.live ? 'EN DIRECTO · ' : 'PELÍCULA · ') +
      video.folder +
      (video.live ? ' · ' + (video.index + 1) + ' de ' + video.items.length : '');
    var image = /^https?:\/\//i.test(current.image || '') ? current.image : '';
    parts.picture.style.display = image ? '' : 'none';
    if (image) parts.picture.src = image;
    parts.hint.textContent = video.live
      ? 'Arriba y abajo cambian de canal. Volver oculta los controles o sale.'
      : 'Izquierda y derecha buscan el minuto. OK pausa. Volver oculta los controles o sale.';
  }

  function times() {
    if (video.live) return;
    var shown = video.pending !== null ? video.pending : video.position;
    var part = video.duration ? Math.min(1, shown / video.duration) : 0;
    parts.fill.style.width = (part * 100).toFixed(2) + '%';
    var text = clock(shown) + (video.duration ? ' / ' + clock(video.duration) : '');
    if (video.pending !== null) text = 'Ir a ' + text;
    parts.time.textContent = text;
  }

  function labels() {
    for (var i = 0; i < parts.buttons.length; i++)
      if (parts.buttons[i].name === 'toggle')
        parts.buttons[i].node.textContent = video.paused ? 'Reanudar' : 'Pausa';
  }

  function aim() {
    if (!video.visible || video.listing !== null || video.failed) return;
    if (video.zone === 'bar') parts.timeline.focus();
    else parts.buttons[video.button].node.focus();
  }

  function hide() {
    clearTimeout(video.hideTimer);
    video.visible = false;
    parts.osd.style.display = 'none';
  }

  function waitToHide() {
    clearTimeout(video.hideTimer);
    var current = video;
    video.hideTimer = setTimeout(function () {
      if (video !== current) return;
      // Controls stay while paused, while choosing a minute and while still loading.
      if (video.paused || video.pending !== null || !video.ready) waitToHide();
      else if (video.listing === null && !video.failed) hide();
    }, HIDE_AFTER);
  }

  function reveal(zone) {
    if (!video.visible) {
      video.zone = zone || (video.live ? 'buttons' : 'bar');
      for (var i = 0; i < parts.buttons.length; i++)
        if (parts.buttons[i].name === 'toggle') video.button = i;
    }
    video.visible = true;
    parts.osd.style.display = 'block';
    labels();
    times();
    aim();
    waitToHide();
  }

  function busy(text) {
    parts.loading.style.display = text ? 'block' : 'none';
    parts.status.textContent = text;
  }

  function notice(text) {
    var current = video;
    clearTimeout(video.noticeTimer);
    parts.notice.textContent = text;
    video.noticeTimer = setTimeout(function () {
      if (video === current) parts.notice.textContent = '';
    }, 4000);
  }

  function toggle() {
    if (!video.ready) return;
    video.paused = !video.paused;
    quiet(video.paused ? 'pause' : 'play');
    save();
    labels();
  }

  function setPaused(paused) {
    if (video.ready && video.paused !== paused) toggle();
  }

  function limit(position) {
    var target = Math.max(0, position);
    return video.duration ? Math.min(target, Math.max(0, video.duration - 5000)) : target;
  }

  function seek(target) {
    var current = video;
    var before = video.position;
    var attempt = ++video.attempt;
    function settle(done) {
      if (video !== current || current.attempt !== attempt || !current.seeking) return;
      clearTimeout(current.seekGuard);
      current.seeking = false;
      if (done) current.resumeAt = 0;
      else {
        current.position = before;
        notice('Este vídeo no permite saltar.');
        times();
      }
    }
    video.seeking = true;
    video.position = target;
    clearTimeout(video.seekGuard);
    // Some old televisions never answer a seek.
    video.seekGuard = setTimeout(function () {
      settle(true);
    }, 10000);
    try {
      webapis.avplay.seekTo(
        Math.floor(target),
        function () {
          settle(true);
        },
        function () {
          settle(false);
        }
      );
    } catch (error) {
      try {
        var difference = Math.floor(target - before);
        webapis.avplay[difference < 0 ? 'jumpBackward' : 'jumpForward'](Math.abs(difference));
        settle(true);
      } catch (jump) {
        settle(false);
      }
    }
    times();
  }

  function commit() {
    clearTimeout(video.seekTimer);
    var target = video.pending;
    video.pending = null;
    if (target !== null && video.ready) seek(target);
  }

  // The minute being chosen is shown first and jumped to once the keys are quiet.
  function move(amount) {
    if (!video.ready || video.live) return;
    var from = video.pending !== null ? video.pending : video.position;
    video.pending = limit(from + amount);
    clearTimeout(video.seekTimer);
    var current = video;
    video.seekTimer = setTimeout(function () {
      if (video === current) commit();
    }, COMMIT_AFTER);
    times();
  }

  function nudge(direction) {
    var now = Date.now();
    video.repeats = now - video.nudged < 700 ? video.repeats + 1 : 0;
    video.nudged = now;
    var step = video.repeats < 4 ? 10000 : video.repeats < 10 ? 30000 : 60000;
    move(direction * step);
  }

  function closeList() {
    video.listing = null;
    parts.panel.style.display = 'none';
  }

  function drawList() {
    var total = video.items.length;
    var first = Math.max(0, Math.min(video.listing - 4, total - LIST_ROWS));
    parts.panel.textContent = '';
    parts.panel.appendChild(element('h3', '', video.folder));
    var chosen = null;
    function add(position) {
      var text = position + 1 + '. ' + video.items[position].title;
      var node = element('button', position === video.index ? 'channel current' : 'channel', text);
      node.type = 'button';
      node.addEventListener('click', function (event) {
        event.preventDefault();
        pick(position);
      });
      parts.panel.appendChild(node);
      if (position === video.listing) chosen = node;
    }
    for (var i = first; i < Math.min(total, first + LIST_ROWS); i++) add(i);
    parts.panel.style.display = 'block';
    if (chosen) chosen.focus();
  }

  function openList() {
    hide();
    video.listing = video.index;
    drawList();
  }

  function pick(position) {
    var same = position === video.index && !video.failed;
    closeList();
    if (same) reveal();
    else start(position, 0);
  }

  function zap(step) {
    var total = video.items.length;
    if (total < 2) return;
    start((video.index + step + total) % total, 0);
  }

  function fail(current, error) {
    if (video !== current || current.failed) return;
    var reason = String((error && (error.name || error.message)) || error || 'error desconocido');
    save();
    var resume = current.resumeAt || current.position;
    current.failed = true;
    current.ready = false;
    release();
    document.body.className = 'preparing';
    busy('');
    hide();
    closeList();
    parts.panel.className = 'panel failure';
    parts.panel.textContent = '';
    parts.panel.appendChild(element('h3', '', 'No se pudo reproducir'));
    parts.panel.appendChild(element('p', '', item().title));
    parts.panel.appendChild(
      element(
        'p',
        'reason',
        reason.replace(/https?:\/\/\S+/g, '[dirección]') +
          '. Si el PC está emitiendo contenido del proveedor, detén la emisión del PC y espera un minuto.'
      )
    );
    function choice(action, text, run) {
      var node = element('button', 'control', text);
      node.type = 'button';
      node.setAttribute('data-action', action);
      node.addEventListener('click', function (event) {
        event.preventDefault();
        run();
      });
      parts.panel.appendChild(node);
      return node;
    }
    var retry = choice('retry', 'Reintentar', function () {
      start(video.index, video.live ? 0 : resume);
    });
    var back = choice('back', 'Volver', leave);
    current.choices = [retry, back];
    current.choice = 0;
    parts.panel.style.display = 'block';
    retry.focus();
  }

  function completed(current) {
    if (video !== current) return;
    if (current.live) fail(current, 'la señal terminó');
    else if (current.duration && current.position < current.duration * 0.95)
      fail(current, 'el vídeo se cortó antes de terminar');
    else {
      drop(item().id);
      current.ready = false;
      leave();
    }
  }

  function tick(current) {
    if (video !== current || !current.ready || current.seeking) return;
    var position = number('getCurrentTime');
    if (position) current.position = position;
    if (!current.duration) current.duration = number('getDuration');
    if (current.visible) times();
    if (Date.now() - current.savedAt > 10000) {
      current.savedAt = Date.now();
      save();
    }
  }

  function start(index, from) {
    var previous = video;
    if (!previous.failed && previous.opened) {
      save();
      release();
    }
    video = {
      live: previous.live,
      items: previous.items,
      folder: previous.folder,
      onExit: previous.onExit,
      index: index,
      opened: true,
      ready: false,
      failed: false,
      paused: false,
      visible: false,
      zone: 'buttons',
      button: 0,
      position: from,
      duration: 0,
      pending: null,
      seeking: false,
      resumeAt: from,
      attempt: 0,
      repeats: 0,
      nudged: 0,
      listing: null,
      savedAt: Date.now(),
    };
    var current = video;
    build();
    var shown = video.live
      ? ['previous', 'toggle', 'next', 'channels', 'exit']
      : ['back30', 'toggle', 'forward30', 'restart', 'exit'];
    for (var i = 0; i < shown.length; i++) addButton(shown[i], i);
    parts.timeline.style.display = video.live ? 'none' : '';
    parts.panel.style.display = 'none';
    describe();
    root.style.display = 'block';
    document.body.className = 'preparing';
    busy('Preparando el vídeo…');
    reveal();
    try {
      webapis.avplay.open(item().url);
      webapis.avplay.setDisplayRect(0, 0, 1920, 1080);
      webapis.avplay.setListener({
        onbufferingstart: function () {
          if (video === current && !current.failed) busy('Cargando…');
        },
        onbufferingprogress: function (percent) {
          if (video === current && !current.failed) busy('Cargando… ' + percent + ' %');
        },
        onbufferingcomplete: function () {
          if (video === current) busy('');
        },
        onerror: function (error) {
          fail(current, error);
        },
        onstreamcompleted: function () {
          completed(current);
        },
      });
      current.watchdog = setTimeout(function () {
        fail(current, 'el televisor no empezó a reproducir');
      }, 45000);
      webapis.avplay.prepareAsync(
        function () {
          if (video !== current || current.failed) return;
          clearTimeout(current.watchdog);
          try {
            webapis.avplay.play();
          } catch (error) {
            fail(current, error);
            return;
          }
          current.ready = true;
          current.duration = number('getDuration');
          current.ticker = setInterval(function () {
            tick(current);
          }, 500);
          busy('');
          document.body.className = 'playing';
          if (!current.live && current.resumeAt) seek(limit(current.resumeAt));
          else current.resumeAt = 0;
          times();
          waitToHide();
        },
        function (error) {
          fail(current, error);
        }
      );
    } catch (error) {
      fail(current, error);
    }
  }

  function leave() {
    if (!video) return;
    var closing = video;
    save();
    if (!closing.failed) release();
    video = null;
    root.textContent = '';
    root.style.display = 'none';
    document.body.className = '';
    closing.onExit(closing.index);
  }

  /**
   * session: { live, items: [{ id, title, image, url }], index, folder, from, onExit(index) }.
   * "from" is where a film starts, in milliseconds.
   */
  function open(session) {
    video = {
      live: session.live,
      items: session.items,
      folder: session.folder,
      onExit: session.onExit,
      opened: false,
      failed: false,
    };
    start(session.index, session.from || 0);
  }

  function failureKey(code) {
    if (code === CODE.back || code === CODE.stop) leave();
    else if (code === CODE.ok) video.choices[video.choice].click();
    else if (code >= CODE.left && code <= CODE.down) {
      video.choice = 1 - video.choice;
      video.choices[video.choice].focus();
    } else if (video.live && code === CODE.channelUp) zap(1);
    else if (video.live && code === CODE.channelDown) zap(-1);
  }

  function listKey(code) {
    var total = video.items.length;
    if (code === CODE.up || code === CODE.down) {
      video.listing = (video.listing + (code === CODE.up ? -1 : 1) + total) % total;
      drawList();
    } else if (code === CODE.channelUp || code === CODE.channelDown) {
      var step = code === CODE.channelUp ? -LIST_ROWS : LIST_ROWS;
      video.listing = Math.max(0, Math.min(total - 1, video.listing + step));
      drawList();
    } else if (code === CODE.ok) pick(video.listing);
    else if (code === CODE.back || code === CODE.left) {
      closeList();
      reveal();
    } else if (code === CODE.stop) leave();
  }

  function mediaKey(code) {
    if (code === CODE.playPause) toggle();
    else if (code === CODE.play) setPaused(false);
    else if (code === CODE.pause) setPaused(true);
    else if (code === CODE.forward || code === CODE.rewind) {
      reveal('bar');
      if (!video.live) nudge(code === CODE.forward ? 1 : -1);
    } else return false;
    reveal();
    return true;
  }

  function arrowKey(code) {
    var vertical = code === CODE.up || code === CODE.down;
    if (!video.visible) {
      if (video.live) {
        if (vertical) zap(code === CODE.up ? 1 : -1);
        else reveal();
      } else if (vertical) reveal(code === CODE.up ? 'bar' : 'buttons');
      else {
        reveal('bar');
        nudge(code === CODE.right ? 1 : -1);
      }
      return;
    }
    if (video.zone === 'bar') {
      if (code === CODE.down) video.zone = 'buttons';
      else if (!vertical) nudge(code === CODE.right ? 1 : -1);
    } else if (!vertical) {
      var count = parts.buttons.length;
      video.button = (video.button + (code === CODE.right ? 1 : -1) + count) % count;
    } else if (video.live) {
      zap(code === CODE.up ? 1 : -1);
      return;
    } else if (code === CODE.up) video.zone = 'bar';
    reveal();
  }

  function key(code) {
    if (!video) return;
    if (video.failed) failureKey(code);
    else if (video.listing !== null) listKey(code);
    else if (code === CODE.back) {
      if (video.pending !== null) {
        clearTimeout(video.seekTimer);
        video.pending = null;
        times();
      } else if (video.visible && video.ready) hide();
      else leave();
    } else if (code === CODE.stop) leave();
    else if (video.live && (code === CODE.channelUp || code === CODE.channelDown))
      zap(code === CODE.channelUp ? 1 : -1);
    else if (video.live && !video.ready && (code === CODE.up || code === CODE.down))
      // A channel that is taking too long can be skipped.
      zap(code === CODE.up ? 1 : -1);
    else if (!video.ready) return;
    else if (code >= CODE.left && code <= CODE.down) arrowKey(code);
    else if (code === CODE.ok) {
      if (!video.visible) {
        if (!video.live) toggle();
        reveal(video.live ? 'buttons' : 'bar');
      } else if (video.zone === 'bar') {
        if (video.pending !== null) commit();
        else toggle();
        reveal();
      } else {
        reveal();
        ACTIONS[parts.buttons[video.button].name].run();
      }
    } else mediaKey(code);
  }

  window.LocalcastPlayer = {
    open: open,
    key: key,
    active: function () {
      return Boolean(video);
    },
    clock: clock,
    saved: saved,
    forget: function () {
      localStorage.removeItem(STORE);
    },
  };
})();
