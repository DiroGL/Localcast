// The Samsung application is plain ES5 for old television engines. It runs here against a minimal
// page, XMLHttpRequest and Samsung's player, which a Node test cannot provide for real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const folder = new URL('../tv/tizen/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, folder), 'utf8');

function launch(saved?: string) {
  const listeners: Record<string, (event: any) => void> = {};
  const elements: Record<string, any> = {};
  let focused = '';
  const element = (id: string) =>
    (elements[id] ??= {
      value: '',
      textContent: '',
      focus() {
        focused = id;
      },
      addEventListener: (type: string, handler: (event: any) => void) => {
        listeners[`${id}:${type}`] = handler;
      },
    });
  const requests: any[] = [];
  const timers = new Map<number, { handler: () => void; delay: number }>();
  let nextTimer = 0;
  const registered: string[] = [];
  const store = new Map<string, string>(saved ? [['localcast.server', saved]] : []);
  let exits = 0;
  // A recording stand-in for Samsung's player, which only exists on the television.
  const player: string[] = [];
  const prepares: { ok: () => void; fail: (error: unknown) => void }[] = [];
  let events: any = {};
  const note = (call: string) => void player.push(call);
  const avplay = {
    open: (url: string) => note(`open ${url}`),
    setDisplayRect: (...box: number[]) => note(`rect ${box.join(' ')}`),
    setListener: (listener: unknown) => {
      events = listener;
    },
    prepareAsync: (ok: () => void, fail: (error: unknown) => void) => {
      prepares.push({ ok, fail });
    },
    play: () => note('play'),
    pause: () => note('pause'),
    stop: () => note('stop'),
    close: () => note('close'),
  };
  const body = { className: '' };
  class FakeRequest {
    url = '';
    status = 0;
    responseText = '';
    aborted = false;
    onload?: () => void;
    onerror?: () => void;
    ontimeout?: () => void;
    open(_method: string, url: string) {
      this.url = url;
    }
    send() {
      requests.push(this);
    }
    abort() {
      this.aborted = true;
    }
  }
  runInNewContext(read('app.js'), {
    XMLHttpRequest: FakeRequest,
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    },
    webapis: { avplay },
    document: {
      body,
      getElementById: element,
      addEventListener: (type: string, handler: (event: any) => void) => {
        listeners[type] = handler;
      },
    },
    tizen: {
      application: { getCurrentApplication: () => ({ exit: () => exits++ }) },
      tvinputdevice: { registerKey: (name: string) => void registered.push(name) },
    },
    setTimeout: (handler: () => void, delay: number) => {
      timers.set(++nextTimer, { handler, delay });
      return nextTimer;
    },
    clearTimeout: (id: number) => void timers.delete(id),
  });
  function run(wanted: (delay: number) => boolean) {
    const due = [...timers].filter(([, timer]) => wanted(timer.delay));
    due.forEach(([id]) => timers.delete(id));
    due.forEach(([, timer]) => timer.handler());
  }
  return {
    element,
    requests,
    store,
    player,
    body,
    registered,
    exits: () => exits,
    focused: () => focused,
    submit(value: string) {
      element('address').value = value;
      listeners['connect:click']({ preventDefault() {} });
    },
    click: (id: string) => listeners[`${id}:click`]({ preventDefault() {} }),
    key: (keyCode: number) => listeners.keydown({ keyCode, preventDefault() {} }),
    reply(status: number, text: string, index = requests.length - 1) {
      Object.assign(requests[index], { status, responseText: text });
      requests[index].onload();
    },
    /** Runs the short polling timers; `expire` runs the long start-up watchdog. */
    retry() {
      run((delay) => delay <= 10000);
    },
    expire() {
      run((delay) => delay > 10000);
    },
    prepared: () => prepares.at(-1)!.ok(),
    pending: () => prepares.at(-1)!,
    refused: (error: unknown) => prepares.at(-1)!.fail(error),
    event: (name: string, value?: unknown) => events[name](value),
    opens: () => player.filter((call) => call.startsWith('open ')).map((call) => call.slice(5)),
  };
}
type App = ReturnType<typeof launch>;

