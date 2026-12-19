import '../favorite-categories.css';
import { CATEGORY_ICONS } from '../lib/catalog-icons.js';
import type { AssistantReply } from '../../../../packages/shared/src/assistant.js';
import { useEffect, useRef, useState } from 'react';
import {
  Search,
  ChevronRight,
  ChevronLeft,
  Import,
  X,
  LoaderCircle,
  AlertCircle,
  ArrowLeft,
  Star,
  CalendarDays,
} from 'lucide-react';
import type {
  Category,
  CatalogStats,
  CatalogSort,
  LibraryPage,
  CatalogPage,
  SeriesDetail,
  SeriesCard,
  Channel,
} from '../../../../packages/shared/src/index.js';
import { CATEGORY_LABELS } from '../../../../packages/shared/src/index.js';
import { get } from '../lib/api.js';
import { number, folderLabel } from '../lib/text.js';
import { CatalogImage } from './CatalogImage.js';
import { TvGuideBrowser } from './TvGuideBrowser.js';
import { preloadTvGuide, checkTvGuideUpdates, useTvGuideSnapshot } from '../lib/tv-guide-cache.js';
import { providerPoster, useProviderRatings } from '../lib/provider-ratings.js';
import { useArtwork } from '../lib/artwork.js';
import { keepPicture, thumbnailUrl } from '../lib/images.js';
import { ChannelCard } from './ChannelCard.js';
import { useCatalogLayout } from '../lib/use-catalog-layout.js';
import { TitleBackdrop, TitleDialog, TitleSheet } from './TitleSheet.js';
import { prefetchTitleDetails, useTitleDetails } from '../lib/title-details.js';

