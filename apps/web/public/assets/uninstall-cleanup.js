(async function () {
  var title = document.getElementById('title');
  var message = document.getElementById('message');
  try {
    var id = new URLSearchParams(window.location.search).get('request');
    var pending = await (await fetch('/api/uninstall/status')).json();
    if (!id || pending.id !== id) throw new Error('No hay una desinstalación preparada.');
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && key.indexOf('localcast-') === 0) keys.push(key);
    }
    keys.forEach(function (key) {
      localStorage.removeItem(key);
    });
    var bootstrap = await (await fetch('/api/bootstrap')).json();
    var response = await fetch('/api/uninstall/browser-cleaned', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Localcast-Token': bootstrap.token },
      body: JSON.stringify({ id: id }),
    });
    if (!response.ok) throw new Error('No se pudo confirmar la limpieza.');
    title.textContent = 'Datos del navegador eliminados.';
    message.textContent =
      'Se han borrado las posiciones, los vistos y las preferencias de Localcast de este navegador. Puedes cerrar esta pestaña; el desinstalador seguirá con los archivos de la aplicación.';
  } catch (error) {
    title.textContent = 'No se pudo completar la limpieza.';
    message.textContent = error.message + ' El desinstalador te indicará cómo continuar.';
  }
})();
