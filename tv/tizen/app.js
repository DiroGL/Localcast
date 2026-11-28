// Localcast for Samsung (Tizen) televisions. Plain ES5 for older engines.
// Plays the computer's broadcast full screen with Samsung's player. It uses the server's
// compatible output (/tv/...): video and audio in the same segments, up to 720p. The adaptive
// list, with audio as a separate rendition, is refused by this television's native player.
(function () {
  var KEY = 'localcast.server';
  var BACK = 10009;
  var address = document.getElementById('address');
  var message = document.getElementById('message');
  var banner = document.getElementById('banner');
  var request = null;
  var timer = null;
  var video = null;
  var misses = 0;
  var lastProblem = '';
  // With catalog.js loaded this screen is "Mi PC", opened from its menu.
  var shell = typeof LocalcastShell === 'undefined' ? null : LocalcastShell;

  function parse(value) {
    var text = String(value)
      .replace(/^\s+|\s+$/g, '')
      .replace(/^http:\/\//i, '')
      .replace(/\/(ver)?(\?.*)?$/, '');
    var match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?$/.exec(text);
    if (!match) return null;
    for (var i = 1; i <= 4; i++) if (Number(match[i]) > 255) return null;
    var port = match[5] ? Number(match[5]) : 3001;
    if (port < 1 || port > 65535) return null;
    return { saved: text, origin: 'http://' + text.split(':')[0] + ':' + port };
  }

  function cancel() {
    clearTimeout(timer);
    if (request) request.abort();
    request = null;
  }

  function later(server) {
    timer = setTimeout(function () {
      check(server);
    }, 3000);
  }

  function retry(server, text) {
    message.textContent = text;
    later(server);
  }

  // Calls that are invalid in the current player state throw; closing must always go on.
  function player(action) {
    try {
      webapis.avplay[action]();
    } catch (error) {
      /* The player was already in that state. */
    }
  }

  function stopVideo() {
    if (!video) return;
    clearTimeout(video.watchdog);
    video = null;
    player('stop');
    player('close');
    document.body.className = '';
    banner.textContent = '';
  }

  function failVideo(current, reason) {
    if (video !== current) return;
    stopVideo();
    lastProblem = reason;
    message.textContent = 'No se pudo reproducir: ' + reason + '. Reintentando…';
  }

  function reasonOf(error) {
    return String((error && (error.name || error.message)) || error || 'error desconocido');
  }

  function startVideo(url, paused) {
    stopVideo();
    var current = { url: url, ready: false, paused: paused, watchdog: null };
    video = current;
    message.textContent = 'Preparando el vídeo…';
    function fail(error) {
      failVideo(current, reasonOf(error));
    }
    try {
      webapis.avplay.open(url);
      webapis.avplay.setDisplayRect(0, 0, 1920, 1080);
      webapis.avplay.setListener({
        onbufferingstart: function () {
          if (video === current) banner.textContent = 'Cargando…';
        },
        onbufferingcomplete: function () {
          if (video === current) banner.textContent = '';
        },
        onerror: fail,
        onstreamcompleted: function () {
          fail('la señal terminó');
        },
      });
      // Some old televisions stay preparing for ever without reporting anything.
      current.watchdog = setTimeout(function () {
        fail('el televisor no empezó a reproducir');
      }, 45000);
      document.body.className = 'preparing';
      banner.textContent = lastProblem ? 'Reintentando. Error anterior: ' + lastProblem : '';
      webapis.avplay.prepareAsync(function () {
        if (video !== current) return;
        clearTimeout(current.watchdog);
        current.ready = true;
        try {
          webapis.avplay.play();
          if (current.paused) webapis.avplay.pause();
        } catch (error) {
          fail(error);
          return;
        }
        lastProblem = '';
        banner.textContent = '';
        document.body.className = 'playing';
      }, fail);
    } catch (error) {
      fail(error);
    }
  }

  function setPaused(paused) {
    if (video.paused === paused) return;
    video.paused = paused;
    if (video.ready) player(paused ? 'pause' : 'play');
  }

  function show(server, stream) {
    var playback = stream.playback || {};
    var tracks = playback.audioTracks || [];
    var audio = -1;
    if (playback.audio !== null && playback.audio !== undefined) audio = playback.audio;
    else if (tracks.length) audio = tracks[0].index;
    var url = server.origin + '/tv/' + stream.generation + '/a' + audio + '/index.m3u8';
    var paused = Boolean(playback.paused);
    if (video && video.url === url) setPaused(paused);
    else startVideo(url, paused);
  }

  function check(server) {
    var current = new XMLHttpRequest();
    request = current;
    function unreachable() {
      if (request !== current) return;
      // A single missed answer must not interrupt a video that is already playing.
      if (video && ++misses < 3) {
        later(server);
        return;
      }
      stopVideo();
      retry(
        server,
        'No responde ' + server.saved + '. Inicia una emisión en el ordenador. Reintentando…'
      );
    }
    current.onerror = unreachable;
    current.ontimeout = unreachable;
    current.onload = function () {
      if (request !== current) return;
      var stream = null;
      try {
        if (current.status === 200) stream = JSON.parse(current.responseText).stream;
      } catch (error) {
        stream = null;
      }
      if (!stream || !stream.phase) {
        unreachable();
        return;
      }
      misses = 0;
      if (stream.phase === 'live' && stream.generation) {
        show(server, stream);
        later(server);
      } else {
        stopVideo();
        retry(server, 'Esperando a que empiece la emisión…');
      }
    };
    current.open('GET', server.origin + '/view-api/status', true);
    current.timeout = 5000;
    current.send();
  }

  function connect() {
    cancel();
    stopVideo();
    misses = 0;
    lastProblem = '';
    var server = parse(address.value);
    if (!server) {
      message.textContent = 'Escribe la dirección IP del ordenador que tiene Localcast.';
      return;
    }
    localStorage.setItem(KEY, server.saved);
    message.textContent = 'Conectando…';
    check(server);
  }

  // Televisions do not move the focus with the arrows, and their system keyboard differs
  // between models, so the page has its own keypad and handles the remote itself.
  var ROWS = [
    ['key-1', 'key-2', 'key-3'],
    ['key-4', 'key-5', 'key-6'],
    ['key-7', 'key-8', 'key-9'],
    ['key-dot', 'key-0', 'key-del'],
    ['connect'],
  ];
  var row = 0;
  var column = 0;
  var lastColumn = 0;

  function select() {
    document.getElementById(ROWS[row][column]).focus();
  }

  function move(rows, columns) {
    var next = Math.max(0, Math.min(ROWS.length - 1, row + rows));
    if (next !== row) {
      if (ROWS[row].length > 1) lastColumn = column;
      row = next;
      column = ROWS[row].length > 1 ? lastColumn : 0;
    }
    column = Math.max(0, Math.min(ROWS[row].length - 1, column + columns));
    select();
  }

  function type(character) {
    // 21 characters hold the longest address with a port.
    if (address.value.length < 21) address.value += character;
  }

  function activate(id) {
    if (id === 'connect') connect();
    else if (id === 'key-del') address.value = address.value.slice(0, -1);
    else type(id === 'key-dot' ? '.' : id.slice(4));
  }

  function bind(id, rowIndex, columnIndex) {
    document.getElementById(id).addEventListener('click', function (event) {
      event.preventDefault();
      row = rowIndex;
      column = columnIndex;
      select();
      activate(id);
    });
  }

  for (var r = 0; r < ROWS.length; r++)
    for (var c = 0; c < ROWS[r].length; c++) bind(ROWS[r][c], r, c);

  // The first Back leaves the video, the next one leaves the application.
  function back() {
    var watching = video;
    cancel();
    stopVideo();
    if (!watching) {
      if (shell) shell.leavePC();
      else tizen.application.getCurrentApplication().exit();
      return;
    }
    message.textContent = 'Pulsa Conectar para volver a la emisión.';
    row = ROWS.length - 1;
    column = 0;
    select();
  }

  document.addEventListener('keydown', function (event) {
    if (shell && !shell.pc) return;
    var code = event.keyCode;
    if (code === BACK) back();
    else if (video) return;
    else if (code === 37) move(0, -1);
    else if (code === 38) move(-1, 0);
    else if (code === 39) move(0, 1);
    else if (code === 40) move(1, 0);
    else if (code === 13) activate(ROWS[row][column]);
    else if (code >= 48 && code <= 57) type(String(code - 48));
    else if (code >= 96 && code <= 105) type(String(code - 96));
    else return;
    // Also stops the browser from clicking the focused button a second time on OK.
    event.preventDefault();
  });

  // The number buttons of the remote only reach the application once they are registered.
  for (var digit = 0; digit <= 9; digit++) {
    try {
      tizen.tvinputdevice.registerKey(String(digit));
    } catch (error) {
      /* The on-screen keypad still works. */
    }
  }

  function open() {
    address.value = localStorage.getItem(KEY) || '';
    row = address.value ? ROWS.length - 1 : 0;
    column = 0;
    select();
    if (address.value) connect();
  }
  if (shell) shell.openPC = open;
  else open();
})();
