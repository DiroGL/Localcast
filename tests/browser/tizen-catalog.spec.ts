// The Samsung catalogue, driven in a real page with the keys of a television remote.
// The provider and Samsung's player are simulated; no real account or media is contacted.
import { test, expect, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// What is asked on the way in: the folders and the whole list of each of the three kinds.
const PRELOAD = 6;
const app = pathToFileURL(resolve('tv/tizen/index.html')).href;
const provider = 'https://proveedor.test';
const account = { server: provider, user: 'Ana1', password: 'S3creta!' };
const KEY = {
  back: 10009,
  playPause: 10252,
  play: 415,
  pause: 19,
  stop: 413,
  forward: 417,
  yellow: 405,
  channelUp: 427,
  channelDown: 428,
};

const data: Record<string, unknown> = {
  get_live_categories: Array.from({ length: 13 }, (_, i) => ({
    category_id: String(i + 1),
    category_name: i === 0 ? '<img src=x onerror="window.injected=1">Noticias' : `Grupo ${i + 1}`,
  })),
  get_live_streams: Array.from({ length: 23 }, (_, i) => ({
    stream_id: 700 + i,
    name: `Canal ${i + 1}`,
    stream_icon: `${provider}/logo/${i}.png`,
  })),
  get_vod_categories: [{ category_id: '9', category_name: 'Cine' }],
  get_vod_streams: Array.from({ length: 12 }, (_, i) => ({
    stream_id: 55 + i,
    name: i === 0 ? 'Una película' : `Película ${i + 1}`,
    stream_icon: i % 3 === 2 ? '' : `${provider}/poster/${i}.png`,
    container_extension: 'mkv',
    rating: i === 0 ? '7.14' : '0',
  })),
  get_vod_info: { info: { cast: 'Ana Uno, Bea Dos , Carlos Tres' } },
  get_series_categories: [{ category_id: '4', category_name: 'Comedia' }],
  get_series: [
    { series_id: 31, name: 'Una serie', cover: `${provider}/cover/31.png`, rating: '8' },
    { series_id: 32, name: 'Otra serie', cover: '' },
  ],
  get_series_info: {
    info: { plot: 'Dos vecinos y un gato.', cast: 'Dora Cuatro, Eva Cinco' },
    episodes: {
      '2': [{ id: '921', episode_num: 1, title: 'Regreso', container_extension: 'mkv' }],
      '1': [
        { id: '901', episode_num: 1, title: 'Piloto', info: { duration: '00:24:00' } },
        { id: '902', episode_num: 2, title: 'El gato', container_extension: 'mkv' },
      ],
    },
  },
};

const picture =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect width="200" height="150" fill="#355f8a"/></svg>';

const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
/** Now, half an hour either way; then the weather; and one thing tomorrow evening. */
function listings(sid: string) {
  const now = Math.floor(Date.now() / 1000);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const evening = Math.floor(tomorrow.setHours(20, 0, 0, 0) / 1000);
  const entry = (title: string, start: number, end: number) => ({
    title: base64(title),
    description: base64('Las noticias del día.'),
    start_timestamp: String(start),
    stop_timestamp: String(end),
  });
  return [
    entry(`Telediario ${sid} · Edición`, now - 1800, now + 1800),
    entry(`El tiempo ${sid}`, now + 1800, now + 2700),
    entry(`Gran partido ${sid}`, evening, evening + 7200),
  ];
}

async function open(page: Page, saved?: typeof account, preset = '') {
  if (preset)
    await page.addInitScript((value) => ((window as any).LocalcastProvider = value), preset);
  const requests: URL[] = [];
  const guide: string[] = [];
  const asking = { now: 0, most: 0 };
  const pictures: string[] = [];
  const errors: string[] = [];
  const state = { status: 200, auth: 1, delay: 0 };
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install();
  await page.addInitScript((stored) => {
    const calls: string[] = [];
    const player: any = {
      calls,
      fail: '',
      listener: null,
      registered: [],
      position: 0,
      duration: 5_400_000,
      seekFails: false,
    };
    const note = (name: string) => (value?: unknown) =>
      void calls.push(value === undefined ? name : `${name} ${value}`);
    Object.assign(window, {
      player,
      tizen: {
        application: { getCurrentApplication: () => ({ exit: () => calls.push('exit') }) },
        tvinputdevice: { registerKey: (name: string) => player.registered.push(name) },
      },
      webapis: {
        avplay: {
          open: (url: string) => {
            player.position = 0;
            note('open')(url);
          },
          setDisplayRect: () => {},
          setListener: (listener: unknown) => (player.listener = listener),
          prepareAsync: (ok: () => void, fail: (error: unknown) => void) =>
            setTimeout(() => (player.fail ? fail({ name: player.fail }) : ok()), 20),
          play: note('play'),
          pause: note('pause'),
          stop: note('stop'),
          close: note('close'),
          getDuration: () => player.duration,
          getCurrentTime: () => player.position,
          seekTo: (ms: number, ok: () => void, fail: () => void) => {
            note('seekTo')(ms);
            if (player.seekFails) fail();
            else {
              player.position = ms;
              ok();
            }
          },
        },
      },
    });
    if (stored && !sessionStorage.getItem('seeded')) {
      localStorage.setItem('localcast.provider', JSON.stringify(stored));
      sessionStorage.setItem('seeded', '1');
    }
  }, saved ?? null);
  await page.route('**/webapis.js', (route) => route.fulfill({ body: '' }));
  await page.route(`${provider}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.endsWith('/player_api.php')) {
      pictures.push(url.pathname);
      // One logo is missing on purpose.
      if (url.pathname === '/logo/1.png') return route.fulfill({ status: 404 });
      return route.fulfill({ contentType: 'image/svg+xml', body: picture });
    }
    const action = url.searchParams.get('action');
    if (action === 'get_short_epg') {
      const sid = url.searchParams.get('stream_id')!;
      guide.push(sid);
      asking.most = Math.max(asking.most, ++asking.now);
      await new Promise((done) => setTimeout(done, 30));
      asking.now--;
      // One channel has no guide at all.
      return route
        .fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: { epg_listings: sid === '702' ? [] : listings(sid) },
        })
        .catch(() => {});
    }
    requests.push(url);
    if (state.delay) await new Promise((done) => setTimeout(done, state.delay));
    await route
      .fulfill({
        status: state.status,
        headers: { 'access-control-allow-origin': '*' },
        json: action
          ? data[action]
          : { user_info: { auth: state.auth, status: 'Active' }, server_info: {} },
      })
      // The application may have cancelled the request meanwhile.
      .catch(() => {});
  });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(app);
  const press = async (...keys: (string | number)[]) => {
    for (const key of keys) {
      const code = key === 'Back' ? KEY.back : key;
      if (typeof code === 'number')
        await page.evaluate(
          (value) => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: value })),
          code,
        );
      else await page.keyboard.press(code);
    }
  };
  const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
  const calls = () => page.evaluate(() => (window as any).player.calls as string[]);
  const forgetCalls = () => page.evaluate(() => void ((window as any).player.calls.length = 0));
  const set = (values: Record<string, unknown>) =>
    page.evaluate((next) => void Object.assign((window as any).player, next), values);
  const type = async (text: string) => {
    for (const character of text) {
      const upper = character !== character.toLowerCase();
      if (upper) await page.click('[data-key="shift"]');
      await page.click(`[data-key="${character.toLowerCase()}"]`);
      if (upper) await page.click('[data-key="shift"]');
    }
  };
  return {
    guide,
    asking,
    requests,
    pictures,
    errors,
    state,
    press,
    focused,
    calls,
    forgetCalls,
    set,
    type,
  };
}
/** From the start screen to the favourites, which are kept in the search. */
async function favourites(page: Page) {
  await expect(page.locator('#catalog .tab').first()).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
  await page.locator('#catalog .tab').last().focus();
  await page.locator('#catalog .tab').last().click();
  await page.click('[data-search="favorites"]');
}
/** Every channel, where these tests browse: the made-up folders are not about sport. */
async function allChannels(page: Page) {
  await expect(tabs(page).first()).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
  await tabs(page).first().focus();
  await tabs(page).first().click();
  await expect(cards(page).first()).toBeFocused();
  await loaded(page);
}
/** Nothing may fall outside a 1080p television screen. */
async function fits(page: Page, screenshot: string) {
  expect(
    await page.evaluate(() => [
      document.documentElement.scrollWidth,
      Array.from(document.querySelectorAll('button'))
        .filter((node) => !node.closest('.rows'))
        .filter((node) => node.offsetParent !== null || node.closest('#player'))
        .every((node) => {
          const box = node.getBoundingClientRect();
          return box.width === 0 || (box.right <= 1920 && box.bottom <= 1080);
        }),
    ]),
  ).toEqual([1920, true]);
  // Cards also keep clear of the edges, where a television may cut the picture; those of a
  // row that goes on peek past the right one.
  expect(
    await page.evaluate(
      () =>
        Array.from(document.querySelectorAll('#catalog .card, #catalog .tab'))
          .filter((node) => !node.closest('.rows.peeking'))
          .map((node) => ({ box: node.getBoundingClientRect(), peeks: !!node.closest('.rows') }))
          .filter(({ box }) => box.width > 0)
          .filter(
            ({ box, peeks }) => box.left < 40 || (!peeks && box.right > 1872) || box.bottom > 1032,
          ).length,
    ),
  ).toBe(0);
  // Pictures fade in; the screenshot waits for them.
  await page.waitForTimeout(500);
  await page.screenshot({ path: screenshot });
}
const title = (page: Page) => page.locator('#catalog h2');
const tabs = (page: Page) => page.locator('#catalog .tab');
const rowTitles = (page: Page) => page.locator('#catalog .row-title');
/** The cards of the first row on screen, which is the one with the cursor. */
const cards = (page: Page) => page.locator('#catalog .row').first().locator('.card');
const rowCards = (page: Page, row: number) =>
  page.locator('#catalog .row').nth(row).locator('.card');
const info = (page: Page) => page.locator('#catalog .info');
const loaded = async (page: Page) => {
  await expect(page.locator('#catalog .row .card:not(.waiting)').first()).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
const osd = (page: Page) => page.locator('#player .osd');
const time = (page: Page) => page.locator('#player .time');
const control = (page: Page, name: string) => page.locator(`#player [data-action="${name}"]`);
const focusedName = (tv: { focused(): Promise<string> }) => expect.poll(() => tv.focused());
const buttonNames = (page: Page) =>
  page
    .locator('#player .control')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
/** The buttons of the player that are on show, besides those that drive the video. */
const pills = (page: Page) => page.locator('#player .pill:visible');
/** The buttons of the page of a film or series. */
const offered = (page: Page) => page.locator('#catalog .actions .action');
const offer = (page: Page, name: string) => page.locator(`#catalog [data-sheet="${name}"]`);
/** OK on a film opens its page, with the cursor on the button that plays it. */
async function playFilm(page: Page, tv: Awaited<ReturnType<typeof open>>) {
  await tv.press('Enter');
  await expect(offer(page, 'play')).toBeFocused();
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
}
const progress = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('localcast.progress') || '{}'));

/** From the start screen to the first card of a section's first folder. */
async function openFirstFolder(page: Page, tv: Awaited<ReturnType<typeof open>>, films = false) {
  await allChannels(page);
  if (films) {
    await tv.press('Back', 'ArrowLeft', 'ArrowLeft', 'Enter');
    await expect(rowTitles(page)).toHaveText(['Cine']);
  }
  await expect(page.locator('#loading')).toBeHidden();
  await expect(cards(page).first()).toBeFocused();
}

test('the account is typed on the television, checked and kept only on it', async ({ page }) => {
  const tv = await open(page);
  // Without a session the application opens on the sign-in screen.
  await expect(title(page)).toHaveText('Iniciar sesión');
  await expect(page.locator('[data-key="save"]')).toHaveText('Entrar');
  await tv.type('proveedor.test');
  await page.click('[data-field="user"]');
  await tv.type(account.user);
  await page.click('[data-field="password"]');
  await tv.type(account.password);
  await expect(page.locator('#catalog')).not.toContainText(account.password);

  await fits(page, 'artifacts/tizen/cuenta.png');
  tv.state.auth = 0;
  await page.click('[data-key="save"]');
  await expect(page.locator('#catalog .note')).toContainText('rechazó');
  expect(await page.evaluate(() => localStorage.getItem('localcast.provider'))).toBeNull();

  tv.state.auth = 1;
  await page.click('[data-key="save"]');
  await expect(tabs(page)).toHaveText([
    'Todos los canales',
    'Guía TV',
    'Fútbol',
    'Calendario deportivo',
    'Baloncesto',
    'Deportes',
    'Series',
    'Cine',
    'Buscar',
  ]);
  await expect(page.locator('#catalog .note')).toHaveText('No hay carpetas aquí.');
  await expect(tabs(page).nth(2)).toBeFocused();
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('localcast.provider')!)),
  ).toEqual(account);
  // The next start goes straight in.
  await page.reload();
  await expect(tabs(page).nth(2)).toBeFocused();
  expect(tv.requests.at(-1)!.searchParams.get('username')).toBe(account.user);
  expect(tv.requests.at(-1)!.searchParams.get('password')).toBe(account.password);
  expect(tv.errors).toEqual([]);
});

