import assert from 'node:assert/strict';
import { cp, readFile, writeFile, mkdir, mkdtemp, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, extname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && (await stat('.cache/playwright').catch(() => null)))
  process.env.PLAYWRIGHT_BROWSERS_PATH = resolve('.cache/playwright');
const { chromium, expect } = await import('@playwright/test');
const output = resolve('artifacts/extension-tests');
await mkdir(output, { recursive: true });
const ffmpeg =
  process.env.FFMPEG_PATH ||
  (process.platform === 'win32' ? resolve('tools/ffmpeg/bin/ffmpeg.exe') : 'ffmpeg');
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'testsrc2=size=320x180:rate=24',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=440:sample_rate=48000',
  '-t',
  '8',
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-g',
  '24',
  '-c:a',
  'aac',
  '-movflags',
  '+faststart',
  resolve(output, 'sample.mp4'),
]);
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-i',
  resolve(output, 'sample.mp4'),
  '-c',
  'copy',
  '-f',
  'mpegts',
  resolve(output, 'sample.ts'),
]);
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-i',
  resolve(output, 'sample.mp4'),
  '-c',
  'copy',
  '-hls_time',
  '2',
  '-hls_list_size',
  '0',
  '-hls_segment_filename',
  resolve(output, 'segment%03d.ts'),
  resolve(output, 'sample.m3u8'),
]);
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-stream_loop',
  '4',
  '-i',
  resolve(output, 'sample.mp4'),
  '-c:v',
  'copy',
  '-c:a',
  'ac3',
  resolve(output, 'sample.mkv'),
]);
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-stream_loop',
  '10',
  '-i',
  resolve(output, 'sample.mp4'),
  '-c',
  'copy',
  '-f',
  'mpegts',
  resolve(output, 'archive.ts'),
]);
const requests = [];
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'testsrc2=size=720x576:rate=25',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=660:sample_rate=48000',
  '-t',
  '8',
  '-vf',
  'setsar=64/45',
  '-c:v',
  'libx264',
  '-flags',
  '+ilme+ildct',
  '-x264-params',
  'tff=1',
  '-g',
  '25',
  '-c:a',
  'ac3',
  '-f',
  'mpegts',
  resolve(output, 'interlaced.ts'),
]);
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-i',
  resolve(output, 'sample.mkv'),
  '-itsoffset',
  '0.8',
  '-i',
  resolve(output, 'sample.mkv'),
  '-map',
  '0:v:0',
  '-map',
  '1:a:0',
  '-c',
  'copy',
  '-shortest',
  '-f',
  'mpegts',
  resolve(output, 'gap.ts'),
]);
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-i',
  resolve(output, 'sample.mkv'),
  '-c',
  'copy',
  '-output_ts_offset',
  '9000',
  '-f',
  'mpegts',
  resolve(output, 'dolby.ts'),
]);
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-i',
  resolve(output, 'sample.mp4'),
  '-c',
  'copy',
  '-output_ts_offset',
  '9000',
  '-f',
  'mpegts',
  resolve(output, 'shifted.ts'),
]);
await execute(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-i',
  resolve(output, 'sample.mkv'),
  '-c',
  'copy',
  '-hls_time',
  '2',
  '-hls_list_size',
  '0',
  '-hls_segment_filename',
  resolve(output, 'dolby%03d.ts'),
  resolve(output, 'dolby.m3u8'),
]);
await writeFile(
  resolve(output, 'dolby.m3u8'),
  (await readFile(resolve(output, 'dolby.m3u8'), 'utf8')).replace('#EXT-X-ENDLIST', ''),
);
const server = createServer(async (request, response) => {
  requests.push(request.url);
  const parsedUrl = new URL(request.url, 'http://local.test');
  let name = parsedUrl.pathname.slice(1);
  // Match the real provider: the generic Chrome User-Agent is refused.
  if (/Chrome\//.test(request.headers['user-agent'] ?? '')) {
    response.writeHead(403).end('Browser user agent refused');
    return;
  }
  if (name === 'player_api.php') {
    response.writeHead(302, { Location: '/api/player_api.php' + parsedUrl.search }).end();
    return;
  }
  if (name === 'api/player_api.php') {
    const action = parsedUrl.searchParams.get('action'),
      now = Math.floor(Date.now() / 1000);
    const result =
      action === 'get_live_streams'
        ? [{ stream_id: 123, tv_archive: 1, tv_archive_duration: 7 }]
        : action === 'get_simple_data_table'
          ? {
              epg_listings: [
                {
                  title: Buffer.from('Programa anterior').toString('base64'),
                  description: '',
                  start_timestamp: now - 3600,
                  stop_timestamp: now - 1800,
                  has_archive: 1,
                },
              ],
            }
          : { server_info: { timezone: 'Europe/Madrid' } };
    response
      .writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      .end(JSON.stringify(result));
    return;
  }
  if (name === 'remote.m3u') {
    const base = `http://127.0.0.1:${server.address().port}`;
    response
      .writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' })
      .end(`#EXTM3U\n#EXTINF:-1 group-title="TV",Canal archivo\n${base}/live/user/pass/123.ts\n`);
    return;
  }
  if (name === 'live/user/pass/999.ts') name = 'dolby.ts';
  else if (name === 'live/user/pass/998.ts') name = 'gap.ts';
  else if (name === 'live/user/pass/996.ts') name = 'interlaced.ts';
  else if (name === 'live/user/pass/999.m3u8') name = 'dolby.m3u8';
  else if (/(?:^|\/)(dolby\d+\.ts)$/.test(name)) name = name.split('/').at(-1);
  else if (/^timeshift\//.test(name)) name = 'archive.ts';
  else if (/^live\//.test(name)) name = 'sample.ts';
  if (
    !/^((sample|dolby|shifted|archive|gap|interlaced)\.(mp4|ts|m3u8|mkv)|(segment|dolby)\d+\.ts)$/.test(
      name,
    )
  ) {
    response.writeHead(404).end();
    return;
  }
  const data = await readFile(resolve(output, name)),
    contentType = {
      '.mp4': 'video/mp4',
      '.m3u8': 'application/vnd.apple.mpegurl',
      '.ts': 'video/mp2t',
      '.mkv': 'video/x-matroska',
    }[extname(name)];
  const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? '');
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Accept-Ranges', 'bytes');
  response.setHeader('Content-Type', contentType);
  if (range) {
    const start = Number(range[1]),
      end = Math.min(Number(range[2] || data.length - 1), data.length - 1);
    response.writeHead(206, {
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${data.length}`,
    });
    response.end(data.subarray(start, end + 1));
  } else {
    response.writeHead(200, { 'Content-Length': data.length });
    response.end(data);
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
let context;
const errors = [];
try {
  // First validate the exact shipped manifest before pregranting host permissions in a test-only copy.
  const exact = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--enable-unsafe-extension-debugging'],
  });
  try {
    const cdp = await exact.browser().newBrowserCDPSession();
    const installed = await cdp.send('Extensions.loadUnpacked', {
      path: resolve('dist/extension'),
    });
    assert.ok(installed.id);
  } finally {
    await exact.close();
  }
  const extension = await mkdtemp(resolve(output, 'package-'));
  await cp('dist/extension', extension, { recursive: true });
  const manifest = JSON.parse(await readFile(resolve(extension, 'manifest.json'), 'utf8'));
  // Headless Chromium cannot answer the native host-permission confirmation. Only this isolated fixture pregrants it.
  manifest.host_permissions = ['http://*/*', 'https://*/*'];
  await writeFile(resolve(extension, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(
    resolve(extension, 'migration.html'),
    '<html><title>Migration fixture</title></html>',
  );
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1440, height: 1000 },
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const background = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const base = background.url().replace('background.js', 'index.html');
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(base.replace('index.html', 'migration.html'));
  await page.evaluate(async () => {
    await new Promise((resolve, reject) => {
      const r = indexedDB.open('localcast-extension-v1', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('meta');
        for (const name of ['entries', 'cards']) {
          const s = r.result.createObjectStore(name, { keyPath: ['generation', 'id'] });
          s.createIndex('generation', 'generation');
          for (const key of ['sortName', 'order', 'yearSort'])
            s.createIndex(key, ['generation', key, 'id']);
        }
      };
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const db = r.result,
          tx = db.transaction('meta', 'readwrite');
        tx.objectStore('meta').put(42, 'migration-sentinel');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
  });
  await page.goto(base);
  await expect(page.getByRole('heading', { name: 'TV', exact: true })).toBeVisible();
  const migration = await page.evaluate(
    async () =>
      await new Promise((resolve) => {
        const r = indexedDB.open('localcast-extension-v1');
        r.onsuccess = () => {
          const db = r.result,
            request = db.transaction('meta').objectStore('meta').get('migration-sentinel');
          request.onsuccess = () => {
            resolve({ version: db.version, value: request.result });
            db.close();
          };
        };
      }),
  );
  assert.deepEqual(migration, { version: 2, value: 42 });
  console.log('OK migración de almacenamiento anterior sin borrar datos');
  await expect(page.getByRole('heading', { name: 'TV', exact: true })).toBeVisible();
  const list = `#EXTM3U\n#EXTINF:-1 tvg-id="test" group-title="España",Canal HLS\n${origin}/sample.m3u8\n#EXTINF:-1 group-title="Películas",Película MP4\n${origin}/sample.mp4\n#EXTINF:-1 group-title="Películas",Película TS\n${origin}/sample.ts\n#EXTINF:-1 group-title="Películas",Película AC3\n${origin}/sample.mkv\n#EXTINF:-1 group-title="Series",Ejemplo S01E02\n${origin}/sample.mp4\n#EXTINF:-1 group-title="Series",Ejemplo S01E10\n${origin}/sample.mp4\n#EXTINF:-1 group-title="Adultos +18",Adulto\n${origin}/sample.mp4\n`;
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const upload = page.locator('input[type=file]').first();
  await upload.setInputFiles({
    name: 'Prueba.m3u',
    mimeType: 'text/plain',
    buffer: Buffer.from(list),
  });
  await expect(page.getByText('7 entradas', { exact: false })).toBeVisible();
  console.log('OK importación y persistencia IndexedDB');
  await upload.setInputFiles({
    name: 'Inválida.m3u',
    mimeType: 'text/plain',
    buffer: Buffer.from('#EXTM3U\nfile:///bad'),
  });
  await expect(page.getByRole('alert')).toContainText('no contiene');
  await expect(page.getByText('7 entradas', { exact: false })).toBeVisible();
  console.log('OK importación inválida conserva el catálogo');
  await page.getByRole('button', { name: /^Series/ }).click();
  await page.getByRole('button', { name: 'Abrir serie Ejemplo' }).click();
  await page.getByRole('button', { name: /Temporada 1/ }).click();
  await expect(page.locator('.channel-card h3')).toHaveText(['Ejemplo S01E02', 'Ejemplo S01E10']);
  await page.getByRole('button', { name: /Añadir serie a favoritos/ }).click();
  await page.getByRole('button', { name: /^Favoritos/ }).click();
  await expect(page.getByRole('button', { name: 'Abrir serie Ejemplo' })).toBeVisible();
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await page.getByLabel('Ocultar contenido +18').check();
  await page.getByRole('button', { name: /^TV/ }).click();
  await expect(page.locator('.channel-card h3')).toHaveText(['Canal HLS']);
  console.log('OK series, temporadas, favoritos y filtro adulto');
  const search = page.getByRole('searchbox', { name: 'Buscar contenido' });
  await search.fill('Película MP4');
  await expect(page.locator('.channel-card h3')).toHaveText(['Película MP4']);
  await search.fill('');
  await page.reload();
  await expect(page.locator('.channel-card h3')).toHaveText(['Canal HLS']);
  console.log('OK búsqueda global y reinicio de pestaña');
  await page.screenshot({ path: resolve(output, 'biblioteca.png'), fullPage: true });
  assert.equal(
    await page
      .locator('button:visible')
      .filter({ hasText: /^Emitir/ })
      .count(),
    0,
  );
  assert.equal(await page.locator('.assistant-panel').count(), 0);
  const play = async (name) => {
    await page.getByRole('button', { name: `Ver yo ${name}`, exact: true }).click();
    await expect(page.locator('dialog video')).toBeVisible();
  };
  const playing = async () => {
    await expect
      .poll(
        () =>
          page
            .locator('dialog video')
            .evaluate((v) => ({ ready: v.readyState, time: v.currentTime })),
        { timeout: 30000 },
      )
      .toMatchObject({ ready: 4 });
    await expect
      .poll(() => page.locator('dialog video').evaluate((v) => v.currentTime), { timeout: 30000 })
      .toBeGreaterThan(0.2);
  };
  await play('Canal HLS');
  await playing();
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  console.log('OK reproducción HLS con worker local y CSP');
  await page.getByRole('button', { name: /^Películas/ }).click();
  await play('Película TS');
  await playing();
  assert.equal(await page.locator('dialog video').getAttribute('data-playback-engine'), 'mpegts');
  await expect(page.getByLabel('Motor activo')).toHaveText('Motor activo: MPEG-TS / FLV');
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  console.log('OK remultiplexado de MPEG-TS continuo');
  await play('Película MP4');
  await playing();
  await page.getByLabel('Motor', { exact: true }).selectOption('remux');
  await playing();
  await expect(page.getByRole('status').filter({ hasText: 'Contenedor adaptado' })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  console.log('OK conversión WebAssembly local y reproducción del resultado');
  await play('Película AC3');
  await playing();
  await expect(
    page.getByRole('status').filter({ hasText: 'audio adaptado por fragmentos' }),
  ).toBeVisible();
  await page.locator('dialog video').evaluate((video) => video.pause());
  const pausedAt = await page.locator('dialog video').evaluate((video) => video.currentTime);
  await page.waitForTimeout(600);
  assert.ok(
    Math.abs(
      (await page.locator('dialog video').evaluate((video) => video.currentTime)) - pausedAt,
    ) < 0.1,
    'la adaptación debe respetar pausa',
  );
  await page.locator('dialog video').evaluate((video) => {
    video.currentTime = 30;
    void video.play().catch(() => {});
  });
  await expect
    .poll(() => page.locator('dialog video').evaluate((video) => video.currentTime), {
      timeout: 30000,
    })
    .toBeGreaterThan(30.2);
  console.log('OK MKV/AC3 por fragmentos, pausa y salto fuera del búfer');
  await page.getByLabel('Motor', { exact: true }).selectOption('audio');
  await playing();
  await expect(page.getByRole('status').filter({ hasText: 'audio convertido' })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  console.log('OK conversión AC3 a AAC conservando vídeo');
  await play('Película MP4');
  await page.getByLabel('Motor', { exact: true }).selectOption('video');
  await playing();
  await expect(
    page.getByRole('status').filter({ hasText: 'Vídeo y audio convertidos' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  console.log('OK conversión de vídeo a H.264/AAC');
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const now = new Date(),
    start = new Date(now.getTime() - 1800000),
    end = new Date(now.getTime() + 1800000),
    xmlTime = (d) => d.toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
  const xml = `<tv><channel id="test"><display-name>Canal HLS</display-name></channel><programme channel="test" start="${xmlTime(start)}" stop="${xmlTime(end)}"><title>Programa de prueba</title><desc>Descripción local</desc></programme></tv>`;
  await page
    .locator('input[type=file]')
    .nth(1)
    .setInputFiles({ name: 'guia.xml', mimeType: 'text/xml', buffer: Buffer.from(xml) });
  await expect(page.getByRole('status').filter({ hasText: 'Datos guardados' })).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole('button', { name: /^TV/ }).click();
  await page.getByRole('button', { name: 'Ver guía', exact: true }).click();
  await expect(page.getByText('Programa de prueba', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar guía' }).click();
  console.log('OK XMLTV y guía visual conservada');
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  // Cancelling an incremental import must leave the active generation intact.
  const large = ['#EXTM3U\n'];
  for (let i = 0; i < 20000; i++)
    large.push(`#EXTINF:-1 group-title="Prueba",Canal ${i}\n${origin}/sample.mp4?item=${i}\n`);
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'Grande.m3u',
      mimeType: 'text/plain',
      buffer: Buffer.from(large.join('')),
    });
  await expect(page.getByRole('status').filter({ hasText: /Organizando/ })).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /Operación cancelada/ })).toBeVisible();
  await expect(page.locator('.extension-list')).toHaveCount(1);
  console.log('OK cancelación de importación incremental sin pérdida de datos');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar copia' }).click();
  const backup = await download;
  await backup.saveAs(resolve(output, 'copia.json'));
  await page.locator('input[type=file]').nth(2).setInputFiles(resolve(output, 'copia.json'));
  await expect(page.locator('.extension-list')).toHaveCount(2);
  console.log('OK copia portable exportada y recuperada');
  await page.getByPlaceholder('https://…').fill(`${origin}/remote.m3u`);
  await page.getByRole('button', { name: 'Descargar e importar', exact: true }).click();
  await expect(page.locator('.extension-list')).toHaveCount(3);
  await page.getByRole('button', { name: /^Catch up/ }).click();
  await page.getByRole('button', { name: 'Ver programas de Canal archivo' }).click();
  await expect(page.locator('.catchup-programme h3')).toHaveText('Programa anterior');
  await page.locator('.catchup-programme-actions button.primary').click();
  await playing();
  await page.getByLabel('Motor', { exact: true }).selectOption('adaptive');
  await expect(page.locator('dialog [role=status]')).toContainText('Contenedor adaptado');
  await playing();
  const originalArchive = requests.filter((path) => path.startsWith('/timeshift/')).at(-1);
  await page.locator('dialog video').evaluate((video) => {
    video.currentTime = 62;
    void video.play().catch(() => {});
  });
  await expect
    .poll(() => page.locator('dialog video').evaluate((video) => video.currentTime), {
      timeout: 30000,
    })
    .toBeGreaterThan(62.2);
  const resumedArchive = requests.filter((path) => path.startsWith('/timeshift/')).at(-1);
  assert.notEqual(
    resumedArchive,
    originalArchive,
    'catchup debe pedir un tramo nuevo al proveedor',
  );
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  console.log(
    'OK importación por enlace, guía, reproducción catchup y salto por hora del proveedor',
  );
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const before = await page.locator('.extension-list').count();
  await page.getByRole('button', { name: 'Actualizar Lista desde enlace', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Datos guardados' })).toBeVisible();
  await expect(page.locator('.extension-list')).toHaveCount(before);
  console.log('OK actualización remota sin duplicar lista');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'Audio compatible.m3u',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        `#EXTM3U\n#EXTINF:-1 group-title="TV",Directo Dolby\n${origin}/live/user/pass/999.ts\n#EXTINF:-1 group-title="TV",Directo con hueco inicial\n${origin}/live/user/pass/998.ts\n#EXTINF:-1 group-title="TV",Directo entrelazado 16:9\n${origin}/live/user/pass/996.ts\n#EXTINF:-1 group-title="Películas",Archivo con reloj desplazado\n${origin}/shifted.ts\n`,
      ),
    });
  await expect(page.locator('.extension-list')).toHaveCount(before + 1);
  // Emulate Chrome builds without AC3 in MediaSource. Opus remains available.
  await page.evaluate(() => {
    const supports = MediaSource.isTypeSupported.bind(MediaSource),
      add = MediaSource.prototype.addSourceBuffer;
    MediaSource.isTypeSupported = (mime) => (/ac-3|ec-3/i.test(mime) ? false : supports(mime));
    MediaSource.prototype.addSourceBuffer = function (mime) {
      if (/ac-3|ec-3/i.test(mime))
        throw new DOMException('Audio Dolby no disponible en MSE', 'NotSupportedError');
      return add.call(this, mime);
    };
  });
  await page.getByRole('button', { name: /^TV/ }).click();
  await play('Directo Dolby');
  await playing();
  await expect(
    page.getByRole('status').filter({ hasText: 'audio adaptado por fragmentos' }),
  ).toBeVisible({ timeout: 30000 });
  await playing();
  await expect
    .poll(() =>
      page.locator('dialog video').evaluate((video) => video.webkitAudioDecodedByteCount ?? 1),
    )
    .toBeGreaterThan(0);
  const adapted = await page.locator('dialog video').evaluate((video) => video.currentTime);
  assert.ok(adapted < 30, 'el reloj original de TS debe normalizarse');
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  console.log('OK recuperación automática MPEG-TS → AC3/Opus en directo, con audio decodificado');
  // Browser gesture restrictions must pause startup, not be treated as decode errors.
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    let blocked = false;
    HTMLMediaElement.prototype.play = function () {
      if (this.dataset.playbackEngine === 'adaptive' && !blocked) {
        blocked = true;
        return Promise.reject(new DOMException('User gesture required', 'NotAllowedError'));
      }
      return play.call(this);
    };
  });
  await play('Directo con hueco inicial');
  await expect(page.getByLabel('Motor activo')).toContainText('Adaptación por fragmentos', {
    timeout: 30000,
  });
  await expect(page.locator('dialog [role=status]')).toHaveText('Pulsa reproducir para empezar.');
  await page.locator('dialog video').evaluate((video) => video.play());
  await playing();
  await expect(page.locator('dialog [role=status]')).toContainText('audio adaptado por fragmentos');
  await expect
    .poll(() =>
      page.locator('dialog video').evaluate((v) => v.getVideoPlaybackQuality().totalVideoFrames),
    )
    .toBeGreaterThan(0);
  await expect
    .poll(() => page.locator('dialog video').evaluate((v) => v.webkitAudioDecodedByteCount ?? 1))
    .toBeGreaterThan(0);
  assert.ok(
    await page.locator('dialog video').evaluate((v) => v.currentTime >= v.buffered.start(0)),
  );
  await expect(page.locator('dialog [role=alert]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  console.log('OK arranque adaptado con audio retrasado: imagen y sonido sin reiniciar el reloj');
  await page.setViewportSize({ width: 2560, height: 1263 });
  await play('Directo entrelazado 16:9');
  await expect(page.getByLabel('Motor activo')).toContainText('Adaptación por fragmentos', {
    timeout: 30000,
  });
  await playing();
  const aspect = await page.locator('dialog video').evaluate((v) => ({
    source: v.videoWidth / v.videoHeight,
    box: v.getBoundingClientRect().width / v.getBoundingClientRect().height,
    fit: getComputedStyle(v).objectFit,
  }));
  assert.ok(
    Math.abs(aspect.source - 16 / 9) < 0.01,
    'el contenedor debe conservar la proporción de píxel y la altura entrelazada',
  );
  assert.ok(
    Math.abs(aspect.box - 16 / 9) < 0.01,
    'el reproductor debe mostrar la proporción natural',
  );
  assert.equal(aspect.fit, 'contain');
  await page.screenshot({ path: resolve(output, 'proporcion-entrelazada.png'), fullPage: true });
  await page.setViewportSize({ width: 800, height: 600 });
  assert.equal(
    await page.locator('dialog video').evaluate((v) => getComputedStyle(v).objectFit),
    'contain',
  );
  assert.ok(
    await page
      .locator('dialog video')
      .evaluate((v) => v.getBoundingClientRect().height <= innerHeight * 0.65 + 1),
  );
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  console.log('OK altura entrelazada y proporción 16:9 anamórfica en ventana grande y pequeña');
  await page.getByRole('button', { name: /^Películas/ }).click();
  await play('Archivo con reloj desplazado');
  await page.getByLabel('Motor', { exact: true }).selectOption('adaptive');
  await playing();
  assert.ok((await page.locator('dialog video').evaluate((video) => video.currentTime)) < 30);
  await page.getByRole('button', { name: 'Cerrar reproductor' }).click();
  console.log('OK MPEG-TS de archivo con reloj desplazado y adaptación secuencial');
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await page.setViewportSize({ width: 720, height: 900 });
  await page.screenshot({ path: resolve(output, 'ajustes-movil.png'), fullPage: true });
  assert.ok(!requests.some((url) => /assistant|gemini|openai/.test(url)));
  const unexpected = errors.filter(
    (e) =>
      !e.includes('ERR_ABORTED') &&
      !e.includes('ERR_REQUEST_RANGE_NOT_SATISFIABLE') &&
      !e.includes('MEDIA_ERR') &&
      !e.includes('404'),
  );
  assert.deepEqual(unexpected, []);
  console.log('OK sin chat IA, sin emisión y sin errores JavaScript/CSP');
} catch (error) {
  const page = context?.pages().at(-1);
  if (page) {
    console.log('DIAGNÓSTICO', (await page.locator('body').innerText()).slice(-4000));
    await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }).catch(() => {});
  }
  console.log('ERRORES', errors);
  throw error;
} finally {
  await context?.close();
  await new Promise((r) => server.close(r));
}
