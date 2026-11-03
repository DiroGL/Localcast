import { createHash } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Catalog } from '../../../../packages/catalog/src/index.js';
import {
  asksExternal,
  asksRating,
  basicIntent,
  normalized,
  question,
  validateIntent,
  type AssistantIntent,
  type AssistantMode,
  type AssistantReply,
  type AssistantStatus,
} from '../../../../packages/shared/src/assistant.js';
import { CredentialStore } from './credentials.js';
import { Gemini } from './gemini.js';
import { ProviderData } from './provider.js';

export class AssistantService {
  private mode: AssistantMode = 'basic';
  private model = 'gemini-2.5-flash-lite';
  private active = new Set<AbortController>();
  private busy = false;
  private mutation = false;
  private stopped = false;
  private epoch = 0;
  readonly credentials: CredentialStore;
  readonly provider: ProviderData;
  private preferences: string;
  constructor(
    private catalog: Catalog,
    directory: string,
    private hideAdult: () => boolean,
    private gemini = new Gemini(),
    credentials?: CredentialStore,
    provider?: ProviderData,
  ) {
    this.preferences = resolve(directory, 'assistant.json');
    this.credentials = credentials || new CredentialStore(directory);
    this.provider = provider || new ProviderData(resolve(directory, 'assistant.db'), catalog);
  }
  async initialize() {
    try {
      const v = JSON.parse(await readFile(this.preferences, 'utf8'));
      if (['basic', 'chrome', 'gemini'].includes(v.mode)) this.mode = v.mode;
      if (/^gemini-[a-zA-Z0-9._-]{1,65}$/.test(v.model)) this.model = v.model;
    } catch {}
  }
  revision() {
    return createHash('sha256')
      .update(
        `${this.catalog.getMeta('source')}:${this.catalog.getMeta('fingerprint')}:${this.catalog.getMeta('importedAt')}:${this.hideAdult()}`,
      )
      .digest('hex')
      .slice(0, 20);
  }
  invalidate() {
    this.epoch++;
    for (const c of this.active) c.abort();
  }
  private sync() {
    this.provider.setScope(this.revision());
  }
  async status(): Promise<AssistantStatus> {
    this.sync();
    return {
      mode: this.mode,
      model: this.model,
      connected: await this.credentials.exists(),
      revision: this.revision(),
      guide: this.provider.status(this.hideAdult()),
    };
  }
  private async savePreferences(mode: AssistantMode, model: string) {
    await writeFile(this.preferences + '.tmp', JSON.stringify({ mode, model }), { mode: 0o600 });
    await rename(this.preferences + '.tmp', this.preferences);
    this.mode = mode;
    this.model = model;
  }
  async settings(value: Record<string, unknown>) {
    if (!['basic', 'chrome', 'gemini'].includes(String(value.mode)))
      throw new Error('Modo no válido.');
    const model = value.model === undefined ? this.model : String(value.model);
    if (!/^gemini-[a-zA-Z0-9._-]{1,65}$/.test(model))
      throw new Error('Nombre de modelo Gemini no válido.');
    if (this.mutation) throw new Error('Espera a que termine la configuración.');
    this.mutation = true;
    try {
      const mode = value.mode as AssistantMode;
      if (mode === 'gemini' && !(await this.credentials.exists()))
        throw new Error('Conecta primero tu clave de Gemini.');
      this.invalidate();
      await this.savePreferences(mode, model);
      return this.status();
    } finally {
      this.mutation = false;
    }
  }
  async connect(value: Record<string, unknown>, signal: AbortSignal) {
    if (this.mutation) throw new Error('Espera a que termine la configuración.');
    const key = typeof value.key === 'string' ? value.key.trim() : value.key;
    if (typeof key !== 'string' || !/^[\x21-\x7e]{20,512}$/.test(key))
      throw new Error('Pega una clave de Gemini válida.');
    let model = String(value.model || 'auto');
    if (model !== 'auto' && !/^gemini-[a-zA-Z0-9._-]{1,65}$/.test(model))
      throw new Error('Nombre de modelo no válido.');
    this.mutation = true;
    const controller = new AbortController();
    this.active.add(controller);
    signal = AbortSignal.any([signal, controller.signal]);
    try {
      if (model === 'auto') model = await this.gemini.selectFreeModel(key, signal);
      else await this.gemini.interpret(key, model, 'Ayuda de Localcast', signal);
      signal.throwIfAborted();
      await this.credentials.save(key);
      signal.throwIfAborted();
      this.invalidate();
      await this.savePreferences('gemini', model);
      return await this.status();
    } finally {
      this.mutation = false;
      this.active.delete(controller);
    }
  }
  async disconnect() {
    if (this.mutation) throw new Error('Espera a que termine la configuración.');
    this.mutation = true;
    try {
      this.invalidate();
      await this.savePreferences('basic', this.model);
      await this.credentials.remove();
      return await this.status();
    } finally {
      this.mutation = false;
    }
  }
  async run(value: Record<string, unknown>, signal: AbortSignal): Promise<AssistantReply> {
    const text = question(value.question);
    if (this.busy || this.mutation)
      throw new Error('Hay una consulta en curso. Espera o cancélala.');
    if (this.stopped) throw new Error('El asistente está cerrado.');
    if (value.revision !== this.revision())
      throw new Error('La biblioteca ha cambiado. Vuelve a preguntar.');
    this.sync();
    this.provider.beginBudget();
    this.busy = true;
    const controller = new AbortController();
    this.active.add(controller);
    const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(30000)]),
      revision = this.revision(),
      epoch = this.epoch;
    try {
      let intent: AssistantIntent;
      if (this.mode === 'chrome') intent = validateIntent(value.intent);
      else if (this.mode === 'gemini') {
        const key = await this.credentials.get();
        if (!key) throw new Error('Conecta Gemini o selecciona Búsqueda básica.');
        intent = await this.gemini.interpret(key, this.model, text, combined);
      } else intent = basicIntent(text);
      // Tool access is authorised by the original question, not the model's output.
      if (intent.action === 'external' && !asksExternal(text))
        intent = { ...intent, action: 'outside' };
      if (intent.action === 'rating' && !asksRating(text))
        intent = { ...intent, action: 'outside' };
      if (
        /^(esa|esta|la serie|la pelicula|ella|ese|este|la segunda temporada)$/i.test(
          normalized(intent.query),
        ) &&
        typeof value.contextId === 'string'
      ) {
        const ref =
          this.catalog.series(value.contextId, this.hideAdult()) ||
          this.catalog.get(value.contextId);
        if (
          ref &&
          this.catalog
            .library({ hideAdult: this.hideAdult(), query: ref.name, combineFilters: true })
            .items.some((x) => x.id === ref.id)
        )
          intent.query = ref.name;
      }
      const reply = await this.resolve(
        intent,
        text,
        Math.min(100, Math.max(1, Math.floor(Number(value.page) || 1))),
        combined,
      );
      combined.throwIfAborted();
      if (revision !== this.revision() || epoch !== this.epoch)
        throw new Error('La biblioteca o el modo han cambiado. Vuelve a preguntar.');
      return reply;
    } finally {
      this.busy = false;
      this.active.delete(controller);
    }
  }
  private async resolve(
    intent: AssistantIntent,
    original: string,
    page: number,
    signal: AbortSignal,
  ): Promise<AssistantReply> {
    if (intent.action === 'outside')
      return {
        text: 'Solo puedo ayudarte con el catálogo, la programación y el uso de Localcast.',
        cards: [],
      };
    if (intent.action === 'help')
      return {
        text: 'Busca títulos, consulta temporadas, favoritos o programación. Ver yo reproduce en este equipo; Emitir comparte con tu red. Las valoraciones solo se consultan cuando las pides.',
        cards: [],
      };
    if (intent.action === 'guide') {
      const guide = this.provider.guide(intent, this.hideAdult(), page);
      return {
        ...guide,
        text: guide.total
          ? `${guide.total} ${guide.total === 1 ? 'coincidencia' : 'coincidencias'} en la guía guardada. La cobertura puede ser parcial; consulta su fecha de actualización.`
          : 'No aparece en la guía disponible. Actualízala por canal; puede faltar cobertura o programación actual/futura.',
      };
    }
    const yearMatch = /\b(?:19|20)\d{2}\b/.exec(intent.query);
    const threshold = asksRating(original)
      ? /(?:mas de|superior a|mayor que|al menos)\s+(?:un\s+)?(\d+(?:[.,]\d+)?)/.exec(
          original.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase(),
        )
      : null;
    const query = (yearMatch ? intent.query.replace(yearMatch[0], '').trim() : intent.query)
      .replace(
        /\b(?:con\s+)?(?:m[aá]s de|superior a|mayor que|al menos)\s+(?:un\s+)?\d+(?:[., ]\d+)?(?:\s+(?:de nota|puntos))?\b/gi,
        '',
      )
      .trim();
    const library = this.catalog.library({
      query,
      category: intent.category || (intent.action === 'series' ? 'series' : undefined),
      hideAdult: this.hideAdult(),
      favorites: intent.action === 'favorites',
      combineFilters: true,
      year: yearMatch ? Number(yearMatch[0]) : undefined,
      page,
      limit: 5,
    });
    if (intent.action === 'count')
      return {
        text: `${library.total} contenidos en tu catálogo para esa consulta. Las series se cuentan como títulos, no como episodios.`,
        cards: [],
        total: library.total,
      };
    const cards = library.items.map((item) => ({ item }));
    if (!library.total)
      return {
        text: 'No encuentro coincidencias en tu catálogo. Prueba el título o el nombre del canal.',
        cards: [],
        total: 0,
      };
    if (intent.action === 'series') {
      if (library.total !== 1 || library.items[0].itemType !== 'series')
        return {
          text: '¿Qué serie quieres consultar? Escribe su título completo.',
          cards,
          total: library.total,
        };
      const s = this.catalog.series(library.items[0].id, this.hideAdult())!;
      return {
        text: `${s.name}: ${s.seasonCount} temporadas y ${s.episodeCount} episodios disponibles.`,
        cards: [
          {
            item: s,
            detail: s.seasons
              .map((x) => `T${x.number < 0 ? '?' : x.number}: ${x.count}`)
              .join(' · '),
          },
        ],
      };
    }
    if (intent.action === 'rating' || intent.action === 'external') {
      if (intent.action === 'rating' && threshold) {
        const limit = Number(threshold[1].replace(',', '.'));
        if (limit < 0 || limit > 10)
          return { text: 'Indica una nota mínima entre 0 y 10.', cards: [] };
        const sample = this.catalog.library({
          query,
          category: intent.category === 'series' ? 'series' : 'movies',
          hideAdult: this.hideAdult(),
          combineFilters: true,
          page: 1,
          limit: 25,
        });
        const selected = [];
        for (const item of sample.items) {
          signal.throwIfAborted();
          const meta = await this.provider.metadata(item, this.hideAdult(), signal);
          // Only compare scores with a confirmed scale.
          if (meta?.rating?.includes('/5') && Number(meta.rating.split('/')[0]) * 2 > limit)
            selected.push({ item, rating: meta.rating });
        }
        return {
          text: `Comparadas ${sample.items.length} fichas de ${sample.total} coincidencias: ${selected.length} superan ${limit}/10. Solo uso notas del proveedor con escala confirmada; la muestra puede ser parcial.`,
          cards: selected.slice((page - 1) * 5, page * 5),
          total: selected.length,
        };
      }
      if (!intent.query || library.total !== 1)
        return {
          text: 'Concreta el título y el año para consultar su valoración. No he realizado consultas externas.',
          cards,
          total: library.total,
        };
      const item = library.items[0];
      if (item.category === 'tv')
        return { text: 'Las valoraciones se consultan para películas y series.', cards };
      if (intent.action === 'external') {
        if (this.mode !== 'gemini')
          return {
            text: 'Para buscar una nota en Google, elige y conecta Gemini. Chrome local no tiene búsqueda web.',
            cards,
          };
        if (!/\b(google|imdb|internet|web)\b/.test(normalized(original)))
          return { text: 'Indica qué valoración externa quieres consultar.', cards };
        const key = await this.credentials.get();
        if (!key) throw new Error('Conecta Gemini.');
        const searched = await this.gemini.ratingSearch(
          key,
          this.model,
          `${item.name} (${item.year || 'año no indicado'}) · ${item.category === 'series' ? 'serie' : 'película'}`,
          signal,
        );
        return { ...searched, cards };
      }
      const meta = await this.provider.metadata(item, this.hideAdult(), signal);
      return {
        text: meta?.rating
          ? `${item.name}: ${meta.rating}. No está identificada como nota IMDb.`
          : 'El proveedor no ofrece una valoración útil o no se pudo identificar la ficha con certeza.',
        cards: [{ item, rating: meta?.rating || undefined }],
      };
    }
    return {
      text: `${library.total} ${library.total === 1 ? 'coincidencia' : 'coincidencias'} en tu catálogo.`,
      cards,
      total: library.total,
    };
  }
  async refreshGuide(query: unknown, revision: unknown, signal: AbortSignal) {
    if (this.busy) throw new Error('Espera a que termine la consulta actual.');
    if (revision !== this.revision()) throw new Error('La biblioteca ha cambiado.');
    if (typeof query !== 'string' || query.length > 100)
      throw new Error('Nombre de canal no válido.');
    this.busy = true;
    this.sync();
    this.provider.beginBudget();
    const controller = new AbortController();
    this.active.add(controller);
    try {
      return await this.provider.refresh(
        query,
        this.hideAdult(),
        AbortSignal.any([signal, controller.signal, AbortSignal.timeout(120000)]),
      );
    } finally {
      this.busy = false;
      this.active.delete(controller);
    }
  }
  async close() {
    this.stopped = true;
    this.invalidate();
    while (this.active.size || this.mutation) await new Promise((r) => setTimeout(r, 20));
    this.provider.close();
  }
}
