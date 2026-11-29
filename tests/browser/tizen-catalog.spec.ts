// The Samsung catalogue, driven in a real page with the keys of a television remote.
// The provider and Samsung's player are simulated; no real account or media is contacted.
import { test, expect, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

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

async function open(page: Page, saved?: typeof account, preset = '') {
  if (preset)
    await page.addInitScript((value) => ((window as any).LocalcastProvider = value), preset);
  const requests: URL[] = [];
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
    requests.push(url);
    const action = url.searchParams.get('action');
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
  return { requests, pictures, errors, state, press, focused, calls, forgetCalls, set, type };
}
/** Nothing may fall outside a 1080p television screen. */
async function fits(page: Page, screenshot: string) {
  expect(
    await page.evaluate(() => [
      document.documentElement.scrollWidth,
      Array.from(document.querySelectorAll('button'))
        .filter((node) => node.offsetParent !== null || node.closest('#player'))
        .every((node) => {
          const box = node.getBoundingClientRect();
          return box.width === 0 || (box.right <= 1920 && box.bottom <= 1080);
        }),
    ]),
  ).toEqual([1920, true]);
  // Cards and folders also keep clear of the edges, where a television may cut the picture.
  expect(
    await page.evaluate(
      () =>
        Array.from(document.querySelectorAll('#catalog .card, #catalog .folder, #catalog .tab'))
          .map((node) => node.getBoundingClientRect())
          .filter((box) => box.width > 0)
          .filter((box) => box.left < 28 || box.right > 1872 || box.bottom > 1032).length,
    ),
  ).toBe(0);
  // Pictures fade in; the screenshot waits for them.
  await page.waitForTimeout(500);
  await page.screenshot({ path: screenshot });
}
const title = (page: Page) => page.locator('#catalog h2');
const tabs = (page: Page) => page.locator('#catalog .tab');
const folders = (page: Page) => page.locator('#catalog .folder');
const cards = (page: Page) => page.locator('#catalog .card');
const osd = (page: Page) => page.locator('#player .osd');
const time = (page: Page) => page.locator('#player .time');
const control = (page: Page, name: string) => page.locator(`#player [data-action="${name}"]`);
const focusedName = (tv: { focused(): Promise<string> }) => expect.poll(() => tv.focused());
const buttonNames = (page: Page) =>
  page
    .locator('#player .control')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
const progress = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('localcast.progress') || '{}'));

/** From the start screen to the first card of a section's first folder. */
async function openFirstFolder(page: Page, tv: Awaited<ReturnType<typeof open>>, films = false) {
  await expect(folders(page).first()).toBeFocused();
  if (films) {
    await tv.press('Back', 'ArrowRight', 'ArrowRight', 'Enter');
    await expect(folders(page)).toHaveText(['Cine']);
    await expect(folders(page).first()).toBeFocused();
  }
  await tv.press('Enter');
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
    'TV',
    'Series',
    'Películas',
    'Favoritos',
    'Mi PC',
    'Cerrar sesión',
  ]);
  await expect(folders(page).first()).toBeFocused();
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('localcast.provider')!)),
  ).toEqual(account);
  // The next start goes straight in.
  await page.reload();
  await expect(folders(page).first()).toBeFocused();
  expect(tv.requests.at(-1)!.searchParams.get('username')).toBe(account.user);
  expect(tv.requests.at(-1)!.searchParams.get('password')).toBe(account.password);
  expect(tv.errors).toEqual([]);
});

