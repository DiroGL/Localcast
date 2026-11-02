import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { StreamEngine } from '../packages/streaming/src/engine.js';

test(
  'automatic encoder produces a real synthetic HLS ladder and removes its temporary fragments',
  {
    skip:
      !existsSync(resolve('tools/ffmpeg/bin/ffmpeg.exe')) ||
      !existsSync(resolve('tools/media-host/Localcast.MediaHost.exe')),
    timeout: 60000,
  },
  async (context) => {
    const runtime = resolve('runtime');
    const folder = await mkdtemp(resolve(runtime, 'test-media-'));
    const engine = new StreamEngine(resolve('.'), folder);
    try {
      await engine.start(
        {
          id: 'demo',
          name: 'Carta de ajuste',
          group: 'Prueba',
          favorite: false,
          kind: 'live',
          url: 'https://invalid.localcast.example/demo',
        },
        {
          networkAddress: '',
          encoder: 'auto',
          maxHeight: 1080,
          sourceMode: 'auto',
          preset: 'balanced',
        },
        true,
      );
      assert.equal(engine.state.phase, 'live');
      assert.ok(engine.state.encoder);
      assert.equal(engine.state.variants[0].height, 720);
      const master = await engine.playlist('master.m3u8');
      assert.equal((master.match(/#EXT-X-STREAM-INF:/g) ?? []).length, 3);
      assert.equal(master.includes('invalid.localcast'), false);
      assert.equal(master.includes('.tmp'), false);
      const files = await readdir(resolve(folder, engine.state.generation!), {
        recursive: true,
        withFileTypes: true,
      });
      assert.ok(
        files.filter((entry) => entry.isFile()).every((entry) => entry.name.endsWith('.tmp')),
        'all temporary HLS files must stay outside OneDrive synchronization',
      );
      context.diagnostic(
        `Codificador automático validado en este ordenador: ${engine.state.encoder}`,
      );
    } finally {
      await engine.stop();
      assert.deepEqual(await readdir(folder), []);
      if (!folder.startsWith(runtime + sep)) throw new Error('Unsafe test folder.');
      await rm(folder, { recursive: true, force: true });
    }
  },
);
