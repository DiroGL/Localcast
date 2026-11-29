// What is known about a film or series: read from the provider's answer, shown enlarged over
// the card the cursor rests on and on its own page. Only what the provider really sends is
// shown; what is missing leaves no gap. Plain ES5 for the 2015 engine. Loads before browse.js.
(function () {
  var KEPT = 40;
  var KEPT_CASTS = 60;

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function text(value, most) {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    return String(value)
      .replace(/^\s+|\s+$/g, '')
      .slice(0, most || 200);
  }

  function split(value, pattern, most) {
    var parts = text(value, 4000).split(pattern);
    var list = [];
    for (var i = 0; i < parts.length && list.length < most; i++) {
      var part = parts[i].replace(/^\s+|\s+$/g, '');
      if (part) list.push(part);
    }
    return list;
  }

  /** The cast arrives as one text with commas. */
  function names(value) {
    return split(value, ',', KEPT_CASTS);
  }

  // The wide picture comes as one address or as a list of them.
  function first(value) {
    return text(Object.prototype.toString.call(value) === '[object Array]' ? value[0] : value, 500);
  }

  function web(url) {
    return /^https?:\/\//i.test(url) ? url : '';
  }

  // A smaller copy of a large picture, where the host of the pictures offers it.
  function sized(url, width) {
    return url.replace(/^(https?:\/\/image\.tmdb\.org\/t\/p\/)[^\/]+\//i, '$1' + width + '/');
  }

  function seconds(info) {
    var direct = Number(info.duration_secs);
    if (direct > 0) return direct;
    var match = /^(\d{1,2}):(\d\d):(\d\d)$/.exec(text(info.duration));
    return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0;
  }

  function lasting(total) {
    var minutes = Math.round(total / 60);
    if (minutes < 1) return '';
    var hours = Math.floor(minutes / 60);
    return (hours ? hours + ' h ' : '') + (minutes % 60) + ' min';
  }

  // Only what the picture itself says; a name is not taken as proof.
  function quality(info) {
    var width = Number(info.video && info.video.width);
    if (width >= 3200) return '4K';
    return width >= 1200 ? 'HD' : '';
  }

  /** item: the film or series; data: the provider's answer about it, or nothing yet. */
  function facts(item, data) {
    var info = (data && data.info) || {};
    var date = info.releasedate || info.release_date || info.releaseDate || info.year;
    var year = /\b(19|20)\d\d\b/.exec(text(date));
    var rating = Number(info.rating || item.rating);
    return {
      known: Boolean(data),
      plot: text(info.plot || info.description, 1200),
      cast: names(info.cast || info.actors),
      genres: split(info.genre, /[,\/|]/, 5),
      director: text(info.director),
      year: year ? year[0] : '',
      length: lasting(seconds(info)),
      quality: quality(info),
      age: text(info.age || info.mpaa_rating || info.mpaa, 12),
      rating: rating > 0 ? Math.round(rating * 10) / 10 : 0,
      backdrop: web(first(info.backdrop_path)) || web(item.backdrop || ''),
      poster: web(item.image || '') || web(text(info.movie_image || info.cover_big, 500)),
    };
  }

  /** The line of data: what it is, year, age, how long, picture and mark. */
  function line(box, item, known, lead) {
    box.textContent = '';
    function add(className, value) {
      if (value) box.appendChild(element('span', className, value));
    }
    add('fact', lead);
    add('fact', known.year);
    add('fact age', known.age);
    add('fact', known.length);
    add('fact badge', known.quality);
    add('fact', known.rating ? '★ ' + known.rating : '');
  }

  // A picture is only given room once it has really arrived.
  function picture(box, url, ready, missing) {
    var image = element('img');
    image.alt = '';
    image.onload = ready;
    image.onerror = function () {
      if (image.parentNode === box) box.removeChild(image);
      if (missing) missing();
    };
    box.appendChild(image);
    image.src = url;
  }

  /** The wide picture behind a title's page, or else its poster, whole, to one side. */
  function backdrop(box, known) {
    var wanted = known.backdrop || known.poster;
    if (box.getAttribute('data-picture') === wanted) return;
    box.setAttribute('data-picture', wanted);
    box.textContent = '';
    box.className = 'backdrop';
    if (!wanted) return;
    function upright() {
      if (!known.poster) return;
      picture(box, sized(known.poster, 'w500'), function () {
        box.className = 'backdrop upright';
      });
    }
    if (!known.backdrop) upright();
    else
      picture(
        box,
        sized(known.backdrop, 'w1280'),
        function () {
          box.className = 'backdrop wide';
        },
        upright
      );
  }

  /** ask(parameters, done, failed): a question that does not cancel any other. */
  function create(ask) {
    var kept = {};
    var order = [];
    var waiting = {};

    function key(item) {
      return item.type + ':' + item.sid;
    }

    function keep(item, data) {
      var name = key(item);
      var known = facts(item, data);
      if (!kept[name]) order.push(name);
      kept[name] = known;
      if (order.length > KEPT) delete kept[order.shift()];
      return known;
    }

    /** done(facts). Without an answer it gets what the catalogue already said. */
    function get(item, done) {
      var name = key(item);
      if (kept[name]) {
        done(kept[name]);
        return;
      }
      if (waiting[name]) {
        waiting[name].push(done);
        return;
      }
      waiting[name] = [done];
      function settle(known) {
        var callbacks = waiting[name];
        delete waiting[name];
        for (var i = 0; i < callbacks.length; i++) callbacks[i](known);
      }
      var action = item.type === 'series' ? 'get_series_info&series_id=' : 'get_vod_info&vod_id=';
      ask(
        '&action=' + action + encodeURIComponent(item.sid),
        function (data) {
          settle(data && data.info ? keep(item, data) : facts(item, null));
        },
        function () {
          settle(facts(item, null));
        }
      );
    }

    return { get: get, keep: keep };
  }

  /** The card the cursor rests on, enlarged over it. It takes no key: what it offers is said
   *  with the keys of the remote that do it. Returns the box, to take it away. */
  function enlarge(parent, card, item, known, keys) {
    var box = element('div', 'preview');
    var wide = known.backdrop;
    if (wide) {
      var stage = element('div', 'preview-picture');
      stage.appendChild(element('p', 'preview-name', item.title));
      picture(
        stage,
        sized(wide, 'w780'),
        function () {
          stage.className = 'preview-picture shown';
        },
        function () {
          box.className = 'preview plain';
        }
      );
      box.appendChild(stage);
    } else box.className = 'preview plain';
    var body = element('div', 'preview-body');
    body.appendChild(element('p', 'preview-title', item.title));
    var data = element('p', 'preview-facts');
    line(data, item, known, item.type === 'series' ? 'Serie' : 'Película');
    body.appendChild(data);
    if (known.genres.length)
      body.appendChild(element('p', 'preview-genres', known.genres.slice(0, 3).join('  •  ')));
    var offered = element('p', 'preview-keys');
    for (var i = 0; i < keys.length; i++) {
      var one = element('span', 'preview-key');
      one.appendChild(element('b', keys[i].mark, keys[i].sign));
      one.appendChild(element('span', '', keys[i].label));
      offered.appendChild(one);
    }
    body.appendChild(offered);
    box.appendChild(body);
    parent.appendChild(box);
    // Over the card it comes from, and whole on the screen.
    var from = card.getBoundingClientRect();
    var width = box.offsetWidth;
    var height = box.offsetHeight;
    var x = from.left + from.width / 2 - width / 2;
    var y = from.top + from.height / 2 - height / 2;
    box.style.left = Math.round(Math.max(48, Math.min(1872 - width, x))) + 'px';
    box.style.top = Math.round(Math.max(108, Math.min(1032 - height, y))) + 'px';
    return box;
  }

  window.LocalcastSheet = {
    create: create,
    facts: facts,
    line: line,
    backdrop: backdrop,
    enlarge: enlarge,
    names: names,
  };
})();
