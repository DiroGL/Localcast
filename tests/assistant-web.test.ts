import test from 'node:test';
import assert from 'node:assert/strict';
import { providerWebSearch } from '../apps/server/src/assistant/web-providers.js';
test('native web adapters enable search and keep only answers with provider citations', async () => {
  for (const provider of ['groq', 'openrouter', 'openai', 'claude'] as const) {
    const request: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.response_format, undefined);
      assert.ok(body.tools || body.plugins);
      const source = { url: 'https://www.uefa.com/', title: 'UEFA Champions League' };
      if (provider === 'openai')
        return Response.json({
          output: [
            {
              content: [
                { text: 'Horario verificado.', annotations: [{ type: 'url_citation', ...source }] },
              ],
            },
          ],
        });
      if (provider === 'claude')
        return Response.json({
          content: [
            {
              type: 'text',
              text: 'Horario verificado.',
              citations: [{ type: 'web_search_result_location', ...source }],
            },
          ],
        });
      return Response.json({
        choices: [
          {
            message: {
              content: 'Horario verificado.',
              annotations:
                provider === 'openrouter' ? [{ type: 'url_citation', url_citation: source }] : [],
            },
          },
        ],
        x_groq: { executed_tools: [{ results: [source] }] },
      });
    };
    const reply = await providerWebSearch(
      request,
      provider,
      'synthetic-key',
      'small',
      'Champions',
      'guide',
      'tomorrow',
      new AbortController().signal,
    );
    assert.match(reply.text, /Horario verificado/);
    assert.equal(reply.sources?.[0].url, 'https://www.uefa.com/');
  }
  const missing: typeof fetch = async () =>
    Response.json({ choices: [{ message: { content: 'invented schedule' } }] });
  assert.doesNotMatch(
    (
      await providerWebSearch(
        missing,
        'groq',
        'key',
        'small',
        'Champions',
        'guide',
        'tomorrow',
        new AbortController().signal,
      )
    ).text,
    /invented/,
  );
});

import { plainAssistantText } from '../apps/web/src/lib/assistant-text.js';
test('visible answers remove URLs and escaped markdown while retaining the actual answer', () => {
  assert.equal(
    plainAssistantText(
      'El partido es a las \\*\\*20:00\\*\\*. [UEFA](https://www.uefa.com/) https://example.com/x',
    ),
    'El partido es a las 20:00. UEFA',
  );
});
