import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Updater, isNewer, parseVersion } from '../apps/server/src/updater.js';

const installer = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(5000, 7)]);
const digest = (data: Buffer) => 'sha256:' + createHash('sha256').update(data).digest('hex');
const ASSET_URL = 'https://github.com/DiroGL/Localcast/releases/download/v1.2.0/Localcast.exe';

function release(extra: Record<string, unknown> = {}, asset: Record<string, unknown> = {}) {
  return {
    tag_name: 'v1.2.0',
    body: 'Mejoras.',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'Localcast.exe',
        size: installer.length,
        digest: digest(installer),
        browser_download_url: ASSET_URL,
        ...asset,
      },
    ],
    ...extra,
  };
}
function download(data: Buffer, finalUrl = 'https://release-assets.githubusercontent.com/x') {
  const response = new Response(data, { headers: { 'content-length': String(data.length) } });
  Object.defineProperty(response, 'url', { value: finalUrl });
  return response;
}

async function fixture(
  answer: (url: string) => Response | Promise<Response>,
  options: { busy?: boolean; current?: string; launchFails?: boolean } = {},
) {
  await mkdir('runtime', { recursive: true });
  const folder = await mkdtemp(resolve('runtime', 'test-updater-'));
  const calls: string[] = [];
  const launched: string[] = [];
  let closed = 0;
  const updater = new Updater({
    current: options.current ?? '1.1.0',
    enabled: true,
    folder: resolve(folder, 'updates'),
    busy: () => Boolean(options.busy),
    shutdown: () => {
      closed++;
    },
    request: async (url) => {
      calls.push(String(url));
      return answer(String(url));
    },
    launch: async (file) => {
      if (options.launchFails) throw new Error('No se pudo preparar el reinicio.');
      launched.push(file);
    },
  });
  return {
    updater,
    calls,
    launched,
    closed: () => closed,
    folder: resolve(folder, 'updates'),
    async close() {
      await rm(folder, { recursive: true, force: true });
    },
  };
}
const published = (body: unknown) => (url: string) =>
  url.startsWith('https://api.github.com/repos/DiroGL/Localcast/releases/latest')
    ? Response.json(body)
    : download(installer);

test('only plain release numbers count, and only a higher one is newer', () => {
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
  assert.equal(parseVersion('1.2.3-beta'), null);
  assert.equal(parseVersion('latest'), null);
  assert.ok(isNewer('v1.10.0', '1.9.9'));
  assert.ok(!isNewer('1.1.0', '1.1.0'));
  assert.ok(!isNewer('1.0.9', '1.1.0'));
  assert.ok(!isNewer('nonsense', '1.1.0'));
});

test('a newer release is offered, and nothing else is', async () => {
  const f = await fixture(published(release()));
  try {
    assert.equal(f.updater.state().phase, 'checking');
    await f.updater.check();
    assert.deepEqual(
      { ...f.updater.state(), notes: undefined },
      {
        phase: 'available',
        current: '1.1.0',
        latest: '1.2.0',
        notes: undefined,
        progress: 0,
        error: '',
        checked: true,
      },
    );
    assert.deepEqual(f.calls, ['https://api.github.com/repos/DiroGL/Localcast/releases/latest']);
  } finally {
    await f.close();
  }
  for (const [name, body] of [
    ['the same version', release({ tag_name: 'v1.1.0' })],
    ['an older version', release({ tag_name: 'v1.0.0' })],
    ['a pre-release', release({ prerelease: true })],
    ['a draft', release({ draft: true })],
    ['a tag that is not a version', release({ tag_name: 'nightly' })],
    ['no installer', release({ assets: [] })],
    ['an installer without a published SHA-256', release({}, { digest: null })],
    [
      'an installer from elsewhere',
      release({}, { browser_download_url: 'https://evil.example/x.exe' }),
    ],
    [
      'an installer over http',
      release({}, { browser_download_url: ASSET_URL.replace('https', 'http') }),
    ],
    ['an absurdly large installer', release({}, { size: 5 * 1024 * 1024 * 1024 })],
  ] as const) {
    const g = await fixture(published(body));
    try {
      await g.updater.check();
      assert.equal(g.updater.state().phase, 'current', name);
      assert.equal(g.updater.state().checked, true, name);
    } finally {
      await g.close();
    }
  }
});

test('with no network or no release published, nothing is shown and nothing fails', async () => {
  for (const answer of [
    () => new Response('{}', { status: 404 }),
    () => {
      throw new TypeError('fetch failed');
    },
  ]) {
    const f = await fixture(answer);
    try {
      await f.updater.check();
      assert.deepEqual(
        [f.updater.state().phase, f.updater.state().error, f.updater.state().checked],
        ['current', '', true],
      );
    } finally {
      await f.close();
    }
  }
});

