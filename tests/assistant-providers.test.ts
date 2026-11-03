import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { CompatibleAssistant } from '../apps/server/src/assistant/compatible.js';
import { AssistantService } from '../apps/server/src/assistant/service.js';
import { CredentialStore } from '../apps/server/src/assistant/credentials.js';
import { Gemini } from '../apps/server/src/assistant/gemini.js';
import { Catalog } from '../packages/catalog/src/index.js';
import { basicIntent } from '../packages/shared/src/assistant.js';
import type { CloudProvider } from '../packages/shared/src/assistant-providers.js';
const key = 'synthetic-provider-key-long-enough';
const signal = () => new AbortController().signal;

test('compatible adapters use fixed provider endpoints, proper authentication and validated JSON without echoing error bodies', async () => {
  for (const provider of ['groq', 'openrouter', 'openai', 'claude', 'opencode'] as Exclude<
    CloudProvider,
    'gemini'
  >[]) {
    let calls = 0;
    const client = new CompatibleAssistant(async (url, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      const headers = init!.headers as Record<string, string>;
      assert.equal(
        provider === 'claude' ? headers['x-api-key'] : headers.Authorization,
        provider === 'claude' ? key : 'Bearer ' + key,
      );
      assert.match(
        String(url),
        /^https:\/\/(api.groq.com|openrouter.ai|api.openai.com|api.anthropic.com|opencode.ai)\//,
      );
      assert.doesNotMatch(String(init?.body), /synthetic-provider-key/);
      const q = body.messages.at(-1).content;
      return Response.json(
        provider === 'claude'
          ? { content: [{ type: 'text', text: JSON.stringify(basicIntent(q)) }] }
          : { choices: [{ message: { content: JSON.stringify(basicIntent(q)) } }] },
      );
    });
    assert.equal(
      (await client.interpret(provider, key, 'test-small', 'Cuántas películas tengo', signal()))
        .action,
      'count',
    );
    assert.equal(
      (
        await client.interpret(
          provider,
          key,
          'test-small',
          'Dónde comprar macetas baratas',
          signal(),
        )
      ).action,
      'outside',
    );
    await assert.rejects(
      client.interpret(provider, key, 'https://attacker.invalid/', 'Ayuda', signal()),
      /Modelo/,
    );
    assert.equal(calls, 2);
  }
  const failed = new CompatibleAssistant(
    async () => new Response('secret-provider-error-body', { status: 401 }),
  );
  await assert.rejects(
    failed.interpret('groq', key, 'test', 'Ayuda', signal()),
    (error) => !String(error).includes('secret-provider-error-body') && /clave/.test(String(error)),
  );
  const invalid = new CompatibleAssistant(async () =>
    Response.json({
      choices: [
        { message: { content: '{"action":"shell","query":"rm","category":"","when":"now"}' } },
      ],
    }),
  );
  await assert.rejects(
    invalid.interpret('groq', key, 'test', 'Ayuda', signal()),
    /consulta válida/,
  );
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(failed.interpret('groq', key, 'test', 'Ayuda', abort.signal));
});

test('several encrypted provider keys survive switching and restart; deleting one preserves others and web lookup uses available connections automatically', async () => {
  const dir = await mkdtemp(resolve('runtime', 'test-multi-provider-'));
  const catalog = new Catalog(resolve(dir, 'catalog.db'));
  const calls: { url: string; body: any; key: string }[] = [];
  const client = new CompatibleAssistant(async (url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(url), body, key: (init?.headers as any).Authorization });
    return Response.json({
      choices: [
        { message: { content: JSON.stringify(basicIntent(body.messages.at(-1).content)) } },
      ],
    });
  });
  let webCalls = 0;
  const gemini = new Gemini(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.tools) {
      webCalls++;
      return Response.json({ candidates: [] });
    }
    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(basicIntent('Ayuda')) }] } }],
    });
  });
  const credentials = new CredentialStore(dir, async (v, decrypt) =>
    decrypt ? Buffer.from(v, 'base64').toString() : Buffer.from(v).toString('base64'),
  );
  let service = new AssistantService(
    catalog,
    dir,
    () => false,
    gemini,
    credentials,
    undefined,
    client,
  );
  try {
    await service.initialize();
    const ask = (question: string) =>
      service.run({ question, revision: service.revision() }, signal());
    await assert.rejects(
      service.connectProvider({ provider: 'openai', key }, signal()),
      /API de pago/,
    );
    await assert.rejects(
      service.connectProvider({ provider: 'openrouter', key, model: 'openai/gpt-5' }, signal()),
      /:free/,
    );
    assert.equal(calls.length, 0);
    await credentials.save('synthetic-gemini-key-more-than-twenty-characters');
    await service.connectProvider({ provider: 'groq', key }, signal());
    await service.connectProvider({ provider: 'openrouter', key: key + '-second' }, signal());
    assert.equal((await service.status()).connections?.filter((c) => c.connected).length, 3);
    assert.equal((await ask('Cuántas películas tengo')).total, 0);
    assert.match(calls.at(-1)!.url, /openrouter/);
    await service.settings({ mode: 'groq' });
    await ask('Cuántas películas tengo');
    assert.equal(calls.at(-1)!.key, 'Bearer ' + key);
    assert.match((await ask('Dónde echan tenis')).text, /verificar/);
    assert.equal(webCalls, 1);
    await service.settings({ mode: 'groq', webProvider: 'gemini' });
    await ask('Dónde echan tenis');
    assert.equal(webCalls, 2);
    assert.equal((await service.status()).mode, 'groq');
    const preferences = await readFile(resolve(dir, 'assistant.json'), 'utf8');
    assert.doesNotMatch(preferences, /synthetic-/);
    assert.doesNotMatch(await readFile(resolve(dir, 'groq.dpapi'), 'utf8'), /synthetic-provider/);
    assert.doesNotMatch(
      await readFile(resolve(dir, 'openrouter.dpapi'), 'utf8'),
      /synthetic-provider/,
    );
    await service.close();
    service = new AssistantService(
      catalog,
      dir,
      () => false,
      gemini,
      credentials,
      undefined,
      client,
    );
    await service.initialize();
    assert.equal((await service.status()).mode, 'groq');
    assert.equal((await service.status()).webProvider, 'gemini');
    await service.disconnectProvider({ provider: 'openrouter' });
    assert.equal((await service.status()).mode, 'groq');
    assert.equal(
      (await service.status()).connections?.find((c) => c.provider === 'groq')?.connected,
      true,
    );
    assert.equal(
      (await service.status()).connections?.find((c) => c.provider === 'openrouter')?.connected,
      false,
    );
    await assert.rejects(service.settings({ mode: 'openrouter' }), /clave/);
  } finally {
    await service.close();
    catalog.close();
    await rm(dir, { recursive: true, force: true });
  }
});
