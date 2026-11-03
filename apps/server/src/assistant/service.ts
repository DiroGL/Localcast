import { createHash } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Catalog, CatalogQuery } from '../../../../packages/catalog/src/index.js';
import {
  asksExternal,
  asksRating,
  channelWebRequest,
  contentWebRequest,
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
import { CompatibleAssistant } from './compatible.js';
import {
  CLOUD_PROVIDERS,
  isCloudProvider,
  validCloudModel,
  type CloudProvider,
} from '../../../../packages/shared/src/assistant-providers.js';
import { ProviderData } from './provider.js';
import {
  cleanContentTitle,
  explicitTitleYear,
} from '../../../../packages/shared/src/content-title.js';
import { identifyContent, preferExactTitle } from './content-resolution.js';

export class AssistantService {
  private mode: AssistantMode = 'basic';
  private model = Gemini.DEFAULT_MODEL;
  private models: Partial<Record<CloudProvider, string>> = {};
  private webProvider: 'gemini' | 'none' = 'none';
  private stores = new Map<CloudProvider, CredentialStore>();
  private active = new Set<AbortController>();
  private busy = false;
  private guideBusy = false;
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
    private compatible = new CompatibleAssistant(),
  ) {
    this.preferences = resolve(directory, 'assistant.json');
    this.credentials = credentials || new CredentialStore(directory);
    for (const id of Object.keys(CLOUD_PROVIDERS) as CloudProvider[])
      this.stores.set(
        id,
        id === 'gemini' ? this.credentials : new CredentialStore(directory, undefined, id),
      );
    this.provider = provider || new ProviderData(resolve(directory, 'assistant.db'), catalog);
  }
  async initialize() {
    try {
      const v = JSON.parse(await readFile(this.preferences, 'utf8'));
      if (['basic', 'chrome'].includes(v.mode) || isCloudProvider(v.mode)) this.mode = v.mode;
      for (const id of Object.keys(CLOUD_PROVIDERS) as CloudProvider[])
        if (typeof v.models?.[id] === 'string' && validCloudModel(v.models[id]))
          this.models[id] = v.models[id];
      if (typeof v.model === 'string' && validCloudModel(v.model)) this.model = v.model;
      if (this.model.startsWith('gemini-') && !this.models.gemini) this.models.gemini = this.model;
      if (isCloudProvider(this.mode)) this.models[this.mode] = this.model;
      this.webProvider = v.webProvider === 'gemini' ? 'gemini' : 'none';
      if (this.model === 'gemini-3.8-flash')
        await this.savePreferences(this.mode, Gemini.DEFAULT_MODEL);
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
    this.provider.setScope(
      this.revision(),
      createHash('sha256')
        .update(this.catalog.getMeta('source') || '')
        .digest('hex'),
    );
  }
  async status(): Promise<AssistantStatus> {
    this.sync();
    return {
      mode: this.mode,
      model: this.model,
      connected: await (
        isCloudProvider(this.mode) ? this.stores.get(this.mode)! : this.credentials
      ).exists(),
      connections: await Promise.all(
        (Object.keys(CLOUD_PROVIDERS) as CloudProvider[]).map(async (provider) => ({
          provider,
          connected: await this.stores.get(provider)!.exists(),
          model: this.models[provider] ?? CLOUD_PROVIDERS[provider].model,
        })),
      ),
      webProvider: this.webProvider,
      revision: this.revision(),
      guide: this.provider.status(this.hideAdult()),
    };
  }
  private async savePreferences(mode: AssistantMode, model: string) {
    const models = { ...this.models, ...(isCloudProvider(mode) ? { [mode]: model } : {}) };
    await writeFile(
      this.preferences + '.tmp',
      JSON.stringify({ mode, model, models, webProvider: this.webProvider }),
      { mode: 0o600 },
    );
    await rename(this.preferences + '.tmp', this.preferences);
    this.mode = mode;
    this.model = model;
    this.models = models;
  }
  async settings(value: Record<string, unknown>) {
    if (!['basic', 'chrome'].includes(String(value.mode)) && !isCloudProvider(value.mode))
      throw new Error('Modo no válido.');
    const selected = value.mode as AssistantMode;
    const model =
      value.model === undefined
        ? isCloudProvider(selected)
          ? this.models[selected] || CLOUD_PROVIDERS[selected].model
          : this.model
        : String(value.model);
    if (!validCloudModel(model)) throw new Error('Nombre de modelo Gemini no válido.');
    if (selected === 'openrouter' && model !== 'openrouter/free' && !model.endsWith(':free'))
      throw new Error('Selecciona openrouter/free o un modelo :free.');
    if (this.mutation) throw new Error('Espera a que termine la configuración.');
    this.mutation = true;
    try {
      const mode = value.mode as AssistantMode;
      if (isCloudProvider(mode) && !(await this.stores.get(mode)!.exists()))
        throw new Error('Conecta primero la clave de ese proveedor.');
      if (value.webProvider !== undefined) {
        if (!['gemini', 'none'].includes(String(value.webProvider)))
          throw new Error('Proveedor web no válido.');
        if (value.webProvider === 'gemini' && !(await this.credentials.exists()))
          throw new Error('Conecta Gemini primero.');
        this.webProvider = value.webProvider as 'gemini' | 'none';
      }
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
      this.webProvider = 'none';
      await this.savePreferences('basic', this.model);
      await this.credentials.remove();
      return await this.status();
    } finally {
      this.mutation = false;
    }
  }
  async connectProvider(value: Record<string, unknown>, signal: AbortSignal) {
    if (!isCloudProvider(value.provider) || value.provider === 'gemini')
      throw new Error('Proveedor no válido.');
    const provider = value.provider;
    const key = typeof value.key === 'string' ? value.key.trim() : '';
    const model = String(value.model || CLOUD_PROVIDERS[provider].model);
    if (!/^[\x21-\x7e]{20,512}$/.test(key) || !validCloudModel(model))
      throw new Error('Revisa la clave y el modelo.');
    if (provider === 'openrouter' && model !== 'openrouter/free' && !model.endsWith(':free'))
      throw new Error('Selecciona openrouter/free o un modelo :free.');
    if (CLOUD_PROVIDERS[provider].paid && value.allowPaid !== true)
      throw new Error('Confirma que aceptas el consumo de la API de pago.');
    if (this.mutation) throw new Error('Espera a que termine la configuración.');
    this.mutation = true;
    const controller = new AbortController();
    this.active.add(controller);
    const combined = AbortSignal.any([signal, controller.signal]);
    try {
      await this.compatible.interpret(provider, key, model, 'Ayuda de Localcast', combined);
      combined.throwIfAborted();
      await this.stores.get(provider)!.save(key);
      this.invalidate();
      await this.savePreferences(provider, model);
      return await this.status();
    } finally {
      this.mutation = false;
      this.active.delete(controller);
    }
  }
  async disconnectProvider(value: Record<string, unknown>) {
    if (!isCloudProvider(value.provider)) throw new Error('Proveedor no válido.');
    if (this.mutation) throw new Error('Espera a que termine la configuración.');
    this.mutation = true;
    try {
      this.invalidate();
      if (value.provider === 'gemini') this.webProvider = 'none';
      await this.stores.get(value.provider)!.remove();
      await this.savePreferences(this.mode === value.provider ? 'basic' : this.mode, this.model);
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
      const localIntent = basicIntent(text);
      if (localIntent.action === 'guide' || (channelWebRequest(text) && !asksRating(text)))
        intent = localIntent;
      else if (this.mode === 'chrome') intent = validateIntent(value.intent);
      else if (this.mode === 'gemini') {
        const key = await this.credentials.get();
        if (!key) throw new Error('Conecta Gemini o selecciona Búsqueda básica.');
        intent = await this.cloud(key, combined, (model) =>
          this.gemini.interpret(key, model, text, combined),
        );
      } else if (isCloudProvider(this.mode)) {
        const key = await this.stores.get(this.mode)!.get();
        if (!key) throw new Error('Conecta la clave de ese proveedor.');
        intent = await this.compatible.interpret(this.mode, key, this.model, text, combined);
      } else intent = basicIntent(text);
      if (intent.action === 'outside' && text.trim().length <= 200) {
        const exact = this.catalog.library({
          query: cleanContentTitle(text),
          exactTitle: text,
          hideAdult: this.hideAdult(),
          limit: 1,
        });
        if (exact.total) intent = { ...intent, action: 'search', query: cleanContentTitle(text) };
      }
      // Tool access is authorised by the original question, not the model's output.
      if (intent.action === 'external' && !asksExternal(text))
        intent = { ...intent, action: 'outside' };
      if (intent.action === 'rating' && !asksRating(text))
        intent = { ...intent, action: 'outside' };
      // The interpreter classifies semantic media questions. Do not override it with
      // a vocabulary allowlist: valid titles, teams and phrasings are open-ended.
      if (
        intent.action === 'guide' &&
        basicIntent(text).action !== 'guide' &&
        !contentWebRequest(text)
      )
        intent = { ...intent, action: 'outside' };
      if (
        (intent.action === 'channel_info' || intent.action === 'web_guide') &&
        channelWebRequest(text) !== intent.action
      )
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
      if (!guide.total && intent.query && this.canSearchWeb()) {
        const web = await this.contentWebSearch(intent.query, 'guide', intent.when, signal);
        return { ...web, text: `No aparece en la guía local. ${web.text}` };
      }
      return {
        ...guide,
        text: guide.total
          ? `${guide.total} ${guide.total === 1 ? 'coincidencia' : 'coincidencias'} en la guía guardada. La cobertura puede ser parcial; consulta su fecha de actualización.`
          : 'No aparece en la guía disponible. Actualízala por canal o selecciona Gemini para buscar en Internet; puede faltar cobertura o programación actual/futura.',
      };
    }
    if (intent.action === 'content_info')
      return this.contentWebSearch(original, 'info', intent.when, signal);
    if (intent.action === 'channel_info' || intent.action === 'web_guide') {
      const resolved = identifyContent(this.catalog, {
        query: intent.query,
        category: 'tv',
        combineFilters: true,
        hideAdult: this.hideAdult(),
      });
      const cards = resolved.item
        ? [{ item: resolved.item }]
        : resolved.alternatives.slice((page - 1) * 5, page * 5).map((item) => ({ item }));
      if (!intent.query || !resolved.item)
        if (intent.query && !resolved.result.total && /\bcanal(?:es)?\b/.test(normalized(original)))
          return this.contentWebSearch(
            intent.query,
            intent.action === 'web_guide' ? 'guide' : 'info',
            intent.when,
            signal,
          );
      if (!intent.query || !resolved.item)
        return {
          text: resolved.result.total
            ? '¿Qué canal quieres consultar? Indica su nombre completo; las versiones de calidad se consideran el mismo canal.'
            : 'No encuentro ese canal en tu catálogo. Indica su nombre.',
          cards,
          total: resolved.alternatives.length,
        };
      if (!this.canSearchWeb())
        return {
          text: 'Para consultar información o programación de canales en Internet, conecta y selecciona Gemini o activa su uso para búsqueda web. La búsqueda normal y la guía guardada siguen siendo locales.',
          cards,
        };
      const key = await this.credentials.get();
      if (!key) throw new Error('Conecta Gemini.');
      const result = await this.cloud(key, signal, (model) =>
        this.gemini.channelSearch(
          key,
          model,
          cleanContentTitle(resolved.item!.name),
          intent.action === 'web_guide' ? 'guide' : 'info',
          intent.when,
          signal,
        ),
      );
      return { ...result, cards };
    }
    const cleanedQuery = cleanContentTitle(intent.query);
    const titleYear = explicitTitleYear(original);
    const possibleYear = /^(?:19|20)\d{2}$/.exec(cleanedQuery);
    const numericTitleExists =
      possibleYear &&
      this.catalog.library({
        query: cleanedQuery,
        exactTitle: cleanedQuery,
        category: intent.category || undefined,
        combineFilters: true,
        hideAdult: this.hideAdult(),
        limit: 1,
      }).total > 0;
    const yearMatch =
      possibleYear &&
      (!numericTitleExists || /\b(?:de|del|ano)\s+(?:19|20)\d{2}\b/.test(normalized(original)))
        ? possibleYear
        : null;
    const threshold = asksRating(original)
      ? /(?:mas de|superior a|mayor que|al menos)\s+(?:un\s+)?(\d+(?:[.,]\d+)?)/.exec(
          original.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase(),
        )
      : null;
    const query = (yearMatch ? '' : cleanedQuery)
      .replace(
        /\b(?:con\s+)?(?:m[aá]s de|superior a|mayor que|al menos)\s+(?:un\s+)?\d+(?:[., ]\d+)?(?:\s+(?:de nota|puntos))?\b/gi,
        '',
      )
      .trim();
    const lookup: CatalogQuery = {
      query,
      category: intent.category || (intent.action === 'series' ? 'series' : undefined),
      hideAdult: this.hideAdult(),
      favorites: intent.action === 'favorites',
      combineFilters: true,
      year: yearMatch ? Number(yearMatch[0]) : undefined,
      page,
      limit: 5,
    };
    const broadSearch =
      intent.action === 'search' &&
      /^(?:busca(?:me|r)?|muestrame|muestra)\b/.test(normalized(original)) &&
      cleanContentTitle(original) === original.trim();
    const library = broadSearch
      ? this.catalog.library(lookup)
      : preferExactTitle(this.catalog, lookup);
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
      const resolved = identifyContent(this.catalog, {
        query,
        category: 'series',
        combineFilters: true,
        hideAdult: this.hideAdult(),
        year: titleYear,
      });
      if (!resolved.item || resolved.item.itemType !== 'series')
        return {
          text: '¿Qué serie quieres consultar? Escribe su título completo.',
          cards,
          total: library.total,
        };
      const s = this.catalog.series(resolved.item.id, this.hideAdult())!;
      return {
        text: `${cleanContentTitle(s.name)}: ${s.seasonCount} temporadas y ${s.episodeCount} episodios disponibles${resolved.result.total > 1 ? ' en esta versión' : ''}.`,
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
      const resolved = identifyContent(this.catalog, {
        query,
        category: intent.category || undefined,
        combineFilters: true,
        hideAdult: this.hideAdult(),
        year: titleYear || (yearMatch ? Number(yearMatch[0]) : undefined),
      });
      if (!intent.query || !resolved.item)
        return {
          text: 'Concreta el título y el año para consultar su valoración. No he realizado consultas externas.',
          cards,
          total: library.total,
        };
      const item = resolved.item;
      if (item.category === 'tv')
        return { text: 'Las valoraciones se consultan para películas y series.', cards };
      if (intent.action === 'external') {
        if (!this.canSearchWeb())
          return {
            text: 'Para buscar una nota en Google, elige y conecta Gemini. Chrome local no tiene búsqueda web.',
            cards,
          };
        if (!/\b(google|imdb|internet|web)\b/.test(normalized(original)))
          return { text: 'Indica qué valoración externa quieres consultar.', cards };
        const key = await this.credentials.get();
        if (!key) throw new Error('Conecta Gemini.');
        const searched = await this.cloud(key, signal, (model) =>
          this.gemini.ratingSearch(
            key,
            model,
            `${cleanContentTitle(item.name)} (${item.year || 'año no indicado'}) · ${item.category === 'series' ? 'serie' : 'película'}`,
            signal,
          ),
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
  private canSearchWeb() {
    return this.mode === 'gemini' || (isCloudProvider(this.mode) && this.webProvider === 'gemini');
  }
  private async cloud<T>(
    key: string,
    signal: AbortSignal,
    task: (model: string) => Promise<T>,
  ): Promise<T> {
    const epoch = this.epoch;
    const current =
      this.mode === 'gemini' ? this.model : this.models.gemini || Gemini.DEFAULT_MODEL;
    const response = await this.gemini.withFallback(key, current, signal, task);
    signal.throwIfAborted();
    if (epoch !== this.epoch || !this.canSearchWeb())
      throw new Error('La configuración ha cambiado. Repite la consulta.');
    if (response.model !== current) {
      if (this.mode === 'gemini') await this.savePreferences('gemini', response.model);
      else {
        this.models.gemini = response.model;
        await this.savePreferences(this.mode, this.model);
      }
    }
    return response.result;
  }
  private async contentWebSearch(
    subject: string,
    kind: 'guide' | 'info',
    when: AssistantIntent['when'],
    signal: AbortSignal,
  ): Promise<AssistantReply> {
    if (!this.canSearchWeb())
      return {
        text: 'Para consultar Internet, conecta Gemini y selecciónalo o activa Usar Gemini para búsqueda web en los ajustes del chat.',
        cards: [],
      };
    const key = await this.credentials.get();
    if (!key) throw new Error('Conecta Gemini.');
    try {
      return await this.cloud(key, signal, (model) =>
        this.gemini.channelSearch(key, model, subject, kind, when, signal, 'content'),
      );
    } catch (error) {
      signal.throwIfAborted();
      return { text: `No se pudo consultar Internet. ${(error as Error).message}`, cards: [] };
    }
  }
  guideProgress() {
    return { ...this.provider.guideProgress, version: this.provider.guideVersion() };
  }
  async maintainGuide(signal: AbortSignal) {
    if (this.guideBusy || this.mutation || this.stopped) return;
    await this.refreshGuide('', this.revision(), signal, { onlyStale: true });
  }
  tvGuide(channel: string, page: number) {
    this.sync();
    return this.provider.tvGuide(this.hideAdult(), channel, page);
  }
  async refreshGuide(
    query: unknown,
    revision: unknown,
    signal: AbortSignal,
    options: { onlyStale?: boolean; channelId?: string } = {},
  ) {
    if (this.guideBusy) throw new Error('La guía ya se está actualizando.');
    if (this.mutation || this.stopped) throw new Error('El asistente no está disponible.');
    if (revision !== this.revision()) throw new Error('La biblioteca ha cambiado.');
    if (typeof query !== 'string' || query.length > 100)
      throw new Error('Nombre de canal no válido.');
    this.guideBusy = true;
    this.sync();
    const controller = new AbortController();
    this.active.add(controller);
    try {
      return await this.provider.refresh(
        query,
        this.hideAdult(),
        AbortSignal.any([signal, controller.signal]),
        options,
      );
    } finally {
      this.guideBusy = false;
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
