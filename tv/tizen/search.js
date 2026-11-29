// The search of channels, films and series: a keyboard for the remote and the matching of
// names. browse.js shows what is found. Plain ES5 for the 2015 engine. Loads before browse.js.
(function () {
  // The results follow the typing once it pauses.
  var REST = 350;
  var SHORTEST = 2;
  var MOST = 60;
  var LONGEST = 40;
  var TYPES = ['tv', 'movies', 'series'];
  var LETTERS = ['abcdefghijklm', 'nopqrstuvwxyz', '0123456789'];
  var ACCENTS = [
    [/[áàäâã]/g, 'a'],
    [/[éèëê]/g, 'e'],
    [/[íìïî]/g, 'i'],
    [/[óòöôõ]/g, 'o'],
    [/[úùüû]/g, 'u'],
    [/ñ/g, 'n'],
    [/ç/g, 'c'],
  ];
  var CODE = { back: 10009, ok: 13, left: 37, up: 38, right: 39, down: 40 };

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** A name as it is compared: no capitals, accents or punctuation. */
  function normalize(text) {
    var plain = String(text || '').toLowerCase();
    for (var i = 0; i < ACCENTS.length; i++) plain = plain.replace(ACCENTS[i][0], ACCENTS[i][1]);
    return plain.replace(/[^a-z0-9]+/g, ' ').replace(/^ | $/g, '');
  }

  /** store: for each kind, what each folder holds. Made once, so that typing stays quick. */
  function index(store) {
    var result = {};
    function of(type) {
      var folders = store[type];
      if (!folders) return null;
      var seen = {};
      var list = [];
      var keys = Object.keys(folders);
      for (var f = 0; f < keys.length; f++) {
        var entries = folders[keys[f]];
        for (var i = 0; i < entries.length; i++) {
          var entry = entries[i];
          var id = '=' + (type === 'series' ? entry.series_id : entry.stream_id);
          if (seen[id]) continue;
          seen[id] = true;
          // The space in front tells where each word starts.
          list.push({ text: ' ' + normalize(entry.name), entry: entry });
        }
      }
      return list;
    }
    for (var t = 0; t < TYPES.length; t++) result[TYPES[t]] = of(TYPES[t]);
    return result;
  }

  // Names that start with what was typed come first, then those with a word that does.
  function matches(list, query) {
    var words = query.split(' ');
    var ranks = [[], [], []];
    var total = 0;
    for (var i = 0; i < list.length; i++) {
      var text = list[i].text;
      var all = true;
      for (var w = 0; w < words.length && all; w++) all = text.indexOf(words[w]) !== -1;
      if (!all) continue;
      total++;
      var at = text.indexOf(' ' + query);
      var rank = at === 0 ? 0 : at > 0 ? 1 : 2;
      if (ranks[rank].length < MOST) ranks[rank].push(list[i].entry);
    }
    return { entries: ranks[0].concat(ranks[1], ranks[2]).slice(0, MOST), total: total };
  }

  /** For each kind: what matches, the best first, or null if that list never arrived.
   *  Nothing at all while the text is too short to mean anything. */
  function find(made, text) {
    var query = normalize(text);
    if (query.length < SHORTEST) return null;
    var result = {};
    for (var t = 0; t < TYPES.length; t++) {
      var type = TYPES[t];
      result[type] = made[type] ? matches(made[type], query) : null;
    }
    return result;
  }

  /** host: { actions: [{ id, label, open }], changed(text) } */
  function create(host) {
    var text = '';
    var keys = [];
    // Where the cursor is on the keyboard; it opens on the first letter.
    var row = 1;
    var column = 0;
    var line = null;
    var note = null;
    var message = '';
    var rest = null;

    function show() {
      if (!line) return;
      line.textContent = text ? text + '▏' : 'Escribe para buscar▏';
      line.className = text ? 'search-text' : 'search-text empty';
      note.textContent = message;
    }

    function changed() {
      show();
      clearTimeout(rest);
      rest = setTimeout(function () {
        host.changed(text);
      }, REST);
    }

    function type(character) {
      if (text.length >= LONGEST || (character === ' ' && !/\S$/.test(text))) return;
      text += character;
      changed();
    }

    function erase() {
      text = text.slice(0, -1);
      changed();
    }

    function wipe() {
      text = '';
      changed();
    }

    function button(parent, className, label, name, action) {
      var node = element('button', className, label);
      node.type = 'button';
      node.setAttribute('data-search', name);
      var entry = { node: node, action: action };
      node.addEventListener('click', function (event) {
        event.preventDefault();
        for (var r = 0; r < keys.length; r++) {
          var c = keys[r].indexOf(entry);
          if (c !== -1) {
            row = r;
            column = c;
          }
        }
        action();
      });
      parent.appendChild(node);
      return entry;
    }

    function character(parent, value) {
      return button(parent, 'search-key', value, value, function () {
        type(value);
      });
    }

    /** Draws the keyboard into an empty box. What was typed is still there. */
    function mount(box) {
      keys = [];
      var head = element('div', 'search-head');
      line = element('p', 'search-text');
      head.appendChild(line);
      var offered = element('div', 'search-actions');
      keys.push(
        host.actions.map(function (action) {
          return button(offered, 'search-action', action.label, action.id, action.open);
        })
      );
      head.appendChild(offered);
      box.appendChild(head);
      for (var r = 0; r < LETTERS.length; r++) {
        var strip = element('div', 'search-keys');
        var entries = [];
        for (var c = 0; c < LETTERS[r].length; c++)
          entries.push(character(strip, LETTERS[r].charAt(c)));
        if (r === LETTERS.length - 1) {
          entries.push(
            button(strip, 'search-key wide', 'Espacio', 'space', function () {
              type(' ');
            })
          );
          entries.push(button(strip, 'search-key wide', 'Borrar', 'delete', erase));
          entries.push(button(strip, 'search-key wide', 'Limpiar', 'clear', wipe));
        }
        box.appendChild(strip);
        keys.push(entries);
      }
      note = element('p', 'search-note');
      box.appendChild(note);
      show();
    }

    function focus() {
      var entry = keys[row] && keys[row][column];
      if (!entry) return null;
      entry.node.focus();
      return entry.node;
    }

    function center(entry) {
      var box = entry.node.getBoundingClientRect();
      return box.left + box.width / 2;
    }

    // Up and down go to the key drawn closest, since the rows differ in length.
    function changeRow(next) {
      var x = center(keys[row][column]);
      var best = 0;
      for (var i = 1; i < keys[next].length; i++)
        if (Math.abs(center(keys[next][i]) - x) < Math.abs(center(keys[next][best]) - x)) best = i;
      row = next;
      column = best;
      focus();
    }

    function side(step) {
      var width = keys[row].length;
      column = (column + step + width) % width;
      focus();
    }

    /** 'up' or 'down' when the cursor leaves the keyboard; nothing while it stays. */
    function key(code) {
      if (code >= 48 && code <= 57) type(String(code - 48));
      else if (code >= 96 && code <= 105) type(String(code - 96));
      else if (code === CODE.left) side(-1);
      else if (code === CODE.right) side(1);
      else if (code === CODE.up) {
        if (!row) return 'up';
        changeRow(row - 1);
      } else if (code === CODE.down) {
        if (row === keys.length - 1) return 'down';
        changeRow(row + 1);
      } else if (code === CODE.ok) keys[row][column].action();
      else if (code === CODE.back) {
        // Back erases while there is something to erase.
        if (!text) return 'up';
        erase();
      }
      return '';
    }

    return {
      mount: mount,
      focus: focus,
      key: key,
      say: function (value) {
        message = value;
        show();
      },
      text: function () {
        return text;
      },
    };
  }

  window.LocalcastSearch = {
    create: create,
    index: index,
    find: find,
    normalize: normalize,
  };
})();
