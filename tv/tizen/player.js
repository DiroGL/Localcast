// The catalogue's full screen player: on-screen controls, seeking, resuming and channel changes,
// on top of Samsung's AVPlay. Plain ES5 for the 2015 engine. Loads before catalog.js.
(function () {
  var STORE = 'localcast.progress';
  var KEPT = 100;
  var HIDE_AFTER = 5000;
  // Short presses move in small steps; keeping the key down makes them longer.
  var COMMIT_AFTER = 900;
  var LIST_ROWS = 9;
  var CAST_ROWS = 8;
  var CAST_COLUMNS = 3;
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
  // Fixed drawings of this application; nothing from the provider is ever read as markup.
  var SHAPES = {
    play: '<path d="M16 10 40 24 16 38z"/>',
    pause: '<path d="M14 11h7v26h-7zM27 11h7v26h-7z"/>',
    previous: '<path d="M11 11h6v26h-6zM39 11 19 24l20 13z"/>',
    next: '<path d="M31 11h6v26h-6zM9 11l20 13L9 37z"/>',
    back10:
      '<path d="M15 11a18 18 0 1 1-8 15" fill="none" stroke="currentColor" stroke-width="4"/>' +
      '<path d="M18 2 8 11l11 7z"/>' +
      '<text x="24" y="31" text-anchor="middle" font-size="15" font-weight="bold">10</text>',
    forward10:
      '<path d="M33 11a18 18 0 1 0 8 15" fill="none" stroke="currentColor" stroke-width="4"/>' +
      '<path d="m30 2 10 9-11 7z"/>' +
      '<text x="24" y="31" text-anchor="middle" font-size="15" font-weight="bold">10</text>',
    back: '<path d="M22 8 6 24l16 16 4.5-4.5L18 27h24v-6H18l8.500-8.500z"/>',
    start: '<path d="M11 11h6v26h-6zM39 11 19 24l20 13z"/>',
    following: '<path d="M31 11h6v26h-6zM9 11l20 13L9 37z"/>',
    cast:
      '<circle cx="18" cy="16" r="7"/><path d="M5 39c0-8 6-12 13-12s13 4 13 12z"/>' +
      '<circle cx="34" cy="19" r="5"/><path d="M33 28c6 0 11 4 11 11H34c0-4-1-8-4-10z"/>',
    add: '<path d="M21 9h6v12h12v6H27v12h-6V27H9v-6h12z"/>',
    added: '<path d="m7 25 5-5 8 8 16-16 5 5-21 21z"/>',
    channels:
      '<path d="M7 11h6v5H7zm10 0h24v5H17zM7 22h6v5H7zm10 0h24v5H17zM7 33h6v5H7zm10 0h24v5H17z"/>',
    tracks:
      '<path d="M6 9h36v26H24l-10 8v-8H6z" fill="none" stroke="currentColor" stroke-width="4"/>' +
      '<path d="M13 18h10v4H13zm14 0h8v4h-8zM13 26h6v4h-6zm10 0h12v4H23z"/>',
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

  /** "long" always shows the hours, so that both ends of the bar read alike. */
  function clock(milliseconds, long) {
    var seconds = Math.max(0, Math.floor(milliseconds / 1000));
    var hours = Math.floor(seconds / 3600);
    return (
      (hours || long ? hours + ':' : '') +
      two(Math.floor(seconds / 60) % 60) +
      ':' +
      two(seconds % 60)
    );
  }

  // Where each title was left, in this television only. Keys never contain addresses.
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
    return video.session.items[video.index];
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
    clearTimeout(video.subsTimer);
    clearInterval(video.ticker);
    quiet('stop');
    quiet('close');
  }

  function build() {
    root.textContent = '';
    parts = { pills: [], main: [] };
    parts.loading = element('div', 'loading');
    parts.loading.appendChild(element('div', 'spinner'));
    parts.status = element('p', 'status');
    parts.loading.appendChild(parts.status);
    root.appendChild(parts.loading);

    parts.osd = element('div', 'osd');
    var top = element('div', 'osd-top');
    parts.back = element('button', 'back');
    parts.back.type = 'button';
    parts.back.setAttribute('data-action', 'exit');
    parts.back.setAttribute('aria-label', 'Salir');
    parts.back.innerHTML = '<svg viewBox="0 0 48 48">' + SHAPES.back + '</svg>';
    parts.back.addEventListener('click', function (event) {
      event.preventDefault();
      leave();
    });
    top.appendChild(parts.back);
    parts.picture = element('img');
    parts.picture.alt = '';
    parts.picture.onerror = function () {
      parts.picture.style.display = 'none';
    };
    top.appendChild(parts.picture);
    parts.osd.appendChild(top);

    var bottom = element('div', 'osd-bottom');
    parts.guide = element('div', 'guide');
    parts.onWhen = element('p', 'guide-when');
    parts.onTitle = element('p', 'guide-title');
    parts.onBar = element('span', 'guide-bar');
    parts.onDone = element('span', 'guide-done');
    parts.onBar.appendChild(parts.onDone);
    parts.onPlot = element('p', 'guide-plot');
    parts.onNext = element('p', 'guide-next');
    var rows = [parts.onWhen, parts.onTitle, parts.onBar, parts.onPlot, parts.onNext];
    for (var i = 0; i < rows.length; i++) parts.guide.appendChild(rows[i]);
    bottom.appendChild(parts.guide);
    parts.notice = element('p', 'notice');
    bottom.appendChild(parts.notice);
    parts.timeline = element('button', 'timeline');
    parts.timeline.type = 'button';
    parts.time = element('span', 'time');
    var track = element('span', 'track');
    parts.fill = element('span', 'fill');
    parts.knob = element('span', 'knob');
    track.appendChild(parts.fill);
    track.appendChild(parts.knob);
    track.appendChild(parts.time);
    parts.timeline.appendChild(track);
    parts.total = element('span', 'total');
    parts.timeline.appendChild(parts.total);
    parts.timeline.addEventListener('click', function (event) {
      event.preventDefault();
      video.glance = false;
      video.zone = 'bar';
      if (video.pending !== null) commit();
      else toggle();
      reveal();
    });
    bottom.appendChild(parts.timeline);
    // Under the bar: what drives the video, what it is, and everything else.
    var strip = element('div', 'bar-row');
    parts.controls = element('div', 'controls');
    strip.appendChild(parts.controls);
    var playing = element('div', 'now-playing');
    parts.title = element('h2');
    playing.appendChild(parts.title);
    parts.subtitle = element('p');
    playing.appendChild(parts.subtitle);
    strip.appendChild(playing);
    parts.pillRow = element('div', 'pills');
    strip.appendChild(parts.pillRow);
    bottom.appendChild(strip);
    parts.osd.appendChild(bottom);
    root.appendChild(parts.osd);
    // The text of the chosen subtitles, which the application has to draw itself.
    parts.subs = element('div', 'subtitles');
    root.appendChild(parts.subs);

    parts.panel = element('div', 'panel');
    root.appendChild(parts.panel);
  }

  var ACTIONS = {
    back10: {
      label: 'Retroceder 10 s',
      icon: 'back10',
      run: function () {
        move(-10000);
      },
    },
    toggle: {
      label: 'Pausa',
      icon: 'pause',
      run: function () {
        toggle();
      },
    },
    forward10: {
      label: 'Adelantar 10 s',
      icon: 'forward10',
      run: function () {
        move(10000);
      },
    },
    previous: {
      label: 'Canal anterior',
      icon: 'previous',
      run: function () {
        zap(-1);
      },
    },
    next: {
      label: 'Canal siguiente',
      icon: 'next',
      run: function () {
        zap(1);
      },
    },
    tracks: {
      label: 'Audio y subtítulos',
      icon: 'tracks',
      run: function () {
        openTracks();
      },
    },
    restart: {
      label: 'Desde el principio',
      icon: 'start',
      run: function () {
        move(-Infinity);
      },
    },
    following: {
      label: 'Siguiente episodio',
      icon: 'following',
      run: function () {
        following();
      },
    },
    cast: {
      label: 'Reparto',
      icon: 'cast',
      run: function () {
        openCast();
      },
    },
    favorite: {
      label: 'Añadir a favoritos',
      icon: 'add',
      run: function () {
        video.session.favorite.toggle(item());
        labels();
      },
    },
    channels: {
      label: 'Lista de canales',
      icon: 'channels',
      run: function () {
        openList();
      },
    },
  };

  function shownPills() {
    return parts.pills.filter(function (entry) {
      return entry.node.style.display !== 'none';
    });
  }

  function addButton(name, group) {
    var round = group === 'main';
    var node = element('button', round ? 'control ' + name : 'pill');
    node.type = 'button';
    node.setAttribute('data-action', name);
    var entry = { name: name, node: node };
    node.addEventListener('click', function (event) {
      event.preventDefault();
      video.glance = false;
      video.zone = group;
      var list = group === 'main' ? parts.main : shownPills();
      video[group === 'main' ? 'button' : 'pill'] = list.indexOf(entry);
      reveal();
      ACTIONS[name].run();
    });
    if (round) {
      parts.controls.appendChild(node);
      parts.main.push(entry);
    } else {
      entry.drawing = element('span', 'drawing');
      entry.caption = element('span', 'caption');
      node.appendChild(entry.drawing);
      node.appendChild(entry.caption);
      parts.pillRow.appendChild(node);
      parts.pills.push(entry);
      face(entry, ACTIONS[name].icon, ACTIONS[name].label);
    }
    return entry;
  }

  function face(entry, icon, label) {
    if (entry.icon !== icon) {
      entry.icon = icon;
      entry.drawing.innerHTML = '<svg viewBox="0 0 48 48">' + SHAPES[icon] + '</svg>';
    }
    entry.caption.textContent = label;
    entry.node.setAttribute('aria-label', label);
  }

  function pillNamed(name) {
    for (var i = 0; i < parts.pills.length; i++)
      if (parts.pills[i].name === name) return parts.pills[i];
    return null;
  }

  // A button that appears late does not move the cursor from the one it was on.
  function showPill(name) {
    var entry = pillNamed(name);
    if (!entry) return null;
    var before = shownPills();
    var chosen = video.zone === 'pills' ? before[video.pill] : null;
    entry.node.style.display = '';
    if (chosen) video.pill = shownPills().indexOf(chosen);
    return entry;
  }

  function picture(entry, icon, label) {
    if (entry.icon !== icon) {
      entry.icon = icon;
      entry.node.innerHTML = '<svg viewBox="0 0 48 48">' + SHAPES[icon] + '</svg>';
    }
    entry.node.setAttribute('aria-label', label);
    entry.node.title = label;
  }

  function labels() {
    for (var i = 0; i < parts.main.length; i++) {
      var entry = parts.main[i];
      var action = ACTIONS[entry.name];
      if (entry.name !== 'toggle') picture(entry, action.icon, action.label);
      else if (video.paused) picture(entry, 'play', 'Reanudar');
      else picture(entry, 'pause', 'Pausa');
    }
    var favorite = pillNamed('favorite');
    if (!favorite) return;
    var marked = video.session.favorite.has(item());
    face(favorite, marked ? 'added' : 'add', marked ? 'Quitar de favoritos' : 'Añadir a favoritos');
  }

  function describe() {
    var session = video.session;
    var current = item();
    parts.title.textContent = current.title;
    var kind = video.live ? 'EN DIRECTO' : session.episodes ? 'SERIE' : 'PELÍCULA';
    parts.subtitle.textContent = kind + ' · ' + session.folder;
    // The picture of a channel tells it apart at a glance; a film needs only its name.
    var wanted = video.live && /^https?:\/\//i.test(current.image || '');
    parts.picture.style.display = wanted ? '' : 'none';
    if (wanted) parts.picture.src = current.image;
  }

  function times() {
    if (video.live) return;
    var shown = video.pending !== null ? video.pending : video.position;
    var part = video.duration ? Math.min(1, shown / video.duration) : 0;
    var width = (part * 100).toFixed(2) + '%';
    parts.fill.style.width = width;
    parts.knob.style.left = width;
    parts.time.style.left = width;
    var long = video.duration >= 3600000;
    var text = clock(shown, long);
    parts.time.textContent = video.pending !== null ? 'Ir a ' + text : text;
    parts.total.textContent = video.duration ? clock(video.duration, long) : '--:--';
  }

  // What is on this channel, since when and until when, and what comes after it.
  function drawGuide() {
    var wanted = video.live && video.session.guide;
    parts.guide.style.display = wanted ? '' : 'none';
    if (!wanted) return;
    video.guideAt = Date.now();
    var data = video.programmes;
    var found = data ? LocalcastGuide.around(data.list, Date.now()) : {};
    var on = found.now;
    var next = found.next;
    var title = on ? on.title : '';
    if (!data) title = 'Buscando la guía…';
    else if (!data.ok) title = 'No se pudo obtener la guía.';
    else if (!on) title = 'El proveedor no da guía de lo que se emite ahora.';
    parts.onWhen.textContent = on ? 'AHORA · ' + LocalcastGuide.span(on) : '';
    parts.onTitle.textContent = title;
    parts.onTitle.className = on ? 'guide-title' : 'guide-title missing';
    parts.onBar.style.display = on ? '' : 'none';
    if (on)
      parts.onDone.style.width =
        Math.round(((Date.now() - on.start) / (on.end - on.start)) * 100) + '%';
    parts.onPlot.textContent = on ? on.description : '';
    parts.onNext.textContent = next
      ? 'Después · ' + LocalcastGuide.span(next) + ' · ' + next.title
      : '';
  }

  function findGuide(current) {
    if (!current.live || !current.session.guide || current.asking) return;
    current.asking = true;
    current.session.guide(current.session.items[current.index], function (list, ok) {
      current.asking = false;
      if (video !== current || current.failed) return;
      current.programmes = { list: list, ok: ok };
      drawGuide();
    });
  }

  function aim() {
    if (!video.visible || panelOpen() || video.failed) return;
    if (video.zone === 'bar') parts.timeline.focus();
    else if (video.zone === 'back') parts.back.focus();
    else if (video.zone === 'main') parts.main[video.button].node.focus();
    else shownPills()[video.pill].node.focus();
  }

  function hide() {
    clearTimeout(video.hideTimer);
    video.visible = false;
    parts.osd.style.display = 'none';
    parts.subs.className = 'subtitles';
  }

  function panelOpen() {
    return video.listing !== null || video.casting !== null || video.picking !== null;
  }

  function waitToHide() {
    clearTimeout(video.hideTimer);
    var current = video;
    video.hideTimer = setTimeout(function () {
      if (video !== current) return;
      // Controls stay while paused, while choosing a minute and while still loading.
      if (video.paused || video.pending !== null || !video.ready) waitToHide();
      else if (!panelOpen() && !video.failed) hide();
    }, HIDE_AFTER);
  }

  function reveal(zone) {
    if (!video.visible) {
      video.zone = zone || 'main';
      video.button = 0;
      video.pill = 0;
    }
    video.visible = true;
    parts.osd.style.display = 'block';
    // The subtitles move out of the way of the controls.
    parts.subs.className = 'subtitles raised';
    labels();
    times();
    // The guide kept for this channel says by itself when it has to be asked again.
    if (video.ready) findGuide(video);
    drawGuide();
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

  function closePanel() {
    video.listing = null;
    video.casting = null;
    video.picking = null;
    parts.panel.style.display = 'none';
  }

  function drawList() {
    var items = video.session.items;
    var first = Math.max(0, Math.min(video.listing - 4, items.length - LIST_ROWS));
    parts.panel.className = 'panel';
    parts.panel.textContent = '';
    parts.panel.appendChild(element('h3', '', video.session.folder));
    var chosen = null;
    function add(position) {
      var text = position + 1 + '. ' + items[position].title;
      var node = element('button', position === video.index ? 'channel current' : 'channel', text);
      node.type = 'button';
      node.addEventListener('click', function (event) {
        event.preventDefault();
        pick(position);
      });
      parts.panel.appendChild(node);
      if (position === video.listing) chosen = node;
    }
    for (var i = first; i < Math.min(items.length, first + LIST_ROWS); i++) add(i);
    parts.panel.style.display = 'block';
    if (chosen) chosen.focus();
  }

  function openList() {
    hide();
    video.listing = video.index;
    drawList();
  }

  function drawCast() {
    var names = video.cast;
    parts.panel.className = 'panel cast';
    parts.panel.textContent = '';
    parts.panel.appendChild(element('h3', '', 'Reparto (' + names.length + ')'));
    var first = video.casting * CAST_COLUMNS;
    var last = Math.min(names.length, first + CAST_ROWS * CAST_COLUMNS);
    for (var i = first; i < last; i++) parts.panel.appendChild(element('span', 'person', names[i]));
    var close = element('button', 'pill', 'Cerrar');
    close.type = 'button';
    close.addEventListener('click', function (event) {
      event.preventDefault();
      closePanel();
      reveal();
    });
    parts.panel.appendChild(close);
    parts.panel.style.display = 'block';
    close.focus();
  }

  function openCast() {
    if (!video.cast) return;
    hide();
    video.casting = 0;
    drawCast();
  }

  function language(track) {
    try {
      var extra = JSON.parse(track.extra_info);
      return String(extra.language || extra.track_lang || '')
        .replace(/^\s+|\s+$/g, '')
        .slice(0, 30);
    } catch (error) {
      return '';
    }
  }

  // There is only something to choose with a second voice or with any subtitles.
  function findTracks(current) {
    var found;
    try {
      found = webapis.avplay.getTotalTrackInfo();
    } catch (error) {
      return;
    }
    var audio = [];
    var text = [];
    for (var i = 0; found && i < found.length; i++) {
      var track = found[i];
      if (track.type === 'AUDIO') audio.push(track);
      else if (track.type === 'TEXT') text.push(track);
    }
    if (audio.length < 2 && !text.length) return;
    var choices = [];
    function add(type, track, label) {
      choices.push({ type: type, track: track, label: label });
    }
    if (audio.length > 1)
      for (var a = 0; a < audio.length; a++)
        add('AUDIO', audio[a], 'Audio ' + (a + 1) + ' ' + language(audio[a]));
    if (text.length) {
      add('TEXT', null, 'Sin subtítulos');
      for (var s = 0; s < text.length; s++)
        add('TEXT', text[s], 'Subtítulos ' + (s + 1) + ' ' + language(text[s]));
    }
    current.tracks = choices;
    showPill('tracks');
  }

  function drawTracks() {
    parts.panel.className = 'panel';
    parts.panel.textContent = '';
    parts.panel.appendChild(element('h3', '', 'Audio y subtítulos'));
    var first = Math.max(0, Math.min(video.picking - 4, video.tracks.length - LIST_ROWS));
    var chosen = null;
    function add(position) {
      var choice = video.tracks[position];
      var current = choice.type === 'AUDIO' ? video.audio : video.subtitle;
      var on = (choice.track ? choice.track.index : null) === current;
      var node = element('button', on ? 'channel current' : 'channel', choice.label);
      node.type = 'button';
      node.addEventListener('click', function (event) {
        event.preventDefault();
        selectTrack(position);
      });
      parts.panel.appendChild(node);
      if (position === video.picking) chosen = node;
    }
    for (var i = first; i < Math.min(video.tracks.length, first + LIST_ROWS); i++) add(i);
    parts.panel.style.display = 'block';
    if (chosen) chosen.focus();
  }

  function openTracks() {
    if (!video.tracks) return;
    hide();
    video.picking = 0;
    drawTracks();
  }

  function selectTrack(position) {
    var choice = video.tracks[position];
    closePanel();
    // The television only changes tracks while the video runs.
    setPaused(false);
    try {
      if (choice.type === 'AUDIO') {
        webapis.avplay.setSelectTrack('AUDIO', choice.track.index);
        video.audio = choice.track.index;
      } else if (choice.track) {
        webapis.avplay.setSelectTrack('TEXT', choice.track.index);
        webapis.avplay.setSilentSubtitle(false);
        video.subtitle = choice.track.index;
      } else {
        video.subtitle = null;
        parts.subs.textContent = '';
        webapis.avplay.setSilentSubtitle(true);
      }
      reveal();
    } catch (error) {
      reveal();
      notice('El televisor no ha podido hacer ese cambio.');
    }
  }

  // Only words are drawn; whatever markup they bring is dropped.
  function subtitle(current, duration, words, type) {
    if (video !== current || current.subtitle === null || String(type) === '1') return;
    clearTimeout(current.subsTimer);
    parts.subs.textContent = String(words || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, '');
    current.subsTimer = setTimeout(
      function () {
        if (video === current) parts.subs.textContent = '';
      },
      Number(duration) > 0 ? Number(duration) : 3000
    );
  }

  function trackKey(code) {
    var total = video.tracks.length;
    if (code === CODE.up || code === CODE.down) {
      video.picking = (video.picking + (code === CODE.up ? -1 : 1) + total) % total;
      drawTracks();
    } else if (code === CODE.ok) selectTrack(video.picking);
    else if (code === CODE.back || code === CODE.left) {
      closePanel();
      reveal();
    } else if (code === CODE.stop) leave();
  }

  // The names are asked for once the picture is on; the button appears only if there are any.
  function findCast(current) {
    if (!current.session.cast) return;
    current.session.cast(current.session.items[current.index], function (names) {
      if (video !== current || current.failed || !names.length) return;
      current.cast = names;
      var entry = showPill('cast');
      if (entry) face(entry, 'cast', 'Reparto (' + names.length + ')');
    });
  }

  function pick(position) {
    var same = position === video.index && !video.failed;
    closePanel();
    if (same) reveal();
    else start(position, 0);
  }

  function zap(step) {
    var total = video.session.items.length;
    if (total < 2) return;
    start((video.index + step + total) % total, 0);
  }

  function following() {
    var next = video.index + 1;
    if (next >= video.session.items.length) {
      notice('Es el último episodio de la temporada.');
      return;
    }
    var watched = saved(video.session.items[next].id);
    start(next, watched ? watched.p : 0);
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
    closePanel();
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
      var node = element('button', 'choice', text);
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
      if (current.session.episodes && current.index + 1 < current.session.items.length) following();
      else leave();
    }
  }

  function tick(current) {
    if (video !== current || !current.ready || current.seeking) return;
    var position = number('getCurrentTime');
    if (position) current.position = position;
    if (!current.duration) current.duration = number('getDuration');
    if (current.visible) {
      times();
      if (Date.now() - current.guideAt > 15000) drawGuide();
    }
    if (Date.now() - current.savedAt > 10000) {
      current.savedAt = Date.now();
      save();
    }
  }

  function addControls() {
    var session = video.session;
    var pills;
    if (video.live) pills = ['tracks', 'channels', 'favorite'];
    else if (session.episodes) pills = ['tracks', 'cast', 'following', 'restart'];
    else pills = ['tracks', 'cast', 'restart', 'favorite'];
    for (var i = 0; i < pills.length; i++)
      if (pills[i] !== 'favorite' || session.favorite) {
        var entry = addButton(pills[i], 'pills');
        if (pills[i] === 'cast' || pills[i] === 'tracks') entry.node.style.display = 'none';
      }
    var main = video.live ? ['toggle', 'previous', 'next'] : ['toggle', 'back10', 'forward10'];
    for (var m = 0; m < main.length; m++) addButton(main[m], 'main');
  }

  function start(index, from) {
    var previous = video;
    if (!previous.failed && previous.opened) {
      save();
      release();
    }
    video = {
      session: previous.session,
      live: previous.session.live,
      index: index,
      opened: true,
      ready: false,
      failed: false,
      paused: false,
      visible: false,
      // Right after changing channel, up and down keep changing it.
      glance: previous.session.live,
      zone: 'main',
      button: 0,
      pill: 0,
      position: from,
      duration: 0,
      pending: null,
      seeking: false,
      resumeAt: from,
      attempt: 0,
      repeats: 0,
      nudged: 0,
      listing: null,
      casting: null,
      cast: null,
      picking: null,
      tracks: null,
      audio: null,
      subtitle: null,
      programmes: null,
      asking: false,
      guideAt: 0,
      savedAt: Date.now(),
    };
    var current = video;
    build();
    addControls();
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
        onsubtitlechange: function (duration, words, type) {
          subtitle(current, duration, words, type);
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
          findCast(current);
          findTracks(current);
          findGuide(current);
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
    closing.session.onExit(closing.index);
  }

  /**
   * session: { live, episodes, items: [{ id, title, image, url }], index, folder, from,
   * onExit(index), cast(item, done(names)), guide(item, done(programmes, ok)),
   * favorite: { has(item), toggle(item) } }. "from" is where it starts, in milliseconds.
   * "cast", "guide" and "favorite" are optional.
   */
  function open(session) {
    video = { session: session, opened: false, failed: false };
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
    var total = video.session.items.length;
    if (code === CODE.up || code === CODE.down) {
      video.listing = (video.listing + (code === CODE.up ? -1 : 1) + total) % total;
      drawList();
    } else if (code === CODE.channelUp || code === CODE.channelDown) {
      var step = code === CODE.channelUp ? -LIST_ROWS : LIST_ROWS;
      video.listing = Math.max(0, Math.min(total - 1, video.listing + step));
      drawList();
    } else if (code === CODE.ok) pick(video.listing);
    else if (code === CODE.back || code === CODE.left) {
      closePanel();
      reveal();
    } else if (code === CODE.stop) leave();
  }

  function castKey(code) {
    var rows = Math.ceil(video.cast.length / CAST_COLUMNS);
    if (code === CODE.up || code === CODE.down) {
      var next = video.casting + (code === CODE.up ? -1 : 1);
      video.casting = Math.max(0, Math.min(Math.max(0, rows - CAST_ROWS), next));
      drawCast();
    } else if (code === CODE.ok || code === CODE.back) {
      closePanel();
      reveal();
    } else if (code === CODE.stop) leave();
    else mediaKey(code, true);
  }

  function mediaKey(code, silent) {
    if (code === CODE.playPause) toggle();
    else if (code === CODE.play) setPaused(false);
    else if (code === CODE.pause) setPaused(true);
    else if (code === CODE.forward || code === CODE.rewind) {
      if (silent) return false;
      reveal('bar');
      if (!video.live) nudge(code === CODE.forward ? 1 : -1);
    } else return false;
    if (!silent) reveal();
    return true;
  }

  // Up and down walk the lines on screen: back, the bar and the line of buttons.
  function walk(step) {
    var lines = video.live ? ['back', 'buttons'] : ['back', 'bar', 'buttons'];
    var now = video.zone === 'main' || video.zone === 'pills' ? 'buttons' : video.zone;
    var at = Math.max(0, lines.indexOf(now));
    var next = lines[Math.max(0, Math.min(lines.length - 1, at + step))];
    if (next === now) return;
    video.zone = next === 'buttons' ? 'main' : next;
    video.button = 0;
  }

  // Sideways along the bottom line, from what drives the video to everything else.
  function along(step) {
    var driving = parts.main.length;
    var total = driving + shownPills().length;
    var at = video.zone === 'main' ? video.button : driving + video.pill;
    var next = (at + step + total) % total;
    video.zone = next < driving ? 'main' : 'pills';
    if (next < driving) video.button = next;
    else video.pill = next - driving;
  }

  function arrowKey(code) {
    var vertical = code === CODE.up || code === CODE.down;
    if (video.live && vertical && (!video.visible || video.glance)) {
      zap(code === CODE.up ? 1 : -1);
      return;
    }
    if (!video.visible) {
      video.glance = false;
      if (video.live) reveal();
      else if (vertical) reveal(code === CODE.up ? 'bar' : 'main');
      else {
        reveal('bar');
        nudge(code === CODE.right ? 1 : -1);
      }
      return;
    }
    video.glance = false;
    if (vertical) walk(code === CODE.up ? -1 : 1);
    else {
      var step = code === CODE.right ? 1 : -1;
      if (video.zone === 'bar') nudge(step);
      else if (video.zone !== 'back') along(step);
    }
    reveal();
  }

  function press() {
    if (!video.visible) {
      video.glance = false;
      if (!video.live) toggle();
      reveal('main');
    } else if (video.zone === 'back') leave();
    else if (video.zone === 'bar') {
      if (video.pending !== null) commit();
      else toggle();
      reveal();
    } else {
      video.glance = false;
      var entry = video.zone === 'main' ? parts.main[video.button] : shownPills()[video.pill];
      reveal();
      ACTIONS[entry.name].run();
    }
  }

  function key(code) {
    if (!video) return;
    if (video.failed) failureKey(code);
    else if (video.listing !== null) listKey(code);
    else if (video.casting !== null) castKey(code);
    else if (video.picking !== null) trackKey(code);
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
    else if (code === CODE.ok) press();
    else mediaKey(code);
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