const status = (phase: string, generation = 'g1', playback: object = {}) =>
  JSON.stringify({
    stream: {
      phase,
      generation: phase === 'live' ? generation : null,
      playback: { audio: 1, audioTracks: [{ index: 1 }], paused: false, ...playback },
    },
    viewers: 0,
  });
const stream = (generation: string, audio = 1) =>
  `http://192.0.2.20:3001/tv/${generation}/a${audio}/index.m3u8`;
/** An application already showing a live broadcast. */
function watching() {
  const app = launch('192.0.2.20');
  app.reply(200, status('live'));
  app.prepared();
  return app;
}
function poll(app: App, text: string) {
  app.retry();
  app.reply(200, text);
}

test('the first start asks for the computer address and contacts nothing', () => {
  const app = launch();
  assert.equal(app.requests.length, 0);
  assert.equal(app.element('address').value, '');
});

test('it waits for the broadcast, then plays it full screen and remembers the address', () => {
  const app = launch();
  app.submit(' 192.0.2.20 ');
  assert.equal(app.requests[0].url, 'http://192.0.2.20:3001/view-api/status');
  app.requests[0].onerror();
  assert.match(app.element('message').textContent, /No responde/);
  poll(app, status('preparing'));
  assert.equal(app.player.length, 0);
  poll(app, status('live'));
  assert.deepEqual(app.player, [`open ${stream('g1')}`, 'rect 0 0 1920 1080']);
  app.prepared();
  assert.equal(app.player.at(-1), 'play');
  assert.equal(app.body.className, 'playing');
  assert.equal(app.store.get('localcast.server'), '192.0.2.20');
});

test('a remembered address connects by itself and may include another port', () => {
  const app = launch('192.0.2.20:4000');
  assert.equal(app.element('address').value, '192.0.2.20:4000');
  assert.equal(app.requests[0].url, 'http://192.0.2.20:4000/view-api/status');
  app.reply(200, status('live'));
  assert.equal(app.opens()[0], 'http://192.0.2.20:4000/tv/g1/a1/index.m3u8');
});

test('a pasted viewer link is accepted and anything that is not an IPv4 address is refused', () => {
  const app = launch();
  app.submit('http://192.0.2.20:3001/ver');
  assert.equal(app.requests[0].url, 'http://192.0.2.20:3001/view-api/status');
  for (const value of ['', 'televisor.local', '192.0.2.300', '192.0.2.1:99999', '1.2.3.4/x?y']) {
    const other = launch();
    other.submit(value);
    assert.equal(other.requests.length, 0, value);
    assert.match(other.element('message').textContent, /dirección/);
  }
});

test('an unexpected reply keeps waiting, and a new address cancels the previous attempt', () => {
  const app = launch('192.0.2.20');
  app.reply(200, '<html>otro servidor</html>');
  app.retry();
  app.reply(404, '');
  assert.equal(app.player.length, 0);
  app.retry();
  const stale = app.requests.length - 1;
  app.submit('192.0.2.30');
  assert.equal(app.requests[stale].aborted, true);
  app.reply(200, status('live'), stale);
  assert.equal(app.player.length, 0);
});

test('it follows channel and audio changes, and reloads nothing while they stay the same', () => {
  const app = watching();
  poll(app, status('live'));
  assert.equal(app.opens().length, 1);
  poll(app, status('live', 'g2'));
  assert.deepEqual(app.opens(), [stream('g1'), stream('g2')]);
  assert.ok(app.player.indexOf('close') < app.player.indexOf(`open ${stream('g2')}`));
  app.prepared();
  poll(app, status('live', 'g2', { audio: 3 }));
  assert.equal(app.opens().at(-1), stream('g2', 3));
  poll(app, status('live', 'g3', { audio: null, audioTracks: [] }));
  assert.equal(app.opens().at(-1), stream('g3', -1));
});

test('pausing and resuming on the computer pauses and resumes the television', () => {
  const app = watching();
  poll(app, status('live', 'g1', { paused: true }));
  poll(app, status('live', 'g1', { paused: true }));
  poll(app, status('live'));
  assert.deepEqual(app.player.slice(-2), ['pause', 'play']);
  assert.equal(app.player.filter((call) => call === 'pause').length, 1);
});

