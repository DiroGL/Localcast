import {
  ASSISTANT_SYSTEM,
  INTENT_SCHEMA,
  validateIntent,
} from '../../../../packages/shared/src/assistant.js';

type Session = {
  prompt(text: string, options: Record<string, unknown>): Promise<string>;
  clone(): Promise<Session>;
  destroy(): void;
};
type Factory = {
  availability(options: unknown): Promise<string>;
  create(options: unknown): Promise<Session>;
};
const options = {
  expectedInputs: [{ type: 'text', languages: ['es'] }],
  expectedOutputs: [{ type: 'text', languages: ['es'] }],
};
function factory() {
  return (globalThis as typeof globalThis & { LanguageModel?: Factory }).LanguageModel;
}
export class ChromeAssistant {
  private session: Session | null = null;
  async availability() {
    try {
      return (await factory()?.availability(options)) || 'unavailable';
    } catch {
      return 'unavailable';
    }
  }
  async activate(signal: AbortSignal, progress: (percent: number) => void) {
    const api = factory();
    if (!api || (await this.availability()) === 'unavailable')
      throw new Error(
        'La IA de Chrome no está disponible en español en este navegador o equipo. Puedes usar Búsqueda básica o Gemini.',
      );
    this.close();
    const session = await api.create({
      ...options,
      initialPrompts: [{ role: 'system', content: ASSISTANT_SYSTEM }],
      signal,
      monitor(m: EventTarget) {
        m.addEventListener('downloadprogress', (e) =>
          progress(Math.round(Number((e as Event & { loaded: number }).loaded) * 100)),
        );
      },
    });
    if (signal.aborted) {
      session.destroy();
      signal.throwIfAborted();
    }
    this.session = session;
  }
  ready() {
    return !!this.session;
  }
  async interpret(text: string, signal: AbortSignal) {
    if (!this.session) throw new Error('Activa IA de Chrome antes de preguntar.');
    const copy = await this.session.clone();
    try {
      const output = await copy.prompt(text, { responseConstraint: INTENT_SCHEMA, signal });
      if (output.length > 4096) throw new Error();
      return validateIntent(JSON.parse(output));
    } catch (e) {
      if (signal.aborted) throw e;
      throw new Error(
        'Chrome no pudo interpretar la pregunta. Prueba una consulta más concreta o Búsqueda básica.',
      );
    } finally {
      copy.destroy();
    }
  }
  close() {
    this.session?.destroy();
    this.session = null;
  }
}
