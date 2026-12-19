// The catalogue screen, laid out like a television service: sections on top, what has the cursor
// under them and one row of cards for each folder. Plain ES5 for the 2015 engine.
// Loads before catalog.js.
(function () {
  var FAVORITES = 'localcast.favorites';
  // What was left half way, for "Seguir viendo".
  var RECENT = 'localcast.recent';
  var KEPT_RECENT = 30;
  var KEPT_CONTINUE = 12;
  var CONTINUE = 'continue';
  var KEPT_FAVORITES = 200;
  // The whole catalogue, asked for once on the way in. Long lists take long to arrive.
  var PRELOAD = [
    { type: 'tv', action: 'get_live_categories', folders: true, what: 'carpetas de televisión' },
    { type: 'tv', action: 'get_live_streams', what: 'canales' },
    { type: 'movies', action: 'get_vod_categories', folders: true, what: 'carpetas de cine' },
    { type: 'movies', action: 'get_vod_streams', what: 'películas' },
    { type: 'series', action: 'get_series_categories', folders: true, what: 'carpetas de series' },
    { type: 'series', action: 'get_series', what: 'series' },
  ];
  var BULK_WAIT = 90000;
  // The longest the screens are prepared for, once the lists are here, before going in.
  var WARM_WAIT = 30000;
  // The sections whose first screen is drawn, pictures and all, before going in.
  var WARMED = ['tv', 'futbol', 'basket', 'sports', 'series', 'movies'];
  // The cursor rests this long on a film or series before its card is enlarged.
  var PREVIEW_REST = 900;
  // A title's page: how many others of its folder are offered, and how many names are listed.
  var SIMILAR = 20;
  // How many opened series are remembered, and for how long.
  var SERIES_KEPT = 20;
  var SERIES_FRESH = 10 * 60 * 1000;
  var CAST_SHOWN = 6;
  // Cards that fit across and how tall a row is: films and series are shown as posters, and
  // channels as nearly square cards.
  var SQUARE = { columns: 7, height: 260 };
  var WIDE = { columns: 5, height: 258 };
  var POSTERS = { columns: 7, height: 388 };
  // The height the rows have on screen.
  var ROOM = 780;
  // Rows fetched beyond those on screen, so that they are whole when the cursor gets there.
  var AHEAD = 2;
  // Pictures that take longer than this do not hold the screen back.
  var PICTURE_WAIT = 7000;
  // Rows whose contents stay in memory.
  var KEPT_ROWS = 24;
  // The cursor has to rest before the rows it passed are asked for.
  var ROW_REST = 350;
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
    play: 415,
    playPause: 10252,
  };
  // The menu across the top. The favourites are reached from the search.
  var TABS = [
    { id: 'tv', label: 'Todos los canales' },
    { id: 'guide', label: 'Guía TV' },
    { id: 'futbol', label: 'Fútbol' },
    { id: 'calendar', label: 'Calendario deportivo' },
    { id: 'basket', label: 'Baloncesto' },
    { id: 'sports', label: 'Deportes' },
    { id: 'series', label: 'Series' },
    { id: 'movies', label: 'Cine' },
    { id: 'search', label: 'Buscar' },
  ];
  var SEARCH = TABS.length - 1;
  // The height left to what is found, under the keyboard.
  var FOUND_ROOM = 650;
  var FOUND = [
    ['tv', 'Canales'],
    ['movies', 'Películas'],
    ['series', 'Series'],
  ];
  // The section the application opens on.
  var START = 2;
  // The provider's folder of Spanish sports mixes everything: the sport sections take from it,
  // by the name of each channel, folders of their own.
  var SPANISH_SPORTS = /deport[a-z]* *espa/i;
  var FOOTBALL_PARTS = [
    ['liga', 'LaLiga', /^(?!.*(hyper|femen|campeones)).*(la ?liga|fanzone)/i],
    ['champions', 'Liga de Campeones', /liga de campeones|champions/i],
    ['hypermotion', 'LaLiga Hypermotion', /hyper ?motion/i],
    ['femenino', 'Fútbol femenino', /femen/i],
    ['clubes', 'GOL y clubes', /^gol\b|\bfc tv\b|real madrid|betis/i],
    ['dazn', 'DAZN y Vamos', /^(m[.+] ?)?dazn \d|vamos/i],
  ];
  var BASKET_PART = /baloncesto|basket|\bacb\b|euroliga|\bnba\b/i;
  var FOOTBALL_FOLDER = /liga|f[uú]tbol(?! americano)|premier|bundesliga|calcio/i;
  var BASKET_FOLDER = /\bnba\b|baloncesto|basket/i;
  // The channels the sports calendar reads, and how many of each kind at most.
  var AGENDA_CHANNELS = [
    [/^(?!.*(hyper|femen|campeones)).*la ?liga/i, 4],
    [/liga de campeones/i, 4],
    [/^(m[.+] ?)?dazn \d/i, 4],
    [/vamos|^(m[.+] ?)?deportes\b/i, 4],
    [/hyper ?motion/i, 2],
    [/baloncesto/i, 2],
    [/teledeporte/i, 1],
    [/eurosport/i, 2],
    [/golf/i, 1],
  ];
  var AGENDA_LIMIT = 24;
  var AGENDA_KEPT = 600000;
  // Today and the three days after it.
  var AGENDA_DAYS = 4;
  var DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  // A channel without a picture takes that of an equivalent one from the same provider.
  var BRANDS = [
    ['hypermotion', /hyper ?motion/i],
    ['campeones', /liga de campeones|champions/i],
    ['dazn', /dazn/i],
    ['laliga', /la ?liga/i],
    ['vamos', /vamos/i],
  ];
  // The cursor has to rest on a channel before its guide is asked for.
  var GUIDE_REST = 700;
  var KEPT_CATEGORIES = 4;
  // Folders of sport by their name.
  var SPORT_NAMES = [
    /deport|sport|f[uú]tbol|liga|motor|moto ?gp|f[oó]rmula|nascar|ciclis|rugby|golf/i,
    /(f1|nba|nfl|nhl|mlb|ufc|mma|wwe)|tenn?is|p[aá]del|box(eo|ing)|basket|baloncesto/i,
  ];

  // One loading screen, from the moment the application opens: a section is shown whole.
  var cover = document.getElementById('loading');

  function showCover(mode, text) {
    cover.className = mode;
    cover.querySelector('.loading-text').textContent = text;
  }

  function hideCover() {
    cover.className = 'off';
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function isSport(name) {
    return SPORT_NAMES[0].test(name) || SPORT_NAMES[1].test(name);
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

  // The picture host offers every picture in several sizes. The lists point at large ones, some
  // of several megabytes; a card asks for one somewhat wider than itself.
  function sized(url, width) {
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
        backdrop: item.backdrop,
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

  function brandOf(title) {
    for (var i = 0; i < BRANDS.length; i++) if (BRANDS[i][1].test(title)) return BRANDS[i][0];
    return '';
  }

  function baseOf(title) {
    return splitName(title).base.toLowerCase();
  }

  function sportsFolder(id, name, category, match) {
    return { id: id, name: name, category: category, match: match };
  }

  /** The folders of a sport section, out of the provider's folders of live channels. */
  function sportFolders(sport, categories) {
    var spain = null;
    var others = [];
    for (var i = 0; i < categories.length; i++)
      if (!spain && SPANISH_SPORTS.test(categories[i].name)) spain = categories[i];
      else others.push(categories[i]);
    var list = [];
    function part(key, name, match) {
      list.push(sportsFolder(spain.id + ':' + key, name, spain.id, match));
    }
    if (spain && sport === 'football')
      for (var p = 0; p < FOOTBALL_PARTS.length; p++)
        part(FOOTBALL_PARTS[p][0], FOOTBALL_PARTS[p][1], FOOTBALL_PARTS[p][2]);
    if (spain && sport === 'basket') part('basket', 'Baloncesto España', BASKET_PART);
    if (spain && sport === 'sports') list.push(sportsFolder(spain.id, spain.name, spain.id));
    for (var o = 0; o < others.length; o++) {
      var name = others[o].name;
      var football = FOOTBALL_FOLDER.test(name) && !/americano/i.test(name);
      var basket = BASKET_FOLDER.test(name);
      var wanted = football;
      if (sport === 'basket') wanted = basket;
      if (sport === 'sports')
        wanted = !football && !basket && (isSport(name) || /^eventos/i.test(name));
      if (wanted) list.push(sportsFolder(others[o].id, name, others[o].id));
    }
    return list;
  }

  /** The main sports channels, one of each name, whatever its qualities and copies. */
  function agendaChannels(items) {
    var chosen = [];
    var seen = {};
    function take(rule, most) {
      var taken = 0;
      for (var i = 0; i < items.length && taken < most; i++) {
        var base = baseOf(items[i].title);
        if (seen[base] || chosen.length >= AGENDA_LIMIT || !rule.test(items[i].title)) continue;
        seen[base] = true;
        chosen.push(items[i]);
        taken++;
      }
    }
    for (var r = 0; r < AGENDA_CHANNELS.length; r++)
      take(AGENDA_CHANNELS[r][0], AGENDA_CHANNELS[r][1]);
    if (!chosen.length) take(/./, AGENDA_LIMIT);
    return chosen;
  }

  function midnight(time, daysLater) {
    var date = new Date(time);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + daysLater).getTime();
  }

  function dayName(time) {
    if (time < midnight(Date.now(), 1)) return '';
    var date = new Date(time);
    return DAYS[date.getDay()] + ' ' + date.getDate();
  }

  /** What is still to be seen of the calendar, under each of its headings. */
  function agendaFor(events, heading) {
    var now = Date.now();
    var tomorrow = midnight(now, 1);
    var after = midnight(now, 2);
    return events.filter(function (event) {
      if (event.end <= now) return false;
      var on = event.start <= now;
      if (heading === 'live') return on;
      if (on) return false;
      if (heading === 'today') return event.start < tomorrow;
      if (heading === 'tomorrow') return event.start >= tomorrow && event.start < after;
      return event.start >= after;
    });
  }

  // What was left half way, newest first. Only what is needed to draw and play it again.
  function readRecent() {
    try {
      var list = JSON.parse(localStorage.getItem(RECENT));
      return Object.prototype.toString.call(list) === '[object Array]' ? list : [];
    } catch (error) {
      return [];
    }
  }

  function noteRecent(item, series) {
    if (item.type !== 'movies' && item.type !== 'episodes') return;
    var list = readRecent().filter(function (entry) {
      return entry.id !== item.id;
    });
    list.unshift({
      id: item.id,
      type: item.type,
      sid: item.sid,
      name: item.title,
      image: item.image,
      backdrop: item.backdrop || '',
      extension: item.extension,
      series: series
        ? { sid: series.sid, name: series.title, image: series.image, backdrop: series.backdrop }
        : null,
    });
    list.length = Math.min(list.length, KEPT_RECENT);
    try {
      localStorage.setItem(RECENT, JSON.stringify(list));
    } catch (error) {
      /* A full storage only means that this one is not offered again. */
    }
  }

  /** A section, or an open series: its rows and the one the cursor is on. */
  function view(settings) {
    settings.rows = null;
    settings.row = 0;
    settings.message = '';
    return settings;
  }

  /** One line of cards, with its own cursor and scroll. */
  function makeRow(settings) {
    settings.items = settings.items || null;
    settings.item = 0;
    settings.left = 0;
    settings.state = '';
    settings.error = '';
    // Cards already drawn, or being fetched ahead of the cursor.
    settings.nodes = {};
    settings.shape = WIDE;
    if (settings.type === 'tv') settings.shape = SQUARE;
    if (settings.type === 'movies' || settings.type === 'series') settings.shape = POSTERS;
    return settings;
  }

  function scrollRow(row) {
    var total = row.items ? row.items.length : 0;
    row.item = Math.max(0, Math.min(total - 1, row.item));
    var before = row.left;
    if (row.item < row.left) row.left = row.item;
    else if (row.item >= row.left + row.shape.columns) row.left = row.item - row.shape.columns + 1;
    return before !== row.left;
  }

  // How many rows fit on screen, counting from the one with the cursor.
  function onScreen(kind) {
    var height = 0;
    var count = 0;
    for (var r = kind.row; r < kind.rows.length; r++) {
      height += kind.rows[r].shape.height;
      if (count && height > (kind.room || ROOM)) break;
      count++;
    }
    return count;
  }

  function indexById(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return i;
    return -1;
  }

  /** host: { account, ask(parameters, done, failed), askAside(the same), cancel,
   *  takeOver(key), dialog, openPC, signOut(back), exit }. Positions survive leaving and
   *  coming back. */
  function create(host) {
    function channels(key, label, sport) {
      return view({
        key: key,
        type: 'tv',
        sport: sport,
        label: label,
        folderAction: 'get_live_categories',
        itemAction: 'get_live_streams',
      });
    }
    var sections = {
      futbol: channels('futbol', 'Fútbol', 'football'),
      calendar: view({ key: 'calendar', type: 'calendar', label: 'Calendario deportivo' }),
      basket: channels('basket', 'Baloncesto', 'basket'),
      sports: channels('sports', 'Deportes', 'sports'),
      tv: channels('tv', 'Todos los canales'),
      series: view({
        key: 'series',
        type: 'series',
        label: 'Series',
        folderAction: 'get_series_categories',
        itemAction: 'get_series',
      }),
      movies: view({
        key: 'movies',
        type: 'movies',
        label: 'Cine',
        folderAction: 'get_vod_categories',
        itemAction: 'get_vod_streams',
      }),
      favorites: view({ key: 'favorites', type: 'favorites', label: 'Favoritos' }),
      guide: view({ key: 'guide', type: 'guide', label: 'Guía TV' }),
      search: view({ key: 'search', type: 'search', label: 'Buscar', room: FOUND_ROOM }),
    };
    var search = null;
    // The names of everything, ready to be searched.
    var searchable = null;
    // Set while the screens are prepared behind the loading screen.
    var warming = null;
    var grid = null;
    var tab = TABS[START].id;
    var tabFocus = START;
    // Set while the loading screen covers a section that is not whole yet.
    var arriving = null;
    var started = false;
    // Where the cursor is: the menu, the button of an open series, or the rows.
    var zone = 'tabs';
    var guide = LocalcastGuide.create(host.askAside);
    var guideTimer = null;
    var rowTimer = null;
    // The folders of each kind, by the question that gives them.
    var folderLists = {};
    // The whole catalogue: for each kind, what each folder holds. A kind the provider would
    // not send whole is asked for folder by folder.
    var store = {};
    var ready = false;
    var preloading = false;
    // What is in the latest folders of live channels asked for one by one.
    var rawLive = {};
    var rawOrder = [];
    // Rows holding what the provider sent, oldest first: only a few are kept.
    var filled = [];
    var agenda = { events: null, channels: [], builtAt: 0, building: false, run: 0 };
    // Pictures seen on the provider's channels, by name and by brand, and those that failed.
    var logos = {};
    var broken = {};
    // The page of a film or series that is open: the seasons of a series, and others like it.
    var detail = null;
    // The latest series opened, so going back to one does not wait for the provider again.
    var seen = {};
    var seenOrder = [];
    // Which of its buttons has the cursor, and what each of them does.
    var actionAt = 0;
    var offers = [];
    var sheets = LocalcastSheet.create(host.askAside);
    // The enlarged card, and the wait before it.
    var preview = null;
    var previewTimer = null;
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

    function currentRow() {
      var kind = current();
      return kind.rows ? kind.rows[kind.row] : null;
    }

    // The item under the cursor, if the cursor is on one.
    function pointed() {
      var row = zone === 'rows' ? currentRow() : null;
      return row && row.items ? row.items[row.item] : null;
    }

    function focus() {
      var kind = current();
      var node = null;
      if (zone === 'rows' && kind.rows) {
        var row = kind.rows[kind.row];
        node = nodes.lines[0] && nodes.lines[0][row.items ? row.item - row.left : 0];
      } else if (zone === 'action' && detail) {
        // The buttons of a page are made before the cursor can go to one.
        if (!nodes.actions.firstChild) drawActions();
        node = nodes.actions.childNodes[actionAt];
      } else if (zone === 'keys' && kind === sections.search && search.focus()) return;
      else if (zone === 'grid' && kind === sections.guide && grid.focus()) return;
      if (!node) {
        zone = 'tabs';
        node = nodes.tabs[tabFocus];
      }
      node.focus();
    }

    function markTabs() {
      var chosen = tab === 'favorites' ? 'search' : tab;
      for (var i = 0; i < TABS.length; i++)
        nodes.tabs[i].className = TABS[i].id === chosen ? 'tab selected' : 'tab';
    }

    function learnLogos(entries) {
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (!entry || !web(entry.stream_icon)) continue;
        var url = String(entry.stream_icon);
        var base = '=' + baseOf(String(entry.name || ''));
        if (!logos[base]) logos[base] = url;
        var brand = brandOf(String(entry.name || ''));
        // For a whole brand, the pictures of Movistar+ are the ones wanted.
        if (brand && (!logos['#' + brand] || /movistarplus/i.test(url))) logos['#' + brand] = url;
      }
    }

    // The pictures worth trying, best first. A poster takes the upright one of the film or
    // series; a still takes the wide one. A channel has its own, the same without the
    // encryption that old televisions may not manage, and that of an equivalent channel. The
    // size asked for is somewhat larger than the card: sharp, and quick to arrive.
    function pictures(data, poster) {
      var list = [];
      function add(url) {
        if (web(url) && !broken[url] && list.indexOf(url) === -1) list.push(url);
      }
      function both(url, width) {
        if (!web(url)) return;
        add(sized(url, width));
        add(url);
      }
      if (poster) {
        both((data.series && data.series.image) || data.image, 'w342');
        both(data.backdrop, 'w500');
      } else {
        both(data.backdrop, 'w500');
        both(data.image, data.type === 'tv' ? 'w300' : 'w500');
        if (data.type === 'tv' && web(data.image)) add(data.image.replace(/^https:/i, 'http:'));
      }
      if (data.type === 'tv') {
        var base = baseOf(data.title);
        add(logos['=' + base]);
        add(logos['=' + base.replace(/ \d+$/, '')]);
        add(logos['#' + brandOf(data.title)]);
      }
      return list;
    }

    // The card is complete without a picture; one that really arrives changes its layout.
    function art(card, data, poster) {
      var waiting = pictures(data, poster);
      if (!waiting.length) return;
      var frame = element('span', 'art');
      var picture = element('img', 'arriving');
      var asked = waiting.shift();
      picture.alt = '';
      card.pending = true;
      function settled() {
        card.pending = false;
        check();
      }
      picture.onload = function () {
        picture.className = '';
        var layout = 'wide';
        if (poster) layout = 'poster pictured';
        else if (data.type === 'tv') layout = 'has-logo';
        else if (picture.naturalHeight > picture.naturalWidth) layout = 'upright';
        card.className = 'card ' + layout;
        settled();
      };
      picture.onerror = function () {
        broken[asked] = true;
        if (waiting.length) {
          asked = waiting.shift();
          picture.src = asked;
        } else {
          if (frame.parentNode === card) card.removeChild(frame);
          settled();
        }
      };
      picture.src = asked;
      frame.appendChild(picture);
      card.appendChild(frame);
    }

    function words(card, name, long) {
      var title = element('span', long ? 'title long' : 'title');
      title.appendChild(element('span', 'name', name));
      card.appendChild(title);
    }

    // A channel is told apart by its name, with the quality and the copy as labels.
    function channelFace(card, data) {
      var parts = splitName(data.title);
      art(card, data);
      words(card, parts.base, parts.base.length > 26);
      var tags = element('span', 'tags');
      if (parts.quality) tags.appendChild(element('span', 'quality', parts.quality));
      if (parts.variant) tags.appendChild(element('span', 'variant', parts.variant));
      card.appendChild(tags);
    }

    // A line of the calendar: when it is on, what it is and where.
    function eventFace(card, data) {
      var when = LocalcastGuide.span(data);
      if (data.start <= Date.now()) when = 'EN DIRECTO · ' + when;
      else if (dayName(data.start)) when = dayName(data.start) + ' · ' + when;
      card.appendChild(element('span', 'when', when));
      words(card, data.title, data.title.length > 34);
      card.appendChild(element('span', 'where', data.channel.title));
    }

    // The marks that change while the application is used: the star and how far it was left.
    function decorate(card, data) {
      var old = card.querySelectorAll('.favorite, .progress');
      for (var i = 0; i < old.length; i++) card.removeChild(old[i]);
      if (data.type !== 'tv' && data.type !== 'events')
        progressBar(card, LocalcastPlayer.saved(data.id));
      var markable = data.type !== 'episodes' && data.type !== 'events';
      if (markable && isFavorite(data)) card.appendChild(element('span', 'favorite', '★'));
    }

    // Cards already made keep their pictures: only their marks are brought up to date.
    function redecorate() {
      var views = Object.keys(sections).map(function (key) {
        return sections[key];
      });
      if (detail) views.push(detail);
      function each(row) {
        var made = Object.keys(row.nodes);
        for (var i = 0; i < made.length; i++)
          if (row.items && row.items[made[i]]) decorate(row.nodes[made[i]], row.items[made[i]]);
      }
      for (var v = 0; v < views.length; v++) (views[v].rows || []).forEach(each);
    }

    function progressBar(card, watched) {
      if (!watched || !watched.d) return;
      var bar = element('span', 'progress');
      var done = element('span', 'done');
      done.style.width = Math.min(100, Math.round((watched.p / watched.d) * 100)) + '%';
      bar.appendChild(done);
      card.appendChild(bar);
    }

    // A film or series is its poster; the name is only read when there is none.
    function posterFace(card, data) {
      card.className = 'card poster';
      words(card, data.title, data.title.length > 22);
      art(card, data, true);
      if (data.rating) card.appendChild(element('span', 'rating', '★ ' + data.rating));
    }

    function makeCard(kind, row, index) {
      var data = row.items[index];
      var node = element('button', 'card');
      node.type = 'button';
      if (row.shape === POSTERS) posterFace(node, data);
      else if (data.type === 'tv') channelFace(node, data);
      else if (data.type === 'events') eventFace(node, data);
      else {
        art(node, data);
        words(node, data.title, data.title.length > 30);
        var details = [];
        if (data.rating) details.push('★ ' + data.rating);
        if (data.length) details.push(data.length);
        node.appendChild(element('span', 'meta', details.join(' · ')));
      }
      decorate(node, data);
      node.addEventListener('click', function (event) {
        event.preventDefault();
        follow = true;
        zone = 'rows';
        var moved = kind.rows.indexOf(row) !== kind.row;
        kind.row = kind.rows.indexOf(row);
        row.item = index;
        if (moved) draw();
        else focus();
        choose();
      });
      return node;
    }

    function cached(kind, row, index) {
      if (!row.nodes[index]) row.nodes[index] = makeCard(kind, row, index);
      return row.nodes[index];
    }

    // A row still without its cards: it says why, and the cursor can rest on it.
    function waitingCard(kind, row) {
      var text = row.state === 'failed' ? row.error + ' Pulsa OK para reintentar.' : 'Cargando…';
      var node = element('button', 'card waiting', text);
      node.type = 'button';
      node.addEventListener('click', function (event) {
        event.preventDefault();
        follow = true;
        zone = 'rows';
        kind.row = kind.rows.indexOf(row);
        retry(row);
      });
      return node;
    }

    // Cards just outside the screen are made beforehand, so their pictures are already there
    // when the cursor arrives. Those left far behind are dropped.
    function prepare() {
      clearTimeout(ahead);
      var kind = current();
      if (!kind.rows) return;
      ahead = setTimeout(function () {
        if (!shown(kind) || !kind.rows) return;
        var end = Math.min(kind.rows.length, kind.row + onScreen(kind) + AHEAD);
        for (var r = kind.row; r < end; r++) {
          var row = kind.rows[r];
          if (!row.items) continue;
          var across = row.shape.columns;
          var first = Math.max(0, row.left - 2);
          var last = Math.min(row.items.length, row.left + across * 2 + 1);
          for (var i = first; i < last; i++) cached(kind, row, i);
          var indexes = Object.keys(row.nodes);
          for (var k = 0; k < indexes.length; k++)
            if (indexes[k] < first - across * 2 || indexes[k] >= last + across * 2)
              delete row.nodes[indexes[k]];
        }
      }, 150);
    }

    // What is already here, if the catalogue holds it.
    function held(type, category) {
      return (store[type] && store[type][category]) || null;
    }

    // Rows on screen, and those just below, take what the catalogue holds at once.
    function serve(kind) {
      if (detail || !kind.itemAction || !store[kind.type]) return;
      var end = Math.min(kind.rows.length, kind.row + onScreen(kind) + AHEAD);
      for (var r = kind.row; r < end; r++) {
        var row = kind.rows[r];
        var data = row.items ? null : held(kind.type, row.category);
        if (!data) continue;
        row.items = toItems(kind.type, data, row);
        row.nodes = {};
        row.state = '';
        scrollRow(row);
        forgetOld(kind, row);
      }
    }

    // The rows on screen; the one with the cursor is always the first.
    function drawRows() {
      var kind = current();
      dropPreview();
      nodes.rows.textContent = '';
      nodes.lines = [];
      var guided = kind === sections.guide;
      var searching = kind === sections.search;
      nodes.rows.className = guided ? 'rows guided' : searching ? 'rows searching' : 'rows';
      nodes.hero.style.display = guided || searching ? 'none' : '';
      nodes.top.style.display = detail ? 'none' : '';
      nodes.search.style.display = searching ? 'block' : 'none';
      // The page of a title says it itself.
      nodes.note.textContent = kind.rows || detail ? '' : kind.message;
      if (guided) {
        grid.draw(nodes.rows);
        return;
      }
      if (!kind.rows) return;
      serve(kind);
      function add(row) {
        var block = element('div', 'row');
        block.appendChild(element('p', 'row-title', row.name));
        var shape = row.shape === POSTERS ? ' posters' : '';
        if (shape) block.className = 'row tall';
        if (row.shape === SQUARE) block.className = 'row square';
        var strip = element('div', 'strip ' + (row.type || kind.type) + shape);
        var line = [];
        if (!row.items) line.push(waitingCard(kind, row));
        else {
          // One more than fits: what is half seen says that the row goes on.
          var last = Math.min(row.items.length, row.left + row.shape.columns + 1);
          for (var i = row.left; i < last; i++) line.push(cached(kind, row, i));
        }
        for (var n = 0; n < line.length; n++) strip.appendChild(line[n]);
        block.appendChild(strip);
        nodes.rows.appendChild(block);
        nodes.lines.push(line);
      }
      var end = kind.row + onScreen(kind);
      for (var r = kind.row; r < end; r++) add(kind.rows[r]);
      prepare();
    }

    // Whether what the section shows first has arrived, apart from its pictures.
    function answered(kind) {
      if (kind === sections.guide) return grid.whole();
      if (!kind.rows) {
        if (kind === sections.calendar) return !agenda.building;
        return !(loading && loading.kind === kind);
      }
      var end = Math.min(kind.rows.length, kind.row + onScreen(kind) + 1);
      for (var r = kind.row; r < end; r++) {
        // A failure is something to show too.
        if (kind.rows[r].state === 'failed') return true;
        if (!kind.rows[r].items) return false;
      }
      return true;
    }

    function pictured() {
      for (var r = 0; r < nodes.lines.length; r++)
        for (var c = 0; c < nodes.lines[r].length; c++) if (nodes.lines[r][c].pending) return false;
      return true;
    }

    function uncover() {
      if (arriving) clearTimeout(arriving.timer);
      arriving = null;
      started = true;
      hideCover();
    }

    // The loading screen leaves once everything it covers can be seen at once.
    function check() {
      if (warming) {
        warming();
        return;
      }
      if (!arriving) return;
      var kind = current();
      var whole = answered(kind);
      if (whole && (!kind.rows || pictured())) {
        uncover();
        return;
      }
      var text = 'Cargando ' + kind.label + '…';
      if (kind === sections.calendar && kind.message) text = kind.message;
      showCover(started ? 'section' : 'boot', text);
      if (whole && !arriving.timer) arriving.timer = setTimeout(uncover, PICTURE_WAIT);
    }

    function arrive() {
      if (arriving) clearTimeout(arriving.timer);
      arriving = { timer: null };
    }

    // first: the row's name, or the episode's inside an open series.
    function detailsOf(data, first) {
      var parts = [first];
      if (data.type === 'tv') {
        var split = splitName(data.title);
        if (split.quality) parts.push(split.quality);
      }
      if (data.rating) parts.push('★ ' + data.rating);
      if (data.length) parts.push(data.length);
      var resumable = data.type === 'movies' || data.type === 'episodes';
      var watched = resumable ? LocalcastPlayer.saved(data.id) : null;
      if (watched) parts.push('Vas por ' + LocalcastPlayer.clock(watched.p));
      return parts.join(' · ');
    }

    // Above the rows, whatever has the cursor can be read in full, however its card cuts it.
    function drawHero() {
      var kind = current();
      var data = pointed();
      var row = currentRow();
      if (detail) {
        drawSheet(data, row);
        return;
      }
      var title = kind.label;
      var line = '';
      if (data) {
        title = data.title;
        line = data.type === 'events' ? data.channel.title : detailsOf(data, row.name);
      } else if (zone === 'rows' && row) title = row.name;
      nodes.hero.className = 'hero';
      nodes.title.className = '';
      nodes.title.textContent = title;
      nodes.info.textContent = line;
      var markable = data && data.type !== 'episodes' && data.type !== 'events';
      nodes.help.style.display = markable ? '' : 'none';
      drawOnAir(kind, data);
      previewLater();
    }

    // The page of a title: large while the cursor is on its buttons, and out of the way of the
    // rows while it is on them.
    function drawSheet(data, row) {
      var open = detail;
      var item = open.item;
      var known = open.facts;
      var big = zone !== 'rows';
      clearTimeout(guideTimer);
      dropPreview();
      nodes.hero.className = big ? 'hero sheet' : 'hero sheet compact';
      nodes.rows.className = big ? 'rows peeking' : 'rows';
      nodes.help.style.display = 'none';
      nodes.title.textContent = item.title;
      nodes.title.className = big && item.title.length > 34 ? 'long' : '';
      LocalcastSheet.line(nodes.facts, item, known, item.type === 'series' ? 'Serie' : 'Película');
      function fact(className, value) {
        nodes.facts.appendChild(element('span', className, value));
      }
      if (open.seasons)
        fact('fact', open.seasons === 1 ? '1 temporada' : open.seasons + ' temporadas');
      if (loading && loading.kind === open) fact('fact seen', 'Cargando episodios…');
      var watched = item.type === 'movies' ? LocalcastPlayer.saved(item.id) : null;
      if (watched) fact('fact seen', 'Vas por ' + LocalcastPlayer.clock(watched.p));
      nodes.info.textContent = data ? detailsOf(data, data.title) : '';
      var text = known.plot;
      if (open.message) text = open.message;
      nodes.onair.textContent = big ? text : '';
      aboutSheet(known);
      LocalcastSheet.backdrop(nodes.backdrop, known);
      drawActions();
      if (zone === 'action') focus();
    }

    // Beside the plot: who is in it, what kind it is and who made it.
    function aboutSheet(known) {
      var side = nodes.side;
      side.textContent = '';
      function add(label, value) {
        if (!value) return;
        var part = element('p');
        part.appendChild(element('span', 'label', label + ': '));
        part.appendChild(element('span', 'value', value));
        side.appendChild(part);
      }
      var cast = known.cast.slice(0, CAST_SHOWN).join(', ');
      if (known.cast.length > CAST_SHOWN) cast += ' y ' + (known.cast.length - CAST_SHOWN) + ' más';
      add('Reparto', cast);
      add('Géneros', known.genres.join(', '));
      add('Dirección', known.director);
    }

    // The episode a series is played from: the one left half way, or else the first.
    function nextEpisode(open) {
      var seasonRows = (open.rows || []).filter(function (row) {
        return row.type === 'episodes';
      });
      var recent = readRecent();
      for (var i = 0; i < recent.length; i++) {
        var entry = recent[i];
        if (!entry.series || String(entry.series.sid) !== open.series.sid) continue;
        if (!LocalcastPlayer.saved(entry.id)) continue;
        for (var r = 0; r < seasonRows.length; r++) {
          var at = indexById(seasonRows[r].items, entry.id);
          if (at !== -1) return { row: seasonRows[r], at: at };
        }
      }
      return seasonRows.length ? { row: seasonRows[0], at: 0 } : null;
    }

    function playEpisode(next, from) {
      detail.row = detail.rows.indexOf(next.row);
      next.row.item = next.at;
      scrollRow(next.row);
      drawRows();
      watch(next.row.items, next.at, from);
    }

    function markSheet() {
      toggleFavorite(detail.item);
      redecorate();
      drawHero();
    }

    // Only buttons that do something are there.
    function sheetOffers() {
      var open = detail;
      var item = open.item;
      var list = [];
      function add(id, label, run) {
        list.push({ id: id, label: label, run: run });
      }
      if (item.type === 'movies') {
        var watched = LocalcastPlayer.saved(item.id);
        var from = watched ? watched.p : 0;
        var go = watched ? '▶  Continuar ' + LocalcastPlayer.clock(from) : '▶  Reproducir';
        add('play', go, function () {
          watch([item], 0, from);
        });
        if (watched)
          add('restart', 'Desde el principio', function () {
            watch([item], 0, 0);
          });
      } else {
        var next = nextEpisode(open);
        if (next) {
          var episode = next.row.items[next.at];
          var kept = LocalcastPlayer.saved(episode.id);
          var verb = kept ? '▶  Continuar ' : '▶  Reproducir ';
          var number = 'T' + next.row.id + ' ' + episode.title.split(' · ')[0];
          add('play', verb + number, function () {
            playEpisode(next, kept ? kept.p : 0);
          });
        } else if (open.failed)
          add('retry', 'Reintentar', function () {
            loadSeries(open);
          });
      }
      add('favorite', isFavorite(item) ? '✓  En favoritos' : '＋  Favoritos', markSheet);
      add('close', '✕  Cerrar', closeSeries);
      return list;
    }

    function drawActions() {
      var chosen = offers[actionAt] && offers[actionAt].id;
      offers = sheetOffers();
      // The cursor stays on the same button when others appear before it.
      for (var i = 0; i < offers.length; i++)
        if (detail.touched && offers[i].id === chosen) actionAt = i;
      actionAt = Math.max(0, Math.min(offers.length - 1, actionAt));
      var box = nodes.actions;
      box.textContent = '';
      offers.forEach(function (offer, index) {
        var node = element('button', 'action ' + offer.id, offer.label);
        node.type = 'button';
        node.setAttribute('data-sheet', offer.id);
        node.addEventListener('click', function (event) {
          event.preventDefault();
          follow = true;
          zone = 'action';
          actionAt = index;
          offer.run();
        });
        box.appendChild(node);
      });
    }

    function dropPreview() {
      clearTimeout(previewTimer);
      if (preview && preview.parentNode) preview.parentNode.removeChild(preview);
      preview = null;
    }

    // Resting on a film or series enlarges its card with what is known about it.
    function previewLater() {
      dropPreview();
      var data = pointed();
      if (!data || (data.type !== 'movies' && data.type !== 'series')) return;
      var shownIn = nodes;
      var card = document.activeElement;
      function still() {
        return (
          nodes === shownIn &&
          !arriving &&
          !LocalcastPlayer.active() &&
          pointed() === data &&
          document.activeElement === card &&
          nodes.rows.contains(card)
        );
      }
      previewTimer = setTimeout(function () {
        if (!still()) return;
        sheets.get(data, function (known) {
          if (!still() || preview) return;
          var keys = [{ sign: 'OK', mark: 'key-ok', label: 'Ficha' }];
          if (data.type === 'movies')
            keys.push({ sign: '▶', mark: 'key-play', label: 'Reproducir' });
          keys.push({
            sign: '',
            mark: 'yellow-key',
            label: isFavorite(data) ? 'Quitar de favoritos' : 'Favoritos',
          });
          preview = LocalcastSheet.enlarge(nodes.root, card, data, known, keys);
        });
      }, PREVIEW_REST);
    }

    // What is on, with how far along it is, and under it what comes next.
    function programmesOn(list, ok) {
      var found = LocalcastGuide.around(list, Date.now());
      var line = nodes.onair;
      line.textContent = '';
      if (found.now) {
        var text = 'Ahora ' + LocalcastGuide.span(found.now) + ' · ' + found.now.title;
        line.appendChild(element('span', 'now', text));
        var bar = element('span', 'on-progress');
        var done = element('span');
        var part = (Date.now() - found.now.start) / (found.now.end - found.now.start);
        done.style.width = Math.round(part * 100) + '%';
        bar.appendChild(done);
        line.appendChild(bar);
      }
      if (found.next) {
        if (found.now) line.appendChild(element('span', 'separator', '  |  '));
        var next = 'Después ' + LocalcastGuide.hour(found.next.start) + ' ' + found.next.title;
        line.appendChild(element('span', 'next', next));
      }
      if (!found.now && !found.next) line.textContent = ok ? 'Sin guía en este momento.' : '';
    }

    // Under it, what a channel is showing, or what an event or a series is about.
    function drawOnAir(kind, data) {
      clearTimeout(guideTimer);
      var text = data && data.type === 'events' ? data.description : '';
      nodes.onair.textContent = text;
      if (!data || data.type !== 'tv') return;
      var shownIn = nodes;
      function say(list, ok) {
        if (nodes !== shownIn || current() !== kind || pointed() !== data) return;
        programmesOn(list, ok);
      }
      var kept = guide.peek(data.sid);
      if (kept) say(kept.list, kept.ok);
      if (!guide.fresh(data.sid))
        guideTimer = setTimeout(function () {
          if (nodes === shownIn && pointed() === data) guide.get(data.sid, say);
        }, GUIDE_REST);
    }

    function draw() {
      markTabs();
      drawRows();
      focus();
      drawHero();
    }

    // "Seguir viendo" heads films and series while something is left half way.
    function continueItems(type) {
      var list = readRecent();
      var items = [];
      var series = {};
      for (var i = 0; i < list.length && items.length < KEPT_CONTINUE; i++) {
        var entry = list[i];
        if (!LocalcastPlayer.saved(entry.id)) continue;
        if (type === 'movies' && entry.type === 'movies')
          items.push(makeItem('movies', entry.sid, entry, 'Seguir viendo'));
        if (type !== 'series' || entry.type !== 'episodes' || !entry.series) continue;
        // One episode of each series: the one watched last.
        if (series[entry.series.sid]) continue;
        series[entry.series.sid] = true;
        items.push({
          type: 'episodes',
          sid: entry.sid,
          id: entry.id,
          title: entry.series.name + ' · ' + entry.name,
          image: entry.image || entry.series.image,
          backdrop: entry.series.backdrop,
          series: entry.series,
        });
      }
      return items;
    }

    function updateContinue(kind) {
      if (!kind.rows || (kind.type !== 'movies' && kind.type !== 'series')) return;
      var at = kind.rows[kind.row];
      var kept = kind.rows[0] && kind.rows[0].id === CONTINUE ? kind.rows.shift() : null;
      var items = continueItems(kind.type);
      function ids(list) {
        return list
          .map(function (item) {
            return item.id;
          })
          .join(' ');
      }
      if (kept && ids(items) === ids(kept.items)) {
        // The same as before: its cards are still good.
        kind.rows.unshift(kept);
      } else if (items.length) {
        var row = makeRow({ id: CONTINUE, type: kind.type, name: 'Seguir viendo', items: items });
        if (kept) row.item = kept.item;
        scrollRow(row);
        kind.rows.unshift(row);
        if (at === kept) at = row;
      }
      kind.row = Math.max(0, kind.rows.indexOf(at));
    }

    function buildFavorites(kind) {
      var stored = readFavorites();
      var headings = { tv: 'TV', series: 'Series', movies: 'Películas' };
      var before = kind.rows || [];
      var at = before[kind.row] ? before[kind.row].id : '';
      var rows = [];
      function add(type) {
        var items = [];
        for (var i = 0; i < stored[type].length; i++)
          items.push(makeItem(type, stored[type][i].sid, stored[type][i], 'Favoritos'));
        if (!items.length) return;
        var row = makeRow({ id: type, name: headings[type], type: type, items: items });
        var old = before[indexById(before, type)];
        if (old) {
          row.item = old.item;
          row.left = old.left;
          scrollRow(row);
        }
        rows.push(row);
      }
      add('tv');
      add('series');
      add('movies');
      kind.rows = rows.length ? rows : null;
      kind.row = Math.max(0, indexById(rows, at));
      kind.message = rows.length ? '' : 'Todavía no hay favoritos. Añádelos con el botón amarillo.';
    }

    function agendaRows() {
      var kind = sections.calendar;
      var headings = [
        ['live', 'En directo ahora'],
        ['today', 'Hoy'],
        ['tomorrow', 'Mañana'],
        ['later', 'Próximos días'],
      ];
      var before = kind.rows || [];
      var at = before[kind.row] ? before[kind.row].id : '';
      var rows = [];
      for (var h = 0; h < headings.length; h++) {
        var items = agendaFor(agenda.events, headings[h][0]);
        if (!items.length) continue;
        var row = makeRow({
          id: headings[h][0],
          type: 'events',
          name: headings[h][1],
          items: items,
        });
        var old = before[indexById(before, row.id)];
        if (old) {
          row.item = old.item;
          scrollRow(row);
        }
        rows.push(row);
      }
      kind.rows = rows.length ? rows : null;
      kind.row = Math.max(0, indexById(rows, at));
      kind.message = rows.length ? '' : 'No queda programación en la guía.';
    }

    // Favourites and positions may have changed while something was playing.
    function refresh() {
      redecorate();
      updateContinue(sections.movies);
      updateContinue(sections.series);
      if (sections.favorites.rows) buildFavorites(sections.favorites);
    }

    function attach() {
      var root = host.takeOver(key);
      nodes = { tabs: [], lines: [] };
      nodes.root = root;
      var top = element('div', 'topbar');
      nodes.top = top;
      var logo = element('img', 'logo');
      logo.src = 'logo.png';
      logo.alt = '';
      top.appendChild(logo);
      function addTab(index) {
        var node = element('button', 'tab', TABS[index].label);
        node.type = 'button';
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

      var hero = element('div', 'hero');
      nodes.hero = hero;
      nodes.title = element('h2');
      nodes.info = element('p', 'info');
      nodes.help = element('p', 'help');
      nodes.help.appendChild(element('span', 'yellow-key'));
      nodes.help.appendChild(element('span', '', 'Botón amarillo: favorito'));
      nodes.onair = element('p', 'onair');
      nodes.backdrop = element('div', 'backdrop');
      nodes.facts = element('p', 'facts');
      nodes.actions = element('div', 'actions');
      nodes.side = element('div', 'sheet-side');
      var status = element('div', 'status-line');
      status.appendChild(nodes.info);
      status.appendChild(nodes.help);
      hero.appendChild(nodes.backdrop);
      hero.appendChild(nodes.title);
      hero.appendChild(nodes.facts);
      hero.appendChild(nodes.actions);
      hero.appendChild(status);
      hero.appendChild(nodes.onair);
      hero.appendChild(nodes.side);
      root.appendChild(hero);
      nodes.search = element('div', 'search');
      search.mount(nodes.search);
      root.appendChild(nodes.search);
      nodes.rows = element('div', 'rows');
      root.appendChild(nodes.rows);
      nodes.note = element('p', 'note');
      root.appendChild(nodes.note);
      refresh();
      if (!ready) {
        draw();
        if (!preloading) preload();
        return;
      }
      if (!started) arrive();
      draw();
      openByItself();
      check();
    }

    // Only what is drawn and played is kept: whole lists are large for an old television.
    function slim(entry) {
      return {
        name: entry.name,
        stream_id: entry.stream_id,
        series_id: entry.series_id,
        stream_icon: entry.stream_icon,
        cover: entry.cover,
        backdrop_path: wide(entry.backdrop_path),
        container_extension: entry.container_extension,
        rating: entry.rating,
      };
    }

    // A list that does not say which folder each entry is in is of no use whole.
    function keepAll(type, data) {
      var byFolder = {};
      var any = false;
      for (var i = 0; i < data.length; i++) {
        var entry = data[i];
        if (!entry || entry.category_id === undefined || entry.category_id === null) continue;
        var id = String(entry.category_id);
        if (!byFolder[id]) byFolder[id] = [];
        byFolder[id].push(slim(entry));
        any = true;
      }
      if (!any) return;
      store[type] = byFolder;
      if (type === 'tv') learnLogos(data);
    }

    // Everything is brought in behind the loading screen, one question at a time, so that
    // nothing has to be waited for afterwards.
    function preload() {
      preloading = true;
      function finish() {
        warm(function () {
          preloading = false;
          ready = true;
          // The cursor starts on the first card, ready to be moved.
          if (follow && zone === 'tabs' && current().rows) zone = 'rows';
          attach();
        });
      }
      function next(index) {
        var part = PRELOAD[index];
        if (!part) {
          finish();
          return;
        }
        var step = ' (' + (index + 1) + ' de ' + PRELOAD.length + ')';
        showCover('boot', 'Cargando ' + part.what + '…' + step);
        host.ask(
          '&action=' + part.action,
          function (data) {
            if (isList(data)) {
              if (!part.folders) keepAll(part.type, data);
              else if (data.length) folderLists[part.action] = toFolders(data);
            }
            next(index + 1);
          },
          function () {
            // Without even its folders the provider is not answering: the section on screen
            // asks again and says so. A long list that failed is asked for folder by folder.
            if (part.folders) finish();
            else next(index + 1);
          },
          BULK_WAIT
        );
      }
      next(0);
    }

    // The first screen of a section: its rows filled and its cards made, so that their
    // pictures are already here when the section is chosen.
    function drawAhead(kind, cards) {
      var end = Math.min(kind.rows.length, onScreen(kind));
      for (var r = 0; r < end; r++) {
        var row = kind.rows[r];
        if (!row.items) {
          var data = held(kind.type, row.category);
          if (!data) continue;
          row.items = toItems(kind.type, data, row);
        }
        // What is seen on the way into a section is never let go.
        row.pinned = true;
        var last = Math.min(row.items.length, row.shape.columns + 1);
        for (var i = 0; i < last; i++) cards.push(cached(kind, row, i));
      }
    }

    // With the lists here, everything a section shows on the way in is got ready: rows,
    // pictures, the sports calendar, the television guide and the names to search.
    function warm(done) {
      var cards = [];
      // One for the setting up itself, so that it cannot end half way through it.
      var waited = 1;
      var over = false;
      var timer = null;
      function end() {
        if (over) return;
        over = true;
        clearTimeout(timer);
        warming = null;
        done();
      }
      function progress() {
        if (over) return;
        var missing = 0;
        for (var c = 0; c < cards.length; c++) if (cards[c].pending) missing++;
        var text = 'Preparando las pantallas…';
        if (missing) text += ' (faltan ' + missing + ' imágenes)';
        else if (waited) text += ' (leyendo la guía)';
        showCover('boot', text);
        if (!waited && !missing) end();
      }
      function task() {
        var counted = false;
        waited++;
        return function () {
          if (counted) return;
          counted = true;
          waited--;
          if (warming) progress();
        };
      }
      showCover('boot', 'Preparando las pantallas…');
      timer = setTimeout(end, WARM_WAIT);
      searchable = LocalcastSearch.index(store);
      WARMED.forEach(function (id) {
        var kind = sections[id];
        var folders = folderLists[kind.folderAction];
        if (!folders || !store[kind.type]) return;
        buildRows(kind, folders);
        if (!kind.rows) return;
        drawAhead(kind, cards);
        // What is on, for the channel the cursor lands on.
        var first = kind.type === 'tv' && kind.rows[0].items && kind.rows[0].items[0];
        if (first) guide.get(first.sid, task());
      });
      if (store.tv && folderLists.get_live_categories) {
        buildAgenda(task());
        grid.warm(task());
      }
      waited--;
      warming = progress;
      progress();
    }

    // A newer request replaces the previous one, which must not stay "loading" for ever.
    function interrupt() {
      clearTimeout(rowTimer);
      if (!loading) return;
      var stopped = loading;
      loading = null;
      host.cancel();
      if (stopped.kind === sections.calendar) agenda.building = false;
      if (stopped.row) stopped.row.state = '';
      stopped.kind.message = '';
    }

    function request(kind, parameters, valid, done, failure) {
      var ticket = { kind: kind, row: null };
      loading = ticket;
      function failed(message) {
        loading = null;
        failure(message);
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

    function toFolders(data) {
      var folders = [];
      for (var i = 0; i < data.length; i++)
        if (data[i])
          folders.push({
            id: String(data[i].category_id),
            name: String(data[i].category_name || 'Sin nombre'),
          });
      return folders;
    }

    function failedSection(kind) {
      return function (message) {
        kind.message = message + ' Pulsa OK para volver a intentarlo.';
        if (shown(kind)) {
          draw();
          check();
        }
      };
    }

    // With the whole catalogue it is known beforehand which folders have something to show.
    function hasSomething(type, folder) {
      if (!store[type]) return true;
      var data = held(type, folder.category || folder.id) || [];
      for (var i = 0; i < data.length; i++)
        if (!folder.match || folder.match.test(String(data[i].name || ''))) return true;
      return false;
    }

    function buildRows(kind, all) {
      var folders = kind.sport ? sportFolders(kind.sport, all) : all;
      var rows = [];
      function add(folder) {
        if (!hasSomething(kind.type, folder)) return;
        rows.push(
          makeRow({
            id: folder.id,
            type: kind.type,
            name: folder.name,
            category: folder.category || folder.id,
            match: folder.match,
          })
        );
      }
      for (var i = 0; i < folders.length; i++) add(folders[i]);
      kind.rows = rows.length ? rows : null;
      kind.row = 0;
      kind.message = rows.length ? '' : 'No hay carpetas aquí.';
      updateContinue(kind);
      kind.row = 0;
    }

    function showFolders(kind, all) {
      buildRows(kind, all);
      if (!shown(kind)) return;
      if (follow && zone === 'tabs' && kind.rows) zone = 'rows';
      draw();
      pump();
      check();
    }

    function loadFolders() {
      var kind = current();
      interrupt();
      var known = folderLists[kind.folderAction];
      if (known) {
        showFolders(kind, known);
        return;
      }
      kind.message = 'Cargando…';
      drawRows();
      request(
        kind,
        '&action=' + kind.folderAction,
        isList,
        function (data) {
          var folders = toFolders(data);
          if (folders.length) folderLists[kind.folderAction] = folders;
          showFolders(kind, folders);
        },
        failedSection(kind)
      );
    }

    // What a section needs on the way in. The cursor stays where it was put.
    function openByItself() {
      var kind = current();
      if (detail || kind === sections.favorites || kind === sections.search) return;
      if (kind === sections.guide) {
        grid.load();
        return;
      }
      if (kind === sections.calendar) {
        // An old calendar stays on show while it is read again.
        if (!fresh() && !agenda.building) buildAgenda();
        return;
      }
      if (!kind.rows) {
        if (!loading) loadFolders();
      } else pump();
    }

    // The rows on screen ask for what they hold, one at a time.
    function pump() {
      clearTimeout(rowTimer);
      var kind = current();
      if (detail || !kind.rows || !kind.itemAction || loading) return;
      var end = Math.min(kind.rows.length, kind.row + onScreen(kind) + AHEAD);
      for (var r = kind.row; r < end; r++) {
        var row = kind.rows[r];
        if (row.items || row.state === 'loading') continue;
        // After a failure the provider is left alone until the user asks again.
        if (row.state === 'failed') return;
        loadRow(kind, row);
        return;
      }
    }

    // Going quickly through the rows asks for nothing until the cursor rests.
    function pumpLater() {
      clearTimeout(rowTimer);
      rowTimer = setTimeout(pump, ROW_REST);
    }

    function retry(row) {
      if (row.state !== 'failed') return;
      row.state = '';
      draw();
      pump();
    }

    function forgetOld(kind, row) {
      if (row.pinned) return;
      var at = filled.indexOf(row);
      if (at !== -1) filled.splice(at, 1);
      filled.push(row);
      while (filled.length > KEPT_ROWS) {
        var old = filled.shift();
        var place = kind.rows.indexOf(old);
        // One on screen stays, whatever its age.
        if (place >= kind.row && place < kind.row + onScreen(kind) + AHEAD) {
          filled.push(old);
          return;
        }
        old.items = null;
        old.nodes = {};
        old.state = '';
      }
    }

    function fillRow(kind, row, data) {
      var items = toItems(kind.type, data, row);
      var place = kind.rows.indexOf(row);
      row.state = '';
      // A folder with nothing in it is not shown.
      if (!items.length) {
        kind.rows.splice(place, 1);
        if (place < kind.row || kind.row >= kind.rows.length) kind.row = Math.max(0, kind.row - 1);
        if (!kind.rows.length) {
          kind.rows = null;
          kind.message = 'No hay nada en estas carpetas.';
        }
      } else {
        row.items = items;
        row.nodes = {};
        scrollRow(row);
        forgetOld(kind, row);
      }
      if (shown(kind)) {
        draw();
        check();
      }
    }

    function loadRow(kind, row) {
      var live = kind.type === 'tv';
      if (live && rawLive[row.category]) {
        fillRow(kind, row, rawLive[row.category]);
        pump();
        return;
      }
      row.state = 'loading';
      var asked = '&action=' + kind.itemAction + '&category_id=';
      var ticket = request(
        kind,
        asked + encodeURIComponent(row.category),
        isList,
        function (data) {
          if (live) keepRaw(row.category, data);
          fillRow(kind, row, data);
          pump();
        },
        function (message) {
          row.state = 'failed';
          row.error = message;
          if (shown(kind)) {
            draw();
            check();
          }
        }
      );
      if (loading === ticket) ticket.row = row;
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

    /** A channel, film or series, from the provider's answer or from what was kept of it. */
    function makeItem(type, sid, source, group) {
      var rating = Number(source.rating);
      var item = {
        type: type,
        sid: String(sid),
        id: (type === 'tv' ? 'live:' : type === 'movies' ? 'movie:' : 'series:') + sid,
        title: String(source.name || 'Sin nombre'),
        image: String(source.image || ''),
        backdrop: String(source.backdrop || ''),
        extension: type === 'tv' ? 'ts' : String(source.extension || 'mp4'),
        rating: rating > 0 ? Math.round(rating * 10) / 10 : 0,
        group: group,
      };
      if (type !== 'series')
        item.url = address(type === 'tv' ? '/live/' : '/movie/', item.sid, item.extension);
      return item;
    }

    // The wide picture comes as one address or as a list of them.
    function wide(value) {
      var first = isList(value) ? value[0] : value;
      return typeof first === 'string' ? first : '';
    }

    function fromProvider(type, entry, group) {
      return makeItem(
        type,
        type === 'series' ? entry.series_id : entry.stream_id,
        {
          name: entry.name,
          image: type === 'series' ? entry.cover : entry.stream_icon,
          backdrop: type === 'tv' ? '' : wide(entry.backdrop_path),
          extension: entry.container_extension,
          rating: entry.rating,
        },
        group
      );
    }

    // Several rows of the sport sections come from one folder of the provider.
    function keepRaw(category, data) {
      learnLogos(data);
      if (!rawLive[category]) rawOrder.push(category);
      rawLive[category] = data;
      if (rawOrder.length > KEPT_CATEGORIES) delete rawLive[rawOrder.shift()];
    }

    function toItems(type, data, folder) {
      var items = [];
      for (var i = 0; i < data.length; i++) {
        var entry = data[i];
        if (!entry) continue;
        var sid = type === 'series' ? entry.series_id : entry.stream_id;
        if (sid === undefined) continue;
        if (folder.match && !folder.match.test(String(entry.name || ''))) continue;
        items.push(fromProvider(type, entry, folder.name));
      }
      return items;
    }

    function fresh() {
      return Boolean(agenda.events) && Date.now() - agenda.builtAt < AGENDA_KEPT;
    }

    // Leaving the calendar, or watching something, stops what it still wanted to ask.
    function stopAgenda() {
      if (agenda.building) {
        agenda.run++;
        agenda.building = false;
        if (!sections.calendar.rows) sections.calendar.message = '';
      }
      guide.drop();
    }

    // The guide of each main sports channel, put together in order of time.
    function buildAgenda(done) {
      var kind = sections.calendar;
      interrupt();
      var run = ++agenda.run;
      agenda.building = true;
      // One already read stays on show until the new one is whole.
      if (!agenda.events) {
        kind.rows = null;
        kind.row = 0;
      }
      function ended() {
        if (done) done();
      }
      function say(text) {
        if (kind.rows) return;
        kind.message = text;
        if (shown(kind)) {
          drawRows();
          drawHero();
          // What is being waited for is also told on the loading screen.
          if (agenda.building) check();
        }
      }
      function give(text) {
        agenda.building = false;
        say(text);
        ended();
        if (shown(kind)) check();
      }
      // A failed question leaves its own message; the calendar is no longer on its way.
      function failed(message) {
        give(message + ' Pulsa OK para volver a intentarlo.');
      }
      say('Preparando el calendario…');

      function read(list) {
        var chosen = agendaChannels(list);
        if (!chosen.length) {
          give('No hay canales de deportes para el calendario.');
          return;
        }
        var guides = [];
        var left = chosen.length;
        var answered = 0;
        say('Leyendo la guía de ' + chosen.length + ' canales…');
        function collect(position) {
          guide.get(
            chosen[position].sid,
            function (programmes, ok) {
              if (run !== agenda.run) return;
              guides[position] = programmes;
              if (ok) answered++;
              left--;
              if (left)
                say('Leyendo la guía: faltan ' + left + ' de ' + chosen.length + ' canales…');
              else finish(chosen, guides, answered);
            },
            true
          );
        }
        for (var i = 0; i < chosen.length; i++) collect(i);
      }

      function finish(chosen, guides, answered) {
        if (!answered) {
          give('No se pudo obtener la guía. Pulsa OK para volver a intentarlo.');
          return;
        }
        var events = [];
        var seen = {};
        var limit = midnight(Date.now(), AGENDA_DAYS);
        function add(channel, programme) {
          var id = programme.title.toLowerCase() + '@' + programme.start;
          if (seen[id] || programme.end <= Date.now() || programme.start >= limit) return;
          seen[id] = true;
          events.push({
            type: 'events',
            id: id,
            sid: channel.sid,
            title: programme.title,
            description: programme.description,
            start: programme.start,
            end: programme.end,
            channel: channel,
          });
        }
        for (var c = 0; c < chosen.length; c++)
          for (var p = 0; p < guides[c].length; p++) add(chosen[c], guides[c][p]);
        if (!events.length) {
          give('El proveedor no da programación de estos canales.');
          return;
        }
        events.sort(function (a, b) {
          return a.start - b.start;
        });
        agenda.events = events;
        agenda.channels = chosen;
        agenda.builtAt = Date.now();
        agenda.building = false;
        // Rows are not changed from under the cursor: the new ones show on the way back in.
        var under = shown(kind) && zone === 'rows' && Boolean(kind.rows);
        if (!under) agendaRows();
        ended();
        if (under || !shown(kind)) return;
        if (follow && zone === 'tabs' && kind.rows) zone = 'rows';
        draw();
        check();
      }

      function channelsOf(category) {
        function use(data) {
          read(toItems('tv', data, category));
        }
        var here = held('tv', category.id) || rawLive[category.id];
        if (here) use(here);
        else {
          var asked = '&action=get_live_streams&category_id=' + encodeURIComponent(category.id);
          request(
            kind,
            asked,
            isList,
            function (data) {
              keepRaw(category.id, data);
              use(data);
            },
            failed
          );
        }
      }

      function sportsOf(categories) {
        var found = null;
        for (var i = 0; i < categories.length && !found; i++)
          if (SPANISH_SPORTS.test(categories[i].name)) found = categories[i];
        for (var s = 0; s < categories.length && !found; s++)
          if (isSport(categories[s].name)) found = categories[s];
        if (found) channelsOf(found);
        else give('No hay una carpeta de deportes para el calendario.');
      }

      if (folderLists.get_live_categories) sportsOf(folderLists.get_live_categories);
      else {
        request(
          kind,
          '&action=get_live_categories',
          isList,
          function (data) {
            var folders = toFolders(data);
            if (folders.length) folderLists.get_live_categories = folders;
            sportsOf(folders);
          },
          failed
        );
      }
    }

    function episodeItem(series, season, entry, index) {
      var info = entry.info || {};
      var number = entry.episode_num || index + 1;
      var sid = String(entry.id);
      var extension = entry.container_extension || 'mp4';
      return {
        type: 'episodes',
        sid: sid,
        id: 'episode:' + sid,
        title: 'E' + number + ' · ' + String(entry.title || 'Episodio ' + number),
        image: String(info.movie_image || series.image || ''),
        backdrop: info.movie_image ? '' : String(series.backdrop || ''),
        extension: String(extension),
        length: String(info.duration || ''),
        season: season,
        url: address('/series/', sid, extension),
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
          list.push(
            makeRow({
              id: String(number),
              name: 'Temporada ' + number,
              type: 'episodes',
              items: episodes,
            })
          );
      }
      for (var k = 0; k < keys.length; k++) add(keys[k]);
      return list;
    }

    // Others of the same folder of the provider, starting after this one: the lists say nothing
    // about how alike two titles are, and the row says where they come from.
    function similarRow(item) {
      var folders = store[item.type];
      if (!folders) return null;
      var field = item.type === 'series' ? 'series_id' : 'stream_id';
      var asked = item.type === 'series' ? 'get_series_categories' : 'get_vod_categories';
      var ids = Object.keys(folders);
      for (var f = 0; f < ids.length; f++) {
        var entries = folders[ids[f]];
        for (var i = 0; i < entries.length; i++) {
          if (String(entries[i][field]) !== item.sid) continue;
          var others = entries
            .slice(i + 1)
            .concat(entries.slice(0, i))
            .slice(0, SIMILAR);
          var list = folderLists[asked];
          var at = list ? indexById(list, ids[f]) : -1;
          var name = at === -1 ? '' : list[at].name;
          var items = toItems(item.type, others, { name: name || 'Similares' });
          if (!items.length) return null;
          return makeRow({
            id: 'similar',
            type: item.type,
            name: name ? 'Similares · de la carpeta «' + name + '»' : 'Similares · misma carpeta',
            items: items,
          });
        }
      }
      return null;
    }

    // The page of a film or series. target: the episode the cursor should be on, coming from
    // "Seguir viendo".
    function openSheet(item, target) {
      var open = view({ type: 'sheet', label: item.title });
      open.item = item;
      open.series = item.type === 'series' ? item : null;
      open.target = target || '';
      open.facts = LocalcastSheet.facts(item, null);
      open.cast = [];
      open.seasons = 0;
      open.failed = false;
      open.touched = false;
      open.similar = similarRow(item);
      if (!open.series && open.similar) open.rows = [open.similar];
      uncover();
      detail = open;
      zone = 'action';
      actionAt = 0;
      offers = [];
      draw();
      if (open.series) loadSeries(open);
      else
        sheets.get(item, function (known) {
          open.facts = known;
          open.cast = known.cast;
          if (detail !== open || LocalcastPlayer.active()) return;
          if (nodes.root.contains(nodes.hero)) drawHero();
        });
    }

    function loadSeries(open) {
      interrupt();
      open.failed = false;
      open.message = '';
      var parameters = '&action=get_series_info&series_id=' + encodeURIComponent(open.series.sid);
      function valid(data) {
        return Boolean(data && data.episodes);
      }
      function done(data) {
        open.facts = sheets.keep(open.series, data);
        open.cast = open.facts.cast;
        var list = seasons(open.series, data);
        open.seasons = list.length;
        if (!list.length) open.message = 'El proveedor no ofrece episodios de esta serie.';
        if (open.similar) list.push(open.similar);
        open.rows = list.length ? list : null;
        open.row = 0;
        var wanted = false;
        for (var r = 0; r < list.length; r++) {
          var at = indexById(list[r].items, 'episode:' + open.target);
          if (at === -1) continue;
          open.row = r;
          list[r].item = at;
          scrollRow(list[r]);
          wanted = true;
        }
        if (!shown(open)) return;
        if (wanted && follow) zone = 'rows';
        draw();
        check();
      }
      function failed(message) {
        open.failed = true;
        open.message = message;
        if (shown(open)) {
          draw();
          check();
        }
      }
      var known = seen[open.series.sid];
      if (known && Date.now() - known.at < SERIES_FRESH) {
        done(known.data);
        return;
      }
      function received(data) {
        var sid = open.series.sid;
        if (!seen[sid]) seenOrder.push(sid);
        seen[sid] = { data: data, at: Date.now() };
        if (seenOrder.length > SERIES_KEPT) delete seen[seenOrder.shift()];
        done(data);
      }
      request(open, parameters, valid, received, failed);
      if (shown(open)) draw();
    }

    function closeSeries() {
      interrupt();
      uncover();
      detail = null;
      zone = 'rows';
      refresh();
      draw();
      pump();
    }

    // The cast of a film is a question of its own; a series already brought it.
    function castOf(item, done) {
      if (detail && detail.series) {
        done(detail.cast);
        return;
      }
      sheets.get(item, function (known) {
        done(known.cast);
      });
    }

    function guideOf(item, done) {
      guide.get(item.sid, done);
    }

    // A line of the calendar opens its channel; the others of the calendar are one key away.
    function watchEvent(event) {
      stopAgenda();
      LocalcastPlayer.open({
        live: true,
        items: agenda.channels,
        index: Math.max(0, agenda.channels.indexOf(event.channel)),
        folder: 'Calendario deportivo',
        from: 0,
        guide: guideOf,
        favorite: { has: isFavorite, toggle: toggleFavorite },
        onExit: function () {
          zone = 'rows';
          attach();
        },
      });
    }

    // Plays one of a list: the row under the cursor, or the film of the page that is open.
    function watch(items, index, from) {
      var kind = current();
      var row = currentRow();
      var data = items[index];
      var live = data.type === 'tv';
      var episode = data.type === 'episodes';
      var series = detail && episode ? detail.series : null;
      var inRow = Boolean(row && row.items === items);
      var onPage = zone === 'action';
      clearTimeout(rowTimer);
      dropPreview();
      stopAgenda();
      noteRecent(data, series);
      var session = {
        live: live,
        episodes: episode,
        items: items,
        index: index,
        folder: series ? series.title + ' · ' + row.name : inRow ? row.name : data.group || '',
        from: from,
        onExit: function (last) {
          var played = items[last];
          noteRecent(played, series);
          zone = onPage && detail ? 'action' : 'rows';
          if (inRow) {
            row.item = last;
            scrollRow(row);
          }
          refresh();
          // The row may have been rebuilt, and in another order.
          var after = inRow && kind.rows && kind.rows[kind.row];
          if (after && after.items) {
            var at = indexById(after.items, played.id);
            if (at !== -1) after.item = at;
            scrollRow(after);
          }
          attach();
        },
      };
      if (live) session.guide = guideOf;
      else session.cast = castOf;
      if (!episode) session.favorite = { has: isFavorite, toggle: toggleFavorite };
      LocalcastPlayer.open(session);
    }

    // A film or series opens its page; an episode left half way asks where to start.
    function choose() {
      var data = pointed();
      if (!data) return;
      interrupt();
      dropPreview();
      if (data.type === 'events') {
        if (data.start <= Date.now()) watchEvent(data);
        else
          host.dialog(
            data.title,
            [
              {
                label: 'Ver ahora ' + data.channel.title,
                open: function () {
                  watchEvent(data);
                },
              },
              {
                label: 'Volver (empieza ' + startsAt(data.start) + ')',
                open: attach,
              },
            ],
            attach
          );
        return;
      }
      if (data.type === 'series' || data.type === 'movies') {
        openSheet(data);
        return;
      }
      // An episode of "Seguir viendo" goes to its place inside the series.
      if (data.series) {
        openSheet(makeItem('series', data.series.sid, data.series, 'Series'), data.sid);
        return;
      }
      var row = currentRow();
      var watched = data.type === 'tv' ? null : LocalcastPlayer.saved(data.id);
      if (!watched) {
        watch(row.items, row.item, 0);
        return;
      }
      host.dialog(
        data.title,
        [
          {
            label: 'Continuar desde ' + LocalcastPlayer.clock(watched.p),
            open: function () {
              watch(row.items, row.item, watched.p);
            },
          },
          {
            label: 'Desde el principio',
            open: function () {
              watch(row.items, row.item, 0);
            },
          },
        ],
        attach
      );
    }

    // The play key of the remote starts a film without going through its page.
    function playAtOnce() {
      var data = pointed();
      if (!data || data.type !== 'movies') {
        choose();
        return;
      }
      interrupt();
      var watched = LocalcastPlayer.saved(data.id);
      var row = currentRow();
      watch(row.items, row.item, watched ? watched.p : 0);
    }

    // What the guide asks the catalogue for: the folders of live channels with something in
    // them, and the channels of one.
    function guideFolders(done, failed) {
      function use(folders) {
        done(
          folders.filter(function (folder) {
            return hasSomething('tv', folder);
          })
        );
      }
      if (folderLists.get_live_categories) {
        use(folderLists.get_live_categories);
        return;
      }
      request(
        sections.guide,
        '&action=get_live_categories',
        isList,
        function (data) {
          var folders = toFolders(data);
          if (folders.length) folderLists.get_live_categories = folders;
          use(folders);
        },
        failed
      );
    }

    // One line for each channel: its qualities and copies share their programmes.
    function oneOfEach(items) {
      var seen = {};
      return items.filter(function (item) {
        var base = '=' + baseOf(item.title);
        if (seen[base]) return false;
        seen[base] = true;
        return true;
      });
    }

    function guideChannels(folder, done, failed) {
      function use(data) {
        done(oneOfEach(toItems('tv', data, folder)));
      }
      var here = held('tv', folder.id) || rawLive[folder.id];
      if (here) {
        use(here);
        return;
      }
      interrupt();
      request(
        sections.guide,
        '&action=get_live_streams&category_id=' + encodeURIComponent(folder.id),
        isList,
        function (data) {
          keepRaw(folder.id, data);
          use(data);
        },
        failed
      );
    }

    function watchFromGuide(items, index, folder) {
      grid.leave();
      stopAgenda();
      LocalcastPlayer.open({
        live: true,
        items: items,
        index: index,
        folder: folder,
        from: 0,
        guide: guideOf,
        favorite: { has: isFavorite, toggle: toggleFavorite },
        onExit: function (last) {
          grid.select(last);
          zone = 'grid';
          attach();
        },
      });
    }

    // What is not on yet is explained before changing channel.
    function chooseProgramme(items, index, folder, programme) {
      grid.leave();
      if (!programme || programme.start <= Date.now()) {
        watchFromGuide(items, index, folder);
        return;
      }
      host.dialog(
        programme.title,
        [
          {
            label: 'Ver ahora ' + items[index].title,
            open: function () {
              watchFromGuide(items, index, folder);
            },
          },
          { label: 'Volver (empieza ' + startsAt(programme.start) + ')', open: attach },
        ],
        attach
      );
    }

    function startsAt(time) {
      var day = dayName(time) ? 'el ' + dayName(time) + ' ' : '';
      return day + 'a las ' + LocalcastGuide.hour(time);
    }

    grid = LocalcastGrid.create({
      guide: guide,
      folders: guideFolders,
      channels: guideChannels,
      face: function (item) {
        return { name: splitName(item.title).base, pictures: pictures(item) };
      },
      watch: chooseProgramme,
      changed: function () {
        if (!shown(sections.guide)) return;
        // The cursor goes in as soon as there is something to point at.
        if (follow && zone === 'tabs' && grid.ready()) {
          zone = 'grid';
          grid.enter();
        } else if (zone === 'grid') grid.focus();
        check();
      },
    });

    function leaveSection(next) {
      dropPreview();
      if (next !== tab || detail) interrupt();
      // Leaving the guide drops what it had asked for, which the calendar may share.
      var guided = tab === 'guide' && next !== 'guide';
      if (next !== 'calendar' || guided) stopAgenda();
      if (guided) grid.leave();
      clearTimeout(guideTimer);
      detail = null;
      tab = next;
    }

    // What is already there takes the cursor at once; the rest takes it when it arrives.
    function enterSection() {
      var kind = current();
      uncover();
      if (kind === sections.favorites) buildFavorites(kind);
      if (kind === sections.calendar && agenda.events) agendaRows();
      zone = kind.rows ? 'rows' : 'tabs';
      if (kind === sections.guide && grid.ready()) zone = 'grid';
      if (kind === sections.search) zone = 'keys';
      draw();
      if (zone === 'grid') grid.enter();
      openByItself();
      // What is already here is shown at once; only a section still on its way is covered.
      if (!answered(current())) {
        arrive();
        check();
      }
    }

    // The favourites are reached from the search.
    function openSection(id) {
      leaveSection(id);
      zone = 'tabs';
      tabFocus = SEARCH;
      follow = true;
      if (current() === sections.favorites) buildFavorites(sections.favorites);
      if (current().rows) zone = 'rows';
      attach();
    }

    // Leaving the catalogue from the search: nothing of it may still be on its way.
    function aside(action) {
      return function () {
        dropPreview();
        interrupt();
        stopAgenda();
        clearTimeout(guideTimer);
        uncover();
        action();
      };
    }

    // Under the keyboard, one row for each kind with something in it.
    function showFound(text) {
      var kind = sections.search;
      var found = searchable && LocalcastSearch.find(searchable, text);
      var rows = [];
      var counts = [];
      var missing = [];
      function add(type, heading) {
        var part = found[type];
        if (!part) {
          missing.push(heading.toLowerCase());
          return;
        }
        if (!part.total) return;
        var name = heading + ' · ' + part.total;
        if (part.total > part.entries.length)
          name += ' (se muestran ' + part.entries.length + ': escribe más)';
        counts.push(heading + ': ' + part.total);
        rows.push(
          makeRow({
            id: type,
            type: type,
            name: name,
            items: toItems(type, part.entries, { name: heading }),
          })
        );
      }
      if (found) for (var i = 0; i < FOUND.length; i++) add(FOUND[i][0], FOUND[i][1]);
      kind.rows = rows.length ? rows : null;
      kind.row = 0;
      kind.message = '';
      var note = 'Canales, películas y series. Escribe al menos 2 letras.';
      if (found) note = counts.length ? counts.join('  ·  ') : 'No hay nada con ese nombre.';
      if (found && missing.length) note += '  (No se pudo cargar: ' + missing.join(', ') + '.)';
      if (!searchable) note = 'El catálogo no se cargó entero: no se puede buscar.';
      search.say(note);
      if (shown(kind)) drawRows();
    }

    search = LocalcastSearch.create({
      changed: showFound,
      actions: [
        {
          id: 'favorites',
          label: 'Favoritos',
          open: aside(function () {
            openSection('favorites');
          }),
        },
        { id: 'pc', label: 'Mi PC', open: aside(host.openPC) },
        {
          id: 'signout',
          label: 'Cerrar sesión',
          open: aside(function () {
            host.signOut(attach);
          }),
        },
      ],
    });
    search.say('Canales, películas y series. Escribe al menos 2 letras.');

    function chooseTab() {
      leaveSection(TABS[tabFocus].id);
      enterSection();
    }

    function searchKey(code) {
      var out = search.key(code);
      if (out === 'up') enter('tabs');
      else if (out === 'down' && sections.search.rows) enter('rows');
    }

    function enter(next) {
      zone = next;
      focus();
      drawHero();
    }

    function goToItem(index) {
      var row = currentRow();
      if (!row.items) return;
      row.item = index;
      if (scrollRow(row)) drawRows();
      focus();
      drawHero();
    }

    function goToRow(index) {
      var kind = current();
      kind.row = index;
      drawRows();
      focus();
      drawHero();
      pumpLater();
    }

    function toRows() {
      if (current() === sections.search) enter('keys');
      else if (current().rows) enter('rows');
      else if (current() === sections.guide && grid.enter()) zone = 'grid';
    }

    function gridKey(code) {
      if (!grid.key(code) && shown(sections.guide)) enter('tabs');
    }

    function tabKey(code) {
      if (code === CODE.left || code === CODE.right) {
        var step = code === CODE.right ? 1 : -1;
        tabFocus = (tabFocus + step + TABS.length) % TABS.length;
        focus();
      } else if (code === CODE.ok) chooseTab();
      else if (code === CODE.down) toRows();
      else if (code === CODE.back) {
        interrupt();
        host.exit();
      }
    }

    function actionKey(code) {
      if (code === CODE.left || code === CODE.right) {
        var step = code === CODE.right ? 1 : -1;
        actionAt = Math.max(0, Math.min(offers.length - 1, actionAt + step));
        detail.touched = true;
        focus();
      } else if (code === CODE.down) {
        if (detail.rows) enter('rows');
      } else if (code === CODE.ok) offers[actionAt].run();
      else if (code === CODE.play || code === CODE.playPause) {
        if (offers[0].id === 'play') offers[0].run();
      } else if (code === CODE.yellow) markSheet();
      else if (code === CODE.back) closeSeries();
    }

    function mark() {
      var data = pointed();
      if (!data || data.type === 'episodes' || data.type === 'events') return;
      toggleFavorite(data);
      var row = currentRow();
      redecorate();
      if (!detail && tab === 'favorites') buildFavorites(current());
      draw();
    }

    function rowKey(code) {
      var kind = current();
      var row = currentRow();
      if (code === CODE.left) goToItem(row.item - 1);
      else if (code === CODE.right) goToItem(row.item + 1);
      else if (code === CODE.up) {
        if (kind.row > 0) goToRow(kind.row - 1);
        else if (current() === sections.search) enter('keys');
        else enter(detail ? 'action' : 'tabs');
      } else if (code === CODE.down) {
        if (kind.row < kind.rows.length - 1) goToRow(kind.row + 1);
      } else if (code === CODE.channelUp) goToItem(row.item - row.shape.columns);
      else if (code === CODE.channelDown) goToItem(row.item + row.shape.columns);
      else if (code === CODE.ok) {
        if (row.items) choose();
        else retry(row);
      } else if (code === CODE.play || code === CODE.playPause) {
        if (row.items) playAtOnce();
      } else if (code === CODE.yellow) mark();
      else if (code === CODE.back) {
        if (detail) closeSeries();
        else enter(current() === sections.search ? 'keys' : 'tabs');
      }
    }

    // What the loading screen covers cannot be chosen; the menu stays at hand.
    function coveredKey(code) {
      if (zone === 'tabs') return code === CODE.down;
      if (code === CODE.back || code === CODE.up) {
        follow = false;
        started = true;
        zone = 'tabs';
        focus();
        drawHero();
        check();
      }
      return true;
    }

    function key(code) {
      // While the catalogue is on its way there is nothing to choose; Back still leaves.
      if (preloading) {
        if (code === CODE.back) host.exit();
        return;
      }
      if (arriving && coveredKey(code)) return;
      follow = code === CODE.ok;
      dropPreview();
      if (zone === 'grid' && current() === sections.guide) gridKey(code);
      else if (zone === 'keys' && current() === sections.search) searchKey(code);
      else if (zone === 'rows' && current().rows) rowKey(code);
      else if (zone === 'action') actionKey(code);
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
    // Any other screen: a dialog, the sign-in or "Mi PC".
    uncover: hideCover,
    forget: function () {
      localStorage.removeItem(FAVORITES);
      localStorage.removeItem(RECENT);
      // Left by earlier versions.
      localStorage.removeItem('localcast.folders');
    },
  };
})();