test('the end of the broadcast returns to the waiting screen and a later one plays again', () => {
  const app = watching();
  poll(app, status('idle'));
  assert.equal(app.player.at(-1), 'close');
  assert.equal(app.body.className, '');
  assert.match(app.element('message').textContent, /Esperando/);
  poll(app, status('live', 'g2'));
  assert.equal(app.opens().at(-1), stream('g2'));
});

test('one missed status does not interrupt the video, repeated silence does', () => {
  const app = watching();
  for (const attempt of [1, 2]) {
    app.retry();
    app.requests.at(-1).onerror();
    assert.equal(app.body.className, 'playing', `attempt ${attempt}`);
  }
  app.retry();
  app.requests.at(-1).onerror();
  assert.equal(app.body.className, '');
  assert.match(app.element('message').textContent, /No responde/);
});

const failures: [string, (app: App) => void, RegExp][] = [
  ['refused', (app) => app.refused({ name: 'PLAYER_ERROR_NOT_SUPPORTED_FILE' }), /NOT_SUPPORTED/],
  ['error', (app) => app.event('onerror', 'PLAYER_ERROR_CONNECTION_FAILED'), /CONNECTION_FAILED/],
  ['ended', (app) => app.event('onstreamcompleted'), /terminó/],
  ['never started', (app) => app.expire(), /no empezó/],
];
for (const [name, fail, reason] of failures)
  test(`a player failure is shown with its reason and retried: ${name}`, () => {
    const app = launch('192.0.2.20');
    app.reply(200, status('live'));
    fail(app);
    assert.equal(app.player.at(-1), 'close');
    assert.equal(app.body.className, '');
    assert.match(app.element('message').textContent, reason);
    poll(app, status('live'));
    assert.equal(app.opens().length, 2);
    assert.match(app.element('banner').textContent, reason);
  });

test('a late answer from a replaced video cannot start or break the new one', () => {
  const app = launch('192.0.2.20');
  app.reply(200, status('live'));
  const old = app.pending();
  poll(app, status('live', 'g2'));
  const calls = app.player.length;
  old.ok();
  old.fail({ name: 'PLAYER_ERROR_UNKNOWN' });
  assert.equal(app.player.length, calls);
});

test('a video that started is not stopped by the start-up watchdog', () => {
  const app = watching();
  app.expire();
  assert.equal(app.body.className, 'playing');
});

const LEFT = 37,
  UP = 38,
  RIGHT = 39,
  DOWN = 40,
  OK = 13,
  BACK = 10009;

test('Back leaves the video first and the application second; other keys do not type', () => {
  const app = watching();
  app.key(OK);
  app.key(48 + 5);
  assert.equal(app.element('address').value, '192.0.2.20');
  app.key(BACK);
  assert.equal(app.exits(), 0);
  assert.equal(app.player.at(-1), 'close');
  assert.equal(app.body.className, '');
  assert.equal(app.focused(), 'connect');
  app.retry();
  assert.equal(app.requests.length, 1, 'nothing is polled after leaving the video');
  app.key(BACK);
  assert.equal(app.exits(), 1);
});

test('the arrows and OK of the remote type an address and connect without a system keyboard', () => {
  const app = launch();
  assert.equal(app.focused(), 'key-1');
  const press = (...keys: number[]) => keys.forEach((key) => app.key(key));
  press(OK); // 1
  press(RIGHT, OK); // 2
  press(DOWN, DOWN, DOWN, LEFT, OK); // .
  press(RIGHT, OK); // 0
  press(RIGHT, OK); // delete
  assert.equal(app.element('address').value, '12.');
  assert.equal(app.requests.length, 0);
  app.element('address').value = '192.0.2.2';
  press(LEFT, OK); // 0
  press(DOWN);
  assert.equal(app.focused(), 'connect');
  press(OK);
  assert.equal(app.requests[0].url, 'http://192.0.2.20:3001/view-api/status');
});

