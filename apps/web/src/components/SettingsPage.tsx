import { useState, useRef, useEffect, type ChangeEvent, type FormEvent } from 'react';
import {
  Radio,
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
  FolderInput,
  Network,
  Cpu,
  Download,
} from 'lucide-react';
import type { MediaInfo, AppStatus, Settings } from '../../../../packages/shared/src/index.js';
import { EMIT_HEIGHTS, heightLabel } from '../../../../packages/shared/src/index.js';
import { get, type Bootstrap } from '../lib/api.js';
type EncodingResult = { encoder: string; speed: number; realtime: boolean; unsupported?: boolean };
const ENCODER_NAMES: Record<string, string> = {
  libx264: 'el procesador',
  h264_nvenc: 'NVIDIA NVENC',
  h264_qsv: 'Intel Quick Sync',
  h264_amf: 'AMD AMF',
};
/** What Ajustes says about the encoder at a resolution above 1080p. */
function encodingNote(
  encoding: { key: string; result?: EncodingResult; error?: string } | null,
  key: string,
) {
  const note =
    'Solo se emite a esta resolución si la fuente la tiene (nunca se amplía). Los televisores la reciben a 30 imágenes por segundo como máximo.';
  if (!encoding || encoding.key !== key) return note;
  if (encoding.error) return `${note} No se pudo medir el codificador: ${encoding.error}`;
  const result = encoding.result;
  if (!result) return `${note} Midiendo si este equipo llega a tiempo real…`;
  const name = ENCODER_NAMES[result.encoder] ?? result.encoder;
  if (result.unsupported)
    return `⚠ ${name} no admite esta resolución: la emisión se quedará en 1080p.`;
  const speed = result.speed.toLocaleString('es-ES', { maximumFractionDigits: 2 });
  return result.realtime
    ? `${note} Este equipo la prepara a ${speed}× con ${name}: llega a tiempo real.`
    : `⚠ Este equipo solo la prepara a ${speed}× con ${name}: no llega a tiempo real con margen y la emisión irá a tirones. Elige 1080p${result.encoder === 'libx264' ? ' o un codificador por GPU' : ''}.`;
}
type PortalConfig = { endpoint: string; approved: string[] };
export function SettingsPage({
  boot,
  media,
  status,
  post,
  onSaved,
  onMedia,
  onError,
  onDemo,
  onUploaded,
}: {
  boot: Bootstrap;
  media: MediaInfo | null;
  status: AppStatus;
  post: <T>(path: string, input?: unknown) => Promise<T>;
  onSaved: (s: Settings) => void;
  onMedia: (m: MediaInfo) => void;
  onError: (s: string) => void;
  onDemo: () => void;
  onUploaded: (playlists: string[]) => void;
}) {
  const [values, setValues] = useState(boot.settings);
  /** Ajustes measures the encoder when a resolution above 1080p is chosen. */
  const [encoding, setEncoding] = useState<{
    key: string;
    result?: EncodingResult;
    error?: string;
  } | null>(null);
  const [file, setFile] = useState(boot.stats.source ?? boot.playlists[0] ?? '');
  const [saving, setSaving] = useState(false);
  const [savingAdult, setSavingAdult] = useState(false);
  const [savingBuffer, setSavingBuffer] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [link, setLink] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [origins, setOrigins] = useState<string[]>([]);
  const [approved, setApproved] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const api = endpoint.trim() ? { endpoint: endpoint.trim(), approved } : null;
  const needsApproval = !!api && !approved.length;
  const [savedSource, setSavedSource] = useState<{
    filename: string;
    url: string | null;
    api?: PortalConfig;
    error?: string;
  } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (boot.stats.source) setFile(boot.stats.source);
  }, [boot.stats.source]);
  useEffect(() => {
    setLink('');
    setEndpoint('');
    setOrigins([]);
    setApproved([]);
    setSavedSource(null);
    if (!file) return;
    const controller = new AbortController();
    void get<{ url: string | null; api?: PortalConfig }>(
      `/api/playlists/source?filename=${encodeURIComponent(file)}`,
      controller.signal,
    )
      .then(({ url, api }) => {
        if (controller.signal.aborted) return;
        setSavedSource({ filename: file, url, api });
        setEndpoint(api?.endpoint ?? '');
        setOrigins(api?.approved ?? []);
        setApproved(api?.approved ?? []);
        setLink(url ?? '');
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted)
          setSavedSource({ filename: file, url: null, error: error.message });
      });
    return () => controller.abort();
  }, [file]);
  const selectedSource = savedSource?.filename === file ? savedSource : null;
  const sourceLoading = Boolean(file) && !selectedSource;
  const linkIsSaved = selectedSource?.url != null && link.trim() === selectedSource.url;
  const checkPortals = async () => {
    setChecking(true);
    try {
      const result = await post<{ origins: string[] }>('/api/playlists/portals', {
        endpoint: endpoint.trim(),
      });
      setOrigins(result.origins);
      setApproved((current) => current.filter((origin) => result.origins.includes(origin)));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;
    if (!/\.m3u$/i.test(selected.name) || selected.size > 512 * 1024 * 1024) {
      onError('Selecciona un archivo .m3u de hasta 512 MB.');
      return;
    }
    setUploading(true);
    try {
      const response = await fetch(
        `/api/playlists/upload?filename=${encodeURIComponent(selected.name)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Localcast-Token': boot.token },
          body: selected,
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'No se pudo importar la lista.');
      setFile(result.filename);
      onUploaded(result.playlists);
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setUploading(false);
    }
  };
  const download = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !link.trim() ||
      checking ||
      needsApproval ||
      linkIsSaved ||
      sourceLoading ||
      uploading ||
      downloading ||
      updating ||
      status.importing
    )
      return;
    setDownloading(true);
    try {
      const result = await post<{ filename: string; playlists: string[] }>(
        '/api/playlists/download',
        { url: link.trim(), api },
      );
      setFile(result.filename);
      onUploaded(result.playlists);
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setDownloading(false);
    }
  };
  const importingList = checking || uploading || downloading || updating || status.importing;
  const active =
    !['idle', 'error'].includes(status.stream.phase) ||
    !['idle', 'error'].includes(status.local.phase);
  useEffect(() => {
    const key = `${values.maxHeight}:${values.encoder}`;
    if (values.maxHeight <= 1080 || active || encoding?.key === key) return;
    let current = true;
    setEncoding({ key });
    const timer = setTimeout(() => {
      post<EncodingResult>('/api/encoder/check', {
        maxHeight: values.maxHeight,
        encoder: values.encoder,
      })
        .then((result) => current && setEncoding({ key, result }))
        .catch((error: Error) => current && setEncoding({ key, error: error.message }));
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // Only a new resolution or encoder is measured again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values.maxHeight, values.encoder, active]);
  const save = async () => {
    setSaving(true);
    try {
      onSaved(await post<Settings>('/api/settings', values));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const toggleAdult = async (hideAdult: boolean) => {
    setSavingAdult(true);
    const previous = values.hideAdult;
    setValues((current) => ({ ...current, hideAdult }));
    try {
      const saved = await post<Settings>('/api/settings', { hideAdult });
      setValues((current) => ({ ...current, hideAdult: saved.hideAdult }));
      onSaved(saved);
    } catch (e) {
      setValues((current) => ({ ...current, hideAdult: previous }));
      onError((e as Error).message);
    } finally {
      setSavingAdult(false);
    }
  };
  const changeBuffer = async (bufferMode: Settings['bufferMode']) => {
    setSavingBuffer(true);
    const previous = values.bufferMode;
    setValues((current) => ({ ...current, bufferMode }));
    try {
      const saved = await post<Settings>('/api/settings', { bufferMode });
      setValues((current) => ({ ...current, bufferMode: saved.bufferMode }));
      onSaved(saved);
    } catch (e) {
      setValues((current) => ({ ...current, bufferMode: previous }));
      onError((e as Error).message);
    } finally {
      setSavingBuffer(false);
    }
  };
  const reimport = async () => {
    setUpdating(true);
    try {
      await post('/api/import', { filename: file, ...(linkIsSaved ? { api } : {}) });
      if (linkIsSaved) setSavedSource({ filename: file, url: link.trim(), api: api ?? undefined });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setUpdating(false);
    }
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">HECHO A TU MEDIDA</div>
          <h1>Todo bajo control.</h1>
          <p>Configura tu red y deja lista la próxima emisión.</p>
        </div>
      </div>
      <section className="settings-section">
        <div className="section-title">
          <ShieldCheck size={19} />
          <div>
            <h2>Gestión desde la red local</h2>
            <p>Al emitir, Windows autoriza los puertos de vídeo y gestión.</p>
          </div>
        </div>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={values.managementLan !== false}
            disabled={active || saving}
            onChange={(e) =>
              setValues((current) => ({ ...current, managementLan: e.target.checked }))
            }
          />
          Abrir el puerto {window.location.port || '3000'} de gestión en la LAN al emitir
        </label>
        <p className="field-note">
          Se cierra al detener la emisión. Solo permite equipos de la misma subred local; excluye
          Hamachi y las interfaces identificadas como VPN. Guarda los ajustes para aplicar el
          cambio.
        </p>
      </section>
      <section className="settings-section">
        <div className="section-title">
          <ShieldCheck size={19} />
          <div>
            <h2>Contenido de la biblioteca</h2>
            <p>Elige qué contenido aparece al navegar.</p>
          </div>
        </div>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={values.hideAdult}
            disabled={savingAdult || saving}
            onChange={(e) => void toggleAdult(e.target.checked)}
            aria-describedby="adult-content-note"
          />
          Ocultar contenido +18
          {savingAdult && <LoaderCircle size={16} className="spin" />}
        </label>
        <p className="field-note" id="adult-content-note">
          Oculta los títulos y las carpetas marcados como +18, XXX o adultos, también en búsquedas y
          favoritos. Se guarda automáticamente. Desactívalo para volver a mostrarlos.
        </p>
      </section>
      <section className="settings-section">
        <div className="section-title">
          <Signal size={19} />
          <div>
            <h2>Margen de reproducción</h2>
            <p>Cuánto colchón guardan los reproductores frente a una conexión irregular.</p>
          </div>
        </div>
        <label>
          Margen
          <select
            value={values.bufferMode}
            disabled={savingBuffer || saving}
            onChange={(e) => void changeBuffer(e.target.value as Settings['bufferMode'])}
            aria-describedby="buffer-mode-note"
          >
            <option value="auto">Automático · sube solo si el dispositivo se corta</option>
            <option value="none">Sin búfer · lo mínimo que permite HLS</option>
            <option value="short">Corto · menos retraso</option>
            <option value="balanced">Normal · algo de colchón</option>
            <option value="long">Largo · para conexiones inestables</option>
            <option value="max">Máximo · 60 s en películas y series</option>
          </select>
          {savingBuffer && <LoaderCircle size={16} className="spin" />}
        </label>
        <p className="field-note" id="buffer-mode-note">
          Un margen mayor aguanta cortes de la conexión o del proveedor, pero la imagen llega con
          más retraso y cada dispositivo descarga algo más. En Automático cada dispositivo empieza
          con el margen corto y sube un nivel solo si se corta; con varios dispositivos a la vez no
          pasa del nivel normal. Máximo solo se elige a mano: carga hasta 60 s en películas y series
          (menos en Ver yo con archivos muy pesados). En los canales en directo, en Chromecast, en
          Fire TV con VLC, en la app de Samsung y en televisores antiguos funciona como Largo. Sin
          búfer es lo contrario: cada reproductor guarda solo una pieza (unos 2 s), el servidor no
          se adelanta a la reproducción y se oculta el medidor; es para cuando el colchón da
          tirones, pero cualquier corte de la conexión se nota al instante. Se guarda
          automáticamente; una emisión en marcha usa el cambio al iniciar la siguiente.
        </p>
      </section>
      <section className="settings-section">
        <div className="section-title">
          <FolderInput size={22} strokeWidth={1.7} />
          <div>
            <h2>Tu lista de contenido</h2>
            <p>Importa una lista M3U desde tu ordenador o descárgala desde un enlace.</p>
          </div>
        </div>
        <input
          ref={chooser}
          type="file"
          accept=".m3u"
          aria-label="Archivo M3U"
          hidden
          onChange={(event) => void upload(event)}
        />
        <button
          className="secondary compact"
          disabled={importingList}
          onClick={() => chooser.current?.click()}
        >
          {uploading ? <LoaderCircle size={15} className="spin" /> : <FolderInput size={15} />}
          {uploading ? 'Guardando lista…' : 'Seleccionar archivo M3U'}
        </button>
        <p className="field-note">
          Se guarda una copia local. Tu archivo original permanece intacto.
        </p>
        <form className="playlist-download" onSubmit={(event) => void download(event)}>
          <div className="playlist-link-heading">
            <label htmlFor="playlist-link">Enlace de la lista M3U</label>
            <span
              className={`playlist-link-state ${linkIsSaved ? 'saved' : 'pending'}`}
              aria-live="polite"
            >
              {sourceLoading ? (
                <>
                  <LoaderCircle size={13} className="spin" /> Consultando enlace…
                </>
              ) : linkIsSaved ? (
                <>
                  <CheckCircle2 size={13} /> Enlace guardado
                </>
              ) : selectedSource?.error ? (
                <>
                  <AlertCircle size={13} /> No se pudo consultar el enlace
                </>
              ) : link.trim() ? (
                <>
                  <CircleHelp size={13} /> Enlace sin guardar
                </>
              ) : null}
            </span>
          </div>
          <textarea
            id="playlist-link"
            rows={2}
            value={link}
            onChange={(event) => {
              setLink(event.target.value);
              setApproved([]);
            }}
            placeholder="https://servidor.com/lista…"
            maxLength={65536}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            inputMode="url"
            disabled={importingList || sourceLoading}
            aria-describedby="playlist-link-note"
          />
          <label htmlFor="api-servidor">API-servidor (opcional)</label>
          <textarea
            id="api-servidor"
            rows={1}
            value={endpoint}
            onChange={(event) => {
              setEndpoint(event.target.value);
              setOrigins([]);
              setApproved([]);
            }}
            placeholder="https://proveedor.example/configuracion.json"
            maxLength={4096}
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            disabled={importingList || sourceLoading}
            aria-describedby="portal-note"
          />
          <p className="field-note" id="portal-note">
            Introduce la URL HTTPS que devuelve los portales en JSON. La consulta no incluye el
            enlace M3U. Deja el campo vacío para usar solo tu enlace.
          </p>
          {api && (
            <>
              <button
                type="button"
                className="secondary compact"
                onClick={() => void checkPortals()}
                disabled={importingList || sourceLoading}
              >
                {checking ? 'Consultando…' : 'Consultar portales'}
              </button>
              {origins.length > 0 && (
                <fieldset className="portal-choices">
                  <legend>Portales de confianza</legend>
                  <p className="field-note">
                    Los portales que marques recibirán la ruta y las credenciales de tu enlace M3U.
                    Verifica cada dirección con tu proveedor.
                  </p>
                  {origins.map((origin) => (
                    <label key={origin}>
                      <input
                        type="checkbox"
                        checked={approved.includes(origin)}
                        disabled={importingList}
                        onChange={(event) =>
                          setApproved(
                            event.target.checked
                              ? [...approved, origin]
                              : approved.filter((o) => o !== origin),
                          )
                        }
                      />
                      {origin}
                    </label>
                  ))}
                </fieldset>
              )}
            </>
          )}
          {linkIsSaved && JSON.stringify(api) !== JSON.stringify(selectedSource?.api ?? null) && (
            <p className="field-note" role="status">
              Pulsa «Actualizar catálogo» para guardar los cambios de API-servidor en esta lista.
            </p>
          )}
          <button
            type="submit"
            className="secondary compact"
            disabled={
              needsApproval || !link.trim() || linkIsSaved || sourceLoading || importingList
            }
          >
            {downloading ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}
            {downloading ? 'Descargando lista…' : 'Descargar e importar'}
          </button>
          <p className="field-note" id="playlist-link-note">
            Pega el enlace completo, aunque sea largo o no termine en .m3u. Se descarga una copia
            local y se importa automáticamente. El enlace queda guardado para las próximas
            actualizaciones. Máximo 512 MB.
          </p>
        </form>
        <label>
          Archivo de origen
          <select value={file} onChange={(e) => setFile(e.target.value)} disabled={importingList}>
            {boot.playlists.map((name) => (
              <option key={name}>{name}</option>
            ))}
            {!boot.playlists.length && <option value="">No hay archivos M3U</option>}
          </select>
        </label>
        <div className="settings-inline">
          <span>
            {boot.stats.importedAt
              ? `Última importación: ${new Date(boot.stats.importedAt).toLocaleString('es-ES')}`
              : 'Pendiente de importar'}
            {boot.stats.invalid > 0 ? ` · ${boot.stats.invalid} entradas omitidas` : ''}
          </span>
          <button
            className="secondary compact"
            disabled={!file || importingList || sourceLoading || (linkIsSaved && needsApproval)}
            title={updating || status.importing ? 'Actualizando catálogo' : 'Actualizar catálogo'}
            aria-label={
              updating || status.importing ? 'Actualizando catálogo' : 'Actualizar catálogo'
            }
            onClick={() => void reimport()}
          >
            <RefreshCw size={15} className={updating || status.importing ? 'spin' : ''} />
            {!updating && !status.importing && 'Actualizar catálogo'}
          </button>
        </div>
        <p className="field-note">
          Las listas con enlace se actualizan una vez al arrancar Localcast. Abrir o recargar el
          navegador no inicia otra descarga. Actualizar catálogo permite descargarlas de nuevo; las
          listas locales se vuelven a leer. No se descargan vídeos.
        </p>
      </section>
      <section className="settings-section">
        <div className="section-title">
          <Network size={22} strokeWidth={1.7} />
          <div>
            <h2>Red y emisión</h2>
            <p>Comparte por Ethernet, Wi-Fi y Hamachi, en cualquier perfil de Windows.</p>
          </div>
        </div>
        {active && (
          <div className="notice">
            <CircleHelp size={16} />
            <span>Detén la emisión y la reproducción local para cambiar los ajustes.</span>
          </div>
        )}
        <fieldset disabled={active || saving}>
          <label>
            Interfaz de red
            <select
              value={values.networkAddress}
              onChange={(e) => setValues({ ...values, networkAddress: e.target.value })}
            >
              <option value="all">Todas mis redes · LAN + Hamachi/VPN</option>
              {boot.networks.map((n) => (
                <option key={n.address} value={n.address}>
                  {n.name} · {n.address}
                </option>
              ))}
            </select>
            <span className="field-note">
              Puerto TCP 3001. Admite perfiles Público, Privado y Dominio. Activa Hamachi antes de
              iniciar la emisión; cada red tendrá su propio enlace.
            </span>
          </label>
          <div className="form-grid">
            <label>
              Resolución máxima
              <select
                value={values.maxHeight}
                onChange={(e) => setValues({ ...values, maxHeight: Number(e.target.value) })}
              >
                {EMIT_HEIGHTS.map((h) => (
                  <option key={h} value={h}>
                    {heightLabel(h)}
                    {h === 720
                      ? ' · Equilibrada'
                      : h === 1080
                        ? ' · Mayor exigencia'
                        : h > 1080
                          ? ' · Solo si la fuente la tiene'
                          : ''}
                  </option>
                ))}
              </select>
              {values.maxHeight > 1080 && (
                <span className="field-note" role="status" data-testid="encoder-check">
                  {encodingNote(encoding, `${values.maxHeight}:${values.encoder}`)}
                </span>
              )}
            </label>
            <label>
              Codificador
              <select
                value={values.encoder}
                onChange={(e) =>
                  setValues({ ...values, encoder: e.target.value as Settings['encoder'] })
                }
              >
                <option value="auto">Automático · GPU si funciona</option>
                <option value="libx264">CPU · H.264</option>
                {media?.encoders
                  .filter((e) => e !== 'libx264' && e !== 'auto')
                  .map((e) => (
                    <option key={e} value={e}>
                      {e === 'h264_nvenc'
                        ? 'NVIDIA NVENC'
                        : e === 'h264_qsv'
                          ? 'Intel Quick Sync'
                          : 'AMD AMF'}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Tipo de fuente
              <select
                value={values.sourceMode}
                onChange={(e) =>
                  setValues({ ...values, sourceMode: e.target.value as Settings['sourceMode'] })
                }
              >
                <option value="auto">Detectar automáticamente</option>
                <option value="live">Canal en directo</option>
                <option value="vod">Película o episodio</option>
              </select>
            </label>
            <label>
              Perfil de CPU
              <select
                value={values.preset}
                onChange={(e) =>
                  setValues({ ...values, preset: e.target.value as Settings['preset'] })
                }
              >
                <option value="balanced">Equilibrado · Menor consumo</option>
                <option value="quality">Más calidad · Mayor consumo</option>
              </select>
            </label>
          </div>
          <p className="field-note">
            Estos ajustes de calidad se aplican a Emitir. Ver yo utiliza la calidad de la fuente,
            sin límite de resolución. Las calidades de emisión se crean sin ampliar la fuente.
            Empieza con 720p y comprueba la fluidez.
          </p>
          <button
            className="primary"
            onClick={() => void save()}
            disabled={saving || savingAdult || savingBuffer || active}
          >
            {saving ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}Guardar
            ajustes
          </button>
        </fieldset>
      </section>
      <section className="settings-section">
        <div className="section-title">
          <Cpu size={22} strokeWidth={1.7} />
          <div>
            <h2>Herramientas multimedia</h2>
            <p>{media?.cpu || 'Comprobando equipo…'}</p>
          </div>
        </div>
        <div className="tool-status">
          <span>
            {media?.ffmpeg ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}FFmpeg
          </span>
          <span>
            {media?.ffprobe ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}FFprobe
          </span>
          <button
            className="text-button"
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true);
              void get<MediaInfo>('/api/media')
                .then(onMedia)
                .catch((e) => onError(e.message))
                .finally(() => setRefreshing(false));
            }}
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            Comprobar
          </button>
        </div>
        {!media?.available && (
          <p className="field-note">
            Ejecuta Preparar.cmd para instalar las herramientas dentro de esta carpeta.
          </p>
        )}
        <div className="demo-row">
          <div>
            <strong>Comprobar con una carta de ajuste</strong>
            <p>Genera imagen y sonido de prueba sin abrir ningún enlace de tu lista.</p>
          </div>
          <button
            className="secondary compact"
            disabled={!media?.available || active}
            onClick={onDemo}
          >
            <Play size={14} />
            Emitir prueba
          </button>
        </div>
      </section>
      <div className="settings-footnote">
        <ShieldCheck size={18} />
        <p>
          El servidor de vídeo funciona con permisos normales. Solo el auxiliar que gestiona su
          regla del firewall solicita permisos de administrador al pulsar Emitir por primera vez en
          la sesión. Al detener la emisión se cierra el acceso. Al cerrar la última pestaña del
          panel, la aplicación se apaga tras 12 segundos; puedes recargarla durante ese margen sin
          cortar la reproducción.
        </p>
      </div>
    </>
  );
}
