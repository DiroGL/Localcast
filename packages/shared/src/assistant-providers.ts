export const CLOUD_PROVIDERS = {
  gemini: {
    label: 'Gemini',
    model: 'gemini-3.5-flash-lite',
    keys: 'https://aistudio.google.com/apikey',
    paid: false,
  },
  groq: {
    label: 'Groq',
    model: 'openai/gpt-oss-20b',
    keys: 'https://console.groq.com/keys',
    paid: false,
  },
  openrouter: {
    label: 'OpenRouter',
    model: 'openrouter/free',
    keys: 'https://openrouter.ai/settings/keys',
    paid: false,
  },
  openai: {
    label: 'OpenAI / GPT',
    model: 'gpt-5-nano',
    keys: 'https://platform.openai.com/api-keys',
    paid: true,
  },
  claude: {
    label: 'Claude',
    model: 'claude-haiku-4-5',
    keys: 'https://platform.claude.com/settings/keys',
    paid: true,
  },
  opencode: {
    label: 'OpenCode · API de pago',
    model: '',
    keys: 'https://opencode.ai/console',
    paid: true,
  },
} as const;
export type CloudProvider = keyof typeof CLOUD_PROVIDERS;
export function isCloudProvider(value: unknown): value is CloudProvider {
  return typeof value === 'string' && Object.hasOwn(CLOUD_PROVIDERS, value);
}
export function validCloudModel(value: string) {
  return (
    /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(value) &&
    !value.includes('..') &&
    !value.includes('://')
  );
}