test('with the provider set in the package only the user and password are asked', async ({
  page,
}) => {
  const tv = await open(page, undefined, provider);
  await expect(page.locator('#catalog .field')).toHaveCount(2);
  // The logo greets above the title, loaded and square; the other screen never shows through.
  const logo = page.locator('#catalog .login-brand img');
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
  expect(await logo.boundingBox()).toMatchObject({ width: 80, height: 80 });
  await expect(page.locator('#setup')).toBeHidden();
  await expect(page.locator('[data-field="server"]')).toHaveCount(0);
  await expect(page.locator('#catalog')).not.toContainText('proveedor.test');
  // The cursor starts on the letters, ready to type the user.
  expect(await tv.focused()).toBe('q');
  await page.click('[data-key="save"]');
  await expect(page.locator('#catalog .note')).toHaveText('Falta rellenar: Usuario.');
  await tv.type(account.user);
  await page.click('[data-key="next"]');
  await expect(page.locator('#catalog .field.active')).toHaveAttribute('data-field', 'password');
  await tv.type(account.password);
  await fits(page, 'artifacts/tizen/cuenta.png');
  await page.click('[data-key="next"]');
  expect(await tv.focused()).toBe('Entrar');
  await tv.press('Enter');
  await expect(tabs(page).nth(2)).toBeFocused();
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('localcast.provider')!)),
  ).toEqual(account);
  expect(tv.errors).toEqual([]);
});

test('the keyboard follows the screen, wraps round and takes the remote numbers', async ({
  page,
}) => {
  const tv = await open(page, undefined, provider);
  const user = page.locator('[data-field="user"]');
  // Up and down go to the key drawn closest, and come back to the same one.
  await tv.press('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight');
  expect(await tv.focused()).toBe('t');
  await tv.press('ArrowDown', 'ArrowDown');
  expect(await tv.focused()).toBe('c');
  await tv.press('ArrowUp', 'ArrowUp');
  expect(await tv.focused()).toBe('t');
  // Every edge continues on the opposite side.
  await tv.press('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight');
  expect(await tv.focused()).toBe('p');
  await tv.press('ArrowRight');
  expect(await tv.focused()).toBe('q');
  await tv.press('ArrowLeft');
  expect(await tv.focused()).toBe('p');
  await tv.press('4', '2');
  await expect(user).toHaveText('Usuario: 42▏');
  await tv.press('Back');
  await expect(user).toHaveText('Usuario: 4▏');
  await page.click('[data-field="password"]');
  expect(await tv.focused()).toBe('q');
  await tv.press('Enter');
  const password = page.locator('[data-field="password"]');
  await expect(password).toHaveText('Contraseña: •▏');
  await page.click('[data-key="reveal"]');
  await expect(password).toHaveText('Contraseña: q▏');
  await page.click('[data-key="reveal"]');
  await page.click('[data-key="clear"]');
  await expect(password).toHaveText('Contraseña: ▏');
  await expect(user).toHaveText('Usuario: 4');
  // What was typed is still there after a visit to the computer's screen.
  await page.click('[data-key="pc"]');
  await tv.press('Back');
  await expect(user).toHaveText('Usuario: 4▏');
  expect(await tv.calls()).toEqual([]);
  // Back only leaves once there is nothing left to erase.
  await tv.press('Back');
  expect(await tv.calls()).toEqual([]);
  await tv.press('Back');
  expect(await tv.calls()).toEqual(['exit']);
  expect(tv.requests).toEqual([]);
  expect(tv.errors).toEqual([]);
});

test('each folder is a row, scrolled sideways and asked for when it comes into view', async ({
  page,
}) => {
  const tv = await open(page, account);
  await allChannels(page);
  await expect(page.locator('#catalog .sidebar, #catalog .folder')).toHaveCount(0);
  await expect(rowTitles(page)).toHaveCount(3);
  // Provider text is shown as text, never as markup.
  await expect(rowTitles(page).first()).toContainText('<img src=x');
  expect(await page.evaluate(() => (window as any).injected)).toBeUndefined();
  // The rows on screen and two more, besides the list of folders.
  await expect(rowCards(page, 2).first()).toContainText('Canal 1');
  await expect.poll(() => tv.requests.length).toBe(PRELOAD + 5);
  // Seven cards and the edge of the next one.
  await expect(cards(page)).toHaveCount(8);
  await expect(cards(page).nth(1).locator('img')).toHaveCount(0);
  await expect(cards(page).nth(1)).toHaveClass('card');
  await expect(cards(page).first()).toHaveClass('card has-logo');
  // The next pictures are already on their way before the cursor reaches them.
  await expect.poll(() => tv.pictures).toContain('/logo/9.png');
  await fits(page, 'artifacts/tizen/rejilla.png');
  await tv.press(...Array(7).fill('ArrowRight'));
  await focusedName(tv).toContain('Canal 8');
  await expect(cards(page).first()).toContainText('Canal 2');
  await expect(title(page)).toHaveText('Canal 8');
  // No counters of any kind.
  await expect(page.locator('#catalog')).not.toContainText(/\d+ de \d+/);
  await tv.press(KEY.channelDown);
  await focusedName(tv).toContain('Canal 15');
  await tv.press(KEY.channelUp);
  await focusedName(tv).toContain('Canal 8');
  // Down goes to the next folder, and each row remembers its own place.
  await tv.press('ArrowDown');
  await expect(rowTitles(page).first()).toHaveText('Grupo 2');
  await focusedName(tv).toContain('Canal 1');
  await tv.press('ArrowUp');
  await focusedName(tv).toContain('Canal 8');
  // Going quickly through the folders asks only for those where the cursor stops.
  await tv.press(...Array(9).fill('ArrowDown'));
  await expect(rowTitles(page).first()).toHaveText('Grupo 10');
  await expect(rowCards(page, 2).first()).toContainText('Canal 1');
  const asked = tv.requests.map((url) => url.searchParams.get('category_id'));
  expect(asked).not.toContain('7');
  await tv.press('Back');
  await focusedName(tv).toBe('Todos los canales');
  await tv.press('ArrowDown');
  await focusedName(tv).toContain('Canal 1');
  await tv.press('Back', 'Back');
  expect((await tv.calls()).at(-1)).toBe('exit');
  expect(tv.errors).toEqual([]);
});

