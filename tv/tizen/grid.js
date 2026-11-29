// The television guide, laid out like that of a television service: channels down the side,
// time across, and a line for now. It only draws and moves; browse.js brings the channels.
// Plain ES5 for the 2015 engine. Loads before browse.js.
(function () {
  var LINES = 6;
  var HALF = 1800000;
  // Three hours fit across.
  var SPAN = HALF * 6;
  var WIDTH = 1494;
  // How far ahead the cursor may go.
  var FURTHEST = 86400000;
  // The cursor has to rest before the guide of the channels it passed is asked for.
  var REST = 350;
  var TICK = 60000;
  var CODE = {
    back: 10009,
    ok: 13,
    left: 37,
    up: 38,
    right: 39,
    down: 40,
    channelUp: 427,
    channelDown: 428,
  };

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function halfBefore(time) {
    return time - (time % HALF);
  }

  /** The programmes between two moments, with the gaps filled so that nothing is skipped. */
  function segments(list, from, to) {
    var result = [];
    var at = from;
    for (var i = 0; i < list.length; i++) {
      var programme = list[i];
      if (programme.end <= at || programme.start >= to) continue;
      if (programme.start > at) result.push({ start: at, end: programme.start });
      result.push({
        start: Math.max(programme.start, result.length ? at : programme.start),
        end: programme.end,
        programme: programme,
      });
      at = programme.end;
    }
    if (at < to) result.push({ start: at, end: to });
    return result;
  }

  function covering(list, time) {
    for (var i = 0; i < list.length; i++) if (time < list[i].end) return list[i];
    return list[list.length - 1];
  }

  /** host: { guide, folders(done, failed), channels(folder, done, failed),
   *  face(item) -> { name, pictures }, watch(items, index, folder, programme), changed } */
  function create(host) {
    var folders = null;
    var folder = 0;
    var channels = null;
    var message = '';
    var container = null;
    var line = 0;
    var top = 0;
    // The first moment on screen, and the one the cursor is on.
    var from = 0;
    var cursor = 0;
    var zone = 'cells';
    var focused = null;
    var rest = null;
    var tick = null;
    var run = 0;
    var loading = false;
    var logos = {};

    function earliest() {
      return halfBefore(Date.now());
    }

    // Time passes: what is over leaves the screen.
    function keepCurrent() {
      var first = earliest();
      if (from < first) from = first;
      if (cursor < Date.now()) cursor = Date.now();
    }

    function visible() {
      return channels ? channels.slice(top, top + LINES) : [];
    }

    function listOf(item) {
      var kept = host.guide.peek(item.sid);
      return kept ? kept.list : null;
    }

    function selected() {
      var item = channels && channels[line];
      if (!item) return null;
      return covering(segments(listOf(item) || [], from, from + SPAN), cursor);
    }

    function logoOf(item) {
      if (logos[item.sid]) return logos[item.sid];
      var face = host.face(item);
      var box = element('span', 'grid-channel');
      var plate = element('span', 'grid-logo');
      var waiting = face.pictures.slice();
      if (waiting.length) {
        var picture = element('img');
        picture.alt = '';
        picture.onerror = function () {
          if (waiting.length) picture.src = waiting.shift();
          else if (picture.parentNode === plate) plate.removeChild(picture);
        };
        picture.src = waiting.shift();
        plate.appendChild(picture);
      }
      box.appendChild(plate);
      box.appendChild(element('span', 'grid-name', face.name));
      logos[item.sid] = box;
      return box;
    }

    // Above the table, what has the cursor, in full.
    function drawDetail(parent) {
      var detail = element('div', 'grid-detail');
      var item = channels && channels[line];
      var segment = zone === 'cells' ? selected() : null;
      var programme = segment && segment.programme;
      var title = 'Guía TV';
      var when = '';
      var text = '';
      if (item && segment) {
        title = programme ? programme.title : item.title;
        when = item.title;
        if (programme) {
          var day = programme.start < Date.now() && Date.now() < programme.end;
          when = (day ? 'EN DIRECTO  ·  ' : '') + LocalcastGuide.span(programme) + '  ·  ' + when;
          text = programme.description;
        } else text = listOf(item) ? 'Sin información de este tramo.' : 'Cargando la guía…';
      }
      detail.appendChild(element('p', 'grid-title', title));
      detail.appendChild(element('p', 'grid-when', when));
      if (programme && programme.start < Date.now() && Date.now() < programme.end) {
        var bar = element('span', 'grid-progress');
        var done = element('span');
        var part = (Date.now() - programme.start) / (programme.end - programme.start);
        done.style.width = Math.round(part * 100) + '%';
        bar.appendChild(done);
        detail.appendChild(bar);
      }
      detail.appendChild(element('p', 'grid-text', text));
      parent.appendChild(detail);
    }

    function drawHead(parent) {
      var head = element('div', 'grid-head');
      var name = folders && folders[folder] ? folders[folder].name : '';
      var chooser = element('button', 'grid-folder', name ? '◀  ' + name + '  ▶' : 'Guía TV');
      chooser.type = 'button';
      head.appendChild(chooser);
      if (zone === 'folders') focused = chooser;
      for (var time = from; time < from + SPAN; time += HALF) {
        var mark = element('span', 'grid-hour', LocalcastGuide.hour(time));
        mark.style.left = 378 + Math.round(((time - from) / SPAN) * WIDTH) + 'px';
        head.appendChild(mark);
      }
      parent.appendChild(head);
    }

    function cell(item, index, segment) {
      var begins = Math.max(segment.start, from);
      var ends = Math.min(segment.end, from + SPAN);
      var left = Math.round(((begins - from) / SPAN) * WIDTH);
      var width = Math.max(4, Math.round(((ends - begins) / SPAN) * WIDTH) - 6);
      var programme = segment.programme;
      var now = programme && programme.start <= Date.now() && Date.now() < programme.end;
      var node = element('button', now ? 'grid-cell on' : 'grid-cell');
      node.type = 'button';
      node.style.left = left + 'px';
      node.style.width = width + 'px';
      var title = 'Sin información';
      if (programme) title = programme.title;
      else if (!listOf(item)) title = 'Cargando…';
      else node.className = 'grid-cell empty';
      // A very short programme has room for its colour only.
      if (width > 50) {
        node.appendChild(element('span', 'grid-cell-title', title));
        if (programme)
          node.appendChild(element('span', 'grid-cell-time', LocalcastGuide.span(programme)));
      }
      node.addEventListener('click', function (event) {
        event.preventDefault();
        zone = 'cells';
        line = index;
        cursor = Math.max(begins, Math.min(Date.now(), ends - 1));
        choose();
      });
      return node;
    }

    function drawTable(parent) {
      var table = element('div', 'grid-table');
      var shown = visible();
      function add(item, index) {
        var row = element('div', index === line ? 'grid-line chosen' : 'grid-line');
        row.appendChild(logoOf(item));
        var times = element('div', 'grid-times');
        var list = segments(listOf(item) || [], from, from + SPAN);
        var current = index === line ? covering(list, cursor) : null;
        for (var s = 0; s < list.length; s++) {
          var node = cell(item, index, list[s]);
          if (list[s] === current && zone === 'cells') focused = node;
          times.appendChild(node);
        }
        row.appendChild(times);
        table.appendChild(row);
      }
      for (var i = 0; i < shown.length; i++) add(shown[i], top + i);
      if (shown.length && Date.now() >= from && Date.now() < from + SPAN) {
        var now = element('span', 'grid-now');
        now.style.left = 378 + Math.round(((Date.now() - from) / SPAN) * WIDTH) + 'px';
        table.appendChild(now);
      }
      parent.appendChild(table);
    }

    function draw(into) {
      if (into) container = into;
      if (!container) return;
      keepCurrent();
      container.textContent = '';
      focused = null;
      var view = element('div', 'grid');
      drawDetail(view);
      drawHead(view);
      if (channels && channels.length) drawTable(view);
      else view.appendChild(element('p', 'grid-message', message));
      container.appendChild(view);
      later();
    }

    function shown() {
      return Boolean(container && container.querySelector('.grid'));
    }

    function redraw() {
      if (!shown()) return;
      var had = container.contains(document.activeElement);
      draw();
      if (had) focus();
    }

    // The channels on screen are asked about first; those a page below can wait.
    function fetch() {
      var asked = run;
      function ask(item, after) {
        if (host.guide.fresh(item.sid)) return;
        host.guide.get(
          item.sid,
          function () {
            if (asked !== run || !shown()) return;
            redraw();
            host.changed();
          },
          after
        );
      }
      var here = visible();
      for (var i = 0; i < here.length; i++) ask(here[i], false);
      var next = channels ? channels.slice(top + LINES, top + LINES * 2) : [];
      for (var n = 0; n < next.length; n++) ask(next[n], true);
    }

    function later() {
      clearTimeout(rest);
      rest = setTimeout(function () {
        if (shown()) fetch();
      }, REST);
      if (tick) return;
      tick = setInterval(redraw, TICK);
    }

    function focus() {
      if (!focused) return false;
      focused.focus();
      return true;
    }

    function fail(text) {
      loading = false;
      message = text + ' Pulsa OK para volver a intentarlo.';
      redraw();
      host.changed();
    }

    function loadChannels() {
      var asked = ++run;
      channels = null;
      line = 0;
      top = 0;
      loading = true;
      message = 'Cargando canales…';
      host.channels(
        folders[folder],
        function (items) {
          if (asked !== run) return;
          loading = false;
          channels = items;
          message = items.length ? '' : 'No hay canales en esta carpeta.';
          redraw();
          if (shown()) fetch();
          host.changed();
        },
        function (text) {
          if (asked === run) fail(text);
        }
      );
    }

    // What the guide needs when it is opened, or after a failure.
    function load() {
      if (!from) {
        from = earliest();
        cursor = Date.now();
      }
      if (channels || loading) {
        if (channels) fetch();
        return;
      }
      if (folders) {
        loadChannels();
        return;
      }
      var asked = ++run;
      loading = true;
      message = 'Cargando carpetas…';
      host.folders(
        function (list) {
          if (asked !== run) return;
          loading = false;
          folders = list.length ? list : null;
          if (folders) {
            loadChannels();
            return;
          }
          message = 'No hay carpetas de televisión.';
          redraw();
          host.changed();
        },
        function (text) {
          if (asked === run) fail(text);
        }
      );
    }

    // Leaving stops the clock and the questions that were waiting their turn.
    function leave() {
      clearTimeout(rest);
      clearInterval(tick);
      tick = null;
      if (loading) {
        loading = false;
        run++;
      }
      host.guide.drop();
    }

    // Whether everything on screen has arrived.
    function whole() {
      if (loading) return false;
      var here = visible();
      for (var i = 0; i < here.length; i++) if (!host.guide.peek(here[i].sid)) return false;
      return true;
    }

    // Before the guide is looked at: its first folder, the logos and the programmes of the
    // channels on screen and of those a page below.
    function warm(done) {
      load();
      var first = channels ? channels.slice(0, LINES * 2) : [];
      var left = first.length;
      function one() {
        left--;
        if (!left) done();
      }
      if (!left) done();
      first.forEach(function (item) {
        logoOf(item);
        host.guide.get(item.sid, one, true);
      });
    }

    function choose() {
      if (!channels || !channels.length) {
        load();
        return;
      }
      var segment = selected();
      host.watch(channels, line, folders[folder].name, (segment && segment.programme) || null);
    }

    function goToLine(index) {
      line = Math.max(0, Math.min(channels.length - 1, index));
      if (line < top) top = line;
      else if (line >= top + LINES) top = line - LINES + 1;
    }

    // The window follows the cursor, half an hour at a time.
    function scrollTime() {
      while (cursor >= from + SPAN) from += HALF;
      if (cursor < from) from = Math.max(earliest(), halfBefore(cursor));
    }

    function forward(segment) {
      var next = segment.end;
      if (next >= earliest() + FURTHEST) return;
      cursor = next;
      scrollTime();
    }

    function earlier(segment) {
      var before = segment.start - 1;
      if (before < Date.now()) {
        cursor = Date.now();
        from = earliest();
        return;
      }
      cursor = before;
      scrollTime();
      var found = selected();
      cursor = Math.max(found.start, from);
    }

    function changeFolder(step) {
      if (!folders) return;
      folder = (folder + step + folders.length) % folders.length;
      loadChannels();
    }

    function folderKey(code) {
      if (code === CODE.left || code === CODE.right) changeFolder(code === CODE.right ? 1 : -1);
      else if (code === CODE.down && channels && channels.length) zone = 'cells';
      else if (code === CODE.ok && !channels) load();
      else if (code === CODE.up || code === CODE.back) return false;
      return true;
    }

    function cellKey(code) {
      if (!channels || !channels.length) {
        zone = 'folders';
        return folderKey(code);
      }
      if (code === CODE.down) goToLine(line + 1);
      else if (code === CODE.up) {
        if (line > 0) goToLine(line - 1);
        else zone = 'folders';
      } else if (code === CODE.channelUp) goToLine(line - LINES);
      else if (code === CODE.channelDown) goToLine(line + LINES);
      else if (code === CODE.right) forward(selected());
      else if (code === CODE.left) earlier(selected());
      else if (code === CODE.ok) choose();
      else if (code === CODE.back) return false;
      return true;
    }

    /** False when the cursor leaves the guide, for the menu. */
    function key(code) {
      keepCurrent();
      var stays = zone === 'folders' ? folderKey(code) : cellKey(code);
      // Watching a channel replaces the screen: there is nothing left to draw.
      if (stays && code !== CODE.ok) {
        draw();
        focus();
      }
      return stays;
    }

    /** The cursor comes in from the menu. */
    function enter() {
      zone = channels && channels.length ? 'cells' : 'folders';
      draw();
      return focus();
    }

    return {
      draw: draw,
      load: load,
      warm: warm,
      leave: leave,
      whole: whole,
      key: key,
      enter: enter,
      focus: focus,
      select: goToLine,
      ready: function () {
        return Boolean(channels && channels.length);
      },
    };
  }

  window.LocalcastGrid = { create: create, segments: segments };
})();
