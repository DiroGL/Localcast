// The catalogue screen, laid out like the computer's: sections on top, folders on the left and
// their pictures on the right. Plain ES5 for the 2015 engine. Loads before catalog.js.
(function () {
  var COLUMNS = 5;
  var FOLDER_ROWS = 11;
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
  var TABS = [
    { id: 'tv', label: 'TV' },
    { id: 'movies', label: 'Películas' },
    { id: 'pc', label: 'Mi PC' },
    { id: 'account', label: 'Cerrar sesión' },
  ];

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function section(settings) {
    settings.folders = null;
    settings.folder = 0;
    settings.folderTop = 0;
    settings.opened = null;
    settings.items = null;
    settings.item = 0;
    settings.top = 0;
    settings.message = '';
    return settings;
  }

  function initials(name) {
    var words = String(name)
      .replace(/[^0-9A-Za-zÀ-ÿ ]/g, ' ')
      .split(' ');
    var text = '';
    for (var i = 0; i < words.length && text.length < 2; i++) text += words[i].charAt(0);
    return text.toUpperCase() || '·';
  }

  /** host: { account, ask(parameters, done, failed), cancel, takeOver(key), dialog, openPC,
   *  signOut(back), exit }. Positions survive leaving and coming back. */
  function create(host) {
    var sections = {
      tv: section({
        live: true,
        label: 'TV',
        badge: 'TV',
        rows: 3,
        folderAction: 'get_live_categories',
        itemAction: 'get_live_streams',
        one: 'canal',
        many: 'canales',
      }),
      movies: section({
        live: false,
        label: 'Películas',
        badge: 'PELÍCULA',
        rows: 2,
        folderAction: 'get_vod_categories',
        itemAction: 'get_vod_streams',
        one: 'película',
        many: 'películas',
      }),
    };
    var tab = 'tv';
    var tabFocus = 0;
    var zone = 'tabs';
    var loading = null;
    // Whether the cursor should follow what is loading; any other key press takes it back.
    var follow = true;
    var nodes = null;

    function current() {
      return sections[tab];
    }

    function focus() {
      var kind = current();
      var node = null;
      if (zone === 'grid' && kind.items) node = nodes.cards[kind.item - kind.top * COLUMNS];
      else if (zone === 'folders' && kind.folders)
        node = nodes.folders[kind.folder - kind.folderTop];
      if (!node) {
        zone = 'tabs';
        node = nodes.tabs[tabFocus];
      }
      node.focus();
    }

    function markTabs() {
      for (var i = 0; i < TABS.length; i++)
        nodes.tabs[i].className = TABS[i].id === tab ? 'tab selected' : 'tab';
    }

    function drawFolders() {
      var kind = current();
      nodes.sideTitle.textContent = 'CARPETAS · ' + kind.label.toUpperCase();
      nodes.list.textContent = '';
      nodes.folders = [];
      var total = kind.folders ? kind.folders.length : 0;
      nodes.sideCount.textContent = total ? kind.folder + 1 + ' de ' + total : '';
      function add(position) {
        var style = position === kind.opened ? 'folder selected' : 'folder';
        var node = element('button', style, kind.folders[position].name);
        node.type = 'button';
        node.addEventListener('click', function (event) {
          event.preventDefault();
          follow = true;
          zone = 'folders';
          kind.folder = position;
          openFolder();
        });
        nodes.list.appendChild(node);
        nodes.folders.push(node);
      }
      var last = Math.min(total, kind.folderTop + FOLDER_ROWS);
      for (var i = kind.folderTop; i < last; i++) add(i);
    }

    function placeholder(name) {
      return element('span', 'placeholder', initials(name));
    }

    function card(kind, position) {
      var data = kind.items[position];
      var node = element('button', 'card');
      node.type = 'button';
      var poster = element('span', 'poster');
      if (/^https?:\/\//i.test(data.image)) {
        var picture = element('img');
        picture.alt = '';
        picture.onerror = function () {
          if (picture.parentNode === poster) poster.replaceChild(placeholder(data.title), picture);
        };
        picture.src = data.image;
        poster.appendChild(picture);
      } else poster.appendChild(placeholder(data.title));
      poster.appendChild(element('span', 'badge', kind.badge));
      var watched = kind.live ? null : LocalcastPlayer.saved(data.id);
      if (watched && watched.d) {
        var bar = element('span', 'progress');
        var done = element('span', 'done');
        done.style.width = Math.min(100, Math.round((watched.p / watched.d) * 100)) + '%';
        bar.appendChild(done);
        poster.appendChild(bar);
      }
      node.appendChild(poster);
      node.appendChild(element('span', 'name', data.title));
      if (!kind.live) {
        var detail = data.rating ? '★ ' + data.rating : '';
        if (watched)
          detail += (detail ? ' · ' : '') + 'Vas por ' + LocalcastPlayer.clock(watched.p);
        node.appendChild(element('span', 'meta', detail));
      }
      node.addEventListener('click', function (event) {
        event.preventDefault();
        follow = true;
        zone = 'grid';
        kind.item = position;
        focus();
        choose();
      });
      return node;
    }

    function drawPosition() {
      var kind = current();
      var total = kind.items ? kind.items.length : 0;
      var text = '';
      if (total) {
        text = total + ' ' + (total === 1 ? kind.one : kind.many);
        if (zone === 'grid') text += ' · ' + (kind.item + 1) + ' de ' + total;
      }
      nodes.subtitle.textContent = text;
    }

    function drawContent() {
      var kind = current();
      var opened = kind.opened === null || !kind.folders ? null : kind.folders[kind.opened];
      nodes.title.textContent = opened ? opened.name : kind.label;
      nodes.cards = [];
      nodes.grid.textContent = '';
      nodes.grid.className = kind.live ? 'cards live' : 'cards films';
      nodes.note.textContent = kind.message;
      if (kind.items) {
        var first = kind.top * COLUMNS;
        var last = Math.min(kind.items.length, first + kind.rows * COLUMNS);
        for (var i = first; i < last; i++) {
          var node = card(kind, i);
          nodes.grid.appendChild(node);
          nodes.cards.push(node);
        }
      }
      drawPosition();
    }

    function draw() {
      markTabs();
      drawFolders();
      drawContent();
      focus();
      drawPosition();
    }

    function attach() {
      var root = host.takeOver(key);
      nodes = { tabs: [], folders: [], cards: [] };
      var top = element('div', 'topbar');
      var logo = element('img', 'logo');
      logo.src = 'icon.png';
      logo.alt = '';
      top.appendChild(logo);
      top.appendChild(element('span', 'brand', 'localcast.'));
      function addTab(position) {
        var node = element('button', 'tab', TABS[position].label);
        node.type = 'button';
        node.addEventListener('click', function (event) {
          event.preventDefault();
          follow = true;
          zone = 'tabs';
          tabFocus = position;
          chooseTab();
        });
        top.appendChild(node);
        nodes.tabs.push(node);
      }
      for (var i = 0; i < TABS.length; i++) addTab(i);
      root.appendChild(top);

      var side = element('div', 'sidebar');
      nodes.sideTitle = element('p', 'side-title');
      nodes.list = element('div', 'folders');
      nodes.sideCount = element('p', 'side-count');
      side.appendChild(nodes.sideTitle);
      side.appendChild(nodes.list);
      side.appendChild(nodes.sideCount);
      root.appendChild(side);

      var content = element('div', 'content');
      var hero = element('div', 'hero');
      nodes.title = element('h2');
      nodes.subtitle = element('p', 'subtitle');
      hero.appendChild(nodes.title);
      hero.appendChild(nodes.subtitle);
      content.appendChild(hero);
      nodes.grid = element('div', 'cards');
      content.appendChild(nodes.grid);
      nodes.note = element('p', 'note');
      content.appendChild(nodes.note);
      root.appendChild(content);
      draw();
      if (!current().folders && !loading) loadFolders();
    }

    // A newer request replaces the previous one, which must not stay "loading" for ever.
    function interrupt() {
      if (!loading) return;
      var stopped = loading;
      loading = null;
      host.cancel();
      stopped.kind.message = '';
      if (stopped.items) stopped.kind.opened = null;
    }

    function request(kind, items, parameters, done) {
      loading = { kind: kind, items: items };
      function failed(message) {
        loading = null;
        kind.message = message + ' Pulsa OK para volver a intentarlo.';
        if (current() === kind) draw();
      }
      host.ask(
        parameters,
        function (data) {
          if (Object.prototype.toString.call(data) !== '[object Array]') {
            failed('El proveedor no devolvió un catálogo.');
            return;
          }
          loading = null;
          done(data);
        },
        failed
      );
    }

    function loadFolders() {
      var kind = current();
      interrupt();
      kind.message = 'Cargando carpetas…';
      drawContent();
      request(kind, false, '&action=' + kind.folderAction, function (data) {
        var folders = [];
        for (var i = 0; i < data.length; i++)
          if (data[i])
            folders.push({
              id: String(data[i].category_id),
              name: String(data[i].category_name || 'Sin nombre'),
            });
        kind.folders = folders.length ? folders : null;
        kind.message = folders.length ? 'Elige una carpeta y pulsa OK.' : 'No hay carpetas.';
        if (current() !== kind) return;
        if (follow && zone === 'tabs' && folders.length) zone = 'folders';
        draw();
      });
    }

    function address(kind, data) {
      var account = host.account;
      var extension = kind.live ? 'ts' : String(data.container_extension || 'mp4');
      return (
        account.server +
        (kind.live ? '/live/' : '/movie/') +
        encodeURIComponent(account.user) +
        '/' +
        encodeURIComponent(account.password) +
        '/' +
        encodeURIComponent(data.stream_id) +
        '.' +
        extension.replace(/[^a-z0-9]/gi, '')
      );
    }

    function openFolder() {
      var kind = current();
      if (kind.opened === kind.folder && kind.items) {
        zone = 'grid';
        drawFolders();
        focus();
        drawPosition();
        return;
      }
      interrupt();
      var folder = kind.folders[kind.folder];
      kind.opened = kind.folder;
      kind.items = null;
      kind.item = 0;
      kind.top = 0;
      kind.message = 'Cargando…';
      draw();
      var parameters = '&action=' + kind.itemAction + '&category_id=';
      request(kind, true, parameters + encodeURIComponent(folder.id), function (data) {
        var items = [];
        function add(entry) {
          var rating = Number(entry.rating);
          items.push({
            id: (kind.live ? 'live:' : 'movie:') + entry.stream_id,
            title: String(entry.name || 'Sin nombre'),
            image: String(entry.stream_icon || ''),
            rating: rating > 0 ? Math.round(rating * 10) / 10 : 0,
            url: address(kind, entry),
          });
        }
        for (var i = 0; i < data.length; i++)
          if (data[i] && data[i].stream_id !== undefined) add(data[i]);
        kind.items = items.length ? items : null;
        kind.message = items.length ? '' : 'No hay elementos en esta carpeta.';
        if (current() !== kind) return;
        if (follow && zone === 'folders' && items.length) zone = 'grid';
        draw();
      });
    }

    function scrollGrid(kind) {
      var row = Math.floor(kind.item / COLUMNS);
      var top = kind.top;
      if (row < top) top = row;
      else if (row >= top + kind.rows) top = row - kind.rows + 1;
      var moved = top !== kind.top;
      kind.top = top;
      return moved;
    }

    function watch(from) {
      var kind = current();
      LocalcastPlayer.open({
        live: kind.live,
        items: kind.items,
        index: kind.item,
        folder: kind.folders[kind.opened].name,
        from: from,
        onExit: function (index) {
          kind.item = index;
          scrollGrid(kind);
          zone = 'grid';
          attach();
        },
      });
    }

    // A film left half way asks where to start.
    function choose() {
      interrupt();
      var kind = current();
      var data = kind.items[kind.item];
      var watched = kind.live ? null : LocalcastPlayer.saved(data.id);
      if (!watched) {
        watch(0);
        return;
      }
      host.dialog(
        data.title,
        [
          {
            label: 'Continuar desde ' + LocalcastPlayer.clock(watched.p),
            open: function () {
              watch(watched.p);
            },
          },
          {
            label: 'Desde el principio',
            open: function () {
              watch(0);
            },
          },
        ],
        attach
      );
    }

    function chooseTab() {
      var id = TABS[tabFocus].id;
      if (id === 'pc') {
        interrupt();
        host.openPC();
      } else if (id === 'account') {
        interrupt();
        host.signOut(attach);
      } else {
        if (id !== tab) interrupt();
        tab = id;
        if (current().folders) {
          zone = 'folders';
          draw();
        } else {
          draw();
          if (!loading) loadFolders();
        }
      }
    }

    function goToItem(position) {
      var kind = current();
      kind.item = Math.max(0, Math.min(kind.items.length - 1, position));
      if (scrollGrid(kind)) drawContent();
      focus();
      drawPosition();
    }

    function goToFolder(position) {
      var kind = current();
      kind.folder = Math.max(0, Math.min(kind.folders.length - 1, position));
      var top = kind.folderTop;
      if (kind.folder < top) top = kind.folder;
      else if (kind.folder >= top + FOLDER_ROWS) top = kind.folder - FOLDER_ROWS + 1;
      if (top !== kind.folderTop) {
        kind.folderTop = top;
        drawFolders();
      } else nodes.sideCount.textContent = kind.folder + 1 + ' de ' + kind.folders.length;
      focus();
    }

    function enter(next) {
      zone = next;
      focus();
      drawPosition();
    }

    function tabKey(code) {
      if (code === CODE.left || code === CODE.right) {
        var step = code === CODE.right ? 1 : -1;
        tabFocus = (tabFocus + step + TABS.length) % TABS.length;
        focus();
      } else if (code === CODE.ok) chooseTab();
      else if (code === CODE.down) {
        if (current().folders) enter('folders');
      } else if (code === CODE.back) {
        interrupt();
        host.exit();
      }
    }

    function folderKey(code) {
      var kind = current();
      if (code === CODE.up) {
        if (kind.folder === 0) enter('tabs');
        else goToFolder(kind.folder - 1);
      } else if (code === CODE.down) goToFolder(kind.folder + 1);
      else if (code === CODE.channelUp) goToFolder(kind.folder - FOLDER_ROWS);
      else if (code === CODE.channelDown) goToFolder(kind.folder + FOLDER_ROWS);
      else if (code === CODE.ok) openFolder();
      else if (code === CODE.right) {
        if (kind.items) enter('grid');
      } else if (code === CODE.back) enter('tabs');
    }

    function gridKey(code) {
      var kind = current();
      var page = kind.rows * COLUMNS;
      if (code === CODE.left) {
        if (kind.item % COLUMNS === 0) enter('folders');
        else goToItem(kind.item - 1);
      } else if (code === CODE.right) goToItem(kind.item + 1);
      else if (code === CODE.up) {
        if (kind.item < COLUMNS) enter('tabs');
        else goToItem(kind.item - COLUMNS);
      } else if (code === CODE.down) {
        var lastRow = Math.floor((kind.items.length - 1) / COLUMNS);
        if (Math.floor(kind.item / COLUMNS) < lastRow) goToItem(kind.item + COLUMNS);
      } else if (code === CODE.channelUp) goToItem(kind.item - page);
      else if (code === CODE.channelDown) goToItem(kind.item + page);
      else if (code === CODE.ok) choose();
      else if (code === CODE.back) enter('folders');
    }

    function key(code) {
      follow = code === CODE.ok;
      if (zone === 'grid') gridKey(code);
      else if (zone === 'folders') folderKey(code);
      else tabKey(code);
    }

    return { show: attach };
  }

  window.LocalcastBrowse = { create: create };
})();
