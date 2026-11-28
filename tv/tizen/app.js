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

  document.getElementById('form').addEventListener('submit', function (event) {
    event.preventDefault();
    connect();
  });
  document.addEventListener('keydown', function (event) {
    if (event.keyCode !== BACK) return;
    event.preventDefault();
    cancel();
    tizen.application.getCurrentApplication().exit();
  });

  address.value = localStorage.getItem(KEY) || '';
  address.focus();
  if (address.value) connect();
})();
