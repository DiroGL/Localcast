import {
  ASSISTANT_SYSTEM,
  validateIntent,
  type AssistantIntent,
} from '../../../../packages/shared/src/assistant.js';
import {
  type CloudProvider,
  validCloudModel,
} from '../../../../packages/shared/src/assistant-providers.js';
import { limitedJson } from './gemini.js';
import { providerWebSearch, type SearchProvider } from './web-providers.js';
const endpoints = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  claude: 'https://api.anthropic.com/v1/messages',
  opencode: 'https://opencode.ai/inference/openai/v1/chat/completions',
};
export class CompatibleAssistant {
  constructor(private request: typeof fetch = fetch) {}
  search(
    provider: SearchProvider,
    key: string,
    model: string,
    subject: string,
    kind: 'guide' | 'info' | 'rating',
    when: AssistantIntent['when'],
    signal: AbortSignal,
  ) {
    return providerWebSearch(this.request, provider, key, model, subject, kind, when, signal);
  }
  async interpret(
    provider: Exclude<CloudProvider, 'gemini'>,
    key: string,
    model: string,
    text: string,
    signal: AbortSignal,
  ): Promise<AssistantIntent> {
    if (!validCloudModel(model)) throw new Error('Modelo no válido.');
    signal.throwIfAborted();
    const system =
      ASSISTANT_SYSTEM +
      '\nDevuelve un objeto JSON con action, query, category, when y answer. No uses Markdown.';
    const claude = provider === 'claude';
    const payload = claude
      ? { model, system, max_tokens: 1200, messages: [{ role: 'user', content: text }] }
      : {
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: text },
          ],
          response_format: { type: 'json_object' },
          ...(provider === 'openai' ? { max_completion_tokens: 1200 } : { max_tokens: 1200 }),
        };
    let response: Response;
    try {
      response = await this.request(endpoints[provider], {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        headers: claude
          ? {
              'Content-Type': 'application/json',
              'x-api-key': key,
              'anthropic-version': '2023-06-01',
            }
          : { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(
        (error as Error).name === 'TimeoutError'
          ? 'El proveedor tardó demasiado. Reintenta o elige otra conexión.'
          : 'No se pudo conectar con el proveedor de IA.',
      );
    }
    if (!response.ok) {
      const message =
        response.status === 429
          ? 'Cuota o límite de frecuencia del proveedor alcanzado. Elige otra conexión o espera.'
          : response.status === 402
            ? 'El proveedor requiere saldo para este modelo.'
            : [401, 403].includes(response.status)
              ? 'La clave no tiene acceso a este proveedor o modelo.'
              : response.status === 404
                ? 'Modelo no disponible. Revisa su identificador.'
                : 'El proveedor de IA no está disponible.';
      await response.body?.cancel();
      throw Object.assign(new Error(message), { status: response.status });
    }
    const data = await limitedJson(response);
    const output = claude
      ? data.content
          ?.filter((p: any) => p.type === 'text')
          .map((p: any) => p.text)
          .join('')
      : data.choices?.[0]?.message?.content;
    try {
      return validateIntent(
        JSON.parse(String(output).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')),
      );
    } catch {
      throw new Error('El modelo no devolvió una consulta válida. Prueba otro modelo.');
    }
  }
}
