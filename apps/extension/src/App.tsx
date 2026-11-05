import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Menu,
  X,
  Settings as SettingsIcon,
  MonitorPlay,
  Import,
  LoaderCircle,
  Square,
  ShieldCheck,
} from 'lucide-react';
import type { CatalogStats, Channel, Group, Category } from '../../../packages/shared/src/index.js';
import { Brand } from '../../web/src/components/Brand.js';
import { CategoryTabs } from '../../web/src/components/CategoryTabs.js';
import { CatalogNavigation } from '../../web/src/components/CatalogNavigation.js';
import { LibraryBrowser, type LibraryLocation } from '../../web/src/components/LibraryBrowser.js';
import { CatchupBrowser } from '../../web/src/components/CatchupBrowser.js';
import { ResumeDialog } from '../../web/src/components/ResumeDialog.js';
import { canSaveProgress, readProgress } from '../../web/src/lib/playback-progress.js';
import { call } from './client.js';
import { defaultPreferences, type Entry, type Playlist, type Preferences } from './types.js';
import { Settings } from './Settings.js';
const Player = lazy(() => import('./Player.js').then((module) => ({ default: module.Player })));
import { allowNetwork, prepareNetwork } from './network.js';
import { catchup, resetCatchup } from './services.js';
type Boot = { lists: Playlist[]; preferences: Preferences; stats: CatalogStats; groups: Group[] };
export function App() {
  const [boot, setBoot] = useState<Boot | null>(null),
    [fatal, setFatal] = useState(''),
    [view, setView] = useState('library');
  const [location, setLocation] = useState<LibraryLocation>({ category: 'tv', group: '' }),
    [revision, setRevision] = useState(0),
    [mobile, setMobile] = useState(false);
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null),
    [busy, setBusy] = useState(false),
    [count, setCount] = useState<number | null>(null);
  const [player, setPlayer] = useState<{ entry: Entry; position: number } | null>(null),
    [resume, setResume] = useState<{ entry: Entry; position: number } | null>(null);
  const currentPlay = useRef(0),
    messages = useRef<BroadcastChannel | null>(null);
  const notify = useCallback((text: string, error = false) => setToast({ text, error }), []);
  const refresh = useCallback(async () => {
    const next = await call<Boot>('route', '/api/bootstrap');
    if (!next.preferences.active && next.lists[0]) next.preferences.active = next.lists[0].id;
    setBoot(next);
    setRevision((r) => r + 1);
    resetCatchup();
    setCount(null);
  }, []);
  useEffect(() => {
    void refresh().catch((e) => setFatal(e.message));
    const channel = new BroadcastChannel('localcast-data');
    messages.current = channel;
    channel.onmessage = () => {
      void refresh().catch((e) => notify(e.message, true));
    };
    const settings = () => {
      setView('settings');
    };
    window.addEventListener('localcast-open-guide-settings', settings);
    return () => {
      channel.close();
      messages.current = null;
      window.removeEventListener('localcast-open-guide-settings', settings);
    };
  }, [refresh, notify]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6500);
    return () => clearTimeout(timer);
  }, [toast]);
  const changed = async () => {
    await refresh();
    messages.current?.postMessage('changed');
  };
  async function preferences(value: Preferences) {
    const previous = boot;
    setBoot((current) => (current ? { ...current, preferences: value } : current));
    try {
      await call('write', { key: 'preferences', value });
      setLocation({ category: location.category, group: '' });
      await changed();
    } catch (e) {
      setBoot(previous);
      notify((e as Error).message, true);
    }
  }
  function navigate(next: string, category = location.category, group = '') {
    setView(next);
    setLocation({ category, group });
    setMobile(false);
  }
  async function openCatchup() {
    try {
      await allowNetwork('https://localcast.invalid', true);
      resetCatchup();
      navigate('catchup');
    } catch (e) {
      notify((e as Error).message, true);
    }
  }
  async function watch(channel: Channel) {
    const token = ++currentPlay.current;
    try {
      await allowNetwork('https://localcast.invalid', true);
      setBusy(true);
      const entry = channel.catchup
        ? ((await (await catchup()).resolve(channel.id, false)) as Entry)
        : await call<Entry>('resolve', channel.id);
      if (token !== currentPlay.current) return;
      await prepareNetwork(entry);
      const saved = readProgress(channel.id).local;
      if (canSaveProgress(channel) && saved.seconds > 10 && !saved.watched)
        setResume({ entry, position: saved.seconds });
      else setPlayer({ entry, position: 0 });
    } catch (e) {
      notify((e as Error).message, true);
    } finally {
      if (token === currentPlay.current) setBusy(false);
    }
  }
  async function favorite(item: Pick<Channel, 'id' | 'favorite'>) {
    try {
      await call('favorite', item);
      await changed();
    } catch (e) {
      notify((e as Error).message, true);
    }
  }
  if (fatal)
    return (
      <div className="splash">
        <Brand href="./index.html" />
        <p className="notice error">{fatal}</p>
        <button className="primary" onClick={() => window.location.reload()}>
          Reintentar
        </button>
      </div>
    );
  if (!boot)
    return (
      <div className="splash">
        <Brand href="./index.html" />
        <LoaderCircle className="spin" />
        <p>Preparando tu biblioteca…</p>
      </div>
    );
  return (
    <div className="shell cinema-shell extension-shell">
      {mobile && <div className="mobile-shade" onClick={() => setMobile(false)} />}
      <aside className={`sidebar ${mobile ? 'open' : ''}`} aria-label="Carpetas">
        <div className="sidebar-brand">
          <Brand href="./index.html" />
          <button
            className="icon-button close-menu"
            onClick={() => setMobile(false)}
            aria-label="Cerrar menú"
          >
            <X />
          </button>
        </div>
        <CatalogNavigation
          view={view}
          location={location}
          groups={boot.groups}
          onFolder={(group) => navigate('library', location.category, group)}
        />
        <div className="extension-sidebar-note">
          <ShieldCheck size={16} />
          <span>Tu biblioteca, en este navegador.</span>
        </div>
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
              <Menu />
            </button>
            <CategoryTabs
              view={view}
              category={location.category}
              stats={boot.stats}
              onCategory={(category: Category) => navigate('library', category)}
              onFavorites={() => navigate('favorites')}
              onCatchup={() => void openCatchup()}
              catchupCount={count}
            />
          </div>
          <div className="topbar-actions">
            <span className="network-badge" data-active={!!player}>
              <span />
              {player ? 'Reproducción local' : 'Sin reproducción'}
            </span>
            <button
              className="header-settings"
              aria-pressed={view === 'settings'}
              onClick={() => navigate('settings')}
            >
              <SettingsIcon size={19} />
              <span>Ajustes</span>
            </button>
          </div>
        </header>
        <div className="content-layout">
          <section className="library-pane">
            {view === 'settings' ? (
              <Settings
                lists={boot.lists}
                preferences={boot.preferences ?? defaultPreferences}
                onRefresh={changed}
                onPreferences={preferences}
                notify={notify}
              />
            ) : view === 'catchup' ? (
              <CatchupBrowser
                revision={revision}
                disabled={busy}
                onCount={setCount}
                onEmit={() => {}}
                onWatch={(channel) => void watch(channel)}
              />
            ) : (
              <LibraryBrowser
                location={location}
                favorites={view === 'favorites'}
                stats={boot.stats}
                revision={revision}
                importing={false}
                importError={null}
                disabled
                localDisabled={busy}
                selectedId={player?.entry.id ?? null}
                live={!!player}
                onNavigate={(path) => {
                  setLocation(path);
                  setView('library');
                }}
                onEmit={() => {}}
                onWatch={(channel) => void watch(channel)}
                onFavorite={(item) => void favorite(item)}
                onSettings={() => navigate('settings')}
              />
            )}
            <footer className="page-footer">
              <MonitorPlay size={16} />
              <span>Reproducción privada en este navegador.</span>
              <span className="footer-version">LOCALCAST / EXTENSIÓN 0.3.2</span>
            </footer>
          </section>
          <div className="right-column">
            <aside className="broadcast-pane" aria-label="Tu reproducción">
              <div className="broadcast-heading">
                <h2>
                  <MonitorPlay size={20} />
                  Tu reproducción
                </h2>
                <span className={`status-pill ${player ? 'live' : ''}`}>
                  <span />
                  {player ? 'ACTIVA' : 'EN ESPERA'}
                </span>
              </div>
              <div className="now-playing">
                <h3>{player?.entry.name ?? 'Elige qué quieres ver'}</h3>
                <p>
                  {player
                    ? 'El contenido se reproduce solo en este navegador.'
                    : 'Explora tu biblioteca y pulsa Ver yo para empezar.'}
                </p>
              </div>
              <div className="broadcast-art">
                <MonitorPlay size={60} strokeWidth={1} />
              </div>
              {player && (
                <button className="secondary" onClick={() => setPlayer(null)}>
                  <Square size={16} />
                  Detener reproducción
                </button>
              )}
              <div className="broadcast-tip">
                <ShieldCheck size={20} />
                <p>
                  Sin servidor local ni programas auxiliares. Al cerrar la pestaña se detiene la
                  reproducción.
                </p>
              </div>
              <button className="secondary" onClick={() => navigate('settings')}>
                <Import size={16} />
                Gestionar listas
              </button>
            </aside>
          </div>
        </div>
      </main>
      {toast && (
        <div
          className={`extension-toast ${toast.error ? 'error' : ''}`}
          role={toast.error ? 'alert' : 'status'}
        >
          {toast.text}
          <button className="icon-button" onClick={() => setToast(null)} aria-label="Cerrar aviso">
            <X size={16} />
          </button>
        </div>
      )}
      {resume && (
        <ResumeDialog
          name={resume.entry.name}
          seconds={resume.position}
          emitting={false}
          onCancel={() => setResume(null)}
          onSelect={(continuing) => {
            setPlayer({ entry: resume.entry, position: continuing ? resume.position : 0 });
            setResume(null);
          }}
        />
      )}
      {player && (
        <Suspense
          fallback={
            <div className="extension-toast" role="status">
              Preparando reproductor…
            </div>
          }
        >
          <Player
            key={player.entry.id}
            entry={player.entry}
            position={player.position}
            onClose={() => {
              setPlayer(null);
              setRevision((r) => r + 1);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