test('live channels show their controls, change without leaving and have a list', async ({
  page,
}) => {
  const tv = await open(page, account);
  await openFirstFolder(page, tv);
  await tv.press('ArrowRight', 'Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  await expect(osd(page)).toBeVisible();
  await expect(page.locator('#player h2')).toHaveText('Canal 2');
  await expect(page.locator('#player .now-playing p')).toHaveText(/^EN DIRECTO · /);
  await expect(page.locator('#player .timeline')).toBeHidden();
  // What is on now, from when to when, and what comes after.
  await expect(page.locator('#player .guide-when')).toHaveText(
    /^AHORA · \d{1,2}:\d\d – \d{1,2}:\d\d$/,
  );
  await expect(page.locator('#player .guide-title')).toHaveText('Telediario 701 · Edición');
  await expect(page.locator('#player .guide-next')).toContainText('El tiempo 701');
  await expect(page.locator('#player .guide-plot')).toHaveText('Las noticias del día.');
  await expect(pills(page)).toHaveText(['Lista de canales', 'Añadir a favoritos']);
  expect(await buttonNames(page)).toEqual(['Pausa', 'Canal anterior', 'Canal siguiente']);
  await expect(page.locator('#player .back')).toBeVisible();
  await fits(page, 'artifacts/tizen/directo.png');
  const registered = await page.evaluate(() => (window as any).player.registered as string[]);
  expect(registered).toEqual(expect.arrayContaining(['MediaPlayPause', 'MediaStop', 'ChannelUp']));
  // The controls hide on their own.
  await page.clock.fastForward(6000);
  await expect(osd(page)).toBeHidden();
  await tv.forgetCalls();
  await tv.press('ArrowUp');
  await expect(page.locator('#player h2')).toHaveText('Canal 3');
  await expect(page.locator('body')).toHaveClass('playing');
  // The channel without a guide says so instead of keeping the previous one's.
  await expect(page.locator('#player .guide-title')).toHaveText(
    'El proveedor no da guía de lo que se emite ahora.',
  );
  expect(await tv.calls()).toEqual([
    'stop',
    'close',
    `open ${provider}/live/Ana1/S3creta!/702.ts`,
    'play',
  ]);
  await tv.press(KEY.channelDown, KEY.channelDown, KEY.channelDown);
  await expect(page.locator('#player h2')).toHaveText('Canal 23');
  await expect(page.locator('body')).toHaveClass('playing');
  // Pause with the on-screen button, which stays visible while paused.
  await expect(control(page, 'toggle')).toBeFocused();
  await tv.press('Enter');
  await expect(control(page, 'toggle')).toHaveAttribute('aria-label', 'Reanudar');
  await page.clock.fastForward(20000);
  await expect(osd(page)).toBeVisible();
  await tv.press(KEY.playPause);
  await expect(control(page, 'toggle')).toHaveAttribute('aria-label', 'Pausa');
  // Once inside the controls the arrows move instead of changing channel: up to the arrow
  // that leaves, down again and sideways along the line.
  await tv.press('ArrowUp');
  await expect(page.locator('#player .back')).toBeFocused();
  await tv.press('ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight');
  await expect(control(page, 'channels')).toBeFocused();
  await expect(page.locator('#player h2')).toHaveText('Canal 23');
  await tv.press('Enter');
  await expect(page.locator('#player .panel h3')).toContainText('Noticias');
  await expect(page.locator('#player .channel')).toHaveCount(9);
  await focusedName(tv).toBe('23. Canal 23');
  await fits(page, 'artifacts/tizen/lista-canales.png');
  await tv.press('ArrowDown', 'ArrowDown', 'Enter');
  await expect(page.locator('#player h2')).toHaveText('Canal 2');
  await expect(page.locator('body')).toHaveClass('playing');
  await expect(page.locator('#player .panel')).toBeHidden();
  // Back first hides the controls and then leaves, on the channel being watched.
  await tv.press('Back');
  await expect(osd(page)).toBeHidden();
  await tv.press('Back');
  await expect(page.locator('body')).not.toHaveClass('playing');
  await expect(page.locator('#player')).toBeHidden();
  await focusedName(tv).toContain('Canal 2');
  expect(await progress(page)).toEqual({});
  expect(tv.errors).toEqual([]);
});

test('a film shows its time, and the chosen minute is jumped to when the keys stop', async ({
  page,
}) => {
  const tv = await open(page, account);
  await openFirstFolder(page, tv, true);
  // Seven posters and the edge of the next one.
  await expect(cards(page)).toHaveCount(8);
  await expect(cards(page).first()).toContainText('★ 7.1');
  // With a picture or without, a card says its name; no initials.
  await expect(cards(page).nth(2).locator('.name')).toHaveText('Película 3');
  await expect(cards(page).nth(2).locator('img')).toHaveCount(0);
  await expect(cards(page).first()).toHaveClass('card poster pictured');
  await expect(cards(page).nth(2)).toHaveClass('card poster');
  await expect(cards(page).first().locator('.name')).toBeHidden();
  expect(
    await cards(page)
      .first()
      .evaluate((node: HTMLElement) => [node.offsetWidth, node.offsetHeight]),
  ).toEqual([212, 316]);
  await fits(page, 'artifacts/tizen/peliculas.png');
  await playFilm(page, tv);
  await expect(time(page)).toHaveText('0:00:00');
  await expect(page.locator('#player .total')).toHaveText('1:30:00');
  // As in the picture the user gave: the bar across, and under it play, back and forward.
  await expect(control(page, 'toggle')).toBeFocused();
  expect(await buttonNames(page)).toEqual(['Pausa', 'Retroceder 10 s', 'Adelantar 10 s']);
  await expect(pills(page)).toHaveText(['Reparto (3)', 'Desde el principio', 'Añadir a favoritos']);
  await fits(page, 'artifacts/tizen/reproductor.png');
  await tv.press('ArrowRight', 'ArrowRight', 'ArrowRight');
  await expect(control(page, 'cast')).toBeFocused();
  await expect(control(page, 'cast').locator('.caption')).toBeVisible();
  await fits(page, 'artifacts/tizen/reproductor-boton.png');
  await tv.press('Enter');
  await expect(page.locator('#player .person')).toHaveText(['Ana Uno', 'Bea Dos', 'Carlos Tres']);
  await fits(page, 'artifacts/tizen/reparto.png');
  await tv.press('Enter');
  await expect(page.locator('#player .panel')).toBeHidden();
  await tv.press('Back');
  await expect(osd(page)).toBeHidden();
  await tv.forgetCalls();
  await tv.press('ArrowRight');
  await expect(time(page)).toHaveText('Ir a 0:00:10');
  await expect(page.locator('#player .timeline')).toBeFocused();
  expect(await tv.calls()).toEqual([]);
  await page.clock.fastForward(1000);
  await expect(time(page)).toHaveText('0:00:10');
  expect(await tv.calls()).toEqual(['seekTo 10000']);
  // Repeated presses make longer steps: four of 10 s and then two of 30 s.
  await page.clock.fastForward(1000);
  await tv.forgetCalls();
  for (let i = 0; i < 6; i++) await tv.press(KEY.forward);
  await expect(time(page)).toHaveText('Ir a 0:01:50');
  await tv.press('Enter');
  expect(await tv.calls()).toEqual(['seekTo 110000']);
  // Back forgets a minute that has not been jumped to yet.
  await tv.press('ArrowLeft', 'Back');
  await page.clock.fastForward(2000);
  expect(await tv.calls()).toEqual(['seekTo 110000']);
  await tv.forgetCalls();
  await tv.press('Enter');
  await expect(control(page, 'toggle')).toHaveAttribute('aria-label', 'Reanudar');
  await tv.press(KEY.play, KEY.pause, KEY.playPause);
  expect(await tv.calls()).toEqual(['pause', 'play', 'pause', 'play']);
  await tv.forgetCalls();
  await tv.press('ArrowDown', 'ArrowRight', 'ArrowRight', 'Enter');
  await page.clock.fastForward(1000);
  expect(await tv.calls()).toEqual(['seekTo 120000']);
  await tv.press('ArrowRight', 'ArrowRight', 'Enter');
  await page.clock.fastForward(1000);
  expect(await tv.calls()).toEqual(['seekTo 120000', 'seekTo 0']);
  await tv.press('ArrowRight', 'Enter');
  await expect(control(page, 'favorite')).toHaveText('Quitar de favoritos');
  // With the controls hidden the arrows still move through the film.
  await page.clock.fastForward(8000);
  await expect(osd(page)).toBeHidden();
  await tv.set({ seekFails: true });
  await tv.press('ArrowRight');
  await expect(osd(page)).toBeVisible();
  await page.clock.fastForward(1000);
  await expect(page.locator('#player .notice')).toHaveText('Este vídeo no permite saltar.');
  await tv.press(KEY.stop);
  await expect(page.locator('#player')).toBeHidden();
  // Back on its page, which knows it is now a favourite, and then on its card.
  await expect(offer(page, 'play')).toBeFocused();
  await expect(offer(page, 'favorite')).toHaveText('✓  En favoritos');
  await tv.press('Back');
  await expect(cards(page).first()).toBeFocused();
  await expect(cards(page).first().locator('.favorite')).toHaveText('★');
  expect(tv.errors).toEqual([]);
});

test('a film left half way can be resumed, and finishing it forgets the position', async ({
  page,
}) => {
  const tv = await open(page, account);
  await openFirstFolder(page, tv, true);
  await playFilm(page, tv);
  await tv.set({ position: 600_000 });
  await page.clock.fastForward(1000);
  await expect(time(page)).toHaveText('0:10:00');
  await tv.press(KEY.stop);
  await expect(offer(page, 'play')).toHaveText('▶  Continuar 10:00');
  await tv.press('Back');
  const stored = await progress(page);
  expect(stored['movie:55']).toMatchObject({ p: 600_000, d: 5_400_000 });
  expect(JSON.stringify(stored)).not.toContain(account.password);
  expect(JSON.stringify(stored)).not.toContain('proveedor');
  await expect(info(page)).toContainText('Vas por 10:00');
  await expect(cards(page).first().locator('.progress .done')).toHaveAttribute('style', /11%/);

  await tv.press('Enter');
  await expect(offered(page)).toHaveText([
    '▶  Continuar 10:00',
    'Desde el principio',
    '＋  Favoritos',
    '✕  Cerrar',
  ]);
  await tv.press('Back');
  await expect(cards(page).first()).toBeFocused();
  await tv.forgetCalls();
  await tv.press('Enter', 'Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  await expect(time(page)).toHaveText('0:10:00');
  expect(await tv.calls()).toEqual([
    `open ${provider}/movie/Ana1/S3creta!/55.mkv`,
    'play',
    'seekTo 600000',
  ]);
  // Reaching the end goes back to the grid and forgets the film's position.
  await tv.set({ position: 5_390_000 });
  await page.clock.fastForward(1000);
  await page.evaluate(() => (window as any).player.listener.onstreamcompleted());
  await expect(page.locator('#player')).toBeHidden();
  expect(await progress(page)).toEqual({});
  await expect(offer(page, 'play')).toHaveText('▶  Reproducir');
  await tv.press('Back');
  await expect(info(page)).not.toContainText('Vas por');
  await expect(page.locator('#catalog')).not.toContainText('Seguir viendo');
  expect(tv.errors).toEqual([]);
});

test('a failure offers to try again from the same place and never shows an address', async ({
  page,
}) => {
  const tv = await open(page, account);
  await openFirstFolder(page, tv, true);
  await tv.set({ fail: 'PLAYER_ERROR_CONNECTION_FAILED' });
  await tv.press('Enter');
  await expect(offer(page, 'play')).toBeFocused();
  await tv.press('Enter');
  const failure = page.locator('#player .failure');
  await expect(failure).toContainText('PLAYER_ERROR_CONNECTION_FAILED');
  await expect(failure).toContainText('detén la emisión del PC');
  await expect(page.locator('body')).not.toContainText(account.password);
  await expect(control(page, 'retry')).toBeFocused();
  await fits(page, 'artifacts/tizen/error.png');
  await tv.set({ fail: '' });
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  // A film cut short is a failure too, and continues where it was.
  await tv.set({ position: 900_000 });
  await page.clock.fastForward(1000);
  await page.evaluate(() => (window as any).player.listener.onstreamcompleted());
  await expect(failure).toContainText('se cortó');
  await tv.forgetCalls();
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  expect((await tv.calls()).at(-1)).toBe('seekTo 900000');
  await page.evaluate(() =>
    (window as any).player.listener.onerror(`fallo en ${'https://proveedor.test/x/S3creta!'}`),
  );
  await expect(failure).toContainText('[dirección]');
  await expect(page.locator('body')).not.toContainText(account.password);
  await tv.press('ArrowRight', 'Enter');
  await expect(page.locator('#player')).toBeHidden();
  await expect(offer(page, 'play')).toBeFocused();
  await tv.press('Back');
  await expect(cards(page).first()).toBeFocused();
  expect(tv.errors).toEqual([]);
});

test('a refused catalogue shows the status and can be asked again', async ({ page }) => {
  const tv = await open(page, undefined, provider);
  await tv.type(account.user);
  await page.click('[data-key="next"]');
  await tv.type(account.password);
  await page.click('[data-key="save"]');
  await allChannels(page);
  await expect(rowCards(page, 2).first()).toContainText('Canal 1');
  const folders = () => tv.requests.filter((url) => url.searchParams.has('category_id')).length;
  await expect.poll(folders).toBe(5);
  tv.state.status = 403;
  await tv.press(...Array(5).fill('ArrowDown'));
  const waiting = page.locator('#catalog .card.waiting');
  await expect(waiting.first()).toContainText('403');
  await expect(page.locator('body')).not.toContainText(account.password);
  // A refusal is not repeated on its own.
  const asked = tv.requests.length;
  await page.clock.fastForward(5000);
  expect(tv.requests).toHaveLength(asked);
  tv.state.status = 200;
  await tv.press('Enter');
  await expect(cards(page).first()).toBeFocused();
  await expect(cards(page).first()).toContainText('Canal 1');
  // The section list itself can fail as well.
  // Nothing arrives on the way in, so the section on screen asks again and says why.
  tv.state.status = 500;
  await page.reload();
  await expect(page.locator('#catalog .note')).toContainText('500');
  await focusedName(tv).toBe('Fútbol');
  tv.state.status = 200;
  await tabs(page).first().focus();
  await tabs(page).first().click();
  await expect(cards(page).first()).toBeFocused();
  expect(tv.errors).toEqual([]);
});

test('changing section while something loads leaves nothing stuck', async ({ page }) => {
  const tv = await open(page, account);
  await allChannels(page);
  await expect(rowCards(page, 2).first()).toContainText('Canal 1');
  tv.state.delay = 1500;
  await tv.press('ArrowDown', 'ArrowDown', 'ArrowDown');
  await expect(page.locator('#catalog .card.waiting').first()).toHaveText('Cargando…');
  await tv.press('Back', 'ArrowLeft', 'ArrowLeft', 'Enter');
  await expect(rowTitles(page)).toHaveText(['Cine']);
  tv.state.delay = 0;
  await tv.press('Back', 'ArrowRight', 'ArrowRight', 'Enter');
  await expect(rowTitles(page).first()).toHaveText('Grupo 4');
  await expect(cards(page).first()).toBeFocused();
  await expect(page.locator('#catalog .card.waiting')).toHaveCount(0);
  expect(tv.errors).toEqual([]);
});

test('Mi PC keeps the previous behaviour and Back returns to the catalogue', async ({ page }) => {
  const tv = await open(page, account);
  await allChannels(page);
  await expect(rowCards(page, 2).first()).toContainText('Canal 1');
  await expect(page.locator('#setup')).toBeHidden();
  await tv.press('Back', 'ArrowLeft', 'Enter', 'ArrowUp', 'ArrowRight', 'Enter');
  await expect(page.locator('#setup')).toBeVisible();
  await expect(page.locator('#catalog')).toBeHidden();
  await tv.press('Enter');
  await expect(page.locator('#address')).toHaveValue('1');
  await tv.press('Back');
  await expect(page.locator('#setup')).toBeHidden();
  await focusedName(tv).toBe('Mi PC');
  expect(await tv.calls()).toEqual([]);
  expect(tv.errors).toEqual([]);
});

test('signing out asks first, forgets the account and what was watched', async ({ page }) => {
  const tv = await open(page, account);
  await allChannels(page);
  await page.evaluate(() =>
    localStorage.setItem('localcast.progress', '{"movie:55":{"p":70000,"d":90000,"t":1}}'),
  );
  await page.evaluate(() => localStorage.setItem('localcast.favorites', '{"tv":[{"sid":"7"}]}'));
  await tv.press('Back', 'ArrowLeft', 'Enter', 'ArrowUp', 'ArrowRight', 'ArrowRight', 'Enter');
  await expect(page.locator('#catalog .item')).toHaveText(['No, volver', 'Sí, cerrar sesión']);
  await tv.press('Enter');
  await focusedName(tv).toBe('Cerrar sesión');
  expect(await page.evaluate(() => localStorage.getItem('localcast.provider'))).not.toBeNull();
  await tv.press('Enter', 'ArrowDown', 'Enter');
  await expect(title(page)).toHaveText('Iniciar sesión');
  await expect(page.locator('#catalog')).not.toContainText(account.user);
  expect(await page.evaluate(() => localStorage.getItem('localcast.provider'))).toBeNull();
  expect(await progress(page)).toEqual({});
  expect(await page.evaluate(() => localStorage.getItem('localcast.favorites'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('localcast.recent'))).toBeNull();
  await tv.press('Back');
  expect((await tv.calls()).at(-1)).toBe('exit');
});

test('large posters are asked for in a small size, and a folder seen opens at once', async ({
  page,
}) => {
  const asked: string[] = [];
  await page.route('https://image.tmdb.org/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    asked.push(path);
    // The small copy of the second poster does not exist, so the listed one is used.
    if (path === '/t/p/w342/b.jpg') return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: 'image/svg+xml', body: picture });
  });
  const films = data.get_vod_streams;
  data.get_vod_streams = ['a', 'b'].map((name, i) => ({
    stream_id: 80 + i,
    name,
    stream_icon: `https://image.tmdb.org/t/p/original/${name}.jpg`,
  }));
  try {
    const tv = await open(page, account);
    await openFirstFolder(page, tv, true);
    await expect(page.locator('#catalog .card.poster.pictured')).toHaveCount(2);
    expect(asked.sort()).toEqual(['/t/p/original/b.jpg', '/t/p/w342/a.jpg', '/t/p/w342/b.jpg']);
    const films = () =>
      tv.requests.filter(
        (url) =>
          url.searchParams.get('action') === 'get_vod_streams' &&
          url.searchParams.has('category_id'),
      ).length;
    await tv.press('Back', 'ArrowLeft', 'Enter');
    await expect(cards(page).first()).toContainText('Una serie');
    await expect(page.locator('#loading')).toBeHidden();
    await tv.press('Back', 'ArrowRight', 'Enter');
    await expect(cards(page).first()).toBeFocused();
    expect(films()).toBe(1);
    expect(tv.errors).toEqual([]);
  } finally {
    data.get_vod_streams = films;
  }
});

