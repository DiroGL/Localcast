import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Catalog } from '../packages/catalog/src/index.js';
import { AssistantService } from '../apps/server/src/assistant/service.js';
import { ProviderData } from '../apps/server/src/assistant/provider.js';

test('background guide refresh never blocks repeated chat queries and releases its own lock after cancellation', async () => {
  const directory = await mkdtemp(resolve('runtime', 'test-chat-guide-'));
  const catalog = new Catalog(resolve(directory, 'catalog.db'));
  const list = resolve(directory, 'list.m3u');
  await writeFile(
    list,
    '#EXTM3U\n#EXTINF:-1 group-title="TV",La 1\nhttps://provider.invalid/live/user/pass/1.ts\n',
  );
  await catalog.import(list);
  let entered!: () => void;
  const started = new Promise<void>((done) => {
    entered = done;
  });
  const provider = new ProviderData(
    resolve(directory, 'assistant.db'),
    catalog,
    async (_url, init) => {
      entered();
      await new Promise<void>((_done, reject) => {
        const signal = init!.signal!;
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      return Response.json({});
    },
  );
  const service = new AssistantService(
    catalog,
    directory,
    () => false,
    undefined,
    undefined,
    provider,
  );
  const cancellation = new AbortController();
  const ask = () =>
    service.run(
      { question: 'Busca La 1', revision: service.revision() },
      new AbortController().signal,
    );
  let rejected: Promise<void> | undefined;
  try {
    await service.initialize();
    assert.equal((await ask()).total, 1);
    const refresh = service.maintainGuide(cancellation.signal);
    rejected = assert.rejects(refresh);
    await started;
    assert.equal((await ask()).total, 1);
    assert.equal((await ask()).total, 1);
    // A manual refresh queues behind maintenance and can be cancelled independently.
    const manual = new AbortController();
    const queued = service.refreshGuide('', service.revision(), manual.signal);
    assert.equal((await ask()).total, 1);
    manual.abort();
    await assert.rejects(queued, { name: 'AbortError' });
    assert.equal(provider.guideProgress.running, true);
    cancellation.abort();
    await rejected;
    assert.equal(provider.guideProgress.running, false);
    assert.equal((await ask()).total, 1);
    await assert.rejects(service.refreshGuide('', service.revision(), cancellation.signal));
    assert.equal((await ask()).total, 1);
  } finally {
    cancellation.abort();
    await rejected;
    await service.close();
    catalog.close();
    await rm(directory, { recursive: true, force: true });
  }
});
