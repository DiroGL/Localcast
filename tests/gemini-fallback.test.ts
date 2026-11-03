import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Gemini, limitedJson } from '../apps/server/src/assistant/gemini.js';
import { AssistantService } from '../apps/server/src/assistant/service.js';
import { CredentialStore } from '../apps/server/src/assistant/credentials.js';
import { Catalog } from '../packages/catalog/src/index.js';
import { basicIntent } from '../packages/shared/src/assistant.js';
const signal = () => new AbortController().signal;
const models = () =>
  Response.json({
    models: ['gemini-4-argon', 'gemini-3.8-flash', ...Gemini.FREE_MODELS].map((id) => ({
      name: 'models/' + id,
      supportedGenerationMethods: ['generateContent'],
    })),
  });

test('quota fallback retries the actual query, persists the successful model and reuses it on the next question', async () => {
  const dir = await mkdtemp(resolve('runtime', 'test-model-fallback-'));
  const catalog = new Catalog(resolve(dir, 'catalog.db'));
  const calls: string[] = [];
  const gemini = new Gemini(async (url, init) => {
    calls.push(String(url));
    if (!init?.method) return models();
    if (String(url).includes('3.5-flash-lite')) return new Response('', { status: 429 });
    const q = JSON.parse(String(init.body)).contents[0].parts[0].text;
    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(basicIntent(q)) }] } }],
    });
  });
  const credentials = new CredentialStore(dir, async (v, decrypt) =>
    decrypt ? Buffer.from(v, 'base64').toString() : Buffer.from(v).toString('base64'),
  );
  const service = new AssistantService(catalog, dir, () => false, gemini, credentials);
  try {
    await credentials.save('synthetic-key-more-than-twenty-characters');
    await writeFile(
      resolve(dir, 'assistant.json'),
      JSON.stringify({ mode: 'gemini', model: Gemini.DEFAULT_MODEL }),
    );
    await service.initialize();
    const ask = () =>
      service.run({ question: 'Cuántas películas tengo', revision: service.revision() }, signal());
    assert.equal((await ask()).total, 0);
    assert.equal((await service.status()).model, 'gemini-3.1-flash-lite');
    assert.equal(
      JSON.parse(await readFile(resolve(dir, 'assistant.json'), 'utf8')).model,
      'gemini-3.1-flash-lite',
    );
    assert.equal(calls.length, 3);
    await ask();
    assert.equal(calls.length, 4);
    assert.match(calls[3], /3.1-flash-lite/);
    assert.doesNotMatch(calls.join(' '), /argon:generate|3.8-flash:generate/);
  } finally {
    await service.close();
    catalog.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('fallback is bounded, cancellation and invalid keys never trigger model rotation', async () => {
  let calls = 0;
  const exhausted = new Gemini(async (_url, init) => {
    calls++;
    return !init?.method ? models() : new Response('', { status: 429 });
  });
  await assert.rejects(
    exhausted.withFallback('key', Gemini.DEFAULT_MODEL, signal(), (m) =>
      exhausted.interpret('key', m, 'Ayuda', signal()),
    ),
    /Cuota/,
  );
  assert.equal(calls, 5); // Four distinct models and one listing, no loops or probes.
  calls = 0;
  const denied = new Gemini(async () => {
    calls++;
    return new Response('', { status: 403 });
  });
  await assert.rejects(
    denied.withFallback('key', Gemini.DEFAULT_MODEL, signal(), (m) =>
      denied.interpret('key', m, 'Ayuda', signal()),
    ),
    /clave/,
  );
  assert.equal(calls, 1);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    exhausted.withFallback('key', Gemini.DEFAULT_MODEL, abort.signal, (m) =>
      exhausted.interpret('key', m, 'Ayuda', abort.signal),
    ),
  );
  assert.equal(calls, 1);
});

test('web fallback retries Search itself and preserves grounded sources; errors identify a zero Search quota', async () => {
  const gemini = new Gemini(async (url, init) => {
    if (!init?.method) return models();
    assert.ok(JSON.parse(String(init.body)).tools[0].google_search);
    if (String(url).includes('3.5-flash-lite')) return new Response('', { status: 403 });
    return Response.json({
      candidates: [
        {
          groundingMetadata: {
            groundingChunks: [{ web: { title: 'RTVE', uri: 'https://www.rtve.es/' } }],
            groundingSupports: [
              { segment: { text: 'Programación verificada.' }, groundingChunkIndices: [0] },
            ],
          },
        },
      ],
    });
  });
  const s = signal();
  const response = await gemini.withFallback('key', Gemini.DEFAULT_MODEL, s, (m) =>
    gemini.channelSearch('key', m, 'La 1', 'guide', 'tomorrow', s),
  );
  assert.equal(response.model, 'gemini-3.1-flash-lite');
  assert.match(response.result.text, /Programación verificada/);
  assert.equal(response.result.sources.length, 1);
  await assert.rejects(
    limitedJson(
      Response.json(
        {
          error: {
            message: 'DO NOT ECHO PRIVATE DATA',
            details: [
              {
                violations: [{ quotaMetric: 'grounding_search_requests_per_day', quotaValue: '0' }],
              },
            ],
          },
        },
        { status: 429 },
      ),
    ),
    /búsqueda web por día; cuota disponible: 0/,
  );
});