test('a series shows its seasons and episodes and goes on to the next one', async ({ page }) => {
  const tv = await open(page, account);
  await allChannels(page);
  await tv.press('Back', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Enter');
  await expect(rowTitles(page)).toHaveText(['Comedia']);
  await expect(cards(page).first()).toBeFocused();
  await expect(cards(page).first()).toContainText('★ 8');
  await fits(page, 'artifacts/tizen/series.png');
  await tv.press('Enter');
  await expect(title(page)).toHaveText('Una serie');
  await expect(page.locator('#catalog .onair')).toHaveText('Dos vecinos y un gato.');
  await expect(rowTitles(page)).toHaveText(['Temporada 1', 'Temporada 2']);
  await expect(offered(page)).toHaveText(['▶  Reproducir T1 E1', '＋  Favoritos', '✕  Cerrar']);
  await expect(offer(page, 'play')).toBeFocused();
  await expect(cards(page)).toHaveText([/E1 · Piloto.*00:24:00/, /E2 · El gato/]);
  expect(tv.requests.at(-1)!.searchParams.get('series_id')).toBe('31');
  // The poster stays clear of what is written beside the plot.
  const poster = (await page.locator('#catalog .backdrop img').boundingBox())!;
  const side = (await page.locator('#catalog .sheet-side').boundingBox())!;
  expect(poster.y + poster.height).toBeLessThanOrEqual(side.y);
  await fits(page, 'artifacts/tizen/ficha-serie.png');
  await tv.press('ArrowDown');
  await expect(cards(page).first()).toBeFocused();
  await fits(page, 'artifacts/tizen/episodios.png');

  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  await expect(page.locator('#player .now-playing p')).toHaveText(
    'SERIE · Una serie · Temporada 1',
  );
  await expect(pills(page)).toHaveText(['Reparto (2)', 'Siguiente episodio', 'Desde el principio']);
  expect((await tv.calls()).slice(-2)).toEqual([
    `open ${provider}/series/Ana1/S3creta!/901.mp4`,
    'play',
  ]);
  await tv.set({ position: 5_390_000 });
  await page.clock.fastForward(1000);
  await page.evaluate(() => (window as any).player.listener.onstreamcompleted());
  await expect(page.locator('#player h2')).toHaveText('E2 · El gato');
  await expect(page.locator('body')).toHaveClass('playing');
  await tv.set({ position: 120_000 });
  await page.clock.fastForward(1000);
  await control(page, 'following').click();
  await expect(page.locator('#player .notice')).toHaveText(
    'Es el último episodio de la temporada.',
  );
  await tv.press(KEY.stop);
  await expect(cards(page).nth(1)).toBeFocused();
  await expect(info(page)).toHaveText('E2 · El gato · Vas por 02:00');

  // Another season, then the series is kept as a favourite.
  await tv.press('ArrowDown');
  await expect(cards(page)).toHaveText([/E1 · Regreso/]);
  await tv.press('ArrowUp', 'ArrowUp');
  await expect(offer(page, 'play')).toHaveText('▶  Continuar T1 E2');
  await tv.press('ArrowRight', 'Enter');
  await expect(offer(page, 'favorite')).toHaveText('✓  En favoritos');
  await expect(offer(page, 'favorite')).toBeFocused();
  await tv.press('Back');
  await expect(rowTitles(page).first()).toHaveText('Comedia');
  await expect(cards(page).first()).toBeFocused();
  await expect(cards(page).first().locator('.favorite')).toHaveText('★');
  // What was left half way heads the section and leads back to that episode.
  await tv.press('ArrowUp');
  await expect(rowTitles(page).first()).toHaveText('Seguir viendo');
  await expect(cards(page)).toHaveText([/Una serie · E2 · El gato/]);
  await expect(cards(page).first().locator('.progress .done')).toHaveAttribute('style', /2%/);
  const kept = await page.evaluate(() => localStorage.getItem('localcast.recent')!);
  expect(kept).not.toContain(account.password);
  expect(kept).not.toContain('/series/');
  await fits(page, 'artifacts/tizen/seguir-viendo.png');
  await tv.press('Enter');
  await expect(title(page)).toHaveText('Una serie');
  await focusedName(tv).toContain('E2 · El gato');
  expect(tv.errors).toEqual([]);
});

test('a series opened before shows its seasons without asking the provider again', async ({
  page,
}) => {
  const tv = await open(page, account);
  await allChannels(page);
  await tv.press('Back', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Enter');
  await expect(rowTitles(page)).toHaveText(['Comedia']);
  await expect(cards(page).first()).toBeFocused();
  // Keys mean something else while the loading screen still covers the section.
  await expect(page.locator('#loading')).toHaveClass('off');
  const asked = () =>
    tv.requests.filter((url) => url.searchParams.get('action') === 'get_series_info').length;
  await tv.press('Enter');
  await expect(rowTitles(page)).toHaveText(['Temporada 1', 'Temporada 2']);
  expect(asked()).toBe(1);
  await tv.press('Back');
  await expect(cards(page).first()).toBeFocused();
  // The provider takes its time from here on: what was seen is not waited for again.
  tv.state.delay = 60_000;
  await tv.press('Enter');
  await expect(rowTitles(page)).toHaveText(['Temporada 1', 'Temporada 2']);
  expect(asked()).toBe(1);
  // New episodes are still found: after a while it is asked for again.
  tv.state.delay = 0;
  await tv.press('Back');
  await page.clock.fastForward('11:00');
  await tv.press('Enter');
  await expect.poll(asked).toBe(2);
  expect(tv.errors).toEqual([]);
});

test('favourites are marked with the remote, kept on the television and played', async ({
  page,
}) => {
  const tv = await open(page, account);
  await openFirstFolder(page, tv);
  await tv.press('ArrowRight', KEY.yellow);
  await expect(cards(page).nth(1).locator('.favorite')).toHaveText('★');
  await expect(cards(page).nth(1)).toBeFocused();
  const stored = await page.evaluate(() => localStorage.getItem('localcast.favorites')!);
  expect(stored).not.toContain(account.password);
  expect(stored).not.toContain('/live/');
  await page.reload();
  await expect(page.locator('#catalog .note')).toHaveText('No hay carpetas aquí.');
  await favourites(page);
  await expect(rowTitles(page)).toHaveText(['TV']);
  await expect(cards(page)).toHaveText([/Canal 2/]);
  const before = tv.requests.length;
  await expect(cards(page).first()).toBeFocused();
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  expect((await tv.calls()).slice(-2)).toEqual([
    `open ${provider}/live/Ana1/S3creta!/701.ts`,
    'play',
  ]);
  await tv.press(KEY.stop);
  await expect(cards(page).first()).toBeFocused();
  await tv.press(KEY.yellow);
  await expect(page.locator('#catalog .note')).toContainText('Todavía no hay favoritos');
  await focusedName(tv).toBe('Buscar');
  expect(tv.requests).toHaveLength(before);
  expect(tv.errors).toEqual([]);
});

test('Mi PC can be used from the sign-in screen without an account', async ({ page }) => {
  const tv = await open(page);
  await page.click('[data-key="pc"]');
  await expect(page.locator('#setup')).toBeVisible();
  await tv.press('Back');
  await expect(title(page)).toHaveText('Iniciar sesión');
  await expect(page.locator('#setup')).toBeHidden();
  expect(tv.requests).toEqual([]);
  expect(tv.errors).toEqual([]);
});

test('films left half way are offered first, each as its upright poster', async ({ page }) => {
  const upright =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#8a5535"/></svg>';
  await page.route('https://carteles.test/**', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: upright }),
  );
  const films = data.get_vod_streams;
  data.get_vod_streams = [
    { stream_id: 55, name: 'Cartel vertical', stream_icon: 'https://carteles.test/a.svg' },
    {
      stream_id: 56,
      name: 'Con imagen apaisada',
      stream_icon: 'https://carteles.test/b.svg',
      backdrop_path: [`${provider}/poster/1.png`],
    },
  ];
  try {
    const tv = await open(page, account);
    await openFirstFolder(page, tv, false);
    await tv.press('Back', 'ArrowLeft', 'ArrowLeft', 'Enter');
    await expect(cards(page).first()).toHaveClass('card poster pictured');
    await expect(cards(page).nth(1)).toHaveClass('card poster pictured');
    // The upright picture is the one used, also when there is a wide one.
    await expect(cards(page).nth(1).locator('img')).toHaveAttribute('src', /carteles\.test\/b/);
    // The play key of the remote starts it without going through its page.
    await tv.press(KEY.play);
    await expect(page.locator('body')).toHaveClass('playing');
    await tv.set({ position: 600_000 });
    await page.clock.fastForward(1000);
    await tv.press(KEY.stop);
    await expect(cards(page).first()).toBeFocused();
    await tv.press('ArrowUp');
    await expect(rowTitles(page)).toHaveText(['Seguir viendo', 'Cine']);
    await expect(cards(page)).toHaveText([/Cartel vertical/]);
    await fits(page, 'artifacts/tizen/seguir-viendo-cine.png');
    await tv.press('Enter');
    await expect(offer(page, 'play')).toHaveText('▶  Continuar 10:00');
    expect(tv.errors).toEqual([]);
  } finally {
    data.get_vod_streams = films;
  }
});

