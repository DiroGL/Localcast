// The Samsung catalogue, driven in a real page with the keys of a television remote.
// The provider and Samsung's player are simulated; no real account or media is contacted.
import { test, expect, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const app = pathToFileURL(resolve('tv/tizen/index.html')).href;
const provider = 'https://proveedor.test';
const account = { server: provider, user: 'Ana1', password: 'S3creta!' };

const data: Record<string, unknown> = {
  get_live_categories: Array.from({ length: 12 }, (_, i) => ({
    category_id: String(i + 1),
    category_name: i === 0 ? '<img src=x onerror="window.injected=1">Noticias' : `Grupo ${i + 1}`,
  })),
  get_live_streams: Array.from({ length: 13 }, (_, i) => ({
    stream_id: 700 + i,
    name: `Canal ${i + 1}`,
    stream_icon: `${provider}/logo/${i}.png`,
  })),
  get_vod_categories: [{ category_id: '9', category_name: 'Cine' }],
  get_vod_streams: [
    { stream_id: 55, name: 'Una película', stream_icon: '', container_extension: 'mkv' },
  ],
};

async function open(page: Page, saved?: typeof account, preset = '') {
  if (preset)
    await page.addInitScript((value) => ((window as any).LocalcastProvider = value), preset);
  const requests: URL[] = [];
  const errors: string[] = [];
  const state = { status: 200, auth: 1 };
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript((stored) => {
    const calls: string[] = [];
    const player: any = { calls, fail: '', listener: null };
    const note = (name: string) => (value?: unknown) =>
      void calls.push(value === undefined ? name : `${name} ${value}`);
    Object.assign(window, {
      player,
      tizen: {
        application: { getCurrentApplication: () => ({ exit: () => calls.push('exit') }) },
      },
      webapis: {
        avplay: {
          open: note('open'),
          setDisplayRect: () => {},
          setListener: (listener: unknown) => (player.listener = listener),
          prepareAsync: (ok: () => void, fail: (error: unknown) => void) =>
            setTimeout(() => (player.fail ? fail({ name: player.fail }) : ok()), 20),
          play: note('play'),
          pause: note('pause'),
          stop: note('stop'),
          close: note('close'),
          jumpForward: note('jumpForward'),
          jumpBackward: note('jumpBackward'),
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
    if (!url.pathname.endsWith('/player_api.php')) return route.fulfill({ status: 404 });
    requests.push(url);
    const action = url.searchParams.get('action');
    await route.fulfill({
      status: state.status,
      headers: { 'access-control-allow-origin': '*' },
      json: action
        ? data[action]
        : { user_info: { auth: state.auth, status: 'Active' }, server_info: {} },
    });
  });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(app);
  const press = async (...keys: string[]) => {
    for (const key of keys)
      if (key === 'Back')
        await page.evaluate(() =>
          document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 10009 })),
        );
      else await page.keyboard.press(key);
  };
  const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
  const calls = () => page.evaluate(() => (window as any).player.calls as string[]);
  const type = async (text: string) => {
    for (const character of text) {
      const upper = character !== character.toLowerCase();
      if (upper) await page.click('[data-key="shift"]');
      await page.click(`[data-key="${character.toLowerCase()}"]`);
      if (upper) await page.click('[data-key="shift"]');
    }
  };
  return { requests, errors, state, press, focused, calls, type };
}
/** Nothing may fall outside a 1080p television screen. */
async function fits(page: Page, screenshot: string) {
  expect(
    await page.evaluate(() => [
      document.documentElement.scrollWidth,
      Math.ceil(document.getElementById('catalog')!.getBoundingClientRect().bottom) <= 1080,
    ]),
  ).toEqual([1920, true]);
  await page.screenshot({ path: screenshot });
}
const title = (page: Page) => page.locator('#catalog h2');
const items = (page: Page) => page.locator('#catalog .item');

test('the account is typed on the television, checked and kept only on it', async ({ page }) => {
  const tv = await open(page);
  // Without a session the application opens on the sign-in screen.
  await expect(title(page)).toHaveText('Iniciar sesión');
  await expect(page.locator('[data-key="save"]')).toHaveText('Entrar');
  await expect(page.locator('[data-key="forget"]')).toHaveCount(0);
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
  await expect(items(page)).toHaveText(['TV', 'Películas', 'Mi PC', 'Cerrar sesión']);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('localcast.provider')!)),
  ).toEqual(account);
  // The next start goes straight in.
  await page.reload();
  await expect(items(page).first()).toHaveText('TV');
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
  await expect(items(page).first()).toHaveText('TV');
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

test('channels are browsed by folder and page with the remote and played directly', async ({
  page,
}) => {
  const tv = await open(page, account);
  await tv.press('Enter');
  await expect(title(page)).toHaveText('TV · carpetas (1/2)');
  await expect(items(page)).toHaveCount(10);
  // Provider text is shown as text, never as markup.
  await expect(items(page).first()).toContainText('<img src=x');
  expect(await page.evaluate(() => (window as any).injected)).toBeUndefined();
  await tv.press('ArrowRight');
  await expect(title(page)).toHaveText('TV · carpetas (2/2)');
  await expect(items(page)).toHaveText(['Grupo 11', 'Grupo 12']);
  await tv.press('ArrowLeft', 'ArrowDown', 'Enter');
  await expect(title(page)).toHaveText('Grupo 2 (1/2)');
  await expect(items(page)).toHaveCount(10);
  await expect(page.locator('#catalog .item img')).toHaveCount(10);
  expect(tv.requests.at(-1)!.searchParams.get('category_id')).toBe('2');
  await fits(page, 'artifacts/tizen/rejilla.png');
  await tv.press('ArrowRight', 'ArrowDown');
  expect(await tv.focused()).toBe('Canal 7');
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  expect(await tv.calls()).toEqual([`open ${provider}/live/Ana1/S3creta!/706.ts`, 'play']);
  await tv.press('Back');
  await expect(page.locator('body')).not.toHaveClass('playing');
  expect(await tv.focused()).toBe('Canal 7');
  await tv.press('Back');
  expect(await tv.focused()).toBe('Grupo 2');
  await tv.press('Back');
  expect(await tv.focused()).toBe('TV');
  await tv.press('Back');
  expect((await tv.calls()).at(-1)).toBe('exit');
  expect(tv.errors).toEqual([]);
});

test('a film can be paused and moved through, and a failure never shows its address', async ({
  page,
}) => {
  const tv = await open(page, account);
  await tv.press('ArrowDown', 'Enter');
  await expect(items(page)).toHaveText(['Cine']);
  await tv.press('Enter');
  await expect(items(page)).toHaveText(['Una película']);
  await tv.press('Enter');
  await expect(page.locator('body')).toHaveClass('playing');
  await tv.press('ArrowRight', 'ArrowLeft', 'Enter', 'Enter', 'Back');
  expect(await tv.calls()).toEqual([
    `open ${provider}/movie/Ana1/S3creta!/55.mkv`,
    'play',
    'jumpForward 30000',
    'jumpBackward 30000',
    'pause',
    'play',
    'stop',
    'close',
  ]);
  await page.evaluate(() => ((window as any).player.fail = 'PLAYER_ERROR_CONNECTION_FAILED'));
  await tv.press('Enter');
  await expect(page.locator('#catalog .note')).toContainText('PLAYER_ERROR_CONNECTION_FAILED');
  await expect(page.locator('#catalog .note')).toContainText('detén la emisión del PC');
  await expect(page.locator('body')).not.toContainText(account.password);
  expect(tv.errors).toEqual([]);
});

test('a refused catalogue shows the status, and leaving cancels what was loading', async ({
  page,
}) => {
  const tv = await open(page, account);
  tv.state.status = 403;
  await tv.press('Enter');
  await expect(page.locator('#catalog .note')).toContainText('403');
  await expect(page.locator('body')).not.toContainText(account.password);
  await tv.press('Back');
  await expect(items(page).first()).toHaveText('TV');
});

test('Mi PC keeps the previous behaviour and Back returns to the menu', async ({ page }) => {
  const tv = await open(page, account);
  await expect(page.locator('#setup')).toBeHidden();
  await tv.press('ArrowDown', 'ArrowDown', 'Enter');
  await expect(page.locator('#setup')).toBeVisible();
  await expect(page.locator('#catalog')).toBeHidden();
  await tv.press('Enter');
  await expect(page.locator('#address')).toHaveValue('1');
  await tv.press('Back');
  await expect(page.locator('#setup')).toBeHidden();
  expect(await tv.focused()).toBe('Mi PC');
  expect(await tv.calls()).toEqual([]);
  expect(tv.requests).toEqual([]);
  expect(tv.errors).toEqual([]);
});

test('signing out asks first, forgets the account and returns to the sign-in screen', async ({
  page,
}) => {
  const tv = await open(page, account);
  await tv.press('ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter');
  await expect(items(page)).toHaveText(['No, volver', 'Sí, cerrar sesión']);
  await tv.press('Enter');
  expect(await tv.focused()).toBe('Cerrar sesión');
  expect(await page.evaluate(() => localStorage.getItem('localcast.provider'))).not.toBeNull();
  await tv.press('Enter', 'ArrowDown', 'Enter');
  await expect(title(page)).toHaveText('Iniciar sesión');
  await expect(page.locator('#catalog')).not.toContainText(account.user);
  expect(await page.evaluate(() => localStorage.getItem('localcast.provider'))).toBeNull();
  await tv.press('Back');
  expect((await tv.calls()).at(-1)).toBe('exit');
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