test('with the provider set in the package only the user and password are asked', async ({
  page,
}) => {
  const tv = await open(page, undefined, provider);
  await expect(page.locator('#catalog .field')).toHaveCount(2);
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
  await expect(folders(page).first()).toBeFocused();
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

test('folders stay on the left and their pictures on the right, scrolling with the remote', async ({
  page,
}) => {
  const tv = await open(page, account);
  await expect(folders(page).first()).toBeFocused();
  await expect(folders(page)).toHaveCount(11);
  await expect(page.locator('#catalog .side-count')).toHaveText('Carpeta 1 de 13');
  // The first folder is already open, with the cursor still on the list.
  await expect(cards(page).first()).toBeVisible();
  await expect(folders(page).first()).toBeFocused();
  expect(tv.requests).toHaveLength(2);
  // Provider text is shown as text, never as markup.
  await expect(folders(page).first()).toContainText('<img src=x');
  expect(await page.evaluate(() => (window as any).injected)).toBeUndefined();
  await tv.press(KEY.channelDown, 'ArrowDown');
  await focusedName(tv).toBe('Grupo 13');
  await expect(page.locator('#catalog .side-count')).toHaveText('Carpeta 13 de 13');
  await expect(page.locator('#catalog .selection')).toHaveText('Grupo 13');
  // Moving through the folders asks the provider for nothing.
  expect(tv.requests).toHaveLength(2);
  await tv.press(KEY.channelUp, KEY.channelUp, 'ArrowDown', 'Enter');
  await expect(title(page)).toHaveText('Grupo 2');
  await expect(cards(page).first()).toBeFocused();
  await expect(cards(page)).toHaveCount(15);
  await expect(page.locator('#catalog .subtitle')).toContainText('23 canales · 1 de 23');
  expect(tv.requests.at(-1)!.searchParams.get('category_id')).toBe('2');
  // Without a logo the card is its name; with one, the logo takes the upper part.
  await expect(cards(page).nth(1).locator('.name')).toHaveText('Canal 2');
  await expect(cards(page).nth(1).locator('.placeholder')).toHaveCount(0);
  await expect(cards(page).nth(1).locator('img')).toHaveCount(0);
  await expect(cards(page).nth(1)).toHaveClass('card');
  await expect(cards(page).first().locator('.poster')).toHaveClass('poster filled');
  await expect(cards(page).first()).toHaveClass('card has-logo');
  // The next pictures are already on their way before the cursor reaches them.
  await expect.poll(() => tv.pictures).toContain('/logo/22.png');
  await fits(page, 'artifacts/tizen/rejilla.png');
  // Going down past the last row scrolls; the list never changes screen.
  await tv.press('ArrowDown', 'ArrowDown', 'ArrowDown');
  await expect(page.locator('#catalog .subtitle')).toContainText('23 canales · 16 de 23');
  await expect(cards(page).first()).toContainText('Canal 6');
  await expect(folders(page).nth(1)).toBeVisible();
  await tv.press('ArrowDown', 'ArrowRight', 'ArrowDown');
  await expect(page.locator('#catalog .subtitle')).toContainText('23 canales · 22 de 23');
  await tv.press(KEY.channelUp);
  await expect(page.locator('#catalog .subtitle')).toContainText('23 canales · 7 de 23');
  // The left edge goes back to the folders, and the right arrow returns to the same card.
  await tv.press('ArrowLeft', 'ArrowLeft');
  await focusedName(tv).toBe('Grupo 2');
  await tv.press('ArrowRight');
  await focusedName(tv).toContain('Canal 6');
  await tv.press('ArrowUp', 'ArrowUp');
  await focusedName(tv).toBe('TV');
  await tv.press('ArrowDown');
  await focusedName(tv).toBe('Grupo 2');
  await tv.press('Back');
  await focusedName(tv).toBe('TV');
  await tv.press('Back');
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
  await expect(page.locator('#player .osd-top p')).toContainText('2 de 23');
  await expect(page.locator('#player .timeline')).toBeHidden();
  await expect(page.locator('#player .pill')).toHaveText([
    'Lista de canales',
    '☆ Añadir a favoritos',
    'Salir',
  ]);
  expect(await buttonNames(page)).toEqual(['Canal anterior', 'Pausa', 'Canal siguiente']);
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
  // Once inside the controls, up goes to the small buttons instead of changing channel.
  await tv.press('ArrowRight', 'ArrowUp');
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
  await expect(page.locator('#catalog .subtitle')).toContainText('23 canales · 2 de 23');
  expect(await progress(page)).toEqual({});
  expect(tv.errors).toEqual([]);
});

test('a film shows its time, and the chosen minute is jumped to when the keys stop', async ({
  page,
}) => {
  const tv = await open(page, account);
  await openFirstFolder(page, tv, true);
  await expect(cards(page)).toHaveCount(10);
  await expect(cards(page).first()).toContainText('★ 7.1');
  await expect(cards(page).first().locator('.badge')).toHaveText('PELÍCULA');
  await expect(cards(page).nth(2).locator('.placeholder')).toHaveText('P3');
  await fits(page, 'artifacts/tizen/peliculas.png');
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  await expect(time(page)).toHaveText('0:00:00');
  await expect(page.locator('#player .total')).toHaveText('1:30:00');
  // As in the picture the user gave: the bar between both times and three round buttons.
  await expect(control(page, 'toggle')).toBeFocused();
  expect(await buttonNames(page)).toEqual(['Retroceder 10 s', 'Pausa', 'Adelantar 10 s']);
  await expect(page.locator('#player .pill')).toHaveText([
    'Reparto (3)',
    'Desde el principio',
    '☆ Añadir a favoritos',
    'Salir',
  ]);
  await fits(page, 'artifacts/tizen/reproductor.png');
  await tv.press('ArrowUp', 'ArrowUp', 'Enter');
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
  await tv.press('ArrowDown', 'ArrowRight', 'Enter');
  await page.clock.fastForward(1000);
  expect(await tv.calls()).toEqual(['seekTo 120000']);
  await tv.press('ArrowUp', 'ArrowUp', 'ArrowRight', 'Enter');
  await page.clock.fastForward(1000);
  expect(await tv.calls()).toEqual(['seekTo 120000', 'seekTo 0']);
  await tv.press('ArrowRight', 'Enter');
  await expect(control(page, 'favorite')).toHaveText('★ Quitar de favoritos');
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
  await expect(cards(page).first()).toBeFocused();
  await expect(cards(page).first().locator('.favorite')).toHaveText('★');
  expect(tv.errors).toEqual([]);
});

test('a film left half way can be resumed, and finishing it forgets the position', async ({
  page,
}) => {
  const tv = await open(page, account);
  await openFirstFolder(page, tv, true);
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  await tv.set({ position: 600_000 });
  await page.clock.fastForward(1000);
  await expect(time(page)).toHaveText('0:10:00');
  await tv.press(KEY.stop);
  const stored = await progress(page);
  expect(stored['movie:55']).toMatchObject({ p: 600_000, d: 5_400_000 });
  expect(JSON.stringify(stored)).not.toContain(account.password);
  expect(JSON.stringify(stored)).not.toContain('proveedor');
  await expect(cards(page).first()).toContainText('Vas por 10:00');
  await expect(cards(page).first().locator('.progress .done')).toHaveAttribute('style', /11%/);

  await tv.press('Enter');
  await expect(page.locator('#catalog .item')).toHaveText([
    'Continuar desde 10:00',
    'Desde el principio',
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
  await expect(cards(page).first()).not.toContainText('Vas por');
  expect(tv.errors).toEqual([]);
});

test('a failure offers to try again from the same place and never shows an address', async ({
  page,
}) => {
  const tv = await open(page, account);
  await openFirstFolder(page, tv, true);
  await tv.set({ fail: 'PLAYER_ERROR_CONNECTION_FAILED' });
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
  await expect(cards(page).first()).toBeFocused();
  expect(tv.errors).toEqual([]);
});

test('a refused catalogue shows the status and can be asked again', async ({ page }) => {
  const tv = await open(page, undefined, provider);
  await tv.type(account.user);
  await page.click('[data-key="next"]');
  await tv.type(account.password);
  await page.click('[data-key="save"]');
  await expect(cards(page).first()).toBeVisible();
  tv.state.status = 403;
  await tv.press('ArrowDown', 'Enter');
  await expect(page.locator('#catalog .note')).toContainText('403');
  await expect(page.locator('body')).not.toContainText(account.password);
  await expect(folders(page).nth(1)).toBeFocused();
  tv.state.status = 200;
  await tv.press('Enter');
  await expect(cards(page).first()).toBeFocused();
  // The section list itself can fail as well.
  tv.state.status = 500;
  await tv.press('ArrowUp', 'ArrowRight', 'ArrowRight', 'Enter');
  await expect(page.locator('#catalog .note')).toContainText('500');
  await focusedName(tv).toBe('Películas');
  tv.state.status = 200;
  await tv.press('Enter');
  await expect(folders(page)).toHaveText(['Cine']);
  expect(tv.errors).toEqual([]);
});

test('changing section while something loads leaves nothing stuck', async ({ page }) => {
  const tv = await open(page, account);
  await expect(cards(page).first()).toBeVisible();
  tv.state.delay = 400;
  await tv.press('ArrowDown', 'Enter');
  await expect(page.locator('#catalog .note')).toHaveText('Cargando…');
  await tv.press('Back', 'ArrowRight', 'ArrowRight', 'Enter');
  await expect(folders(page)).toHaveText(['Cine']);
  tv.state.delay = 0;
  await tv.press('Back', 'ArrowLeft', 'ArrowLeft', 'Enter');
  // The folder that never arrived is not remembered: the one seen before opens again.
  await expect(title(page)).toContainText('Noticias');
  await expect(folders(page).first()).toBeFocused();
  await expect(page.locator('#catalog .note')).not.toContainText('Cargando');
  await tv.press('Enter');
  await expect(cards(page).first()).toBeFocused();
  expect(tv.errors).toEqual([]);
});

test('Mi PC keeps the previous behaviour and Back returns to the catalogue', async ({ page }) => {
  const tv = await open(page, account);
  await expect(cards(page).first()).toBeVisible();
  await expect(page.locator('#setup')).toBeHidden();
  await tv.press('Back', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
  await expect(page.locator('#setup')).toBeVisible();
  await expect(page.locator('#catalog')).toBeHidden();
  await tv.press('Enter');
  await expect(page.locator('#address')).toHaveValue('1');
  await tv.press('Back');
  await expect(page.locator('#setup')).toBeHidden();
  await focusedName(tv).toBe('Mi PC');
  expect(await tv.calls()).toEqual([]);
  expect(tv.requests).toHaveLength(2);
  expect(tv.errors).toEqual([]);
});

test('signing out asks first, forgets the account and what was watched', async ({ page }) => {
  const tv = await open(page, account);
  await expect(folders(page).first()).toBeFocused();
  await page.evaluate(() =>
    localStorage.setItem('localcast.progress', '{"movie:55":{"p":70000,"d":90000,"t":1}}'),
  );
  await page.evaluate(() => localStorage.setItem('localcast.favorites', '{"tv":[{"sid":"7"}]}'));
  await tv.press('Back', 'ArrowLeft', 'Enter');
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
  expect(await page.evaluate(() => localStorage.getItem('localcast.folders'))).toBeNull();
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
    await expect(page.locator('#catalog .card .poster.filled')).toHaveCount(2);
    expect(asked.sort()).toEqual(['/t/p/original/b.jpg', '/t/p/w342/a.jpg', '/t/p/w342/b.jpg']);
    const before = tv.requests.length;
    await tv.press('Back', 'Enter');
    await expect(cards(page).first()).toBeFocused();
    expect(tv.requests).toHaveLength(before);
    expect(tv.errors).toEqual([]);
  } finally {
    data.get_vod_streams = films;
  }
});

test('a series shows its seasons and episodes and goes on to the next one', async ({ page }) => {
  const tv = await open(page, account);
  await expect(folders(page).first()).toBeFocused();
  await tv.press('Back', 'ArrowRight', 'Enter');
  await expect(folders(page)).toHaveText(['Comedia']);
  await expect(folders(page).first()).toBeFocused();
  await tv.press('Enter');
  await expect(cards(page).first()).toBeFocused();
  await expect(cards(page).first()).toContainText('★ 8');
  await expect(cards(page).first().locator('.badge')).toHaveText('SERIE');
  await fits(page, 'artifacts/tizen/series.png');
  await tv.press('Enter');
  await expect(title(page)).toHaveText('Una serie');
  await expect(page.locator('#catalog .plot')).toHaveText('Dos vecinos y un gato.');
  await expect(folders(page)).toHaveText(['Añadir a favoritos', 'Temporada 1', 'Temporada 2']);
  await expect(cards(page)).toHaveText([/E1 · Piloto.*00:24:00/, /E2 · El gato/]);
  await expect(cards(page).first()).toBeFocused();
  expect(tv.requests.at(-1)!.searchParams.get('series_id')).toBe('31');
  await fits(page, 'artifacts/tizen/episodios.png');

  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  await expect(page.locator('#player .osd-top p')).toHaveText('SERIE · Una serie · Temporada 1');
  await expect(page.locator('#player .pill')).toHaveText([
    'Reparto (2)',
    'Siguiente episodio',
    'Desde el principio',
    'Salir',
  ]);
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
  await expect(cards(page).nth(1)).toContainText('Vas por 02:00');

  // Another season, then the series is kept as a favourite.
  await tv.press('ArrowLeft', 'ArrowDown', 'Enter');
  await expect(cards(page)).toHaveText([/E1 · Regreso/]);
  await tv.press('ArrowLeft', 'ArrowUp', 'ArrowUp', 'Enter');
  await expect(folders(page).first()).toHaveText('Quitar de favoritos');
  await tv.press('Back');
  await expect(title(page)).toHaveText('Comedia');
  await expect(cards(page).first()).toBeFocused();
  await expect(cards(page).first().locator('.favorite')).toHaveText('★');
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
  await expect(folders(page).first()).toBeFocused();
  await tv.press('Back', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
  await expect(folders(page)).toHaveText(['TV', 'Series', 'Películas']);
  await expect(cards(page)).toHaveText([/Canal 2/]);
  await expect(folders(page).first()).toBeFocused();
  const before = tv.requests.length;
  await tv.press('Enter');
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
  await focusedName(tv).toBe('TV');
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

test('each section opens the folder used last, asking once and leaving the cursor', async ({
  page,
}) => {
  const tv = await open(page, account);
  await expect(cards(page).first()).toBeVisible();
  await tv.press('ArrowDown', 'ArrowDown', 'Enter');
  await expect(cards(page).first()).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem('localcast.folders'))).toBe('{"tv":"3"}');
  await page.reload();
  await expect(title(page)).toHaveText('Grupo 3');
  await expect(cards(page).first()).toBeVisible();
  await expect(folders(page).nth(2)).toBeFocused();
  await expect(folders(page).nth(2)).toHaveClass('folder selected');
  expect(tv.requests.at(-1)!.searchParams.get('category_id')).toBe('3');
  // OK while it is still arriving waits for it instead of asking again.
  tv.state.delay = 1500;
  await tv.press('Back', 'ArrowRight', 'ArrowRight', 'Enter');
  await expect(folders(page)).toHaveText(['Cine']);
  await expect(page.locator('#catalog .note')).toHaveText('Cargando…');
  const asked = tv.requests.length;
  await tv.press('Enter');
  await expect(cards(page).first()).toBeFocused();
  expect(tv.requests).toHaveLength(asked);
  expect(tv.errors).toEqual([]);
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
    await expect(cards(page).first()).toBeVisible();
    const card = (index: number) => ({
      name: cards(page).nth(index).locator('.name'),
      quality: cards(page).nth(index).locator('.quality'),
      variant: cards(page).nth(index).locator('.variant'),
    });
    await expect(card(0).name).toHaveText('M. La Liga TV');
    await expect(card(0).quality).toHaveText('HD 1080');
    await expect(card(0).variant).toHaveCount(0);
    await expect(card(1).variant).toHaveText('B');
    await expect(card(3).quality).toHaveText('HDR 1080');
    await expect(card(4).name).toHaveText('M. La Liga TV 3');
    await expect(card(6).variant).toHaveText('casa');
    await expect(card(7).name).toHaveText('Onboard: | 11 | Sergio Pérez');
    await expect(card(10).quality).toHaveText('HD 720P');
    await expect(card(11).name).toHaveText('F1TV');
    // A long remark between brackets is part of the name, not a label to be cut.
    await expect(card(9).name).toHaveText('Tiempos en directo (TRACKER)');
    await expect(card(9).variant).toHaveCount(0);
    await expect(card(13).name).toHaveText('Eurosport 1');
    await expect(cards(page).nth(14)).toHaveClass('card has-logo');
    await expect(card(14).quality).toHaveText('HD 1080');
    // The whole name of the folder, then of the channel, under the heading.
    const selection = page.locator('#catalog .selection');
    await expect(selection).toHaveText('ESPAÑA');
    await expect(page.locator('#catalog .help')).toBeHidden();
    // Sports share their drawing.
    const drawings = await folders(page)
      .locator('.icon')
      .evaluateAll((nodes) => nodes.map((node) => node.innerHTML));
    for (const index of [2, 3, 5, 6, 7, 8, 9, 10]) expect(drawings[index]).toBe(drawings[1]);
    expect(drawings[0]).not.toBe(drawings[1]);
    // A long folder name takes two lines.
    expect((await folders(page).nth(10).locator('.label').boundingBox())!.height).toBe(52);
    await tv.press('Enter', 'ArrowRight');
    await expect(selection).toHaveText('M. La Liga TV HD 1080 (B)');
    await expect(page.locator('#catalog .help')).toHaveText('Botón amarillo: favorito');
    await expect(cards(page)).toHaveCount(15);
    // The cursor is a filled card; the chosen section and folder only carry a bar.
    const look = (selector: string) =>
      page.locator(selector).evaluate((node) => {
        const style = getComputedStyle(node);
        return [style.backgroundColor, style.borderTopColor, style.borderBottomColor];
      });
    const clear = 'rgba(0, 0, 0, 0)';
    expect(await look('#catalog .tab.selected')).toEqual([clear, clear, 'rgb(95, 224, 138)']);
    expect((await look('#catalog .card:focus'))[0]).toBe('rgb(192, 244, 206)');
    expect((await look('#catalog .folder.selected'))[1]).toBe(clear);
    await tv.press(KEY.yellow);
    await fits(page, 'artifacts/tizen/canales.png');
    await tv.press('ArrowDown', 'ArrowDown');
    await expect(selection).toHaveText(named[11]);
    await tv.press('ArrowLeft', 'ArrowLeft', 'ArrowDown');
    await fits(page, 'artifacts/tizen/carpetas.png');
    await tv.press('Back');
    await fits(page, 'artifacts/tizen/pestanas.png');
    expect(tv.errors).toEqual([]);
  } finally {
    data.get_live_streams = channels;
    data.get_live_categories = groups;
  }
});