test('channels without a logo are told apart by name, quality and copy', async ({ page }) => {
  const channels = data.get_live_streams;
  const groups = data.get_live_categories;
  const named = [
    'M. La Liga TV HD 1080',
    'M. La Liga TV HD 1080 (B)',
    'M. La Liga TV SD',
    'M. La Liga TV HDR 1080',
    'M. La Liga TV 3 1080 (C)',
    'M. Fanzone HD',
    'Dazn F1 HD 1080 (casa)',
    'Onboard: | 11 | Sergio Pérez',
    'Onboard: | 16 | Charles Leclerc',
    'Tiempos en directo (TRACKER)',
    'Canal internacional de deportes con un nombre larguísimo de verdad HD 720p',
    'F1TV',
    'Movistar Deportes 4K',
    'Eurosport 1 FHD [B]',
    'Con logotipo HD 1080 (B)',
    'HD',
  ];
  data.get_live_streams = named.map((name, i) => ({
    stream_id: 900 + i,
    name,
    stream_icon: i === 14 ? `${provider}/logo/0.png` : '',
  }));
  data.get_live_categories = [
    'ESPAÑA',
    'DEPORTES ESPAÑA',
    'F1 FORMULA 1',
    'MOTO GP',
    'EVENTOS',
    'NBA',
    'NFL FÚTBOL AMERICANO',
    'NHL HOCKEY AMERICANO',
    'UFC',
    'TENNIS TV',
    'DEPORTES INTERNACIONALES DE TODO EL MUNDO',
    'NOTICIAS',
  ].map((category_name, i) => ({ category_id: String(i + 1), category_name }));
  try {
    const tv = await open(page, account);
    await allChannels(page);
    await expect(cards(page).first()).toBeVisible();
    const focusedCard = page.locator('#catalog .card:focus');
    let at = 0;
    const go = async (index: number) => {
      await tv.press(...Array(Math.abs(index - at)).fill(index > at ? 'ArrowRight' : 'ArrowLeft'));
      at = index;
      await expect(title(page)).toHaveText(named[index]);
    };
    const card = async (index: number, name: string, quality: string, variant: string) => {
      await go(index);
      await expect(focusedCard.locator('.name')).toHaveText(name);
      await expect(focusedCard.locator('.tags span')).toHaveText(
        [quality, variant].filter(Boolean),
      );
    };
    await card(0, 'M. La Liga TV', 'HD 1080', '');
    await card(1, 'M. La Liga TV', 'HD 1080', 'B');
    await expect(page.locator('#catalog .help')).toHaveText('Botón amarillo: favorito');
    // The cursor is a card framed in white; the chosen section is a grey pill.
    const look = (selector: string) =>
      page.locator(selector).evaluate((node) => {
        const style = getComputedStyle(node);
        return [style.backgroundColor, style.borderTopColor, style.borderBottomColor];
      });
    const clear = 'rgba(0, 0, 0, 0)';
    const white = 'rgb(255, 255, 255)';
    expect(await look('#catalog .tab.selected')).toEqual(['rgb(37, 39, 45)', clear, clear]);
    expect(await look('#catalog .card:focus')).toEqual(['rgb(43, 46, 54)', white, white]);
    await tv.press(KEY.yellow);
    await fits(page, 'artifacts/tizen/canales.png');
    await card(3, 'M. La Liga TV', 'HDR 1080', '');
    await card(4, 'M. La Liga TV 3', '1080', 'C');
    await card(6, 'Dazn F1', 'HD 1080', 'casa');
    await card(7, 'Onboard: | 11 | Sergio Pérez', '', '');
    // A long remark between brackets is part of the name, not a label to be cut.
    await card(9, 'Tiempos en directo (TRACKER)', '', '');
    await card(
      10,
      'Canal internacional de deportes con un nombre larguísimo de verdad',
      'HD 720P',
      '',
    );
    await card(11, 'F1TV', '', '');
    await card(13, 'Eurosport 1', 'FHD', 'B');
    await card(14, 'Con logotipo', 'HD 1080', 'B');
    await expect(focusedCard).toHaveClass('card has-logo');
    await fits(page, 'artifacts/tizen/canales-logo.png');
    await tv.press('Back');
    await fits(page, 'artifacts/tizen/pestanas.png');
    expect(tv.errors).toEqual([]);
  } finally {
    data.get_live_streams = channels;
    data.get_live_categories = groups;
  }
});

/** The folders and channels of a provider whose sports are mixed in one folder, as the user's. */
async function sports(run: () => Promise<void>) {
  const channels = data.get_live_streams;
  const groups = data.get_live_categories;
  data.get_live_categories = [
    'DEPORTES ESPAÑA',
    'LIGA FRANCESA',
    'NBA',
    'F1 FORMULA 1',
    'EVENTOS',
    'NFL FÚTBOL AMERICANO',
    'NOTICIAS',
  ].map((category_name, i) => ({ category_id: String(i + 1), category_name }));
  data.get_live_streams = [
    'M. La Liga TV HD',
    'M. La Liga TV SD',
    'M. La Liga TV 3 1080',
    'Dazn La Liga',
    'M. Liga de Campeones',
    'M. Liga De Campeones 2',
    'La Liga HyperMotion',
    'Dazn LaLiga Femenina 1',
    'GOL TV',
    'M. Dazn 1',
    'M. #Vamos',
    'Dazn Baloncesto',
    'M. Golf',
    'Teledeporte',
  ].map((name, i) => ({
    stream_id: 800 + i,
    name,
    stream_icon: i === 0 ? `${provider}/logo/0.png` : '',
  }));
  try {
    await run();
  } finally {
    data.get_live_streams = channels;
    data.get_live_categories = groups;
  }
}

