// Localcast launcher for Samsung (Tizen) televisions. Plain ES5 for older engines.
// The computer only listens on the viewer port while it broadcasts, so wait for a live
// broadcast before leaving this page; otherwise the television would show a browser error.
(function () {
  var KEY = 'localcast.server';
  var BACK = 10009;
  var address = document.getElementById('address');
  var message = document.getElementById('message');
  var request = null;
  var timer = null;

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

  function retry(server, text) {
    message.textContent = text;
    timer = setTimeout(function () {
      check(server);
    }, 3000);
  }

  function check(server) {
    var current = new XMLHttpRequest();
    request = current;
    function unreachable() {
      if (request !== current) return;
      retry(
        server,
        'No responde ' + server.saved + '. Inicia una emisión en el ordenador. Reintentando…',
      );
    }
    current.onerror = unreachable;
    current.ontimeout = unreachable;
    current.onload = function () {
      if (request !== current) return;
      var phase = null;
      try {
        if (current.status === 200) phase = JSON.parse(current.responseText).stream.phase;
      } catch (error) {
        phase = null;
      }
      if (phase === 'live') {
        cancel();
        location.replace(server.origin + '/ver?tv=1');
      } else if (phase) retry(server, 'Esperando a que empiece la emisión…');
      else unreachable();
    };
    current.open('GET', server.origin + '/view-api/status', true);
    current.timeout = 5000;
    current.send();
  }

  function connect() {
    cancel();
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

  document.addEventListener('keydown', function (event) {
    var code = event.keyCode;
    if (code === BACK) {
      cancel();
      tizen.application.getCurrentApplication().exit();
    } else if (code === 37) move(0, -1);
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

  address.value = localStorage.getItem(KEY) || '';
  if (address.value) row = ROWS.length - 1;
  select();
  if (address.value) connect();
})();