test('the selection stays inside the keypad and returns from the connect button', () => {
  const app = launch();
  for (const key of [LEFT, UP]) app.key(key);
  assert.equal(app.focused(), 'key-1');
  for (const key of [RIGHT, RIGHT, RIGHT]) app.key(key);
  assert.equal(app.focused(), 'key-3');
  for (const key of [DOWN, DOWN, DOWN, DOWN, DOWN]) app.key(key);
  assert.equal(app.focused(), 'connect');
  app.key(UP);
  assert.equal(app.focused(), 'key-del');
});

test('number buttons on the remote are registered and typed, and the keys can be clicked', () => {
  const app = launch();
  assert.deepEqual(app.registered, ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
  app.key(48 + 7);
  app.key(96 + 5);
  app.click('key-dot');
  app.click('key-9');
  assert.equal(app.element('address').value, '75.9');
  app.click('key-del');
  assert.equal(app.element('address').value, '75.');
});

test('a remembered address starts on the connect button', () => {
  assert.equal(launch('192.0.2.20').focused(), 'connect');
});

test('the remote Back key leaves the application', () => {
  const app = launch();
  app.key(OK);
  assert.equal(app.exits(), 0);
  app.key(BACK);
  assert.equal(app.exits(), 1);
});

test('the package declares what the television needs and ships ES5 only', () => {
  const config = read('config.xml');
  for (const needed of [
    'http://tizen.org/privilege/internet',
    'http://tizen.org/privilege/tv.inputdevice',
    'http://developer.samsung.com/privilege/avplay',
    '<access origin="*" subdomains="true"',
    '<content src="index.html"',
    '<icon src="icon.png"',
  ])
    assert.ok(config.includes(needed), needed);
  assert.doesNotMatch(config, /allow-navigation/, 'the application no longer leaves its page');
  const page = read('index.html');
  assert.match(page, /\$WEBAPIS\/webapis\/webapis\.js/);
  assert.match(page, /<object id="av-player" type="application\/avplayer"/);
  for (const id of ['setup', 'banner', 'address', 'connect', 'key-dot', 'key-del'])
    assert.ok(page.includes(`id="${id}"`), id);
  for (const digit of '0123456789') assert.ok(page.includes(`id="key-${digit}"`), digit);
  assert.ok(readFileSync(new URL('icon.png', folder)).length > 1000);
  assert.ok(page.indexOf('src="catalog.js"') < page.indexOf('src="app.js"'));
  assert.ok(page.indexOf('src="provider.js"') < page.indexOf('src="catalog.js"'));
  // A provider address belongs only to a package built privately, never to the repository.
  assert.doesNotMatch(read('provider.js'), /:\/\//);
  const scripts = [
    'app.js',
    'catalog.js',
    'browse.js',
    'player.js',
    'guide.js',
    'grid.js',
    'search.js',
    'sheet.js',
    'provider.js',
  ];
  for (const script of ['browse.js', 'player.js', 'guide.js', 'grid.js', 'search.js', 'sheet.js'])
    assert.ok(page.indexOf(`src="${script}"`) < page.indexOf('src="catalog.js"'), script);
  for (const file of [...scripts, 'index.html', 'style.css', 'config.xml'])
    assert.doesNotMatch(read(file), /192\.168\./, `${file} must not hardcode an address`);
  const modern: string[] = [];
  let source: ts.SourceFile;
  const visit = (node: ts.Node) => {
    if (
      ts.isArrowFunction(node) ||
      ts.isTemplateLiteral(node) ||
      ts.isClassDeclaration(node) ||
      (ts.isVariableDeclarationList(node) && node.flags & ts.NodeFlags.BlockScoped)
    )
      modern.push(node.getText(source));
    // A comma after the last argument or parameter is ES2017. The 2015 engine rejects the
    // whole file, which leaves the page visible but deaf to the remote.
    const lists = [
      ...(ts.isCallExpression(node) || ts.isNewExpression(node) ? [node.arguments] : []),
      ...(ts.isFunctionLike(node) ? [node.parameters] : []),
    ];
    if (lists.some((list) => list?.hasTrailingComma))
      modern.push(`coma final: ${node.getText(source).slice(0, 60)}`);
    ts.forEachChild(node, visit);
  };
  for (const file of scripts) {
    source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
    visit(source);
  }
  assert.deepEqual(modern, []);
});
