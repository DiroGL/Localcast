// Sign-in for playing directly from the user's provider (Xtream-compatible API), without the
// computer. The catalogue is drawn by browse.js and played by player.js. Plain ES5 for the 2015 engine. The account is typed on the television and stays
// in its storage; addresses carry it, so they are never drawn or logged. Loads before app.js.
(function () {
  var KEY = 'localcast.provider';
  var root = document.getElementById('catalog');
  var setup = document.getElementById('setup');
  var screen = null;
  var request = null;
  var browser = null;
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
    LocalcastBrowse.uncover();
    root.textContent = '';
    root.appendChild(element('h2', '', title));
    var body = element('div', 'body');
    root.appendChild(body);
    root.appendChild(element('p', 'note', note || ''));
    root.className = 'dialog';
    screen = { rows: [], row: 0, column: 0, back: back, body: body };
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

  /** A short question with its answers one under another. */
  function dialog(title, entries, back) {
    var current = show(title, back);
    function add(data) {
      var entry = button(current.body, 'item', data.label, function () {
        data.open();
      });
      current.rows.push([entry]);
    }
    for (var i = 0; i < entries.length; i++) add(entries[i]);
    select();
  }

  // "aside" questions, those of the programme guide, neither cancel nor are cancelled.
  function ask(account, parameters, done, failed, aside, wait) {
    if (!aside) cancel();
    var url =
      account.server +
      '/player_api.php?username=' +
      encodeURIComponent(account.user) +
      '&password=' +
      encodeURIComponent(account.password) +
      parameters;
    var current = new XMLHttpRequest();
    if (!aside) request = current;
    var finished = false;
    function finish(message, data) {
      if (finished || (!aside && request !== current)) return;
      finished = true;
      if (!aside) request = null;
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
      current.timeout = wait || (aside ? 15000 : 30000);
      current.send();
    } catch (error) {
      finish('La dirección del proveedor no es válida.');
    }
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
    var brand = element('div', 'login-brand');
    var logo = element('img');
    logo.src = 'logo.png';
    logo.alt = '';
    brand.appendChild(logo);
    brand.appendChild(element('span', '', 'localcast.'));
    root.insertBefore(brand, root.firstChild);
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
          browser = null;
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
    LocalcastBrowse.uncover();
    shell.pc = true;
    root.style.display = 'none';
    setup.style.display = '';
    shell.openPC();
  }

  // Asked first: signing in again means typing everything with the remote.
  function confirmSignOut(restore) {
    dialog(
      '¿Cerrar sesión?',
      [
        { label: 'No, volver', open: restore },
        {
          label: 'Sí, cerrar sesión',
          open: function () {
            localStorage.removeItem(KEY);
            LocalcastPlayer.forget();
            LocalcastBrowse.forget();
            browser = null;
            home();
          },
        },
      ],
      restore
    );
  }

  // The catalogue draws itself and reads the remote on its own.
  function takeOver(key) {
    root.textContent = '';
    root.className = 'browse';
    screen = { rows: [], key: key };
    return root;
  }

  function leaveApplication() {
    cancel();
    tizen.application.getCurrentApplication().exit();
  }

  function catalogue(account) {
    return LocalcastBrowse.create({
      account: account,
      ask: function (parameters, done, failed, wait) {
        ask(account, parameters, done, failed, false, wait);
      },
      askAside: function (parameters, done, failed) {
        ask(account, parameters, done, failed, true);
      },
      cancel: cancel,
      takeOver: takeOver,
      dialog: dialog,
      openPC: openPC,
      signOut: confirmSignOut,
      exit: leaveApplication,
    });
  }

  function home() {
    shell.pc = false;
    setup.style.display = 'none';
    root.style.display = '';
    var account = load();
    if (!account) {
      loginScreen();
      return;
    }
    if (!browser) browser = catalogue(account);
    browser.show();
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
      var width = screen.rows[screen.row].length;
      screen.column = Math.max(0, Math.min(width - 1, screen.column + columns));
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
    if (LocalcastPlayer.active()) LocalcastPlayer.key(code);
    else if (screen.key) screen.key(code);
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