export interface LibraryLocation {
  category: Category;
  group: string;
  seriesId?: string;
  season?: number;
}
// What was already on screen, so going back to it does not wait for the server. It is asked
// for again all the same, and the keys carry the revision of the catalogue they came from.
const KEPT = 60;
const kept = new Map<string, LibraryPage | SeriesDetail>();
function keep(key: string, value: LibraryPage | SeriesDetail) {
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
}
function seasonLabel(number: number) {
  return number === -1 ? 'Sin temporada' : number === 0 ? 'Especiales' : `Temporada ${number}`;
}
function initialSort(): CatalogSort {
  try {
    const stored = localStorage.getItem('localcast-catalog-sort');
    if (stored && ['name-asc', 'name-desc', 'source', 'recent', 'year'].includes(stored))
      return stored as CatalogSort;
  } catch {}
  return 'name-asc';
}
interface Props {
  assistantResults?: { reply: AssistantReply; query: string; id: number } | null;
  onClearAssistant?: () => void;
  location: LibraryLocation;
  favorites: boolean;
  stats: CatalogStats | null;
  revision: number;
  importing: boolean;
  importError: string | null;
  disabled: boolean;
  localDisabled: boolean;
  selectedId: string | null;
  live: boolean;
  onNavigate: (location: LibraryLocation) => void;
  onEmit: (channel: Channel) => void;
  onWatch: (channel: Channel) => void;
  onFavorite: (item: Pick<Channel, 'id' | 'favorite'>) => void;
  onSettings: () => void;
}
export function LibraryBrowser(props: Props) {
  const { favorites, revision, onNavigate } = props;
  const [favoriteCategory, setFavoriteCategory] = useState<Category>('tv');
  const location: LibraryLocation = favorites ? { category: favoriteCategory, group: '' } : props.location;
  const [query, setQuery] = useState(''),
    [search, setSearch] = useState(''),
    [sort, setSort] = useState<CatalogSort>(initialSort);
  const { root, columns, pageSize, page, setPage } = useCatalogLayout();
  const [data, setData] = useState<LibraryPage | null>(null),
    [series, setSeries] = useState<SeriesDetail | null>(null),
    [error, setError] = useState('');
  const [guideSelection, setGuideSelection] = useState<string | null>(null);
  const guideSnapshot = useTvGuideSnapshot();
  const guideChannels =
    guideSnapshot.data?.channels.filter((c) => c.programmes > 0).map((c) => c.id) || [];
  // The whole guide is some 17 MB that the server prepares in one go, holding every other
  // request meanwhile. Only where it is used, and once the catalogue is already on screen.
  const guideWanted = (location.category === 'tv' || favorites) && !props.importing;
  const catalogueShown = data !== null;
  useEffect(() => {
    if (!guideWanted || !catalogueShown) return;
    const first = setTimeout(() => void preloadTvGuide(revision), 400);
    const timer = setInterval(() => void checkTvGuideUpdates(revision), 60000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [revision, guideWanted, catalogueShown]);
  useEffect(() => {
    setGuideSelection(null);
  }, [location.category, favorites]);
  const input = useRef<HTMLInputElement>(null);
  const previousRequest = useRef('');
  const global = Boolean(search.trim()) || !!props.assistantResults;
  useEffect(() => {
    if (props.assistantResults) setPage(1);
  }, [props.assistantResults]);
  const seasonsView =
    !global && !favorites && Boolean(location.seriesId) && location.season === undefined;
  const episodesView =
    !global && !favorites && Boolean(location.seriesId) && location.season !== undefined;
  const rootTitle = favorites ? 'Favoritos' : CATEGORY_LABELS[location.category];
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query);
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    setQuery('');
    setSearch('');
    setPage(1);
  }, [location.category, location.group, location.seriesId, location.season, favorites]);
  useEffect(() => {
    try {
      localStorage.setItem('localcast-catalog-sort', sort);
    } catch {}
  }, [sort]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        event.key === '/' &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement)
      ) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  useEffect(() => {
    if (!location.seriesId) {
      setSeries(null);
      return;
    }
    const key = `${revision}:series:${location.seriesId}`;
    const saved = kept.get(key) as SeriesDetail | undefined;
    setSeries((current) => saved ?? (current?.id === location.seriesId ? current : null));
    const abort = new AbortController();
    get<SeriesDetail>(`/api/series/${location.seriesId}`, abort.signal)
      .then((result) => {
        keep(key, result);
        setSeries(result);
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setError(error.message);
      });
    return () => abort.abort();
  }, [location.seriesId, revision]);
  useEffect(() => {
    setError('');
    const requestKey = JSON.stringify([
      location,
      favorites,
      search,
      page,
      pageSize,
      sort,
      props.assistantResults,
    ]);
    const changed = previousRequest.current !== requestKey;
    previousRequest.current = requestKey;
    if (seasonsView || !pageSize) {
      if (changed) setData(null);
      return;
    }
    const abort = new AbortController();
    const params = new URLSearchParams({
      q: search,
      page: String(page),
      limit: String(pageSize),
      sort,
      favorites: favorites ? '1' : '0',
    });
    params.set('category', location.category);
    if (location.group) params.set('group', location.group);
    if (location.seriesId) params.set('series', location.seriesId);
    if (location.season !== undefined) params.set('season', String(location.season));
    const path = episodesView ? '/api/catalog' : '/api/library';
    const key = `${revision}:${path}?${params}`;
    if (props.assistantResults) {
      const items = props.assistantResults.reply.cards.map((c) =>
        'itemType' in c.item ? c.item : { ...c.item, itemType: 'channel' as const },
      );
      setData({ items, total: items.length, page: 1, pages: 1, globalSearch: true });
      return () => abort.abort();
    }
    if (changed) setData((kept.get(key) as LibraryPage | undefined) ?? null);
    get<LibraryPage | CatalogPage>(`${path}?${params}`, abort.signal)
      .then((result) => {
        if (result.page > result.pages) {
          setPage(result.pages);
          return;
        }
        const shown: LibraryPage = episodesView
          ? {
              ...result,
              items: (result as CatalogPage).items.map((item) => ({
                ...item,
                itemType: 'channel' as const,
              })),
              globalSearch: false,
            }
          : (result as LibraryPage);
        keep(key, shown);
        setData(shown);
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setError(error.message);
      });
    return () => abort.abort();
  }, [
    props.assistantResults,
    location.category,
    location.group,
    location.seriesId,
    location.season,
    favorites,
    search,
    page,
    pageSize,
    setPage,
    sort,
    revision,
    seasonsView,
    episodesView,
  ]);
  const providerRatings = useProviderRatings(
    (data?.items || []).filter((item) => item.category !== 'tv').map((item) => item.id),
    revision,
    props.importing,
  );
  // Pictures from the Internet for the cards whose list brings none, asked for in the background.
  const artwork = useArtwork(data?.items || [], revision, props.importing);
  const sheetSeries = (seasonsView || episodesView) && series?.id === location.seriesId && series;
  const seriesSheet = useTitleDetails(
    sheetSeries ? sheetSeries.id : null,
    revision,
    props.importing,
  );
  const [film, setFilm] = useState<{ channel: Channel; playable: boolean } | null>(null);
  useEffect(() => setFilm(null), [location.category, location.group, location.seriesId, favorites]);
  // The star of the open sheet follows the catalogue.
  const openFilm =
    film &&
    ((data?.items.find((item) => item.id === film.channel.id) as Channel | undefined) ??
      film.channel);
  const shownFilm = openFilm && {
    ...openFilm,
    poster: openFilm.poster ?? artwork(openFilm.id),
  };
  // The sheet of a series shows the very picture of the card that opened it.
  const seriesPicture = sheetSeries
    ? keepPicture(revision + ':' + sheetSeries.id, sheetSeries.poster, sheetSeries.logo)
    : undefined;
  const seriesImage =
    sheetSeries && seriesPicture
      ? thumbnailUrl(seriesPicture, seriesPicture === sheetSeries.logo ? 'series' : 'movies')
      : null;
  const title = global
    ? props.assistantResults
      ? 'Resultados del asistente'
      : favorites ? 'Resultados en favoritos' : 'Resultados en todo el catálogo'
    : location.seriesId
      ? (series?.name ?? 'Cargando serie…')
      : location.group
        ? folderLabel(location.group)
        : rootTitle;
  const subtitle = global
    ? favorites ? 'Buscando en tus favoritos de esta categoría.' : 'Buscando en TV, Series y Películas, en todas sus carpetas.'
    : episodesView
      ? seasonLabel(location.season!)
      : seasonsView
        ? 'Elige una temporada para ver sus episodios.'
        : favorites
          ? 'Tus canales, películas y series completas guardadas.'
          : location.category === 'series'
            ? 'Abre una serie y elige su temporada y episodio.'
            : location.category === 'movies'
              ? 'Todas tus películas, organizadas por carpetas.'
              : 'Canales en directo, organizados por país y temática.';
  const goRoot = () => onNavigate({ category: location.category, group: '' });
  const clearSearch = () => {
    props.onClearAssistant?.();
    setQuery('');
    setSearch('');
    setPage(1);
  };
  const displayedSeasons = [...(series?.seasons ?? [])].sort((a, b) =>
    a.number === -1
      ? 1
      : b.number === -1
        ? -1
        : (a.number - b.number) * (sort === 'name-desc' ? -1 : 1),
  );
  return (
    <div className="library-browser" ref={root}>
      {guideSelection !== null && (
        <TvGuideBrowser channel={guideSelection} onClose={() => setGuideSelection(null)} />
      )}
      {film && shownFilm && (
        <TitleDialog
          channel={shownFilm}
          revision={revision}
          importing={props.importing}
          rating={providerRatings[shownFilm.id]}
          disabled={props.disabled || !film.playable || shownFilm.id === props.selectedId}
          localDisabled={props.localDisabled || !film.playable}
          onWatch={() => props.onWatch(shownFilm)}
          onEmit={() => props.onEmit(shownFilm)}
          onFavorite={() => {
            props.onFavorite(shownFilm);
            setFilm({
              ...film,
              channel: { ...shownFilm, favorite: !shownFilm.favorite },
            });
          }}
          onClose={() => setFilm(null)}
        />
      )}
      <div className={`page-heading library-hero ${sheetSeries ? 'title-hero' : ''}`}>
        {sheetSeries ? (
          <>
            <TitleBackdrop
              details={seriesSheet.details}
              picture={seriesImage}
              loading={seriesSheet.loading}
            />
            <TitleSheet
              key={sheetSeries.id}
              heading={<h1>{title}</h1>}
              picture={seriesImage}
              year={sheetSeries.year}
              facts={[
                episodesView
                  ? seasonLabel(location.season!)
                  : sheetSeries.seasonCount === 1
                    ? '1 temporada'
                    : `${sheetSeries.seasonCount} temporadas`,
              ]}
              details={seriesSheet.details}
              loading={seriesSheet.loading}
              compact={episodesView}
            />
          </>
        ) : (
          <div>
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
        )}
        <div className="heading-actions">
          {props.importing && (
            <span
              className="catalog-update-indicator"
              role="status"
              aria-label="Actualizando catálogo"
              title="Actualizando catálogo"
              tabIndex={0}
            >
              <LoaderCircle size={18} className="spin" aria-hidden="true" />
            </span>
          )}
          {location.category === 'tv' && !favorites && (
            <button
              className="secondary compact"
              disabled={!guideSnapshot.data}
              title={
                guideSnapshot.error ||
                (!guideSnapshot.data ? 'Preparando la copia local de la guía…' : 'Ver guía')
              }
              onClick={() => setGuideSelection('')}
            >
              <CalendarDays size={16} />
              {guideSnapshot.data ? 'Ver guía' : 'Preparando guía…'}
            </button>
          )}
          {series && location.seriesId && !global && !favorites && (
            <button className="secondary compact" onClick={() => props.onFavorite(series)}>
              <Star size={16} fill={series.favorite ? 'currentColor' : 'none'} />
              {series.favorite ? 'Quitar serie de favoritos' : 'Añadir serie a favoritos'}
            </button>
          )}
          <button
            className="secondary compact"
            onClick={props.onSettings}
            title="Importar o actualizar lista"
          >
            <Import size={16} />
            <span>Gestionar lista</span>
          </button>
        </div>
      </div>
      {guideSnapshot.error && location.category === 'tv' && (
        <p className="notice error" role="alert">
          {guideSnapshot.error}
        </p>
      )}
      {props.importError && (
        <div className="notice error">
          <AlertCircle size={17} />
          <span>{props.importError}</span>
        </div>
      )}
      <div className="catalog-tools">
        <label className="main-search">
          <Search size={19} />
          <input
            ref={input}
            type="search"
            value={props.assistantResults ? props.assistantResults.query : query}
            onChange={(event) => {
              props.onClearAssistant?.();
              setQuery(event.target.value);
            }}
            placeholder="¿Qué quieres ver hoy?"
            aria-label="Buscar contenido"
          />
          <kbd>/</kbd>
        </label>
      </div>
      {favorites && (
        <nav className="favorite-categories" aria-label="Categorías de favoritos">
          {(['tv', 'series', 'movies'] as Category[]).map((category) => {
            const Icon = CATEGORY_ICONS[category];
            return (
            <button
              key={category}
              className={`favorite-category favorite-category-${category}`}
              aria-pressed={favoriteCategory === category}
              onClick={() => setFavoriteCategory(category)}
            >
              <span className="favorite-category-icon" aria-hidden="true"><Icon size={26} strokeWidth={1.6} /></span>
              <span className="favorite-category-copy">
                <strong>{CATEGORY_LABELS[category]}</strong>

              </span>
              <span className="favorite-category-indicator" aria-hidden="true" />
            </button>
            );
          })}
        </nav>
      )}
      <div className="library-toolbar">
        <div className="library-path">
          {global ? (
            <>
              <Search size={14} />
              <span>Todo el catálogo</span>
              <button className="text-button" onClick={clearSearch}>
                <X size={13} />
                Limpiar búsqueda
              </button>
            </>
          ) : (
            <>
              {(location.group || location.seriesId) && (
                <button onClick={goRoot}>{rootTitle}</button>
              )}
              {location.group && (
                <>
                  <ChevronRight size={12} />
                  <button
                    onClick={() =>
                      onNavigate({ category: location.category, group: location.group })
                    }
                  >
                    {folderLabel(location.group)}
                  </button>
                </>
              )}
              {location.seriesId && (
                <>
                  <ChevronRight size={12} />
                  <button onClick={() => onNavigate({ ...location, season: undefined })}>
                    {series?.name ?? 'Serie'}
                  </button>
                </>
              )}
              {location.season !== undefined && (
                <>
                  <ChevronRight size={12} />
                  <span>{seasonLabel(location.season)}</span>
                </>
              )}
            </>
          )}
        </div>
        <label className="content-sort">
          Ordenar
          <select
            aria-label="Ordenar contenido"
            value={seasonsView && sort !== 'name-desc' ? 'name-asc' : sort}
            onChange={(event) => {
              setSort(event.target.value as CatalogSort);
              setPage(1);
            }}
          >
            <option value="name-asc">
              {episodesView
                ? 'Episodio: menor a mayor'
                : seasonsView
                  ? 'Temporada: menor a mayor'
                  : 'Nombre: A–Z'}
            </option>
            <option value="name-desc">
              {episodesView
                ? 'Episodio: mayor a menor'
                : seasonsView
                  ? 'Temporada: mayor a menor'
                  : 'Nombre: Z–A'}
            </option>
            {!seasonsView && (
              <>
                <option value="source">Orden de la lista</option>
                <option value="recent">Últimos de la lista</option>
                <option value="year">Año más reciente</option>
              </>
            )}
          </select>
        </label>
      </div>
      {error ? (
        <div className="notice error">
          <AlertCircle size={17} />
          <span>{error}</span>
        </div>
      ) : seasonsView ? (
        <>
          <div className="results-heading">
            <div>
              <h2>Temporadas</h2>
              <span>{number(series?.episodeCount ?? 0)} episodios</span>
            </div>
            <button
              className="text-button"
              onClick={() => onNavigate({ category: location.category, group: location.group })}
            >
              <ArrowLeft size={13} />
              Volver a series
            </button>
          </div>
          {!series ? (
            <div className="empty-state">
              <LoaderCircle className="spin" size={30} />
              <p>Cargando temporadas…</p>
            </div>
          ) : (
            <div className="season-grid">
              {displayedSeasons.map((season) => (
                <button
                  key={season.number}
                  className="season-card"
                  onClick={() => onNavigate({ ...location, season: season.number })}
                >
                  <span className="season-number">
                    {season.number < 0 ? '?' : String(season.number).padStart(2, '0')}
                  </span>
                  <span>
                    <strong>{seasonLabel(season.number)}</strong>
                    <small>{number(season.count)} episodios</small>
                  </span>
                  <ChevronRight size={18} />
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="results-heading">
            <div>
              <h2>
                {global
                  ? 'Resultados de búsqueda'
                  : episodesView
                    ? 'Episodios'
                    : favorites
                      ? 'Tus favoritos'
                      : location.category === 'series'
                        ? 'Series disponibles'
                        : location.category === 'movies'
                          ? 'Películas disponibles'
                          : 'Canales disponibles'}
              </h2>
              <span role={data?.localSearch ? 'status' : undefined}>
                {number(data?.total ?? 0)} resultados
                {data?.localSearch &&
                  ` · ${number(data.localSearch.direct)} directos · ${number(data.localSearch.related)} relacionados`}
              </span>
            </div>
            {!global && location.group && !location.seriesId && (
              <button className="text-button" onClick={goRoot}>
                <X size={13} />
                Quitar carpeta
              </button>
            )}
          </div>
          {!data ? (
            <div className="empty-state">
              <LoaderCircle className="spin" size={30} />
              <p>Cargando biblioteca…</p>
            </div>
          ) : !data.items.length ? (
            <div className="empty-state">
              <Search size={30} />
              <h3>Nada por aquí, de momento.</h3>
              <p>
                {global
                  ? favorites ? 'Prueba otro nombre en los favoritos de esta categoría.' : 'Prueba otro nombre. La búsqueda incluye todas las categorías y carpetas.'
                  : favorites
                    ? 'Marca contenidos con la estrella para guardarlos.'
                    : props.importing
                      ? 'Estamos leyendo y organizando tu archivo M3U.'
                      : 'No hay contenido en esta selección.'}
              </p>
              {!props.stats?.total && !props.importing && !global && !favorites && (
                <button className="primary" onClick={props.onSettings}>
                  Importar mi lista M3U
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                className="catalog-grid"
                style={{ gridTemplateColumns: `repeat(${columns || 1}, minmax(0, 1fr))` }}
              >
                {data.items.map((item, index) =>
                  item.itemType === 'series' ? (
                    <SeriesCollection
                      key={props.assistantResults ? item.id + ':' + index : item.id}
                      series={item}
                      picture={keepPicture(
                        revision + ':' + item.id,
                        item.poster,
                        item.logo,
                        providerPoster(item.id, revision),
                        artwork(item.id),
                      )}
                      settled={
                        Boolean(item.noPicture) || props.importing || artwork.settled(item.id)
                      }
                      providerRating={providerRatings[item.id]}
                      onPrepare={() => {
                        if (!props.importing) prefetchTitleDetails(item.id, revision);
                      }}
                      onFavorite={() => props.onFavorite(item)}
                      onOpen={() =>
                        onNavigate({
                          category: 'series',
                          group: location.category === 'series' && !global ? location.group : '',
                          seriesId: item.id,
                        })
                      }
                    />
                  ) : (
                    <ChannelCard
                      detail={
                        props.assistantResults?.reply.cards[index]?.detail ||
                        props.assistantResults?.reply.cards[index]?.rating
                      }
                      key={props.assistantResults ? item.id + ':' + index : item.id}
                      channel={item}
                      poster={item.poster ?? artwork(item.id)}
                      artworkSettled={
                        Boolean(item.logo || item.poster || item.noPicture) ||
                        props.importing ||
                        artwork.settled(item.id)
                      }
                      onPrepare={
                        item.category === 'movies' && !item.catchup && !props.importing
                          ? () => prefetchTitleDetails(item.id, revision)
                          : undefined
                      }
                      providerRating={providerRatings[item.id]}
                      onGuide={
                        item.category === 'tv' && !item.catchup && guideChannels.includes(item.id)
                          ? () => setGuideSelection(item.id)
                          : undefined
                      }
                      selected={item.id === props.selectedId}
                      live={props.live}
                      disabled={
                        props.disabled ||
                        props.assistantResults?.reply.cards[index]?.playable === false
                      }
                      localDisabled={
                        props.localDisabled ||
                        props.assistantResults?.reply.cards[index]?.playable === false
                      }
                      onDetails={
                        item.category === 'movies' && !item.catchup
                          ? () =>
                              setFilm({
                                channel: item,
                                playable:
                                  props.assistantResults?.reply.cards[index]?.playable !== false,
                              })
                          : undefined
                      }
                      onWatch={() => props.onWatch(item)}
                      onEmit={() => props.onEmit(item)}
                      onFavorite={() => props.onFavorite(item)}
                    />
                  ),
                )}
              </div>
              <div className="pagination">
                <span>
                  Página {data.page} de {number(data.pages)}
                </span>
                <div>
                  <button
                    className="secondary compact"
                    disabled={page <= 1}
                    onClick={() => setPage((value) => value - 1)}
                  >
                    <ChevronLeft size={15} />
                    Anterior
                  </button>
                  <button
                    className="secondary compact"
                    disabled={page >= data.pages}
                    onClick={() => {
                      setPage((value) => value + 1);
                      document
                        .querySelector('.library-pane')
                        ?.scrollIntoView({ behavior: 'smooth' });
                    }}
                  >
                    Siguiente
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
function SeriesCollection({
  series,
  picture,
  settled,
  providerRating,
  onOpen,
  onPrepare,
  onFavorite,
}: {
  series: SeriesCard;
  picture?: string;
  /** False while its picture is still being looked for. */
  settled: boolean;
  providerRating?: string | null;
  onOpen: () => void;
  onPrepare: () => void;
  onFavorite: () => void;
}) {
  return (
    <article
      className="channel-card collection-card"
      onPointerEnter={onPrepare}
      onFocus={onPrepare}
    >
      <div className="card-top">
        <CatalogImage
          url={picture}
          name={series.name}
          category="series"
          upright={picture !== series.logo}
          settled={settled}
        />
        <span className="collection-badge">SERIE</span>
        {/* The picture is most of the card, so it opens the series too. */}
        <button className="card-details-open" onClick={onOpen} tabIndex={-1} aria-hidden="true">
          <span>Ver temporadas</span>
        </button>
        <button
          className={`favorite-button ${series.favorite ? 'is-favorite' : ''}`}
          onClick={onFavorite}
          aria-label={`${series.favorite ? 'Quitar de' : 'Añadir a'} favoritos: ${series.name}`}
          title={series.favorite ? 'Quitar serie de favoritos' : 'Añadir serie a favoritos'}
        >
          <Star size={19} strokeWidth={1.7} fill={series.favorite ? 'currentColor' : 'none'} />
        </button>
      </div>
      <button
        className="collection-open card-content"
        onClick={onOpen}
        aria-label={`Abrir serie ${series.name}`}
      >
        <h3 title={series.name}>{series.name}</h3>
        <div className="card-group" title={series.group}>
          {folderLabel(series.group)}
        </div>
        <span className="provider-rating">
          ★{' '}
          {providerRating === undefined
            ? 'Valoración del proveedor…'
            : providerRating || 'Sin valoración del proveedor'}
        </span>
        <div className="collection-counts">
          <span>{number(series.seasonCount)} temporadas</span>
          <span>{number(series.episodeCount)} episodios</span>
        </div>
        <div className="card-bottom">
          <span>Ver temporadas</span>
          <ChevronRight size={16} />
        </div>
      </button>
    </article>
  );
}