test('the installer is kept only when it is exactly the one published', async () => {
  const f = await fixture(published(release()));
  try {
    await f.updater.check();
    await f.updater.download();
    assert.equal(f.updater.state().phase, 'ready');
    assert.equal(f.updater.state().progress, 100);
    assert.ok(existsSync(resolve(f.folder, 'Localcast-1.2.0.exe')));
    assert.ok(!existsSync(resolve(f.folder, 'Localcast-1.2.0.exe.part')));
  } finally {
    await f.close();
  }

  const tampered = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(5000, 8)]);
  const bad = await fixture((url) =>
    url.includes('api.github.com') ? Response.json(release()) : download(tampered),
  );
  try {
    await bad.updater.check();
    await bad.updater.download();
    assert.equal(bad.updater.state().phase, 'error');
    assert.match(bad.updater.state().error, /SHA-256/);
    assert.ok(!existsSync(resolve(bad.folder, 'Localcast-1.2.0.exe')), 'a mismatch is discarded');
    assert.ok(!existsSync(resolve(bad.folder, 'Localcast-1.2.0.exe.part')));
    await assert.rejects(bad.updater.install(), /no está lista/);
  } finally {
    await bad.close();
  }

  const notProgram = Buffer.alloc(5002, 1);
  const wrong = await fixture((url) =>
    url.includes('api.github.com')
      ? Response.json(release({}, { size: notProgram.length, digest: digest(notProgram) }))
      : download(notProgram),
  );
  try {
    await wrong.updater.check();
    await wrong.updater.download();
    assert.match(wrong.updater.state().error, /programa de Windows/);
  } finally {
    await wrong.close();
  }
});

test('a download that ends up outside GitHub, or has another size, is refused', async () => {
  const elsewhere = await fixture((url) =>
    url.includes('api.github.com')
      ? Response.json(release())
      : download(installer, 'https://evil.example/Localcast.exe'),
  );
  try {
    await elsewhere.updater.check();
    await elsewhere.updater.download();
    assert.equal(elsewhere.updater.state().phase, 'error');
    assert.match(elsewhere.updater.state().error, /GitHub/);
  } finally {
    await elsewhere.close();
  }
  const longer = await fixture((url) =>
    url.includes('api.github.com')
      ? Response.json(release())
      : download(Buffer.concat([installer, Buffer.alloc(10, 1)])),
  );
  try {
    await longer.updater.check();
    await longer.updater.download();
    assert.equal(longer.updater.state().phase, 'error');
  } finally {
    await longer.close();
  }
});

test('installing needs a finished download and never interrupts a broadcast', async () => {
  const busy = await fixture(published(release()), { busy: true });
  try {
    await assert.rejects(busy.updater.install(), /no está lista/);
    await busy.updater.check();
    await busy.updater.download();
    await assert.rejects(busy.updater.install(), /Detén la emisión/);
    assert.equal(busy.launched.length, 0);
    assert.equal(busy.updater.state().phase, 'ready');
  } finally {
    await busy.close();
  }
  const idle = await fixture(published(release()));
  try {
    await idle.updater.check();
    await idle.updater.download();
    await idle.updater.install();
    assert.equal(idle.updater.state().phase, 'installing');
    assert.deepEqual(idle.launched, [resolve(idle.folder, 'Localcast-1.2.0.exe')]);
    await new Promise((done) => setTimeout(done, 450));
    assert.equal(idle.closed(), 1);
  } finally {
    await idle.close();
  }
});

test('a restart that cannot be prepared leaves Localcast open and the download ready', async () => {
  const failing = await fixture(published(release()), { launchFails: true });
  try {
    await failing.updater.check();
    await failing.updater.download();
    await assert.rejects(failing.updater.install(), /No se pudo preparar el reinicio/);
    assert.equal(failing.updater.state().phase, 'ready');
    await new Promise((done) => setTimeout(done, 450));
    assert.equal(failing.closed(), 0);
  } finally {
    await failing.close();
  }
});

test('a build that is not installed never asks GitHub for anything', async () => {
  let asked = 0;
  const updater = new Updater({
    current: '1.1.0',
    enabled: false,
    folder: resolve('runtime', 'test-updater-none'),
    busy: () => false,
    shutdown: () => {},
    request: async () => {
      asked++;
      return Response.json(release());
    },
  });
  await updater.check();
  assert.equal(updater.state().phase, 'disabled');
  assert.equal(asked, 0);
  await assert.rejects(updater.download(), /No hay ninguna actualización/);
});
