// Sign-in, menu and catalogue played directly from the user's provider (Xtream-compatible API), without
// the computer. Plain ES5 for the 2015 engine. The account is typed on the television and stays
// in its storage; addresses carry it, so they are never drawn or logged. Loads before app.js.
(function () {
  var KEY = 'localcast.provider';
  var PAGE = 10;
  var COLUMNS = 5;
  var root = document.getElementById('catalog');
  var setup = document.getElementById('setup');
  var screen = null;
  var request = null;
  var video = null;
  var shell = { pc: false, openPC: null, leavePC: null };
  window.LocalcastShell = shell;

  function load() {
    try {
      var value = JSON.parse(localStorage.getItem(KEY));
      return value && value.server && value.user && value.password ? value : null;
    } catch (error) {
      return null;
    }
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function cancel() {
    if (!request) return;
    var pending = request;
    request = null;
    pending.abort();
  }

  // Every screen is a heading, optional rows of buttons and an optional note.
  function show(title, back, note) {
    root.textContent = '';
    root.appendChild(element('h2', '', title));
    var body = element('div', 'body');
    root.appendChild(body);
    root.appendChild(element('p', 'note', note || ''));
    screen = { rows: [], row: 0, column: 0, back: back, turn: null, body: body };
    return screen;
  }

  function select() {
    var row = screen.rows[screen.row];
    if (row) row[screen.column].node.focus();
  }

  function button(parent, className, text, action) {
    var node = element('button', className, text);
    node.type = 'button';
    var entry = { node: node, action: action };
    node.addEventListener('click', function (event) {
      event.preventDefault();
      for (var r = 0; r < screen.rows.length; r++) {
        var c = screen.rows[r].indexOf(entry);
        if (c !== -1) {
          screen.row = r;
          screen.column = c;
          screen.x = null;
        }
      }
      select();
      action();
    });
    parent.appendChild(node);
    return entry;
  }

  /** A paged list of folders or a grid of pictures. `view.index` survives going back. */
  function list(view, note) {
    var total = view.entries.length;
    var pages = Math.max(1, Math.ceil(total / PAGE));
    view.index = Math.max(0, Math.min(total - 1, view.index || 0));
    var page = Math.floor(view.index / PAGE);
    var title = view.title + (pages > 1 ? ' (' + (page + 1) + '/' + pages + ')' : '');
    var hint = pages > 1 ? 'Izquierda y derecha en el borde cambian de página.' : '';
    var current = show(title, view.back, note || (total ? hint : 'No hay elementos.'));
    current.body.className = view.grid ? 'body grid' : 'body';
    var columns = view.grid ? COLUMNS : 1;
    function add(position) {
      var data = view.entries[position];
      var entry = button(current.body, 'item', undefined, function () {
        view.index = position;
        data.open(function () {
          list(view);
        });
      });
      if (view.grid && /^https?:\/\//i.test(data.image || '')) {
        var picture = element('img');
        picture.onerror = function () {
          picture.style.visibility = 'hidden';
        };
        picture.alt = '';
        picture.src = data.image;
        entry.node.appendChild(picture);
      }
      entry.node.appendChild(element('span', '', data.label));
      var row = Math.floor((position - page * PAGE) / columns);
      if (!current.rows[row]) current.rows[row] = [];
      current.rows[row].push(entry);
    }
    for (var i = page * PAGE; i < Math.min(total, (page + 1) * PAGE); i++) add(i);
    current.row = Math.max(0, Math.floor((view.index - page * PAGE) / columns));
    current.column = Math.max(0, (view.index - page * PAGE) % columns);
    current.turn = function (step) {
      var next = page + step;
      if (next < 0 || next >= pages) return;
      view.index = next * PAGE;
      list(view);
    };
    select();
  }

  function address(account, path) {
    return (
      account.server +
      path +
      encodeURIComponent(account.user) +
      '/' +
      encodeURIComponent(account.password) +
      '/'
    );
  }

  function ask(account, parameters, done, failed) {
    cancel();
    var url =
      account.server +
      '/player_api.php?username=' +
      encodeURIComponent(account.user) +
      '&password=' +
      encodeURIComponent(account.password) +
      parameters;
    var current = new XMLHttpRequest();
    request = current;
    function finish(message, data) {
      if (request !== current) return;
      request = null;
      if (message) failed(message);
      else done(data);
    }
    current.onload = function () {
      if (current.status !== 200) {
        finish('El proveedor respondió con el error ' + current.status + '.');
        return;
      }
      var data;
      try {
        data = JSON.parse(current.responseText);
      } catch (error) {
        finish('La respuesta del proveedor no es válida.');
        return;
      }
      finish('', data);
    };
    current.onerror = function () {
      finish('No se pudo conectar con el proveedor. Revisa la dirección y la red.');
    };
    current.ontimeout = function () {
      finish('El proveedor tarda demasiado en responder.');
    };
    try {
      current.open('GET', url, true);
      current.timeout = 30000;
      current.send();
    } catch (error) {
      finish('La dirección del proveedor no es válida.');
    }
  }

  function fetchList(account, title, parameters, back, done) {
    function leave() {
      cancel();
      back();
    }
    show(title, leave, 'Cargando…');
    ask(
      account,
      parameters,
      function (data) {
        if (Object.prototype.toString.call(data) !== '[object Array]')
          show(title, back, 'El proveedor no devolvió un catálogo.');
        else done(data);
      },
      function (message) {
        show(title, back, message);
      }
    );
  }

  function quiet(action) {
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
    quiet('stop');
    quiet('close');
    document.body.className = '';
    document.getElementById('banner').textContent = '';
  }

  function play(url, live, back) {
    stopVideo();
    var banner = document.getElementById('banner');
    var current = { live: live, ready: false, paused: false, back: back, watchdog: null };
    video = current;
    function fail(error) {
      if (video !== current) return;
      var reason = String((error && (error.name || error.message)) || error || 'error desconocido');
      stopVideo();
      back(
        'No se pudo reproducir: ' +
          reason.replace(/https?:\/\/\S+/g, '[dirección]') +
          '. Si el PC está emitiendo contenido del proveedor, detén la emisión del PC y espera un minuto.'
      );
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
          fail(live ? 'la señal terminó' : 'el contenido terminó');
        },
      });
      current.watchdog = setTimeout(function () {
        fail('el televisor no empezó a reproducir');
      }, 45000);
      document.body.className = 'preparing';
      banner.textContent = 'Preparando el vídeo…';
      webapis.avplay.prepareAsync(function () {
        if (video !== current) return;
        clearTimeout(current.watchdog);
        try {
          webapis.avplay.play();
        } catch (error) {
          fail(error);
          return;
        }
        current.ready = true;
        banner.textContent = '';
        document.body.className = 'playing';
      }, fail);
    } catch (error) {
      fail(error);
    }
  }

  function videoKey(code) {
    if (code === 10009) {
      var back = video.back;
      stopVideo();
      back();
    } else if (!video.ready) return;
    else if (code === 13) {
      video.paused = !video.paused;
      quiet(video.paused ? 'pause' : 'play');
    } else if (!video.live && (code === 37 || code === 39)) {
      try {
        webapis.avplay[code === 39 ? 'jumpForward' : 'jumpBackward'](30000);
      } catch (error) {
        /* Not every file can be moved through. */
      }
    }
  }

  function items(account, kind, category, back) {
    var action = kind.live ? 'get_live_streams' : 'get_vod_streams';
    var parameters = '&action=' + action + '&category_id=' + encodeURIComponent(category.id);
    fetchList(account, category.name, parameters, back, function (data) {
      var view = { title: category.name, grid: true, back: back, entries: [] };
      function add(item) {
        view.entries.push({
          label: String(item.name || 'Sin nombre'),
          image: String(item.stream_icon || ''),
          open: function (restore) {
            var extension = kind.live ? 'ts' : String(item.container_extension || 'mp4');
            var url =
              address(account, kind.live ? '/live/' : '/movie/') +
              encodeURIComponent(item.stream_id) +
              '.' +
              extension.replace(/[^a-z0-9]/gi, '');
            play(url, kind.live, function (note) {
              if (note) list(view, note);
              else restore();
            });
          },
        });
      }
      for (var i = 0; i < data.length; i++)
        if (data[i] && data[i].stream_id !== undefined) add(data[i]);
      list(view);
    });
  }

  function folders(kind, back) {
    var account = load();
    var title = kind.name + ' · carpetas';
    var action = kind.live ? 'get_live_categories' : 'get_vod_categories';
    fetchList(account, title, '&action=' + action, back, function (data) {
      var view = { title: title, back: back, entries: [] };
      function add(item) {
        var category = {
          id: String(item.category_id),
          name: String(item.category_name || 'Sin nombre'),
        };
        view.entries.push({
          label: category.name,
          open: function (restore) {
            items(account, kind, category, restore);
          },
        });
      }
      for (var i = 0; i < data.length; i++) if (data[i]) add(data[i]);
      list(view);
    });
  }

  var KEYS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '.-_@!#$%&*', '+=?:/,;()~'];
  // Set when the package is built (provider.js), so only the user and password are typed.
  var PROVIDER = String(window.LocalcastProvider || '');
  var FIELDS = [
    ['user', 'Usuario'],
    ['password', 'Contraseña'],
  ];
  if (!PROVIDER) FIELDS.unshift(['server', 'Dirección']);
  // What is being typed survives a visit to "Mi PC". It is never stored.
  var draft = {};

  function forget() {
    draft = { server: '', user: '', password: '' };
  }
  forget();

  function loginScreen() {
    var active = FIELDS[0][0];
    var upper = false;
    var reveal = false;
    var fields = {};
    var named = {};
    var letters = [];
    var HINT =
      'Pulsa OK en cada letra. Los números del mando también escriben y Volver borra. ' +
      'Tu cuenta solo se guarda en este televisor.';
    var current = show(
      'Iniciar sesión',
      function () {
        // Back erases while there is something to erase; on an empty field it leaves.
        if (draft[active]) {
          erase();
          return;
        }
        cancel();
        tizen.application.getCurrentApplication().exit();
      },
      HINT
    );
    current.body.className = 'body account';
    current.free = true;

    function note(text) {
      root.querySelector('.note').textContent = text;
    }
    function draw() {
      for (var i = 0; i < FIELDS.length; i++) {
        var name = FIELDS[i][0];
        var value = draft[name];
        if (name === 'password' && !reveal) value = new Array(value.length + 1).join('•');
        var chosen = active === name;
        fields[name].className = chosen ? 'field active' : 'field';
        fields[name].textContent = FIELDS[i][1] + ': ' + value + (chosen ? '▏' : '');
      }
      for (var k = 0; k < letters.length; k++)
        letters[k].node.textContent = upper ? letters[k].key.toUpperCase() : letters[k].key;
      named.shift.node.textContent = upper ? 'Mayúsculas: sí' : 'Mayúsculas';
      named.shift.node.className = upper ? 'key wide on' : 'key wide';
      named.reveal.node.textContent = reveal ? 'Ocultar clave' : 'Ver clave';
    }
    function type(character) {
      if (draft[active].length < 200) draft[active] += character;
      note(HINT);
      draw();
    }
    function erase() {
      draft[active] = draft[active].slice(0, -1);
      draw();
    }
    function focusKey(name) {
      for (var r = 0; r < current.rows.length; r++) {
        var c = current.rows[r].indexOf(named[name]);
        if (c !== -1) {
          current.row = r;
          current.column = c;
          current.x = null;
        }
      }
      select();
    }
    // Choosing a field leaves the cursor on the letters, ready to type.
    function edit(name) {
      active = name;
      draw();
      focusKey('q');
    }
    function next() {
      for (var i = 0; i < FIELDS.length - 1; i++)
        if (FIELDS[i][0] === active) {
          edit(FIELDS[i + 1][0]);
          return;
        }
      focusKey('save');
    }
    function row() {
      var node = element('div', 'row');
      current.body.appendChild(node);
      var entries = [];
      current.rows.push(entries);
      return { node: node, entries: entries };
    }
    function addField(name) {
      var line = row();
      var entry = button(line.node, 'field', '', function () {
        edit(name);
      });
      entry.node.setAttribute('data-field', name);
      fields[name] = entry.node;
      line.entries.push(entry);
    }
    function addKey(line, key, label, action) {
      var entry = button(line.node, label ? 'key wide' : 'key', label || key, action);
      entry.node.setAttribute('data-key', key);
      line.entries.push(entry);
      named[key] = entry;
      return entry;
    }
    function addCharacter(line, key) {
      var entry = addKey(line, key, '', function () {
        type(upper ? key.toUpperCase() : key);
      });
      if (/[a-z]/.test(key)) letters.push({ node: entry.node, key: key });
    }
    function save() {
      for (var i = 0; i < FIELDS.length; i++)
        if (!draft[FIELDS[i][0]]) {
          edit(FIELDS[i][0]);
          note('Falta rellenar: ' + FIELDS[i][1] + '.');
          return;
        }
      var server = (PROVIDER || draft.server)
        .replace(/\/player_api\.php.*$/i, '')
        .replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(server)) server = 'https://' + server;
      var candidate = { server: server, user: draft.user, password: draft.password };
      note('Comprobando la cuenta…');
      ask(
        candidate,
        '',
        function (data) {
          if (!data || !data.user_info || String(data.user_info.auth) !== '1') {
            note('El proveedor rechazó el usuario o la contraseña.');
            return;
          }
          localStorage.setItem(KEY, JSON.stringify(candidate));
          forget();
          homeView.index = 0;
          home();
        },
        note
      );
    }

    for (var f = 0; f < FIELDS.length; f++) addField(FIELDS[f][0]);
    for (var r = 0; r < KEYS.length; r++) {
      var line = row();
      for (var c = 0; c < KEYS[r].length; c++) addCharacter(line, KEYS[r].charAt(c));
    }
    var tools = row();
    addKey(tools, 'shift', 'Mayúsculas', function () {
      upper = !upper;
      draw();
    });
    addKey(tools, 'delete', 'Borrar', erase);
    addKey(tools, 'clear', 'Borrar todo', function () {
      draft[active] = '';
      draw();
    });
    addKey(tools, 'reveal', 'Ver clave', function () {
      reveal = !reveal;
      draw();
    });
    addKey(tools, 'next', 'Siguiente', next);
    var actions = row();
    addKey(actions, 'save', 'Entrar', save);
    // The computer's broadcast needs no provider account.
    addKey(actions, 'pc', 'Mi PC', function () {
      cancel();
      openPC();
    });
    current.type = type;
    draw();
    focusKey('q');
  }

  function openPC() {
    shell.pc = true;
    root.style.display = 'none';
    setup.style.display = '';
    shell.openPC();
  }

  // Asked first: signing in again means typing everything with the remote.
  function confirmSignOut(restore) {
    list({
      title: '¿Cerrar sesión?',
      back: restore,
      entries: [
        { label: 'No, volver', open: restore },
        {
          label: 'Sí, cerrar sesión',
          open: function () {
            localStorage.removeItem(KEY);
            homeView.index = 0;
            home();
          },
        },
      ],
    });
  }

  var homeView = {
    title: 'Localcast',
    back: function () {
      tizen.application.getCurrentApplication().exit();
    },
    entries: [
      {
        label: 'TV',
        open: function (restore) {
          folders({ name: 'TV', live: true }, restore);
        },
      },
      {
        label: 'Películas',
        open: function (restore) {
          folders({ name: 'Películas', live: false }, restore);
        },
      },
      { label: 'Mi PC', open: openPC },
      { label: 'Cerrar sesión', open: confirmSignOut },
    ],
  };

  function home() {
    shell.pc = false;
    setup.style.display = 'none';
    root.style.display = '';
    if (load()) list(homeView);
    else loginScreen();
  }
  shell.leavePC = home;

  function center(entry) {
    var box = entry.node.getBoundingClientRect();
    return box.left + box.width / 2;
  }

  // On the keyboard the rows differ in length: up and down go to the key drawn closest, and
  // every edge wraps round to the opposite one.
  function moveFreely(rows, columns) {
    var count = screen.rows.length;
    if (columns) {
      var width = screen.rows[screen.row].length;
      screen.column = (screen.column + columns + width) % width;
      screen.x = null;
    } else {
      // Remembered while going up and down, so that a wide row does not shift the cursor.
      if (screen.x === null || screen.x === undefined)
        screen.x = center(screen.rows[screen.row][screen.column]);
      screen.row = (screen.row + rows + count) % count;
      var line = screen.rows[screen.row];
      var best = 0;
      for (var i = 1; i < line.length; i++)
        if (Math.abs(center(line[i]) - screen.x) < Math.abs(center(line[best]) - screen.x))
          best = i;
      screen.column = best;
    }
    select();
  }

  function move(rows, columns) {
    if (screen.free) {
      moveFreely(rows, columns);
      return;
    }
    if (columns) {
      var next = screen.column + columns;
      var width = screen.rows[screen.row].length;
      if (next < 0 || next >= width) {
        if (screen.turn) screen.turn(columns);
        return;
      }
      screen.column = next;
    } else {
      screen.row = Math.max(0, Math.min(screen.rows.length - 1, screen.row + rows));
      screen.column = Math.min(screen.column, screen.rows[screen.row].length - 1);
    }
    select();
  }

  document.addEventListener('keydown', function (event) {
    if (shell.pc) return;
    // app.js listens too: a key handled here must not also act on its hidden keypad.
    event.stopImmediatePropagation();
    var code = event.keyCode;
    if (video) videoKey(code);
    else if (code === 10009) screen.back();
    else if (!screen.rows.length) return;
    else if (code === 37) move(0, -1);
    else if (code === 38) move(-1, 0);
    else if (code === 39) move(0, 1);
    else if (code === 40) move(1, 0);
    else if (code === 13) screen.rows[screen.row][screen.column].action();
    else if (screen.type && code >= 48 && code <= 57) screen.type(String(code - 48));
    else if (screen.type && code >= 96 && code <= 105) screen.type(String(code - 96));
    else return;
    event.preventDefault();
  });

  home();
})();