test('sport sections gather their own folders and lend pictures between equal channels', async ({
  page,
}) => {
  await sports(async () => {
    const tv = await open(page, account);
    await expect(cards(page).first()).toBeFocused();
    await expect(rowTitles(page)).toHaveText(['LaLiga', 'Liga de Campeones', 'LaLiga Hypermotion']);
    await expect(cards(page).locator('.name')).toHaveText([
      'M. La Liga TV',
      'M. La Liga TV',
      'M. La Liga TV 3',
      'Dazn La Liga',
    ]);
    // Only the first has a picture: the copies of that channel borrow it.
    for (const index of [0, 1, 2])
      await expect(cards(page).nth(index)).toHaveClass('card has-logo');
    await expect(cards(page).nth(3)).toHaveClass('card');
    await fits(page, 'artifacts/tizen/futbol.png');
    // Folders cut from the same one of the provider ask for it only once.
    await tv.press('ArrowDown');
    await expect(cards(page).locator('.name')).toHaveText([
      'M. Liga de Campeones',
      'M. Liga De Campeones 2',
    ]);
    expect(tv.requests).toHaveLength(PRELOAD + 1);
    await tv.press('Back', 'ArrowRight', 'ArrowRight', 'Enter');
    await expect(rowTitles(page)).toHaveText(['Baloncesto España', 'NBA']);
    await expect(cards(page).locator('.name')).toHaveText(['Dazn Baloncesto']);
    await tv.press('Back', 'ArrowRight', 'Enter');
    await expect(rowTitles(page)).toHaveText(['DEPORTES ESPAÑA', 'F1 FORMULA 1', 'EVENTOS']);
    await expect(cards(page)).toHaveCount(8);
    await expect(rowCards(page, 2).first()).toContainText('M. La Liga TV');
    await tv.press('Back', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
    await expect(page.locator('#catalog .search-action')).toHaveText([
      'Favoritos',
      'Mi PC',
      'Cerrar sesión',
    ]);
    await tv.press('ArrowUp', 'Enter');
    await expect(page.locator('#catalog .note')).toContainText('Todavía no hay favoritos');
    await expect(page.locator('#catalog .tab.selected')).toHaveText('Buscar');
    expect(tv.errors).toEqual([]);
  });
});

test('the guide of a channel is asked only when the cursor rests on it', async ({ page }) => {
  await sports(async () => {
    const tv = await open(page, account);
    await expect(page.locator('#loading')).toBeHidden();
    await expect(cards(page).first()).toBeFocused();
    // A quick pass over the channels asks for no guide of those passed.
    await tv.press('ArrowRight', 'ArrowRight', 'ArrowRight');
    await expect(page.locator('#catalog .onair')).toHaveText(
      /^Ahora \d{1,2}:\d\d – \d{1,2}:\d\d · Telediario 803 · Edición.*Después .* El tiempo 803$/,
    );
    expect(tv.guide).not.toContain('801');
    expect(tv.guide).not.toContain('802');
    const known = tv.guide.length;
    await fits(page, 'artifacts/tizen/guia-rejilla.png');
    await tv.press('Enter');
    await expect(page.locator('#player .guide-title')).toHaveText('Telediario 803 · Edición');
    // The one already known is not asked for again.
    expect(tv.guide).toHaveLength(known);
    await fits(page, 'artifacts/tizen/directo-guia.png');
    expect(tv.errors).toEqual([]);
  });
});

test('the sports calendar lists what is on and opens its channel', async ({ page }) => {
  await sports(async () => {
    const tv = await open(page, account);
    await expect(cards(page).first()).toBeFocused();
    await tv.press('Back', 'ArrowRight', 'Enter');
    await expect(rowTitles(page).first()).toHaveText('En directo ahora');
    await expect(rowTitles(page)).toContainText(['En directo ahora', 'Mañana'].slice(0, 1));
    await expect(cards(page).first()).toBeFocused();
    await expect(cards(page).first()).toContainText('Telediario');
    await expect(cards(page).first().locator('.when')).toContainText('EN DIRECTO · ');
    // One of each channel, never more than two questions at once, and no extra catalogue.
    expect(new Set(tv.guide).size).toBe(tv.guide.length);
    expect(tv.guide.length).toBeGreaterThan(8);
    expect(tv.asking.most).toBeLessThanOrEqual(2);
    expect(tv.requests).toHaveLength(PRELOAD + 1);
    await fits(page, 'artifacts/tizen/calendario.png');
    await tv.press('Enter');
    await expect(page.locator('body')).toHaveClass('playing');
    await expect(page.locator('#player .now-playing p')).toContainText('Calendario deportivo');
    await expect(page.locator('#player .guide-title')).toContainText('Telediario');
    await tv.press(KEY.stop);
    await expect(cards(page).first()).toBeFocused();
    // Something that has not started yet asks before opening its channel.
    for (let i = 0; i < 4; i++) {
      if ((await rowTitles(page).first().textContent()) === 'Mañana') break;
      await tv.press('ArrowDown');
    }
    await expect(rowTitles(page).first()).toHaveText('Mañana');
    await expect(cards(page).first()).toContainText('Gran partido');
    await expect(cards(page).first().locator('.when')).toContainText('20:00 – 22:00');
    await tv.press('Enter');
    await expect(page.locator('#catalog .item').first()).toContainText('Ver ahora ');
    await expect(page.locator('#catalog .item').last()).toContainText('a las 20:00');
    await tv.press('ArrowDown', 'Enter');
    await expect(cards(page).first()).toBeFocused();
    await expect(page.locator('body')).not.toHaveClass('playing');
    // Coming back soon keeps the calendar without asking again.
    const asked = tv.guide.length;
    await tv.press('Back', 'ArrowLeft', 'Enter', 'Back', 'ArrowRight', 'Enter');
    await expect(rowTitles(page).first()).toHaveText('Mañana');
    await expect(cards(page).first()).toBeFocused();
    expect(tv.guide.length).toBeLessThanOrEqual(asked + 1);
    expect(tv.errors).toEqual([]);
  });
});

test('a section is covered while it loads and then shown whole', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const tv = await open(page, account);
  const loading = page.locator('#loading');
  await expect(loading).toBeHidden();
  // The pictures of the channels are held back.
  await page.route(`${provider}/logo/**`, async (route) => {
    await held;
    await route.fulfill({ contentType: 'image/svg+xml', body: picture }).catch(() => {});
  });
  tv.state.delay = 800;
  await tabs(page).first().focus();
  await tabs(page).first().click();
  await expect(loading).toBeVisible();
  await expect(loading).toHaveClass('section');
  await expect(page.locator('#catalog .tab.selected')).toHaveText('Todos los canales');
  await expect(loading.locator('.loading-text')).toHaveText('Cargando Todos los canales…');
  await page.screenshot({ path: 'artifacts/tizen/cargando.png' });
  // Every answer has arrived but not the pictures: still covered, and nothing can be chosen.
  await expect.poll(() => tv.requests.length).toBe(PRELOAD + 5);
  await expect(loading).toBeVisible();
  await tv.press('Enter');
  await expect(page.locator('body')).not.toHaveClass('playing');
  release();
  await expect(loading).toBeHidden();
  await expect(cards(page).first()).toBeFocused();
  expect(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLImageElement>('#catalog .row img')).every(
        (node) => node.complete,
      ),
    ),
  ).toBe(true);
  expect(tv.errors).toEqual([]);
});

test('pictures that never arrive do not hold a section back, and the menu stays at hand', async ({
  page,
}) => {
  const tv = await open(page, account);
  const loading = page.locator('#loading');
  await expect(loading).toBeHidden();
  await page.route(`${provider}/logo/**`, () => {});
  await tabs(page).first().focus();
  await tabs(page).first().click();
  await expect(loading).toBeVisible();
  await expect.poll(() => tv.requests.length).toBe(PRELOAD + 5);
  await page.clock.fastForward(8000);
  await expect(loading).toBeHidden();
  expect(tv.errors).toEqual([]);
});

test('the start is greeted by the logo before any script runs', async ({ page }) => {
  await page.route('**/*.js', (route) => route.abort());
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(app);
  const logo = page.locator('#loading img');
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(320);
  // It is part of the page: nothing else has to be fetched before it can be painted.
  await expect(logo).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  expect(await logo.boundingBox()).toMatchObject({ width: 320 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'artifacts/tizen/arranque.png' });
});

/** A provider whose whole lists say which folder each entry is in, as the real ones do. */
async function whole(run: () => Promise<void>) {
  const kept = { ...data };
  data.get_live_categories = ['ESPAÑA', 'VACÍA', 'NOTICIAS'].map((category_name, i) => ({
    category_id: String(i + 1),
    category_name,
  }));
  data.get_live_streams = [
    'La 1 HD 1080',
    'La 1 HD',
    'La 2 HD',
    'Antena 3 HD',
    'Cuatro HD',
    'Telecinco HD',
    'La Sexta HD',
    'Neox HD',
    'Nova HD',
    'Canal 24 horas',
  ].map((name, i) => ({
    stream_id: 700 + i,
    name,
    stream_icon: `${provider}/logo/${i}.png`,
    category_id: i < 9 ? '1' : '3',
  }));
  data.get_vod_streams = [{ stream_id: 55, name: 'Una película', category_id: '9' }];
  data.get_series = [{ series_id: 31, name: 'Una serie', cover: '', category_id: '4' }];
  try {
    await run();
  } finally {
    Object.assign(data, kept);
  }
}

test('the whole catalogue arrives on the way in and nothing is asked for afterwards', async ({
  page,
}) => {
  await whole(async () => {
    const tv = await open(page, account);
    await expect(page.locator('#loading')).toBeHidden();
    await allChannels(page);
    // The folder with nothing in it is not even listed.
    await expect(rowTitles(page)).toHaveText(['ESPAÑA', 'NOTICIAS']);
    await tv.press('ArrowDown', 'ArrowUp');
    await tv.press('Back', 'ArrowLeft', 'ArrowLeft', 'Enter');
    await expect(rowTitles(page)).toHaveText(['Cine']);
    await tv.press('Back', 'ArrowLeft', 'Enter');
    await expect(rowTitles(page)).toHaveText(['Comedia']);
    await expect(page.locator('#catalog .card.waiting')).toHaveCount(0);
    expect(tv.requests.map((url) => url.searchParams.get('action'))).toEqual([
      'get_live_categories',
      'get_live_streams',
      'get_vod_categories',
      'get_vod_streams',
      'get_series_categories',
      'get_series',
    ]);
    expect(tv.errors).toEqual([]);
  });
});

