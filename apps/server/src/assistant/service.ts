import { createHash } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  adultLabel,
  type Catalog,
  type CatalogQuery,
} from '../../../../packages/catalog/src/index.js';
import {
  asksExternal,
  asksRating,
  catalogOverview,
  recommends,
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
import { Artwork, type ArtworkItem } from './artwork.js';
import {
  cleanContentTitle,
  explicitTitleYear,
} from '../../../../packages/shared/src/content-title.js';
import { identifyContent, preferExactTitle } from './content-resolution.js';

type ArtworkSource = {
  id: string;
  name: string;
  category?: string;
  group?: string;
  year?: number | null;
  logo?: string | null;
  poster?: string | null;
};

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
  private artworkLookup: Artwork;
  private preferences: string;
  constructor(
    private catalog: Catalog,
    directory: string,
    private hideAdult: () => boolean,
    private gemini = new Gemini(),
    credentials?: CredentialStore,
    provider?: ProviderData,
    private compatible = new CompatibleAssistant(),
    artwork?: Artwork,
  ) {
    this.preferences = resolve(directory, 'assistant.json');
    // Pictures looked up on the Internet are off in tests, and LOCALCAST_ARTWORK=0 turns them off.
    this.artworkLookup =
      artwork ||
      new Artwork(resolve(directory, 'artwork.db'), {
        enabled: process.env.LOCALCAST_TEST !== '1' && process.env.LOCALCAST_ARTWORK !== '0',
        country: process.env.LOCALCAST_ARTWORK_COUNTRY,
      });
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
      if (catalogOverview(text)) {
        const hide = this.hideAdult();
        const stats = this.catalog.stats(hide);
        const groups = this.catalog
          .groups(hide)
          .filter((group) => !localIntent.category || group.category === localIntent.category)
          .sort((a, b) => b.count - a.count)
          .slice(0, 5)
          .map((g) => `${g.name} (${g.count})`);
        const { tv, movies, series } = stats.categories;
        return {
          text:
            `Tu catálogo tiene ${tv} ${tv === 1 ? 'canal' : 'canales'}, ${movies} ${movies === 1 ? 'película' : 'películas'} y ${series} ${series === 1 ? 'serie' : 'series'} con ${stats.episodes} ${stats.episodes === 1 ? 'episodio' : 'episodios'}. Favoritos: ${stats.favorites}. Grupos: ${stats.groups}.` +
            (groups.length
              ? ' Grupos más grandes' +
                (localIntent.category ? ' de la categoría consultada' : '') +
                ': ' +
                groups.join(', ') +
                '.'
              : ''),
          cards: [],
        };
      }
      try {
        if (
          (localIntent.action === 'guide' &&
            /\b(echan|ponen|emiten|partidos?|catch up|epg|que hay|programacion de|guia de|horario de|a que hora)\b/.test(
              normalized(text),
            )) ||
          (this.mode === 'chrome' && !value.intent)
        )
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
        } else intent = localIntent;
      } catch (error) {
        combined.throwIfAborted();
        if (!['count', 'favorites', 'series', 'search', 'guide'].includes(localIntent.action))
          throw error;
        intent = localIntent;
      }
      if (
        recommends(text) &&
        (intent.category ||
          localIntent.category ||
          /\b(que puedo ver|que me recomiendas ver|algo para ver|catalogo)\b/.test(
            normalized(text),
          )) &&
        !asksRating(text)
      ) {
        intent = {
          ...intent,
          action: 'search',
          category: intent.category || localIntent.category || 'movies',
          query: intent.query || localIntent.query,
        };
      }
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
      // An explicit external score request must not be downgraded to a provider score.
      if (asksExternal(text) && localIntent.action === 'external')
        intent = { ...intent, action: 'external', query: intent.query || localIntent.query };
      if (intent.action === 'external' && !asksExternal(text)) intent = localIntent;
      if (intent.action === 'rating' && !asksRating(text)) intent = localIntent;
      // The interpreter classifies semantic media questions. Do not override it with
      // a vocabulary allowlist: valid titles, teams and phrasings are open-ended.
      // Guide/media questions can be identified semantically by any configured
      // interpreter; they do not need the exact words "Internet" or "programación".
      if (intent.action === 'outside' && !intent.answer?.trim() && localIntent.action !== 'outside')
        intent = localIntent;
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
        text:
          intent.answer?.trim() ||
          (this.mode === 'basic' || this.mode === 'chrome'
            ? 'Para preguntas generales, activa la IA de Chrome o conecta un proveedor en Configurar asistente. La búsqueda básica consulta tu catálogo.'
            : 'El modelo no ha devuelto una respuesta. Prueba otra conexión en Configurar asistente.'),
        cards: [],
      };
    if (intent.action === 'help')
      return {
        text: 'Prueba «Analiza mi catálogo», «Busca Matrix» o «Qué ponen en La 1». Con una IA activa puedes preguntar sobre cualquier tema. Ver yo reproduce en este equipo y Emitir comparte con tu red.',
        cards: [],
      };
    if (intent.action === 'guide') {
      const explicitCatchup = /\bcatch\s*up\b/i.test(original);
      let guide = this.provider.guide(intent, this.hideAdult(), page, explicitCatchup);
      let archived = explicitCatchup;
      if (!guide.total && intent.query && !explicitCatchup && intent.when === 'now') {
        guide = this.provider.guide(intent, this.hideAdult(), page, true);
        archived = guide.total > 0;
      }
      if (!guide.total && intent.query) {
        const web = await this.contentWebSearch(intent.query, 'guide', intent.when, signal);
        return { ...web, text: `No aparece en la guía local. ${web.text}` };
      }
      return {
        ...guide,
        text: guide.total
          ? `${guide.total} ${guide.total === 1 ? 'coincidencia' : 'coincidencias'} en ${archived ? 'Catch up' : 'la guía guardada'}. La cobertura puede ser parcial; consulta su fecha de actualización.`
          : 'No aparece en la guía disponible. Actualízala por canal o selecciona Gemini para buscar en Internet; puede faltar cobertura o programación actual/futura.',
      };
    }
    if (intent.action === 'content_info') {
      const match =
        intent.query &&
        preferExactTitle(this.catalog, {
          query: intent.query,
          hideAdult: this.hideAdult(),
          category: intent.category || undefined,
          combineFilters: true,
          page,
          limit: 5,
        });
      const cards = match ? match.items.map((item) => ({ item })) : [];
      const wantsWeb = /\b(internet|web|google|plataforma|estreno|horario)\b/.test(
        normalized(original),
      );
      const local = cards.length
        ? `En tu catálogo: ${cards.map((c) => c.item.name).join(', ')}.`
        : '';
      if (
        !wantsWeb &&
        (intent.answer?.trim() || (local && /\bdonde (puedo )?ver\b/.test(normalized(original))))
      )
        return {
          text: [local, intent.answer?.trim()].filter(Boolean).join(' '),
          cards,
          total: (match && match.total) || undefined,
        };
      const web = await this.contentWebSearch(original, 'info', intent.when, signal);
      return {
        ...web,
        text: [local, web.text].filter(Boolean).join(' '),
        cards,
        total: (match && match.total) || undefined,
      };
    }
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
      const result = await this.contentWebSearch(
        cleanContentTitle(resolved.item!.name),
        intent.action === 'web_guide' ? 'guide' : 'info',
        intent.when,
        signal,
        true,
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
      sort: recommends(original) ? 'year' : undefined,
      favorites:
        intent.action === 'favorites' ||
        (intent.action === 'count' && /\bfavorit[oa]s?\b/.test(normalized(original))),
      combineFilters: true,
      year: yearMatch ? Number(yearMatch[0]) : undefined,
      page,
      limit: 5,
    };
    const recommendation = recommends(original) && intent.action === 'search';
    const broadSearch =
      intent.action === 'search' &&
      /^(?:busca(?:me|r)?|muestrame|muestra)\b/.test(normalized(original)) &&
      cleanContentTitle(original) === original.trim();
    const library =
      broadSearch || recommendation
        ? this.catalog.library(lookup)
        : preferExactTitle(this.catalog, lookup);
    if (intent.action === 'count')
      return {
        text: `Hay ${library.total} ${library.total === 1 ? 'resultado' : 'resultados'} en tu catálogo. Las series se cuentan por título.`,
        cards: [],
        total: library.total,
      };
    const cards = library.items.map((item) => ({ item }));
    if (!library.total && intent.action === 'external')
      return this.contentWebSearch(query, 'rating', intent.when, signal);
    if (!library.total)
      return {
        text: 'No encuentro coincidencias en tu catálogo. Prueba el título o el nombre del canal.',
        cards: [],
        total: 0,
      };
    if (recommendation)
      return {
        text: `Encontré ${library.total} ${library.total === 1 ? 'opción' : 'opciones'} en tu catálogo. ${library.items.map((i) => i.name).join(', ')}.`,
        cards,
        total: library.total,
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
        const searched = await this.contentWebSearch(
          `${cleanContentTitle(item.name)} (${item.year || 'año no indicado'}) · ${item.category === 'series' ? 'serie' : 'película'}`,
          'rating',
          intent.when,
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
    if (epoch !== this.epoch) throw new Error('La configuración ha cambiado. Repite la consulta.');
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
    kind: 'guide' | 'info' | 'rating',
    when: AssistantIntent['when'],
    signal: AbortSignal,
    channelOnly = false,
  ): Promise<AssistantReply> {
    const candidates: CloudProvider[] = [
      ...new Set<CloudProvider>([
        ...(isCloudProvider(this.mode) && this.mode !== 'opencode' ? [this.mode] : []),
        'gemini',
        'groq',
      ]),
    ];
    let last: AssistantReply | undefined;
    for (const provider of candidates) {
      const key = await this.stores.get(provider)!.get();
      if (!key) continue;
      signal.throwIfAborted();
      try {
        const result =
          provider === 'gemini'
            ? await this.cloud(key, signal, (model) =>
                kind === 'rating'
                  ? this.gemini.ratingSearch(key, model, subject, signal)
                  : this.gemini.channelSearch(
                      key,
                      model,
                      subject,
                      kind,
                      when,
                      signal,
                      channelOnly ? 'channel' : 'content',
                    ),
              )
            : await this.compatible.search(
                provider as 'groq' | 'openrouter' | 'openai' | 'claude',
                key,
                this.models[provider] || CLOUD_PROVIDERS[provider].model,
                subject,
                kind,
                when,
                signal,
              );
        signal.throwIfAborted();
        if (result.sources?.length) return result;
        last = result;
      } catch (error) {
        signal.throwIfAborted();
        last = { text: `No se pudo consultar Internet. ${(error as Error).message}`, cards: [] };
      }
    }
    return (
      last || {
        text: 'Para buscar en Internet, guarda una clave con acceso web en Configurar asistente (por ejemplo Gemini o Groq). No hay ninguna conexión web disponible.',
        cards: [],
      }
    );
  }
  /**
   * The provider's own poster of each series, from what is already saved. Nothing is asked of
   * the provider, so a page of the catalogue comes with the picture it will end up showing.
   */
  cachedPosters(items: { id: string; itemType?: string }[]) {
    const posters: Record<string, string> = Object.create(null);
    try {
      this.sync();
      for (const item of items) {
        if (item.itemType !== 'series') continue;
        const series = this.catalog.series(item.id, this.hideAdult());
        const cover = series && this.provider.cachedMetadata(series, this.hideAdult())?.cover;
        if (cover) posters[item.id] = cover;
      }
    } catch {
      /* The pictures of the catalogue are an extra: whatever fails, the page still comes. */
    }
    return posters;
  }
  private artworkItems(items: ArtworkSource[]) {
    return items.flatMap((item): ArtworkItem[] => {
      // Only what has no picture, and nothing adult is ever sent to the Internet.
      if (
        !['tv', 'movies', 'series'].includes(String(item.category)) ||
        item.logo ||
        adultLabel(item.name + ' ' + (item.group ?? ''))
      )
        return [];
      return [
        {
          id: item.id,
          name: item.name,
          group: item.group,
          year: item.year,
          category: item.category as ArtworkItem['category'],
        },
      ];
    });
  }
  /**
   * What is already known of the cards that came without a picture: the one found on the
   * Internet, or an empty text when there is none to be had.
   */
  cachedArtwork(items: ArtworkSource[]) {
    try {
      return this.artworkLookup.known(this.artworkItems(items.filter((item) => !item.poster)));
    } catch {
      return Object.create(null) as Record<string, string>;
    }
  }
  /**
   * Looks up, away from the page, the pictures of cards that have none. The page asks once its
   * cards are shown, so it never waits for this.
   */
  async artwork(value: Record<string, unknown>, signal: AbortSignal) {
    if (
      !Array.isArray(value.ids) ||
      value.ids.length > 24 ||
      value.ids.some((id) => typeof id !== 'string' || id.length > 160)
    )
      throw new Error('Consulta de imágenes no válida.');
    this.sync();
    const found = (value.ids as string[]).flatMap((id) => {
      const raw = this.catalog.series(id, this.hideAdult()) || this.catalog.get(id);
      return raw ? [raw] : [];
    });
    const items = this.artworkItems(found.filter((raw) => !raw.logo));
    const posters = await this.artworkLookup.resolve(
      items,
      AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    );
    return { posters };
  }
  async ratings(value: Record<string, unknown>, signal: AbortSignal) {
    if (
      !Array.isArray(value.ids) ||
      value.ids.length > 100 ||
      value.ids.some((id) => typeof id !== 'string' || id.length > 160)
    )
      throw new Error('Consulta de valoraciones no válida.');
    this.sync();
    const epoch = this.epoch;
    const revision = this.revision();
    const controller = new AbortController();
    this.active.add(controller);
    const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(30000)]);
    try {
      return await this.provider.withBudget(async () => {
        const ratings: Record<string, string | null> = Object.create(null);
        const posters: Record<string, string> = Object.create(null);
        for (const id of new Set(value.ids as string[])) {
          combined.throwIfAborted();
          const series = this.catalog.series(id, this.hideAdult());
          const channel = series ? null : this.catalog.get(id);
          const raw = series || channel;
          if (
            !raw ||
            raw.category === 'tv' ||
            (this.hideAdult() && adultLabel(raw.name + ' ' + raw.group))
          )
            continue;
          const item = series || { ...channel!, itemType: 'channel' as const };
          try {
            const meta = await this.provider.metadata(item, this.hideAdult(), combined);
            ratings[id] = meta?.rating || null;
            if (series && meta?.cover) posters[id] = meta.cover;
          } catch {
            combined.throwIfAborted();
            ratings[id] = null;
          }
        }
        if (epoch !== this.epoch || revision !== this.revision())
          throw new Error('La biblioteca ha cambiado.');
        return { ratings, posters };
      });
    } finally {
      this.active.delete(controller);
    }
  }
  async details(value: Record<string, unknown>, signal: AbortSignal) {
    const id = value.id;
    if (typeof id !== 'string' || id.length > 160) throw new Error('Consulta de ficha no válida.');
    this.sync();
    const epoch = this.epoch;
    const revision = this.revision();
    const series = this.catalog.series(id, this.hideAdult());
    const channel = series ? null : this.catalog.get(id);
    const raw = series || channel;
    if (
      !raw ||
      raw.category === 'tv' ||
      (this.hideAdult() && adultLabel(raw.name + ' ' + raw.group))
    )
      return { details: null };
    const item = series || { ...channel!, itemType: 'channel' as const };
    const controller = new AbortController();
    this.active.add(controller);
    const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(30000)]);
    try {
      const details = await this.provider.withBudget(() =>
        this.provider.details(item, this.hideAdult(), combined),
      );
      if (epoch !== this.epoch || revision !== this.revision())
        throw new Error('La biblioteca ha cambiado.');
      return { details };
    } finally {
      this.active.delete(controller);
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
    // A background hourly refresh must not prevent a user from requesting a
    // manual refresh. Queue the request until the current refresh completes.
    while (this.guideBusy) {
      signal.throwIfAborted();
      if (this.stopped) throw new Error('El asistente no está disponible.');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    signal.throwIfAborted();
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
    this.artworkLookup.close();
  }
}
