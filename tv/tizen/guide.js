// The programme guide of the live channels, asked to the user's provider a channel at a time
// and kept for a while. Plain ES5 for the 2015 engine. Loads before catalog.js.
(function () {
  var KEEP = 600000;
  // A channel that could not be asked about is tried again sooner.
  var RETRY = 120000;
  var KEPT_CHANNELS = 160;
  // For this long, what was read is still shown while it is asked again.
  var HOLD = 10800000;
  var PROGRAMMES = 40;
  // Gentle with the provider: never more questions than this at the same time.
  var PARALLEL = 2;

  // Titles arrive in base64 from most providers, and as plain text from a few.
  function decode(value) {
    var text = String(value || '');
    if (text.length % 4 === 0 && /^[A-Za-z0-9+\/]+={0,2}$/.test(text)) {
      try {
        var plain = decodeURIComponent(escape(window.atob(text)));
        if (!/[\u0000-\u0008�]/.test(plain)) text = plain;
      } catch (error) {
        /* It was not base64 after all. */
      }
    }
    return text.replace(/https?:\/\/\S+/g, '').trim();
  }

  function parse(listings) {
    var list = [];
    for (var i = 0; i < listings.length && list.length < PROGRAMMES; i++) {
      var entry = listings[i] || {};
      var start = Number(entry.start_timestamp) * 1000;
      var end = Number(entry.stop_timestamp || entry.end_timestamp) * 1000;
      var title = decode(entry.title).slice(0, 200);
      if (!title || !(start > 0) || !(end > start)) continue;
      list.push({
        start: start,
        end: end,
        title: title,
        description: decode(entry.description).slice(0, 600),
      });
    }
    return list.sort(function (a, b) {
      return a.start - b.start;
    });
  }

  /** What is on at a moment, and what comes after it. */
  function around(list, time) {
    var now = null;
    var next = null;
    for (var i = 0; i < list.length && !next; i++) {
      if (list[i].start <= time && time < list[i].end) now = list[i];
      else if (list[i].start > time) next = list[i];
    }
    return { now: now, next: next };
  }

  function hour(time) {
    var date = new Date(time);
    var minutes = date.getMinutes();
    return date.getHours() + ':' + (minutes < 10 ? '0' : '') + minutes;
  }

  function span(programme) {
    return hour(programme.start) + ' – ' + hour(programme.end);
  }

  /** ask(parameters, done, failed): a question that does not cancel any other. */
  function create(ask) {
    var kept = {};
    var order = [];
    var waiting = {};
    var queue = [];
    var active = 0;

    function younger(sid, age) {
      var entry = kept[sid];
      if (!entry || Date.now() - entry.at > (entry.ok ? age : RETRY)) return null;
      return entry;
    }

    // What can be shown at once, even if it is due to be read again.
    function peek(sid) {
      return younger(sid, HOLD);
    }

    function fresh(sid) {
      return younger(sid, KEEP);
    }

    function store(sid, list, ok) {
      if (!kept[sid]) order.push(sid);
      kept[sid] = { at: Date.now(), list: list, ok: ok };
      if (order.length > KEPT_CHANNELS) delete kept[order.shift()];
    }

    function settle(sid, list, ok) {
      active--;
      var before = peek(sid);
      // A question that fails does not erase what was read earlier.
      if (!ok && before && before.ok) list = before.list;
      else store(sid, list, ok);
      var callbacks = waiting[sid] || [];
      delete waiting[sid];
      for (var i = 0; i < callbacks.length; i++) callbacks[i].done(list, ok);
      pump();
    }

    function send(sid) {
      active++;
      var parameters = '&action=get_short_epg&limit=' + PROGRAMMES;
      ask(
        parameters + '&stream_id=' + encodeURIComponent(sid),
        function (data) {
          var listings = data && data.epg_listings;
          var valid = Object.prototype.toString.call(listings) === '[object Array]';
          settle(sid, valid ? parse(listings) : [], valid);
        },
        function () {
          settle(sid, [], false);
        }
      );
    }

    function pump() {
      while (active < PARALLEL && queue.length) send(queue.shift());
    }

    /** done(list, ok). "later" marks a question that can wait behind the others. */
    function get(sid, done, later) {
      var entry = fresh(sid);
      if (entry) {
        done(entry.list, entry.ok);
        return;
      }
      var asked = Boolean(waiting[sid]);
      if (!asked) waiting[sid] = [];
      waiting[sid].push({ done: done, later: Boolean(later) });
      var at = queue.indexOf(sid);
      if (!asked && later) queue.push(sid);
      else if (!asked) queue.unshift(sid);
      else if (!later && at > 0) queue.unshift(queue.splice(at, 1)[0]);
      pump();
    }

    // What was only wanted for later is forgotten, so that nothing competes with a video.
    function drop() {
      queue = queue.filter(function (sid) {
        var needed = waiting[sid].some(function (callback) {
          return !callback.later;
        });
        if (!needed) delete waiting[sid];
        return needed;
      });
    }

    return { get: get, peek: peek, fresh: fresh, drop: drop };
  }

  window.LocalcastGuide = { create: create, around: around, hour: hour, span: span };
})();