test('while the catalogue is on its way the logo says what is loading', async ({ page }) => {
  const tv = await open(page, account);
  const loading = page.locator('#loading');
  await expect(loading).toBeHidden();
  tv.state.delay = 1000;
  await page.reload();
  await expect(loading).toHaveClass('boot');
  await expect(loading.locator('.loading-text')).toContainText(/^Cargando .+… \(\d de 6\)$/);
  await page.screenshot({ path: 'artifacts/tizen/arranque-carga.png' });
  // Nothing can be chosen behind it; Back still leaves.
  await tv.press('Enter', 'ArrowRight');
  await expect(page.locator('body')).not.toHaveClass('playing');
  await tv.press('Back');
  expect(await tv.calls()).toContain('exit');
  expect(tv.errors).toEqual([]);
});

test('the television guide shows channels against time and is moved with the remote', async ({
  page,
}) => {
  await whole(async () => {
    const tv = await open(page, account);
    await expect(page.locator('#loading')).toBeHidden();
    await tabs(page).nth(1).focus();
    await tabs(page).nth(1).click();
    const lines = page.locator('#catalog .grid-line');
    await expect(lines).toHaveCount(6);
    await expect(page.locator('#loading')).toBeHidden();
    // One line for each channel, whatever its qualities.
    await expect(page.locator('#catalog .grid-name')).toHaveText([
      'La 1',
      'La 2',
      'Antena 3',
      'Cuatro',
      'Telecinco',
      'La Sexta',
    ]);
    const chosen = page.locator('#catalog .grid-cell:focus .grid-cell-title');
    await expect(chosen).toHaveText('Telediario 700 · Edición');
    await expect(page.locator('#catalog .grid-title')).toHaveText('Telediario 700 · Edición');
    await expect(page.locator('#catalog .grid-when')).toContainText('EN DIRECTO');
    await expect(page.locator('#catalog .grid-text')).toHaveText('Las noticias del día.');
    await expect(page.locator('#catalog .grid-now')).toHaveCount(1);
    await fits(page, 'artifacts/tizen/guia-tv.png');
    // The channel without a guide says so.
    await expect(lines.nth(1)).toContainText('Sin información');
    await tv.press('ArrowRight');
    await expect(chosen).toHaveText('El tiempo 700');
    await tv.press('ArrowLeft');
    await expect(chosen).toHaveText('Telediario 700 · Edición');
    // Down keeps the moment; further than the sixth line the channels scroll.
    await tv.press('ArrowDown', 'ArrowDown');
    await expect(chosen).toHaveText('Telediario 703 · Edición');
    await tv.press('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown');
    await expect(page.locator('#catalog .grid-name').last()).toHaveText('Neox');
    await expect(chosen).toHaveText('Telediario 707 · Edición');
    // Something later asks first.
    await tv.press('ArrowRight', 'Enter');
    await expect(page.locator('#catalog .item').first()).toContainText('Ver ahora Neox');
    await tv.press('ArrowDown', 'Enter');
    await expect(chosen).toHaveText('El tiempo 707');
    await tv.press('ArrowLeft', 'Enter');
    await expect(page.locator('body')).toHaveClass('playing');
    await expect(page.locator('#player h2')).toHaveText('Neox HD');
    await tv.press(KEY.stop);
    await expect(chosen).toHaveText('Telediario 707 · Edición');
    // Up to the folder, which is changed sideways, and up again to the menu.
    await tv.press(KEY.channelUp, 'ArrowUp');
    await expect(page.locator('#catalog .grid-folder')).toBeFocused();
    await tv.press('ArrowRight');
    await expect(page.locator('#catalog .grid-folder')).toContainText('NOTICIAS');
    await expect(page.locator('#catalog .grid-name')).toHaveText(['Canal 24 horas']);
    await expect(page.locator('#catalog .grid-folder')).toBeFocused();
    await tv.press('ArrowUp');
    await focusedName(tv).toBe('Guía TV');
    await tv.press('ArrowLeft', 'Enter');
    await expect(cards(page).first()).toBeVisible();
    await expect(page.locator('#catalog .grid')).toHaveCount(0);
    await expect(page.locator('#catalog .hero')).toBeVisible();
    expect(tv.errors).toEqual([]);
  });
});

/** The whole catalogue, with a folder of sport so that every section has something. */
async function everything(run: () => Promise<void>) {
  await whole(async () => {
    const live = data.get_live_streams as { name: string }[];
    (data.get_live_categories as { category_name: string }[])[0].category_name = 'DEPORTES ESPAÑA';
    ['M. La Liga TV HD', 'M. Liga de Campeones HD', 'DAZN 1 HD', 'Dazn Baloncesto HD'].forEach(
      (name, i) => (live[i + 3].name = name),
    );
    await run();
  });
}

/** What is on screen the moment after a key, without waiting for anything. */
const atOnce = (page: Page) =>
  page.evaluate(() => ({
    covered: document.getElementById('loading')!.className !== 'off',
    cards: document.querySelectorAll('#catalog .row .card:not(.waiting)').length,
    waiting: document.querySelectorAll('#catalog .card.waiting').length,
    unfinished: Array.from(document.querySelectorAll<HTMLImageElement>('#catalog .row img')).filter(
      (node) => !node.complete || node.className === 'arriving',
    ).length,
    cells: document.querySelectorAll('#catalog .grid-cell').length,
    pendingCells: Array.from(document.querySelectorAll('#catalog .grid-cell')).filter((node) =>
      node.textContent!.includes('Cargando'),
    ).length,
    onair: document.querySelector('#catalog .onair')?.textContent ?? '',
  }));

test('every section is ready when the loading screen leaves, and stays so', async ({ page }) => {
  await everything(async () => {
    const tv = await open(page, account);
    const loading = page.locator('#loading');
    await expect(loading).toBeHidden();
    // The next start, with the pictures held back: the loading screen waits for them.
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    await page.route(`${provider}/logo/**`, async (route) => {
      await held;
      await route.fulfill({ contentType: 'image/svg+xml', body: picture }).catch(() => {});
    });
    await page.reload();
    await expect(loading.locator('.loading-text')).toContainText(
      /^Preparando las pantallas… \(faltan \d+ imágenes\)$/,
    );
    await expect(loading).toHaveClass('boot');
    release();
    await expect(loading).toBeHidden();
    await expect(cards(page).first()).toBeFocused();
    await page.waitForTimeout(500);
    const requests = tv.requests.length;
    const guides = tv.guide.length;
    // Futbol is open; then every other section, one key each.
    await tv.press('Back');
    for (const name of ['Calendario deportivo', 'Baloncesto', 'Deportes', 'Series', 'Cine']) {
      await tv.press('ArrowRight', 'Enter');
      const seen = await atOnce(page);
      await expect(page.locator('#catalog .tab.selected')).toHaveText(name);
      expect({ name, ...seen }).toMatchObject({ covered: false, waiting: 0, unfinished: 0 });
      expect(seen.cards, name).toBeGreaterThan(0);
      await tv.press('Back');
    }
    await tv.press('ArrowRight', 'ArrowRight', 'Enter');
    const all = await atOnce(page);
    expect(all).toMatchObject({ covered: false, waiting: 0, unfinished: 0 });
    expect(all.cards).toBeGreaterThan(0);
    expect(all.onair).toContain('Ahora ');
    await tv.press('Back', 'ArrowRight', 'Enter');
    const grid = await atOnce(page);
    expect(grid).toMatchObject({ covered: false, pendingCells: 0 });
    expect(grid.cells).toBeGreaterThan(0);
    // None of that asked the provider for anything.
    await page.waitForTimeout(500);
    expect(tv.requests).toHaveLength(requests);
    expect(tv.guide).toHaveLength(guides);

    // Later on, an old calendar and guide are still shown at once while they are read again.
    await page.clock.fastForward(11 * 60_000);
    await tv.press('Back', 'ArrowRight', 'ArrowRight', 'Enter');
    await expect(page.locator('#catalog .tab.selected')).toHaveText('Calendario deportivo');
    const calendar = await atOnce(page);
    expect(calendar).toMatchObject({ covered: false, waiting: 0 });
    expect(calendar.cards).toBeGreaterThan(0);
    await expect.poll(() => tv.guide.length).toBeGreaterThan(guides);
    expect(tv.errors).toEqual([]);
  });
});

