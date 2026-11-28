// The Samsung launcher is plain ES5 for old television engines. It runs here against a minimal
// page and XMLHttpRequest, which are the only things a Node test cannot provide for real.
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
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  let focused = '';
  const registered: string[] = [];
  const store = new Map<string, string>(saved ? [['localcast.server', saved]] : []);
  const opened: string[] = [];
  let exits = 0;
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
    document: {
      getElementById: element,
      addEventListener: (type: string, handler: (event: any) => void) => {
        listeners[type] = handler;
      },
    },
    location: { replace: (url: string) => opened.push(url) },
    tizen: {
      application: { getCurrentApplication: () => ({ exit: () => exits++ }) },
      tvinputdevice: { registerKey: (name: string) => void registered.push(name) },
    },
    setTimeout: (handler: () => void) => {
      timers.set(++nextTimer, handler);
      return nextTimer;
    },
    clearTimeout: (id: number) => void timers.delete(id),
  });
  return {
    element,
    requests,
    opened,
    store,
    exits: () => exits,
    focused: () => focused,
    registered,
    submit(value: string) {
      element('address').value = value;
      listeners['connect:click']({ preventDefault() {} });
    },
    click: (id: string) => listeners[`${id}:click`]({ preventDefault() {} }),
    key: (keyCode: number) => listeners.keydown({ keyCode, preventDefault() {} }),
    reply(status: number, body: string, index = requests.length - 1) {
      Object.assign(requests[index], { status, responseText: body });
      requests[index].onload();
    },
    retry() {
      const pending = [...timers.values()];
      timers.clear();
      pending.forEach((handler) => handler());
    },
  };
}
const status = (phase: string) => JSON.stringify({ stream: { phase }, viewers: 0 });

test('the first start asks for the computer address and contacts nothing', () => {
  const app = launch();
  assert.equal(app.requests.length, 0);
  assert.equal(app.element('address').value, '');
});

test('it waits for the broadcast, then opens the television viewer and remembers the address', () => {
  const app = launch();
  app.submit(' 192.0.2.20 ');
  assert.equal(app.requests[0].url, 'http://192.0.2.20:3001/view-api/status');
  app.requests[0].onerror();
  assert.match(app.element('message').textContent, /No responde/);
  assert.equal(app.opened.length, 0);
  app.retry();
  app.reply(200, status('preparing'));
  assert.equal(app.opened.length, 0);
  app.retry();
  app.reply(200, status('live'));
  assert.deepEqual(app.opened, ['http://192.0.2.20:3001/ver?tv=1']);
  assert.equal(app.store.get('localcast.server'), '192.0.2.20');
});

test('a remembered address connects by itself and may include another port', () => {
  const app = launch('192.0.2.20:4000');
  assert.equal(app.element('address').value, '192.0.2.20:4000');
  assert.equal(app.requests[0].url, 'http://192.0.2.20:4000/view-api/status');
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
  assert.equal(app.opened.length, 0);
  app.retry();
  const stale = app.requests.length - 1;
  app.submit('192.0.2.30');
  assert.equal(app.requests[stale].aborted, true);
  app.reply(200, status('live'), stale);
  assert.equal(app.opened.length, 0);
});

const LEFT = 37,
  UP = 38,
  RIGHT = 39,
  DOWN = 40,
  OK = 13;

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
  app.key(10009);
  assert.equal(app.exits(), 1);
});

test('the package declares what the television needs and ships ES5 only', () => {
  const config = read('config.xml');
  for (const needed of [
    'http://tizen.org/privilege/internet',
    '<access origin="*" subdomains="true"',
    '<tizen:allow-navigation>*</tizen:allow-navigation>',
    '<content src="index.html"',
    'http://tizen.org/privilege/tv.inputdevice',
    '<icon src="icon.png"',
  ])
    assert.ok(config.includes(needed), needed);
  assert.ok(readFileSync(new URL('icon.png', folder)).length > 1000);
  const page = read('index.html');
  for (const id of [
    'address',
    'connect',
    'key-dot',
    'key-del',
    ...'0123456789'.split('').map((n) => `key-${n}`),
  ])
    assert.ok(page.includes(`id="${id}"`), id);
  for (const file of ['app.js', 'index.html', 'style.css', 'config.xml'])
    assert.doesNotMatch(read(file), /192\.168\./, `${file} must not hardcode an address`);
  const source = ts.createSourceFile('app.js', read('app.js'), ts.ScriptTarget.Latest, true);
  const modern: string[] = [];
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
  visit(source);
  assert.deepEqual(modern, []);
});
