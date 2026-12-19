import type { AssistantReply } from '../../../packages/shared/src/assistant.js';
import { describeError } from '../../../packages/shared/src/errors.js';
import { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import {
  Cast,
  MonitorPlay,
  Settings,
  Search,
  Folder,
  Star,
  Settings2,
  Library,
  ChevronRight,
  ChevronLeft,
  Play,
  Square,
  Copy,
  Check,
  ShieldCheck,
  ShieldAlert,
  Monitor,
  Users,
  Wifi,
  ArrowUpRight,
  RefreshCw,
  X,
  SlidersHorizontal,
  Film,
  Tv,
  LoaderCircle,
  Power,
  CircleHelp,
  Signal,
  CheckCircle2,
  AlertCircle,
  Headphones,
  Import,
  CheckCheck,
  Menu,
  History as HistoryIcon,
} from 'lucide-react';
import type {
  AppStatus,
  MediaInfo,
  CatalogStats,
  Group,
  CatalogPage,
  Channel,
} from '../../../packages/shared/src/index.js';
import { get, type Bootstrap } from './lib/api.js';
import { setAdminToken } from './lib/provider-ratings.js';
import { UpdateNotice } from './components/UpdateNotice.js';
import { number, normalize, displayGroup } from './lib/text.js';
import { Brand } from './components/Brand.js';
import { CatalogNavigation } from './components/CatalogNavigation.js';
import { CategoryTabs } from './components/CategoryTabs.js';
import { CatchupBrowser } from './components/CatchupBrowser.js';
import { LibraryBrowser, type LibraryLocation } from './components/LibraryBrowser.js';
import { CATEGORY_LABELS, type Category } from '../../../packages/shared/src/index.js';
import { SettingsPage } from './components/SettingsPage.js';
import { PlaybackControls } from './components/PlaybackControls.js';
import { CastPanel } from './components/CastPanel.js';
import { ResumeDialog } from './components/ResumeDialog.js';
import { AssistantPanel } from './components/AssistantPanel.js';
import {
  canSaveProgress,
  readProgress,
  saveProgress,
  setProgressPosition,
} from './lib/playback-progress.js';
const MediaPlayer = lazy(() =>
  import('./components/MediaPlayer.js').then((module) => ({ default: module.MediaPlayer })),
);
export function App() {
  const [assistantResults, setAssistantResults] = useState<{
    reply: AssistantReply;
    query: string;
    id: number;
  } | null>(null);
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [stats, setStats] = useState<CatalogStats | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [view, setView] = useState<'library' | 'favorites' | 'settings' | 'catchup'>('library');
  const [catchupCount, setCatchupCount] = useState<number | null>(null);
  const [location, setLocation] = useState<LibraryLocation>({ category: 'tv', group: '' });
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const [fatal, setFatal] = useState('');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [compactLayout, setCompactLayout] = useState(
    () => window.matchMedia('(max-width: 850px)').matches,
  );
  const broadcastPanel = useRef<HTMLElement>(null);
  const [exitConfirm, setExitConfirm] = useState(false);
  const [closed, setClosed] = useState(false);
  const [localOpen, setLocalOpen] = useState(false);
  const [resume, setResume] = useState<{
    channel: Channel;
    mode: 'local' | 'stream';
    seconds: number;
  } | null>(null);
  const ignoredGeneration = useRef<{ local: string | null; stream: string | null }>({
    local: null,
    stream: null,
  });
  const previousImport = useRef(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 850px)');
    const change = () => {
      setCompactLayout(query.matches);
      setBroadcastOpen(false);
    };
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    if (!broadcastOpen || !compactLayout) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    broadcastPanel.current?.querySelector<HTMLButtonElement>('.close-broadcast')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setBroadcastOpen(false);
      }
      if (event.key === 'Tab') {
        const elements = Array.from(
          broadcastPanel.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, a[href]',
          ) ?? [],
        ).filter((element) => element.getClientRects().length > 0);
        const index = elements.indexOf(document.activeElement as HTMLElement);
        if (!elements.length) return;
        if (
          index < 0 ||
          (event.shiftKey && index === 0) ||
          (!event.shiftKey && index === elements.length - 1)
        ) {
          event.preventDefault();
          elements[event.shiftKey ? elements.length - 1 : 0]?.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', keydown);
      previous?.focus();
    };
  }, [broadcastOpen, compactLayout]);
  useEffect(() => {
    setAssistantResults(null);
  }, [libraryRevision, boot?.settings.hideAdult]);
  const announce = useCallback(
    (text: string, error = false) => setToast({ text: error ? describeError(text) : text, error }),
    [],
  );
  const refresh = useCallback(async () => {
    const result = await get<Bootstrap>('/api/bootstrap');
    setBoot(result);
    setStats(result.stats);
    setMedia(result.media);
    setGroups(await get<Group[]>('/api/groups'));
  }, []);

  useEffect(() => {
    let token = '';
    let lost = false;
    let notice: number | undefined;
    get<Bootstrap>('/api/bootstrap')
      .then((result) => {
        token = result.token;
        setAdminToken(result.token);
        setBoot(result);
        setStatus(result.status);
        setStats(result.stats);
        setMedia(result.media);
        return get<Group[]>('/api/groups');
      })
      .then(setGroups)
      .catch((error) => setFatal(describeError(error)));
    void get<MediaInfo>('/api/media')
      .then(setMedia)
      .catch(() => {});
    let events: EventSource;
    const connect = () => {
      events = new EventSource('/api/events');
      events.onmessage = (event) => {
        const value = JSON.parse(event.data);
        setStatus(value);
      };
      // The browser keeps retrying by itself; meanwhile nothing on the panel would work.
      // A short cut reconnects at once and must not take the panel down with it.
      events.onerror = () => {
        lost = true;
        notice ??= window.setTimeout(() => setOffline(true), 2000);
      };
      events.onopen = () => {
        window.clearTimeout(notice);
        notice = undefined;
        if (!lost) return;
        void get<Bootstrap>('/api/bootstrap')
          .then((result) => {
            // A restarted server has another token, and maybe a newer panel.
            if (result.token !== token) return window.location.reload();
            lost = false;
            setOffline(false);
          })
          .catch(() => {});
      };
    };
    connect();
    const leave = () => events.close();
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) connect();
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      window.clearTimeout(notice);
      events.close();
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobile(false);
        setExitConfirm(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  useEffect(() => {
    if (!status) return;
    if (previousImport.current && !status.importing) {
      setCatchupCount(null);
      void refresh();
      setLibraryRevision((value) => value + 1);
    }
    previousImport.current = status.importing;
  }, [status?.importing, refresh]);
  useEffect(() => {
    const stream = status?.stream;
    if (
      !stream?.channel ||
      stream.phase !== 'live' ||
      !stream.playback?.seekable ||
      stream.generation === ignoredGeneration.current.stream
    )
      return;
    saveProgress(stream.channel, 'stream', stream.playback.position, stream.playback.duration);
  }, [status]);
  const post = async <T,>(path: string, input: unknown = {}): Promise<T> => {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Localcast-Token': boot?.token ?? '' },
      body: JSON.stringify(input),
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'No se pudo completar la operación.');
    return result;
  };
  const startPlayback = async (mode: 'local' | 'stream', channel?: Channel, position = 0) => {
    setBusy(true);
    const previousGeneration = ignoredGeneration.current[mode];
    ignoredGeneration.current[mode] =
      (mode === 'local' ? status?.local : status?.stream)?.generation ?? null;
    try {
      await post(
        mode === 'local' ? '/api/local/start' : channel ? '/api/start' : '/api/demo',
        channel ? { id: channel.id, position } : {},
      );
      if (channel && canSaveProgress(channel)) setProgressPosition(channel.id, mode, position);
      if (mode === 'local') setLocalOpen(true);
      else announce(channel ? `Preparando ${channel.name}` : 'Preparando carta de ajuste local.');
    } catch (error) {
      ignoredGeneration.current[mode] = previousGeneration;
      announce((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const requestPlayback = (channel: Channel, mode: 'local' | 'stream') => {
    const progress = readProgress(channel.id)[mode];
    if (canSaveProgress(channel) && progress.seconds > 0) {
      setResume({ channel, mode, seconds: progress.seconds });
    } else void startPlayback(mode, channel);
  };
  const emit = (channel?: Channel) =>
    channel ? requestPlayback(channel, 'stream') : startPlayback('stream');
  const stop = async () => {
    setBusy(true);
    try {
      await post('/api/stop');
      announce('Emisión detenida.');
    } catch (error) {
      announce((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const watch = (channel: Channel) => requestPlayback(channel, 'local');
  const stopLocal = async () => {
    await post('/api/local/stop');
    setLocalOpen(false);
  };
  const favorite = async (channel: Pick<Channel, 'id' | 'favorite'>) => {
    try {
      const result = await post<{ stats: CatalogStats }>('/api/favorite', {
        id: channel.id,
        favorite: !channel.favorite,
      });
      setStats(result.stats);
      setLibraryRevision((value) => value + 1);
    } catch (error) {
      announce((error as Error).message, true);
    }
  };
  const navigate = (value: typeof view, category: Category = location.category, group = '') => {
    setAssistantResults(null);
    setView(value);
    setLocation({ category, group });
    setMobile(false);
  };
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied(null), 2200);
    } catch {
      announce('Selecciona y copia la dirección de emisión.', true);
    }
  };
  const exit = async () => {
    try {
      await post('/api/shutdown');
      setClosed(true);
    } catch (error) {
      announce((error as Error).message, true);
    }
  };
  if (closed)
    return (
      <div className="splash">
        <Brand />
        <CheckCircle2 size={42} />
        <h1>Todo cerrado.</h1>
        <p>
          La aplicación ha detenido la emisión y solicitado la retirada de su regla.
          <br />
          Puedes cerrar esta pestaña. Abre Localcast de nuevo cuando quieras volver a usarlo.
        </p>
      </div>
    );
  if (offline)
    return (
      <div className="splash" role="alert">
        <Brand />
        <LoaderCircle className="spin" size={32} />
        <h1>Localcast está cerrado.</h1>
        <p>Vuelve a abrirlo; esta pestaña se reconectará sola.</p>
      </div>
    );
  if (fatal)
    return (
      <div className="splash">
        <Brand />
        <AlertCircle size={40} />
        <h1>No podemos abrir el panel.</h1>
        <p>{fatal}</p>
        <button className="primary" onClick={() => window.location.reload()}>
          Volver a intentar
        </button>
      </div>
    );
  if (!boot || !status)
    return (
      <div className="splash">
        <Brand />
        <LoaderCircle className="spin" size={32} />
        <p>Preparando tu espacio de emisión…</p>
      </div>
    );
  const active = !['idle', 'error'].includes(status.stream.phase);
  const live = status.stream.phase === 'live';
  return (
    <div className="shell cinema-shell">
      {mobile && <div className="mobile-shade" onClick={() => setMobile(false)} />}
      <aside className={`sidebar ${mobile ? 'open' : ''}`} aria-label="Carpetas">
        <div className="sidebar-brand">
          <Brand />
          <button
            className="icon-button close-menu"
            aria-label="Cerrar menú"
            onClick={() => setMobile(false)}
          >
            <X size={20} />
          </button>
        </div>
        {view === 'catchup' ? (
          <div className="catchup-sidebar">
            <HistoryIcon />
            <h2>Televisión en diferido</h2>
            <p>Elige un canal para consultar sus programas o buscar por fecha y hora.</p>
            <p>Los días disponibles dependen de cada canal.</p>
          </div>
        ) : (
          <CatalogNavigation
            view={view}
            location={location}
            groups={groups}
            onFolder={(group) => navigate('library', location.category, group)}
          />
        )}
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="topbar-navigation">
            <button
              className="icon-button mobile-menu"
              onClick={() => setMobile(true)}
              aria-label="Abrir menú"
              aria-expanded={mobile}
            >
              <Menu size={20} />
            </button>
            <CategoryTabs
              view={view}
              category={location.category}
              stats={stats}
              onCategory={(category) => navigate('library', category)}
              onFavorites={() => navigate('favorites')}
              onCatchup={() => navigate('catchup')}
              catchupCount={catchupCount}
            />
          </div>
          <div className="topbar-actions">
            <span
              className="network-badge"
              data-active={active || !['idle', 'error'].includes(status.local.phase)}
              title={
                active
                  ? 'La emisión sigue recibiendo vídeo aunque cierres la pestaña. Usa Detener emisión para finalizarla.'
                  : !['idle', 'error'].includes(status.local.phase)
                    ? 'La reproducción local sigue recibiendo vídeo. Ciérrala o detenla para finalizar.'
                    : 'No hay emisión ni reproducción local recibiendo vídeo.'
              }
            >
              <span />
              {active
                ? 'Emitiendo · LAN + VPN'
                : !['idle', 'error'].includes(status.local.phase)
                  ? 'Reproducción local'
                  : 'Sin reproducción'}
            </span>
            <button
              className="header-settings header-broadcast"
              aria-label="Gestionar emisión"
              aria-haspopup="dialog"
              aria-expanded={broadcastOpen}
              aria-controls="broadcast-panel"
              data-active={active}
              onClick={() => setBroadcastOpen(true)}
            >
              <Cast size={19} strokeWidth={1.65} aria-hidden="true" />
              <span>Emisión</span>
            </button>
            <button
              className="header-settings"
              aria-pressed={view === 'settings'}
              onClick={() => navigate('settings')}
            >
              <Settings size={19} strokeWidth={1.65} aria-hidden="true" />
              <span>Ajustes</span>
            </button>
            <button
              className="icon-button exit-button"
              title="Cerrar aplicación"
              aria-label="Cerrar aplicación"
              onClick={() => setExitConfirm(true)}
            >
              <Power size={19} strokeWidth={1.8} />
            </button>
          </div>
        </header>
        <div className="content-layout">
          <section className="library-pane">
            {view === 'settings' ? (
              <SettingsPage
                boot={boot}
                media={media}
                status={status}
                post={post}
                onSaved={(value) => {
                  setBoot((current) => (current ? { ...current, settings: value } : current));
                  if (value.hideAdult !== boot.settings.hideAdult) {
                    setCatchupCount(null);
                    setLocation((current) => ({ category: current.category, group: '' }));
                    setLibraryRevision((current) => current + 1);
                    void refresh().catch((error) => announce(error.message, true));
                  }
                  announce('Ajustes guardados.');
                }}
                onMedia={setMedia}
                onError={(text) => announce(text, true)}
                onDemo={() => void emit()}
                onUploaded={(playlists) => {
                  setBoot((current) => (current ? { ...current, playlists } : current));
                  announce('Lista guardada. Preparando tu biblioteca…');
                }}
              />
            ) : view === 'catchup' ? (
              <CatchupBrowser
                revision={libraryRevision}
                disabled={busy || !media?.available}
                onCount={setCatchupCount}
                onEmit={(channel) => void emit(channel)}
                onWatch={watch}
              />
            ) : (
              <LibraryBrowser
                assistantResults={assistantResults}
                onClearAssistant={() => setAssistantResults(null)}
                location={location}
                favorites={view === 'favorites'}
                stats={stats}
                revision={libraryRevision}
                importing={status.importing}
                importError={status.importError}
                disabled={busy || !media?.available}
                localDisabled={busy || !media?.available}
                selectedId={active ? (status.stream.channel?.id ?? null) : null}
                live={live}
                onNavigate={(path) => {
                  setAssistantResults(null);
                  setLocation(path);
                  setView('library');
                }}
                onEmit={(channel) => void emit(channel)}
                onWatch={(channel) => void watch(channel)}
                onFavorite={(channel) => void favorite(channel)}
                onSettings={() => navigate('settings')}
              />
            )}
            <footer className="page-footer">
              <Cast size={16} />
              <span>Ver yo: solo aquí. Emitir: compartir en tus redes.</span>
              <span>Al cerrar el último panel, Localcast se apaga en 12 s.</span>
              <span className="footer-version">LOCALCAST / {boot?.version ?? ''}</span>
            </footer>
          </section>
          <div className="right-column">
            <div className={`broadcast-panel-wrap ${broadcastOpen ? 'is-open' : ''}`}>
              {broadcastOpen && compactLayout && (
                <div className="broadcast-shade" onClick={() => setBroadcastOpen(false)} />
              )}
              <aside
                ref={broadcastPanel}
                id="broadcast-panel"
                className="broadcast-pane"
                aria-label="Tu emisión"
                role={compactLayout ? 'dialog' : undefined}
                aria-modal={compactLayout && broadcastOpen ? true : undefined}
                tabIndex={0}
              >
                <div className="broadcast-heading">
                  <h2>
                    <Cast size={20} strokeWidth={1.7} aria-hidden="true" />
                    Tu emisión
                  </h2>
                  <span className={`status-pill ${live ? 'live' : ''}`}>
                    <span />
                    {live ? 'EN DIRECTO' : active ? 'PREPARANDO' : 'EN ESPERA'}
                  </span>
                  <button
                    className="icon-button close-broadcast"
                    aria-label="Cerrar gestión de emisión"
                    onClick={() => setBroadcastOpen(false)}
                  >
                    <X size={21} />
                  </button>
                </div>
                <div className="now-playing">
                  <h3>{status.stream.channel?.name ?? 'Sin emisión activa'}</h3>
                  <p>{status.stream.message}</p>
                  {active && (
                    <div className="variant-pills">
                      {status.stream.variants.map((v) => (
                        <span key={v.name}>{v.name}</span>
                      ))}
                      {status.stream.variants.length > 1 && <span className="auto-tag">Auto</span>}
                    </div>
                  )}
                </div>
                {active && (
                  <PlaybackControls
                    stream={status.stream}
                    onControl={(input) => post('/api/control', input)}
                    onStop={stop}
                    onError={(message) => announce(message, true)}
                  />
                )}
                {live && status.stream.behind && (
                  <div className="notice error" role="alert" data-testid="encoder-behind">
                    <AlertCircle size={16} />
                    <span>
                      Este equipo no codifica {status.stream.variants[0]?.name ?? 'esta calidad'} en
                      tiempo real: los televisores reciben la imagen a tirones. Baja la resolución
                      máxima en Ajustes o usa un codificador por GPU.
                    </span>
                  </div>
                )}
                {status.stream.phase === 'error' && (
                  <div className="notice error">
                    <AlertCircle size={16} />
                    <span>
                      Corrige el problema indicado arriba y vuelve a seleccionar el contenido.
                    </span>
                  </div>
                )}
                <div className="share-box">
                  <div>
                    <Wifi size={17} />
                    <strong>Enlace para espectadores</strong>
                  </div>
                  {(status.viewerUrls ?? []).map((link) => (
                    <div className="network-link" key={link.address}>
                      <span className="network-link-label">
                        {link.name}
                        {/hamachi/i.test(link.name) ? ' · VPN' : ''}
                      </span>
                      <div className="share-input ready">
                        <span title={link.url}>{link.url}</span>
                        <button
                          onClick={() => void copy(link.url)}
                          aria-label={`Copiar enlace de ${link.name}`}
                        >
                          {copied === link.url ? <Check size={16} /> : <Copy size={16} />}
                        </button>
                      </div>
                    </div>
                  ))}
                  {!status.viewerUrls?.length && (
                    <div className="share-input">
                      <span>El enlace aparece al emitir</span>
                    </div>
                  )}
                </div>
                <CastPanel
                  casts={status.casts}
                  phase={status.stream.phase}
                  post={post}
                  onError={(message) => announce(message, true)}
                />
                <div className="broadcast-quick-status">
                  <span>
                    <Users size={14} />
                    {status.viewers} espectadores
                  </span>
                  <button
                    className="text-button"
                    onClick={() => {
                      setBroadcastOpen(false);
                      setLocalOpen(true);
                    }}
                  >
                    <Headphones size={14} />
                    {!['idle', 'error'].includes(status.local.phase)
                      ? 'Abrir reproductor'
                      : 'Reproductor local'}
                  </button>
                </div>
                <details className="broadcast-advanced">
                  <summary>Conexión y detalles técnicos</summary>
                  <div className="connection-details">
                    <div>
                      <span>
                        <Users size={15} />
                        Espectadores conectados
                      </span>
                      <strong>{status.viewers}</strong>
                    </div>
                    <div>
                      <span>
                        <SlidersHorizontal size={15} />
                        Calidad
                      </span>
                      <strong>
                        {status.stream.variants.length > 1
                          ? 'Adaptativa'
                          : (status.stream.variants[0]?.name ?? 'Automática')}
                      </strong>
                    </div>
                    <div>
                      <span>
                        <Headphones size={15} />
                        Reproducción local
                      </span>
                      <button
                        className="text-button"
                        onClick={() => {
                          setBroadcastOpen(false);
                          setLocalOpen(true);
                        }}
                      >
                        {!['idle', 'error'].includes(status.local.phase)
                          ? 'Abrir reproductor'
                          : 'Sin reproducción'}
                      </button>
                    </div>
                    {live && status.stream.speed !== null && (
                      <div>
                        <span>
                          <Signal size={15} />
                          Ritmo de codificación
                        </span>
                        <strong className={status.stream.speed < 0.9 ? 'warning-text' : ''}>
                          {status.stream.speed.toFixed(2)}×
                        </strong>
                      </div>
                    )}
                  </div>
                  <div className={`firewall-card ${status.firewall.connected ? 'connected' : ''}`}>
                    {status.firewall.connected ? (
                      <ShieldCheck size={21} />
                    ) : (
                      <ShieldAlert size={21} />
                    )}
                    <div>
                      <strong>
                        {status.firewall.enabled
                          ? 'Acceso LAN y VPN activo'
                          : status.firewall.connected
                            ? 'Auxiliar preparado'
                            : 'Acceso de emisión cerrado'}
                      </strong>
                      <p>{status.firewall.message}</p>
                      {!status.firewall.connected && (
                        <small>Pulsa Emitir para solicitar el permiso de Windows.</small>
                      )}
                    </div>
                  </div>
                  {status.testMode && (
                    <div className="notice">
                      <CircleHelp size={16} />
                      <span>Modo de prueba: solo este equipo. Firewall sin cambios.</span>
                    </div>
                  )}
                </details>
              </aside>
            </div>
            <AssistantPanel
              onResults={(reply, query) => {
                setView('library');
                setLocation({ category: 'tv', group: '' });
                setAssistantResults({ reply, query, id: Date.now() });
              }}
              token={boot.token}
              revision={`${libraryRevision}:${boot.settings.hideAdult}:${stats?.importedAt}`}
              disabled={status.importing}
              playbackDisabled={busy || !media?.available}
              onWatch={watch}
              onEmit={(c) => void emit(c)}
              onSeries={(id) => {
                setAssistantResults(null);
                setLocation({ category: 'series', group: '', seriesId: id });
                setView('library');
              }}
            />
          </div>
        </div>
      </main>
      {boot && <UpdateNotice token={boot.token} />}
      {toast && (
        <div className={`toast ${toast.error ? 'error' : ''}`} role="status">
          {toast.error ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} aria-label="Cerrar aviso">
            <X size={16} />
          </button>
        </div>
      )}
      <div
        className="modal-backdrop local-player-backdrop"
        hidden={!localOpen}
        style={localOpen ? undefined : { display: 'none' }}
        inert={!localOpen}
      >
        <div
          className="local-player-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Ver yo · reproductor local"
        >
          <div className="local-player-heading">
            <div>
              <span className="eyebrow">VER YO · SOLO EN ESTE ORDENADOR</span>
              <h2>{status.local.channel?.name ?? 'Reproductor local'}</h2>
            </div>
            <button
              className="icon-button"
              aria-label="Cerrar reproductor local"
              onClick={() => void stopLocal().catch((error) => announce(error.message, true))}
            >
              <X size={21} />
            </button>
          </div>
          <Suspense fallback={<p>Cargando reproductor…</p>}>
            <MediaPlayer
              stream={status.local}
              connected={localOpen}
              local
              onControl={(input) => post('/api/local/control', input)}
              onRetry={(automatic, generation) =>
                post('/api/local/retry', { automatic, generation })
              }
              onProgress={(input) => {
                if (
                  status.local.channel &&
                  input.generation === status.local.generation &&
                  input.generation !== ignoredGeneration.current.local
                ) {
                  saveProgress(
                    status.local.channel,
                    'local',
                    input.position,
                    status.local.playback?.duration ?? null,
                  );
                }
                return post('/api/local/progress', input);
              }}
              onError={(message) => announce(message, true)}
            />
          </Suspense>
          {!['idle', 'error'].includes(status.local.phase) && (
            <PlaybackControls
              stream={status.local}
              local
              onControl={(input) => post('/api/local/control', input)}
              onStop={stopLocal}
              onError={(message) => announce(message, true)}
            />
          )}
          <p className="control-hint">
            Este reproductor es independiente de la emisión. Al cerrarlo se detiene la reproducción
            local.
          </p>
        </div>
      </div>
      {resume && (
        <ResumeDialog
          name={resume.channel.name}
          seconds={resume.seconds}
          emitting={resume.mode === 'stream'}
          onCancel={() => setResume(null)}
          onSelect={(continuing) => {
            const selected = resume;
            setResume(null);
            void startPlayback(selected.mode, selected.channel, continuing ? selected.seconds : 0);
          }}
        />
      )}
      {exitConfirm && (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="exit-title">
            <Power size={29} />
            <h2 id="exit-title">Cerrar Localcast</h2>
            <p>
              Se detendrá la emisión, se desconectará a los espectadores y se solicitará la retirada
              de la regla del firewall.
            </p>
            <div>
              <button className="secondary" onClick={() => setExitConfirm(false)}>
                Seguir aquí
              </button>
              <button className="primary" onClick={() => void exit()}>
                Cerrar aplicación
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
