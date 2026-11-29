// The catalogue screen, laid out like the computer's: sections on top, folders on the left and
// their pictures on the right. Plain ES5 for the 2015 engine. Loads before catalog.js.
(function () {
  var FAVORITES = 'localcast.favorites';
  // The folder used last in each section, opened again on the way in.
  var LAST_FOLDERS = 'localcast.folders';
  var KEPT_FAVORITES = 200;
  var KEPT_FOLDERS = 8;
  var KEPT_CASTS = 60;
  var FOLDER_ROWS = 11;
  var CODE = {
    back: 10009,
    ok: 13,
    left: 37,
    up: 38,
    right: 39,
    down: 40,
    yellow: 405,
    channelUp: 427,
    channelDown: 428,
  };
  var TABS = [
    { id: 'tv', label: 'TV', icon: 'tv' },
    { id: 'series', label: 'Series', icon: 'stack' },
    { id: 'movies', label: 'Películas', icon: 'film' },
    { id: 'favorites', label: 'Favoritos', icon: 'star' },
    { id: 'pc', label: 'Mi PC', icon: 'monitor' },
    { id: 'account', label: 'Cerrar sesión', icon: 'leave' },
  ];
  // How each type of content is drawn: cards in each row and rows on screen.
  var LAYOUT = {
    tv: { columns: 5, rows: 3, style: 'live', one: 'canal', many: 'canales' },
    movies: {
      columns: 5,
      rows: 2,
      style: 'films',
      badge: 'PELÍCULA',
      one: 'película',
      many: 'películas',
    },
    series: { columns: 5, rows: 2, style: 'films', badge: 'SERIE', one: 'serie', many: 'series' },
    episodes: { columns: 1, rows: 7, style: 'episodes', one: 'episodio', many: 'episodios' },
  };
  // Fixed drawings of this application; nothing from the provider is ever read as markup.
  var ICONS = {
    tv: '<path d="M3 5h18v12H3zM8 21h8"/>',
    stack: '<path d="M5 9h14v11H5zM7 6h10M9 3h6"/>',
    film: '<path d="M3 9h18v11H3zM3 9l1-5 17 1v4M9 4l3 5M15 5l3 4"/>',
    star: '<path d="m12 3 3 6 6 1-4 4 1 6-6-3-6 3 1-6-4-4 6-1z"/>',
    monitor: '<path d="M3 4h18v13H3zM9 21h6M12 17v4"/>',
    leave: '<path d="M10 4H4v16h6M15 8l4 4-4 4M9 12h10"/>',
    folder: '<path d="M3 6h6l2 3h10v10H3z"/>',
    sport:
      '<path d="M7 4h10v6a5 5 0 0 1-10 0zM12 15v5M8 20h8M7 6H4c0 3 1 4 3 4M17 6h3c0 3-1 4-3 4"/>',
    child: '<path d="m12 3 2 6 6 3-6 2-2 7-2-7-6-2 6-3z"/>',
    news: '<path d="M4 5h16v14H4zM8 9h8M8 12h8M8 15h5"/>',
    music:
      '<path d="M9 18V6l10-2v12M9 18a3 2 0 1 1-6 0 3 2 0 0 1 6 0zM19 16a3 2 0 1 1-6 0 3 2 0 0 1 6 0z"/>',
    comedy: '<path d="M12 3a9 9 0 1 0 .1 0zM8 14c2 3 6 3 8 0M9 9v1M15 9v1"/>',
    document: '<path d="M4 4c3 0 6 0 8 2 2-2 5-2 8-2v15c-3 0-6 0-8 2-2-2-5-2-8-2zM12 6v15"/>',
  };
  var THEMES = [
    [/deport|sport|f[uú]tbol|liga|motor|moto ?gp|f[oó]rmula|nascar|ciclis|rugby|golf/i, 'sport'],
    [
      /\b(f1|nba|nfl|nhl|mlb|ufc|mma|wwe)\b|tenn?is|p[aá]del|box(eo|ing)|basket|baloncesto/i,
      'sport',
    ],
    [/infantil|kids|ni[ñn]os|animaci|dibujos|familia/i, 'child'],
    [/notici|news/i, 'news'],
    [/m[uú]sic/i, 'music'],
    [/comedia|humor/i, 'comedy'],
    [/docu|cultur|historia/i, 'document'],
    [/cine|pel[ií]cul|movie|film/i, 'film'],
    [/serie/i, 'stack'],
  ];

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    var node = element('span', 'icon');
    node.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">' +
      ICONS[name] +
      '</svg>';
    return node;
  }

  function themeOf(name) {
    for (var i = 0; i < THEMES.length; i++) if (THEMES[i][0].test(name)) return THEMES[i][1];
    return 'folder';
  }

  function initials(name) {
    var words = String(name)
      .replace(/[^0-9A-Za-zÀ-ÿ ]/g, ' ')
      .split(' ');
    var text = '';
    for (var i = 0; i < words.length && text.length < 2; i++) text += words[i].charAt(0);
    return text.toUpperCase() || '·';
  }

  // What tells apart channels of the same name: the picture quality and the copy, "(B)". Only
  // what ends the name is moved into labels, so the rest stays as the provider wrote it.
  var QUALITY =
    /^(.*?)[\s|_\-–·]+[\(\[]?(8K|4K|UHD|QHD|FHD|HD\+?|SD|HDR(?:10)?|HEVC|H\.?265|(?:2160|1440|1080|720|576|480)[pi]?|\d{2} ?FPS)[\)\]]?$/i;
  var VARIANT = /^(.*?)\s*[\(\[]\s*([^\(\)\[\]]{1,5}?)\s*[\)\]]$/;

  function splitName(title) {
    var name = String(title).trim();
    var quality = [];
    var variants = [];
    for (;;) {
      var match = QUALITY.exec(name);
      var list = quality;
      if (!match || !match[1]) {
        match = VARIANT.exec(name);
        list = variants;
      }
      if (!match || !match[1]) break;
      list.unshift(list === quality ? match[2].toUpperCase() : match[2]);
      name = match[1].replace(/[\s|_\-–·]+$/, '') || match[1];
    }
    return { base: name, quality: quality.join(' '), variant: variants.join(' ') };
  }

  // The picture host offers every poster in several sizes. The lists point at large ones, some
  // of several megabytes, for cards that are 270 pixels wide.
  function smaller(url, width) {
    return url.replace(/^(https?:\/\/image\.tmdb\.org\/t\/p\/)[^\/]+\//i, '$1' + width + '/');
  }

  function web(url) {
    return /^https?:\/\//i.test(url || '');
  }

  function readFavorites() {
    var all = null;
    try {
      all = JSON.parse(localStorage.getItem(FAVORITES));
    } catch (error) {
      all = null;
    }
    all = all || {};
    all.tv = all.tv || [];
    all.series = all.series || [];
    all.movies = all.movies || [];
    return all;
  }

  function position(list, sid) {
    for (var i = 0; i < list.length; i++) if (list[i].sid === sid) return i;
    return -1;
  }

  function isFavorite(item) {
    return position(readFavorites()[item.type] || [], item.sid) !== -1;
  }

  // Only what is needed to draw and play it again; never an address of the provider's account.
  function toggleFavorite(item) {
    var all = readFavorites();
    var list = all[item.type];
    if (!list) return;
    var at = position(list, item.sid);
    if (at !== -1) list.splice(at, 1);
    else
      list.unshift({
        sid: item.sid,
        name: item.title,
        image: item.image,
        extension: item.extension,
        rating: item.rating,
      });
    list.length = Math.min(list.length, KEPT_FAVORITES);
    try {
      localStorage.setItem(FAVORITES, JSON.stringify(all));
    } catch (error) {
      /* A full storage only means that this one is not remembered. */
    }
  }

  function lastFolders() {
    try {
      return JSON.parse(localStorage.getItem(LAST_FOLDERS)) || {};
    } catch (error) {
      return {};
    }
  }

  function keepLastFolder(section, id) {
    var all = lastFolders();
    if (all[section] === id) return;
    all[section] = id;
    try {
      localStorage.setItem(LAST_FOLDERS, JSON.stringify(all));
    } catch (error) {
      /* A full storage only means that the first folder is opened next time. */
    }
  }

  /** The cursor and scroll of a list of folders and of what is inside one of them. */
  function view(settings) {
    settings.folders = settings.folders || null;
    settings.folder = 0;
    settings.folderTop = 0;
    settings.opened = null;
    settings.items = null;
    settings.item = 0;
    settings.top = 0;
    settings.layout = settings.layout || LAYOUT[settings.type] || LAYOUT.tv;
    settings.message = settings.message || '';
    // Folders already seen open at once.
    settings.seen = {};
    settings.order = [];
    // Cards already drawn, or being fetched ahead of the cursor.
    settings.nodes = {};
    return settings;
  }

  /** host: { account, ask(parameters, done, failed), cancel, takeOver(key), dialog, openPC,
   *  signOut(back), exit }. Positions survive leaving and coming back. */
  function create(host) {
    var sections = {
      tv: view({
        type: 'tv',
        label: 'TV',
        folderAction: 'get_live_categories',
        itemAction: 'get_live_streams',
      }),
      series: view({
        type: 'series',
        label: 'Series',
        folderAction: 'get_series_categories',
        itemAction: 'get_series',
      }),
      movies: view({
        type: 'movies',
        label: 'Películas',
        folderAction: 'get_vod_categories',
        itemAction: 'get_vod_streams',
      }),
      favorites: view({
        type: 'favorites',
        label: 'Favoritos',
        folders: [
          { id: 'tv', name: 'TV' },
          { id: 'series', name: 'Series' },
          { id: 'movies', name: 'Películas' },
        ],
        message: 'Elige qué favoritos ver y pulsa OK.',
      }),
    };
    var tab = 'tv';
    var tabFocus = 0;
    var zone = 'tabs';
    // A series that is open: its seasons on the left and the episodes on the right.
    var detail = null;
    var loading = null;
    // Whether the cursor should follow what is loading; any other key press takes it back.
    var follow = true;
    var nodes = null;
    var ahead = null;

    function current() {
      return detail || sections[tab];
    }

    function shown(kind) {
      return current() === kind;
    }

    function focus() {
      var kind = current();
      var node = null;
      if (zone === 'grid' && kind.items)
        node = nodes.cards[kind.item - kind.top * kind.layout.columns];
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
      nodes.sideTitle.textContent = detail
        ? 'TEMPORADAS'
        : (tab === 'favorites' ? 'TUS ' : 'CARPETAS · ') + kind.label.toUpperCase();
      nodes.list.textContent = '';
      nodes.folders = [];
      var total = kind.folders ? kind.folders.length : 0;
      countFolders();
      function add(index) {
        var folder = kind.folders[index];
        var node = element('button', index === kind.opened ? 'folder selected' : 'folder');
        node.type = 'button';
        node.appendChild(icon(folder.icon || themeOf(folder.name)));
        node.appendChild(element('span', 'label', folder.name));
        node.addEventListener('click', function (event) {
          event.preventDefault();
          follow = true;
          zone = 'folders';
          kind.folder = index;
          openFolder(true);
        });
        nodes.list.appendChild(node);
        nodes.folders.push(node);
      }
      var last = Math.min(total, kind.folderTop + FOLDER_ROWS);
      for (var i = kind.folderTop; i < last; i++) add(i);
    }

    function countFolders() {
      var kind = current();
      var total = kind.folders ? kind.folders.length : 0;
      // In a series the first row marks it as a favourite and is not a season.
      var place = detail ? kind.folder : kind.folder + 1;
      if (detail) total -= 1;
      var what = detail ? 'Temporada ' : tab === 'favorites' ? 'Lista ' : 'Carpeta ';
      nodes.sideCount.textContent = total > 0 && place > 0 ? what + place + ' de ' + total : '';
    }

    // The initials, when asked for, are there from the start; the picture appears over them
    // once it has arrived.
    function poster(data, width, letters, arrived) {
      var node = element('span', 'poster');
      if (letters) node.appendChild(element('span', 'placeholder', initials(data.title)));
      if (!web(data.image)) return node;
      var picture = element('img', 'arriving');
      var small = smaller(data.image, width);
      var retried = small === data.image;
      picture.alt = '';
      picture.onload = function () {
        picture.className = '';
        node.className = 'poster filled';
        if (arrived) arrived();
      };
      picture.onerror = function () {
        if (!retried) {
          retried = true;
          picture.src = data.image;
        } else if (picture.parentNode === node) node.removeChild(picture);
      };
      picture.src = small;
      node.appendChild(picture);
      return node;
    }

    function progressBar(parent, watched) {
      if (!watched || !watched.d) return;
      var bar = element('span', 'progress');
      var done = element('span', 'done');
      done.style.width = Math.min(100, Math.round((watched.p / watched.d) * 100)) + '%';
      bar.appendChild(done);
      parent.appendChild(bar);
    }

    // A channel is told apart by its name, which fills the card. Only a logo that has really
    // arrived takes the upper part; many channels have none, or one that no longer exists.
    function channelFace(node, data) {
      var parts = splitName(data.title);
      node.appendChild(
        poster(data, 'w185', false, function () {
          node.className = 'card has-logo';
        })
      );
      var title = element('span', parts.base.length > 26 ? 'title long' : 'title');
      title.appendChild(element('span', 'name', parts.base));
      node.appendChild(title);
      var tags = element('span', 'tags');
      if (parts.quality) tags.appendChild(element('span', 'quality', parts.quality));
      if (parts.variant) tags.appendChild(element('span', 'variant', parts.variant));
      node.appendChild(tags);
    }

    function posterFace(node, data, watched) {
      var episode = data.type === 'episodes';
      var layout = LAYOUT[data.type];
      if (layout.badge) node.appendChild(element('span', 'badge', layout.badge));
      node.appendChild(poster(data, episode ? 'w300' : 'w342', true));
      var caption = element('span', 'caption');
      caption.appendChild(element('span', 'name', data.title));
      var details = [];
      if (!episode) {
        caption.appendChild(element('span', 'group', data.group));
        if (data.rating) details.push('★ ' + data.rating);
      }
      if (episode && data.length) details.push(data.length);
      if (watched) details.push('Vas por ' + LocalcastPlayer.clock(watched.p));
      caption.appendChild(element('span', 'meta', details.join(' · ')));
      node.appendChild(caption);
    }

    function card(kind, index) {
      var data = kind.items[index];
      var episode = data.type === 'episodes';
      var node = element('button', 'card');
      node.type = 'button';
      var watched = data.type === 'movies' || episode ? LocalcastPlayer.saved(data.id) : null;
      if (data.type === 'tv') channelFace(node, data);
      else posterFace(node, data, watched);
      progressBar(node, watched);
      if (!episode && isFavorite(data)) node.appendChild(element('span', 'favorite', '★'));
      node.addEventListener('click', function (event) {
        event.preventDefault();
        follow = true;
        zone = 'grid';
        kind.item = index;
        focus();
        choose();
      });
      return node;
    }

    function cached(kind, index) {
      if (!kind.nodes[index]) kind.nodes[index] = card(kind, index);
      return kind.nodes[index];
    }

    // Cards just outside the screen are made beforehand, so their pictures are already there
    // when the cursor arrives. Those left far behind are dropped.
    function prepare() {
      clearTimeout(ahead);
      var kind = current();
      if (!kind.items) return;
      ahead = setTimeout(function () {
        if (!shown(kind) || !kind.items) return;
        var columns = kind.layout.columns;
        var first = Math.max(0, (kind.top - 1) * columns);
        var last = Math.min(kind.items.length, (kind.top + kind.layout.rows + 2) * columns);
        for (var i = first; i < last; i++) cached(kind, i);
        var margin = kind.layout.rows * columns * 2;
        var indexes = Object.keys(kind.nodes);
        for (var k = 0; k < indexes.length; k++)
          if (indexes[k] < first - margin || indexes[k] >= last + margin)
            delete kind.nodes[indexes[k]];
      }, 150);
    }

    function drawPosition() {
      var kind = current();
      var total = kind.items ? kind.items.length : 0;
      var text = '';
      if (total) {
        var layout = kind.layout;
        text = total + ' ' + (total === 1 ? layout.one : layout.many);
        if (zone === 'grid') text += ' · ' + (kind.item + 1) + ' de ' + total;
      }
      nodes.subtitle.textContent = text;
      nodes.help.style.display = total && zone === 'grid' && !detail ? '' : 'none';
      // Whatever has the cursor can be read in full here, however its card cuts it.
      var name = '';
      if (!detail && zone === 'grid' && kind.items) name = kind.items[kind.item].title;
      else if (!detail && zone === 'folders' && kind.folders) name = kind.folders[kind.folder].name;
      nodes.selection.textContent = name;
    }

    function drawContent() {
      var kind = current();
      var opened = kind.opened === null || !kind.folders ? null : kind.folders[kind.opened];
      if (detail) {
        nodes.title.textContent = detail.series.title;
        nodes.plot.textContent = detail.plot;
      } else {
        nodes.title.textContent = opened ? opened.name : kind.label;
        nodes.plot.textContent = '';
      }
      nodes.cards = [];
      nodes.grid.textContent = '';
      nodes.grid.className = 'cards ' + kind.layout.style;
      nodes.note.textContent = kind.message;
      if (kind.items) {
        var columns = kind.layout.columns;
        var first = kind.top * columns;
        var last = Math.min(kind.items.length, first + kind.layout.rows * columns);
        for (var i = first; i < last; i++) {
          var node = cached(kind, i);
          nodes.grid.appendChild(node);
          nodes.cards.push(node);
        }
      }
      drawPosition();
      prepare();
    }

    function draw() {
      markTabs();
      drawFolders();
      drawContent();
      focus();
      drawPosition();
    }

    // Favourites and positions may have changed while something was playing.
    function refresh() {
      var keys = Object.keys(sections);
      for (var i = 0; i < keys.length; i++) sections[keys[i]].nodes = {};
      if (detail) detail.nodes = {};
      var favorites = sections.favorites;
      if (favorites.opened !== null) showFavorites(favorites, favorites.opened);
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
      function addTab(index) {
        var node = element('button', 'tab');
        node.type = 'button';
        node.appendChild(icon(TABS[index].icon));
        node.appendChild(element('span', 'label', TABS[index].label));
        node.addEventListener('click', function (event) {
          event.preventDefault();
          follow = true;
          zone = 'tabs';
          tabFocus = index;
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
      nodes.plot = element('p', 'plot');
      nodes.selection = element('p', 'selection');
      nodes.help = element('p', 'help');
      nodes.help.appendChild(element('span', 'yellow-key'));
      nodes.help.appendChild(element('span', '', 'Botón amarillo: favorito'));
      var status = element('div', 'status-line');
      status.appendChild(nodes.subtitle);
      status.appendChild(nodes.help);
      hero.appendChild(nodes.title);
      hero.appendChild(status);
      hero.appendChild(nodes.selection);
      hero.appendChild(nodes.plot);
      content.appendChild(hero);
      nodes.grid = element('div', 'cards');
      content.appendChild(nodes.grid);
      nodes.note = element('p', 'note');
      content.appendChild(nodes.note);
      root.appendChild(content);
      refresh();
      draw();
      if (current().folders) openByItself();
      else if (!loading) loadFolders();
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

    function request(kind, items, parameters, valid, done) {
      var ticket = { kind: kind, items: items, enter: false };
      loading = ticket;
      function failed(message) {
        loading = null;
        kind.message = message + ' Pulsa OK para volver a intentarlo.';
        if (shown(kind)) draw();
      }
      host.ask(
        parameters,
        function (data) {
          if (!valid(data)) {
            failed('El proveedor no devolvió un catálogo.');
            return;
          }
          loading = null;
          done(data);
        },
        failed
      );
      return ticket;
    }

    function isList(data) {
      return Object.prototype.toString.call(data) === '[object Array]';
    }

    function loadFolders() {
      var kind = current();
      interrupt();
      kind.message = 'Cargando carpetas…';
      drawContent();
      request(kind, false, '&action=' + kind.folderAction, isList, function (data) {
        var folders = [];
        for (var i = 0; i < data.length; i++)
          if (data[i])
            folders.push({
              id: String(data[i].category_id),
              name: String(data[i].category_name || 'Sin nombre'),
            });
        kind.folders = folders.length ? folders : null;
        kind.message = folders.length ? 'Elige una carpeta y pulsa OK.' : 'No hay carpetas.';
        if (!shown(kind)) return;
        if (follow && zone === 'tabs' && folders.length) zone = 'folders';
        draw();
        openByItself();
      });
    }

    function showFolderRow(kind) {
      if (kind.folder < kind.folderTop) kind.folderTop = kind.folder;
      else if (kind.folder >= kind.folderTop + FOLDER_ROWS)
        kind.folderTop = kind.folder - FOLDER_ROWS + 1;
    }

    // Where a section is entered: the folder used last, else the first one with something.
    function startingFolder(kind) {
      var last = lastFolders()[tab];
      for (var i = 0; i < kind.folders.length; i++) if (kind.folders[i].id === last) return i;
      if (tab === 'favorites') {
        var stored = readFavorites();
        for (var f = 0; f < kind.folders.length; f++)
          if (stored[kind.folders[f].id].length) return f;
      }
      return 0;
    }

    // A section never greets with an empty screen. The cursor stays in its place, and the
    // provider is asked once on the way in, never while moving through the folders.
    function openByItself() {
      var kind = current();
      if (detail || !kind.folders || kind.items || (loading && loading.kind === kind)) return;
      kind.folder = kind.opened === null ? startingFolder(kind) : kind.opened;
      showFolderRow(kind);
      kind.opened = null;
      openFolder(false);
    }

    function address(path, sid, extension) {
      var account = host.account;
      return (
        account.server +
        path +
        encodeURIComponent(account.user) +
        '/' +
        encodeURIComponent(account.password) +
        '/' +
        encodeURIComponent(sid) +
        '.' +
        String(extension).replace(/[^a-z0-9]/gi, '')
      );
    }

    /** A channel, film or series, from the provider's answer or from a favourite. */
    function makeItem(type, sid, source, group) {
      var rating = Number(source.rating);
      var item = {
        type: type,
        sid: String(sid),
        id: (type === 'tv' ? 'live:' : type === 'movies' ? 'movie:' : 'series:') + sid,
        title: String(source.name || 'Sin nombre'),
        image: String(source.image || ''),
        extension: type === 'tv' ? 'ts' : String(source.extension || 'mp4'),
        rating: rating > 0 ? Math.round(rating * 10) / 10 : 0,
        group: group,
      };
      if (type !== 'series')
        item.url = address(type === 'tv' ? '/live/' : '/movie/', item.sid, item.extension);
      return item;
    }

    function fromProvider(type, entry, group) {
      return makeItem(
        type,
        type === 'series' ? entry.series_id : entry.stream_id,
        {
          name: entry.name,
          image: type === 'series' ? entry.cover : entry.stream_icon,
          extension: entry.container_extension,
          rating: entry.rating,
        },
        group
      );
    }

    function showItems(kind, items, empty) {
      kind.items = items.length ? items : null;
      kind.nodes = {};
      kind.item = Math.max(0, Math.min(kind.item, items.length - 1));
      kind.message = items.length ? '' : empty;
    }

    function showFavorites(kind, index) {
      var type = kind.folders[index].id;
      var stored = readFavorites()[type];
      var items = [];
      for (var i = 0; i < stored.length; i++)
        items.push(makeItem(type, stored[i].sid, stored[i], 'Favoritos'));
      kind.layout = LAYOUT[type];
      showItems(kind, items, 'Todavía no hay favoritos aquí. Añádelos con el botón amarillo.');
      scrollGrid(kind);
    }

    function toGrid() {
      zone = 'grid';
      drawFolders();
      focus();
      drawPosition();
    }

    function remember(kind, id, items) {
      if (!kind.seen[id]) kind.order.push(id);
      kind.seen[id] = items;
      if (kind.order.length > KEPT_FOLDERS) delete kind.seen[kind.order.shift()];
    }

    // enter: asked for with OK, so the cursor goes on to what the folder holds.
    function openFolder(enter) {
      var kind = current();
      if (detail && kind.folders[kind.folder].action) {
        toggleFavorite(detail.series);
        markSeries(detail);
        drawFolders();
        focus();
        return;
      }
      if (kind.opened === kind.folder && kind.items) {
        toGrid();
        return;
      }
      // Already on its way: asking again would only start it over.
      if (kind.opened === kind.folder && loading && loading.kind === kind) {
        loading.enter = true;
        return;
      }
      interrupt();
      var folder = kind.folders[kind.folder];
      kind.opened = kind.folder;
      kind.items = null;
      kind.nodes = {};
      kind.item = 0;
      kind.top = 0;
      if (detail || tab === 'favorites') {
        if (detail) showItems(kind, folder.episodes, 'No hay episodios.');
        else {
          showFavorites(kind, kind.folder);
          if (enter) keepLastFolder(tab, folder.id);
        }
        if (enter && kind.items) zone = 'grid';
        draw();
        return;
      }
      if (kind.seen[folder.id]) {
        showItems(kind, kind.seen[folder.id], '');
        keepLastFolder(kind.type, folder.id);
        if (enter) zone = 'grid';
        draw();
        return;
      }
      kind.message = 'Cargando…';
      draw();
      var parameters = '&action=' + kind.itemAction + '&category_id=';
      var asked = parameters + encodeURIComponent(folder.id);
      var ticket = request(kind, true, asked, isList, function (data) {
        var items = [];
        for (var i = 0; i < data.length; i++) {
          var entry = data[i];
          if (!entry) continue;
          var sid = kind.type === 'series' ? entry.series_id : entry.stream_id;
          if (sid !== undefined) items.push(fromProvider(kind.type, entry, folder.name));
        }
        if (items.length) {
          remember(kind, folder.id, items);
          keepLastFolder(kind.type, folder.id);
        }
        showItems(kind, items, 'No hay elementos en esta carpeta.');
        if (!shown(kind)) return;
        if (ticket.enter && follow && zone === 'folders' && items.length) zone = 'grid';
        draw();
      });
      ticket.enter = enter;
    }

    function names(text) {
      var parts = String(text || '').split(',');
      var list = [];
      for (var i = 0; i < parts.length && list.length < KEPT_CASTS; i++) {
        var name = parts[i].replace(/^\s+|\s+$/g, '');
        if (name) list.push(name);
      }
      return list;
    }

    function markSeries(open) {
      var marked = isFavorite(open.series);
      open.folders[0].name = marked ? 'Quitar de favoritos' : 'Añadir a favoritos';
    }

    function episodeItem(series, season, entry, index) {
      var info = entry.info || {};
      var number = entry.episode_num || index + 1;
      var sid = String(entry.id);
      return {
        type: 'episodes',
        sid: sid,
        id: 'episode:' + sid,
        title: 'E' + number + ' · ' + String(entry.title || 'Episodio ' + number),
        image: String(info.movie_image || series.image || ''),
        length: String(info.duration || ''),
        season: season,
        url: address('/series/', sid, entry.container_extension || 'mp4'),
      };
    }

    // Providers send the seasons either as an object by number or as a list of lists.
    function seasons(series, data) {
      var source = data.episodes || {};
      var keys = Object.keys(source).sort(function (a, b) {
        return Number(a) - Number(b);
      });
      var list = [];
      function add(key) {
        var entries = source[key];
        if (!isList(entries) || !entries.length) return;
        var number = entries[0].season || (isList(source) ? Number(key) + 1 : key);
        var episodes = [];
        for (var i = 0; i < entries.length; i++)
          if (entries[i] && entries[i].id !== undefined)
            episodes.push(episodeItem(series, number, entries[i], i));
        if (episodes.length)
          list.push({ name: 'Temporada ' + number, icon: 'stack', episodes: episodes });
      }
      for (var k = 0; k < keys.length; k++) add(keys[k]);
      return list;
    }

    function openSeries(series) {
      var from = current();
      var open = view({
        type: 'episodes',
        label: series.title,
        layout: LAYOUT.episodes,
        message: 'Cargando episodios…',
      });
      open.series = series;
      open.from = from;
      open.plot = '';
      open.cast = [];
      detail = open;
      zone = 'tabs';
      draw();
      loadSeries(open);
    }

    function loadSeries(open) {
      interrupt();
      open.message = 'Cargando episodios…';
      var parameters = '&action=get_series_info&series_id=' + encodeURIComponent(open.series.sid);
      function valid(data) {
        return Boolean(data && data.episodes);
      }
      request(open, false, parameters, valid, function (data) {
        var info = data.info || {};
        open.plot = String(info.plot || '');
        open.cast = names(info.cast || info.actors);
        var list = seasons(open.series, data);
        if (!list.length) {
          open.message = 'El proveedor no ofrece episodios de esta serie.';
          if (shown(open)) draw();
          return;
        }
        list.unshift({ name: '', icon: 'star', action: true });
        open.folders = list;
        open.folder = 1;
        open.opened = 1;
        markSeries(open);
        showItems(open, list[1].episodes, '');
        if (!shown(open)) return;
        if (follow) zone = 'grid';
        draw();
      });
    }

    function closeSeries() {
      interrupt();
      detail = null;
      zone = 'grid';
      refresh();
      draw();
    }

    function scrollGrid(kind) {
      var row = Math.floor(kind.item / kind.layout.columns);
      var top = kind.top;
      if (row < top) top = row;
      else if (row >= top + kind.layout.rows) top = row - kind.layout.rows + 1;
      var moved = top !== kind.top;
      kind.top = top;
      return moved;
    }

    // The cast of a film is a question of its own; a series already brought it.
    function castOf(item, done) {
      if (detail) {
        done(detail.cast);
        return;
      }
      host.ask(
        '&action=get_vod_info&vod_id=' + encodeURIComponent(item.sid),
        function (data) {
          var info = (data && data.info) || {};
          done(names(info.cast || info.actors));
        },
        function () {
          /* Without it there is simply no button. */
        }
      );
    }

    function watch(from) {
      var kind = current();
      var data = kind.items[kind.item];
      var live = data.type === 'tv';
      var session = {
        live: live,
        episodes: Boolean(detail),
        items: kind.items,
        index: kind.item,
        folder: detail
          ? detail.series.title + ' · ' + detail.folders[detail.opened].name
          : kind.folders[kind.opened].name,
        from: from,
        onExit: function (index) {
          kind.item = index;
          scrollGrid(kind);
          zone = 'grid';
          attach();
        },
      };
      if (!live) session.cast = castOf;
      if (!detail) session.favorite = { has: isFavorite, toggle: toggleFavorite };
      LocalcastPlayer.open(session);
    }

    // Something left half way asks where to start.
    function choose() {
      interrupt();
      var kind = current();
      var data = kind.items[kind.item];
      if (data.type === 'series') {
        openSeries(data);
        return;
      }
      var watched = data.type === 'tv' ? null : LocalcastPlayer.saved(data.id);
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
        if (id !== tab || detail) interrupt();
        detail = null;
        tab = id;
        if (current().folders) {
          zone = 'folders';
          draw();
          openByItself();
        } else {
          draw();
          if (!loading) loadFolders();
        }
      }
    }

    function goToItem(index) {
      var kind = current();
      kind.item = Math.max(0, Math.min(kind.items.length - 1, index));
      if (scrollGrid(kind)) drawContent();
      focus();
      drawPosition();
    }

    function goToFolder(index) {
      var kind = current();
      kind.folder = Math.max(0, Math.min(kind.folders.length - 1, index));
      var top = kind.folderTop;
      showFolderRow(kind);
      if (top !== kind.folderTop) drawFolders();
      else countFolders();
      focus();
      drawPosition();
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
      } else if (code === CODE.ok) {
        // A series that failed to load is asked for again.
        if (detail && !detail.folders && !loading) loadSeries(detail);
        else chooseTab();
      } else if (code === CODE.down) {
        if (current().folders) enter('folders');
      } else if (code === CODE.back) {
        if (detail) closeSeries();
        else {
          interrupt();
          host.exit();
        }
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
      else if (code === CODE.ok) openFolder(true);
      else if (code === CODE.right) {
        if (kind.items) enter('grid');
      } else if (code === CODE.back) {
        if (detail) closeSeries();
        else enter('tabs');
      }
    }

    function mark() {
      var kind = current();
      var data = kind.items[kind.item];
      if (data.type === 'episodes') return;
      toggleFavorite(data);
      delete kind.nodes[kind.item];
      if (!detail && tab === 'favorites') showFavorites(kind, kind.opened);
      if (!kind.items) zone = 'folders';
      draw();
    }

    function gridKey(code) {
      var kind = current();
      var columns = kind.layout.columns;
      var page = kind.layout.rows * columns;
      if (code === CODE.left) {
        if (kind.item % columns === 0) enter('folders');
        else goToItem(kind.item - 1);
      } else if (code === CODE.right) {
        if (columns > 1) goToItem(kind.item + 1);
      } else if (code === CODE.up) {
        if (kind.item < columns) enter('tabs');
        else goToItem(kind.item - columns);
      } else if (code === CODE.down) {
        var lastRow = Math.floor((kind.items.length - 1) / columns);
        if (Math.floor(kind.item / columns) < lastRow) goToItem(kind.item + columns);
      } else if (code === CODE.channelUp) goToItem(kind.item - page);
      else if (code === CODE.channelDown) goToItem(kind.item + page);
      else if (code === CODE.ok) choose();
      else if (code === CODE.yellow) mark();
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

  try {
    tizen.tvinputdevice.registerKey('ColorF2Yellow');
  } catch (error) {
    /* Favourites can also be marked from the player. */
  }

  window.LocalcastBrowse = {
    create: create,
    forget: function () {
      localStorage.removeItem(FAVORITES);
      localStorage.removeItem(LAST_FOLDERS);
    },
  };
})();