test('channels, films and series are searched with the remote', async ({ page }) => {
  await everything(async () => {
    const tv = await open(page, account);
    await expect(page.locator('#loading')).toBeHidden();
    await expect(cards(page).first()).toBeFocused();
    const requests = tv.requests.length;
    await tv.press('Back', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Enter');
    await expect(page.locator('#catalog .tab.selected')).toHaveText('Buscar');
    const written = page.locator('#catalog .search-text');
    await expect(page.locator('[data-search="a"]')).toBeFocused();
    await fits(page, 'artifacts/tizen/buscar.png');
    // One letter says nothing yet.
    await page.click('[data-search="u"]');
    await page.clock.fastForward(500);
    await expect(rowTitles(page)).toHaveCount(0);
    await page.click('[data-search="n"]');
    await page.click('[data-search="a"]');
    await page.clock.fastForward(500);
    await expect(rowTitles(page)).toHaveText(['Películas · 1']);
    await expect(page.locator('#catalog .search-note')).toHaveText('Películas: 1  ·  Series: 1');
    // Accents and capitals make no difference.
    await page.click('[data-search="clear"]');
    for (const letter of 'pelicula') await page.click(`[data-search="${letter}"]`);
    await page.clock.fastForward(500);
    await expect(rowTitles(page)).toHaveText(['Películas · 1']);
    await expect(cards(page)).toContainText(['Una película']);
    // The numbers of the remote type too; Back erases before it leaves.
    await page.click('[data-search="clear"]');
    for (const letter of 'la') await page.click(`[data-search="${letter}"]`);
    await page.click('[data-search="space"]');
    await tv.press(49);
    await page.clock.fastForward(500);
    await expect(written).toContainText('la 1');
    await expect(rowTitles(page).first()).toHaveText('Canales · 2');
    await expect(cards(page).locator('.name')).toHaveText(['La 1', 'La 1']);
    await tv.press('ArrowDown', 'ArrowDown', 'ArrowDown');
    await expect(cards(page).first()).toBeFocused();
    await fits(page, 'artifacts/tizen/buscar-resultados.png');
    await tv.press('Enter');
    await expect(page.locator('body')).toHaveClass('playing');
    expect((await tv.calls()).slice(-2)[0]).toContain(`${provider}/live/`);
    await tv.press(KEY.stop);
    await expect(cards(page).first()).toBeFocused();
    await expect(written).toContainText('la 1');
    // Marked from the results, it is among the favourites.
    await tv.press(KEY.yellow);
    await expect(cards(page).first().locator('.favorite')).toHaveText('★');
    await tv.press('ArrowUp');
    await expect(page.locator('#catalog .search-key:focus')).toHaveCount(1);
    await tv.press('Back', 'Back', 'Back', 'Back');
    await expect(written).toHaveText('Escribe para buscar▏');
    await tv.press('Back');
    await focusedName(tv).toBe('Buscar');
    // A series opens its episodes and comes back to what was found.
    await tv.press('ArrowDown');
    await page.click('[data-search="clear"]');
    for (const letter of 'serie') await page.click(`[data-search="${letter}"]`);
    await page.clock.fastForward(500);
    await expect(rowTitles(page)).toHaveText(['Series · 1']);
    await cards(page).first().click();
    await expect(title(page)).toHaveText('Una serie');
    await expect(rowTitles(page)).toHaveText(['Temporada 1', 'Temporada 2']);
    await tv.press('Back');
    await expect(rowTitles(page)).toHaveText(['Series · 1']);
    await expect(cards(page).first()).toBeFocused();
    // Searching asks nothing of the provider; only the episodes did.
    expect(tv.requests).toHaveLength(requests + 1);
    expect(tv.errors).toEqual([]);
  });
});

/** What the provider knows about a film, with everything it may send. */
const aboutFilm = {
  info: {
    plot: 'Un profesor descubre que quien limpia su facultad resuelve sus problemas.',
    cast: 'Ana Uno, Bea Dos, Carlos Tres, Dora Cuatro, Eva Cinco, Fran Seis, Gil Siete',
    director: 'Hugo Ocho',
    genre: 'Drama / Romance',
    releasedate: '1997-12-05',
    duration_secs: 7560,
    video: { width: 1920, height: 800 },
    age: '+12',
    rating: '8.1',
    backdrop_path: [`${provider}/wide/55.png`],
  },
};

/** Films in two folders, so that the others of one can be told from the rest. */
async function films(about: unknown, run: () => Promise<void>) {
  await everything(async () => {
    data.get_vod_categories = [
      { category_id: '9', category_name: 'Cine' },
      { category_id: '10', category_name: 'Otras' },
    ];
    data.get_vod_streams = ['Una película', 'Segunda', 'Tercera', 'De otra carpeta'].map(
      (name, i) => ({
        stream_id: 55 + i,
        name,
        stream_icon: `${provider}/poster/${i}.png`,
        category_id: i < 3 ? '9' : '10',
        container_extension: 'mkv',
      }),
    );
    const kept = data.get_vod_info;
    data.get_vod_info = about;
    try {
      await run();
    } finally {
      data.get_vod_info = kept;
    }
  });
}

/** From the start, which is on sport, to the first film. */
async function toFilms(page: Page) {
  await expect(page.locator('#loading')).toBeHidden();
  await expect(cards(page).first()).toBeFocused();
  await tabs(page).nth(7).click();
  await expect(cards(page).first()).toBeFocused();
}

const preview = (page: Page) => page.locator('#catalog .preview');

test('a film is enlarged where the cursor rests and has a page of its own', async ({ page }) => {
  await films(aboutFilm, async () => {
    const tv = await open(page, account);
    await toFilms(page);
    await page.clock.fastForward(1000);
    await expect(preview(page).locator('.preview-name')).toHaveText('Una película');
    await expect(preview(page).locator('.preview-facts span')).toHaveText([
      'Película',
      '1997',
      '+12',
      '2 h 6 min',
      'HD',
      '★ 8.1',
    ]);
    await expect(preview(page).locator('.preview-genres')).toHaveText('Drama  •  Romance');
    await expect(preview(page).locator('.preview-key')).toHaveText([
      'OKFicha',
      '▶Reproducir',
      'Favoritos',
    ]);
    await fits(page, 'artifacts/tizen/tarjeta-ampliada.png');
    const box = (await preview(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(48);
    expect(box.y + box.height).toBeLessThanOrEqual(1032);
    // Any key takes it away; the cursor was on the card all along.
    await tv.press('ArrowRight');
    await expect(preview(page)).toHaveCount(0);
    await expect(cards(page).nth(1)).toBeFocused();
    await tv.press('ArrowLeft', 'Enter');

    await expect(title(page)).toHaveText('Una película');
    await expect(offer(page, 'play')).toBeFocused();
    await expect(offered(page)).toHaveText(['▶  Reproducir', '＋  Favoritos', '✕  Cerrar']);
    await expect(page.locator('#catalog .facts span')).toHaveText([
      'Película',
      '1997',
      '+12',
      '2 h 6 min',
      'HD',
      '★ 8.1',
    ]);
    await expect(page.locator('#catalog .onair')).toHaveText(aboutFilm.info.plot);
    await expect(page.locator('#catalog .sheet-side p')).toHaveText([
      'Reparto: Ana Uno, Bea Dos, Carlos Tres, Dora Cuatro, Eva Cinco, Fran Seis y 1 más',
      'Géneros: Drama, Romance',
      'Dirección: Hugo Ocho',
    ]);
    await expect(page.locator('#catalog .backdrop')).toHaveClass('backdrop wide');
    await expect(page.locator('#catalog .topbar')).toBeHidden();
    await expect(rowTitles(page)).toHaveText(['Similares · de la carpeta «Cine»']);
    await expect(cards(page).locator('.name')).toHaveText(['Segunda', 'Tercera']);
    // On its page there is nothing to enlarge until the cursor is on a card.
    await page.clock.fastForward(2000);
    await expect(preview(page)).toHaveCount(0);
    await fits(page, 'artifacts/tizen/ficha.png');

    await tv.press(KEY.yellow);
    await expect(offer(page, 'favorite')).toHaveText('✓  En favoritos');
    await tv.press('ArrowRight', 'ArrowRight', 'ArrowRight');
    await expect(offer(page, 'close')).toBeFocused();
    await tv.press('ArrowDown');
    await expect(cards(page).first()).toBeFocused();
    await expect(info(page)).toContainText('Segunda');
    await fits(page, 'artifacts/tizen/ficha-similares.png');
    // One of the others opens its own page, and closing it returns to the films.
    await tv.press('Enter');
    await expect(title(page)).toHaveText('Segunda');
    await expect(offer(page, 'play')).toBeFocused();
    await tv.press('Back');
    await expect(rowTitles(page).first()).toHaveText('Cine');
    await expect(cards(page).first()).toBeFocused();
    await expect(cards(page).first().locator('.favorite')).toHaveText('★');
    await expect(page.locator('#catalog .topbar')).toBeVisible();
    expect(tv.errors).toEqual([]);
  });
});

test('what the provider does not say about a film leaves no gap', async ({ page }) => {
  await films({ info: {} }, async () => {
    const tv = await open(page, account);
    await toFilms(page);
    await page.clock.fastForward(1000);
    await expect(preview(page)).toHaveClass('preview plain');
    await expect(preview(page).locator('.preview-picture')).toHaveCount(0);
    await expect(preview(page).locator('.preview-facts span')).toHaveText(['Película']);
    await expect(preview(page).locator('.preview-genres')).toHaveCount(0);
    await tv.press('Enter');
    await expect(offer(page, 'play')).toBeFocused();
    await expect(page.locator('#catalog .facts span')).toHaveText(['Película']);
    await expect(page.locator('#catalog .sheet-side p')).toHaveCount(0);
    await expect(page.locator('#catalog .onair')).toHaveText('');
    // Without a wide picture, the poster is shown whole to one side.
    await expect(page.locator('#catalog .backdrop')).toHaveClass('backdrop upright');
    await fits(page, 'artifacts/tizen/ficha-sin-datos.png');
    expect(tv.errors).toEqual([]);
  });
});

test('audio and subtitles are offered only when the television reports them', async ({ page }) => {
  const tv = await open(page, account);
  await openFirstFolder(page, tv);
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  // This television says nothing about tracks.
  await expect(control(page, 'tracks')).toBeHidden();
  await tv.press(KEY.stop);
  await page.evaluate(() => {
    const avplay = (window as any).webapis.avplay;
    const calls = (window as any).player.calls as string[];
    const track = (type: string, index: number, language: string) => ({
      type,
      index,
      extra_info: JSON.stringify({ language }),
    });
    avplay.getTotalTrackInfo = () => [
      track('VIDEO', 0, ''),
      track('AUDIO', 1, 'spa'),
      track('AUDIO', 2, 'eng'),
      track('TEXT', 3, 'spa'),
    ];
    avplay.setSelectTrack = (type: string, index: number) => calls.push(`track ${type} ${index}`);
    avplay.setSilentSubtitle = (silent: boolean) => calls.push(`silent ${silent}`);
  });
  await expect(cards(page).first()).toBeFocused();
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  await expect(control(page, 'tracks')).toBeVisible();
  await control(page, 'tracks').click();
  const choices = page.locator('#player .panel .channel');
  await expect(choices).toHaveText([
    'Audio 1 spa',
    'Audio 2 eng',
    'Sin subtítulos',
    'Subtítulos 1 spa',
  ]);
  const words = () =>
    page.evaluate(() =>
      (window as any).player.listener.onsubtitlechange(2000, 'Hola<br/><i>a todos</i>', '0'),
    );
  // Nothing is drawn until they are chosen.
  await words();
  await expect(page.locator('#player .subtitles')).toHaveText('');
  await tv.forgetCalls();
  await tv.press('ArrowDown', 'Enter');
  expect(await tv.calls()).toEqual(['track AUDIO 2']);
  await control(page, 'tracks').click();
  await tv.press('ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter');
  expect(await tv.calls()).toEqual(['track AUDIO 2', 'track TEXT 3', 'silent false']);
  await words();
  expect(await page.locator('#player .subtitles').textContent()).toBe('Hola\na todos');
  // With the controls on show, the words keep clear of them.
  const subs = (await page.locator('#player .subtitles').boundingBox())!;
  const bar = (await page.locator('#player .osd-bottom .bar-row').boundingBox())!;
  expect(subs.y + subs.height).toBeLessThan(bar.y);
  await fits(page, 'artifacts/tizen/subtitulos.png');
  await page.clock.fastForward(3000);
  await expect(page.locator('#player .subtitles')).toHaveText('');
  expect(tv.errors).toEqual([]);
});
