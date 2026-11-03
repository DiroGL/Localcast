import { useEffect, useRef, useState } from 'react';
import {
  MessageCircle,
  ChevronDown,
  ChevronUp,
  Settings2,
  Send,
  X,
  Expand,
  Sparkles,
} from 'lucide-react';
import type { Channel, LibraryItem } from '../../../../packages/shared/src/index.js';
import {
  question,
  type AssistantMode,
  type AssistantReply,
  type AssistantStatus,
} from '../../../../packages/shared/src/assistant.js';
import {
  CLOUD_PROVIDERS,
  isCloudProvider,
  type CloudProvider,
} from '../../../../packages/shared/src/assistant-providers.js';
import { get } from '../lib/api.js';
import { ChromeAssistant } from '../lib/assistant-chrome.js';

function focusAnswer(container: HTMLDivElement | null) {
  if (!container) return;
  const answer = container.querySelector<HTMLElement>(
    '.assistant-turn:last-child .assistant-answer',
  );
  if (!answer) return;
  const offset =
    answer.getBoundingClientRect().top -
    container.getBoundingClientRect().top +
    container.scrollTop;
  container.scrollTop = Math.max(
    0,
    offset - Math.max(16, (container.clientHeight - answer.clientHeight) / 2),
  );
}

function HistoryModal({
  children,
  count,
  onClose,
}: {
  children: React.ReactNode;
  count: number;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    focusAnswer(log.current);
    return () => {
      element?.close();
      previous?.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    focusAnswer(log.current);
  }, [count]);
  useEffect(() => {
    const observer = new ResizeObserver(() => focusAnswer(log.current));
    if (log.current) observer.observe(log.current);
    return () => observer.disconnect();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="assistant-modal"
      aria-labelledby="assistant-history-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <header>
        <div>
          <span className="assistant-eyebrow">LOCALCAST · CONVERSACIÓN</span>
          <h2 id="assistant-history-title">Todos los mensajes</h2>
          <p>{count} consultas en esta sesión</p>
        </div>
        <button autoFocus onClick={onClose} aria-label="Cerrar historial">
          <X size={20} />
        </button>
      </header>
      <div
        ref={log}
        className="assistant-history assistant-modal-log"
        role="log"
        aria-label="Historial completo"
      >
        {children}
      </div>
      <footer>Conversación de esta sesión · Los resultados se muestran en la biblioteca</footer>
    </dialog>
  );
}

type Turn = { question: string; reply: AssistantReply; page: number };
export function AssistantPanel({
  onResults,
  token,
  revision,
  disabled,
  playbackDisabled,
  onWatch,
  onEmit,
  onSeries,
}: {
  onResults: (reply: AssistantReply, query: string) => void;
  token: string;
  revision: string;
  disabled: boolean;
  playbackDisabled: boolean;
  onWatch: (c: Channel) => void;
  onEmit: (c: Channel) => void;
  onSeries: (id: string) => void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [connectionProvider, setConnectionProvider] = useState<CloudProvider>('gemini');
  const [providerModel, setProviderModel] = useState('openai/gpt-oss-20b');
  const [allowPaid, setAllowPaid] = useState(false);
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [open, setOpen] = useState(true),
    [configure, setConfigure] = useState(false);
  const [autoModel, setAutoModel] = useState(true);
  const [text, setText] = useState(''),
    [key, setKey] = useState(''),
    [model, setModel] = useState('gemini-3.5-flash-lite');
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [working, setWorking] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]),
    [guideChannel, setGuideChannel] = useState('');
  const [availability, setAvailability] = useState('unavailable');
  const chrome = useRef(new ChromeAssistant()),
    operation = useRef<AbortController | null>(null),
    sequence = useRef(0);
  const history = useRef<HTMLDivElement>(null);
  const api = async <T,>(path: string, input: unknown, signal?: AbortSignal): Promise<T> => {
    const res = await fetch(`/api/assistant/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Localcast-Token': token },
      body: JSON.stringify(input),
      signal,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo completar la consulta.');
    return data;
  };
  const cancel = () => {
    sequence.current++;
    operation.current?.abort();
    operation.current = null;
    setWorking(false);
  };
  useEffect(() => {
    const abort = new AbortController();
    cancel();
    chrome.current.close();
    setError('');
    get<AssistantStatus>('/api/assistant/status', abort.signal)
      .then((s) => {
        setStatus(s);
        setModel(
          s.connections?.find((c) => c.provider === 'gemini')?.model ||
            CLOUD_PROVIDERS.gemini.model,
        );
        if (isCloudProvider(s.mode)) {
          setConnectionProvider(s.mode);
          setProviderModel(s.model);
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    void chrome.current.availability().then(setAvailability);
    return () => {
      abort.abort();
      sequence.current++;
      operation.current?.abort();
      chrome.current.close();
    };
  }, [revision]);
  useEffect(() => {
    focusAnswer(history.current);
  }, [turns, open]);
  const perform = async (task: (signal: AbortSignal) => Promise<void>, timeout = 35000) => {
    if (working) return;
    const abort = new AbortController(),
      id = ++sequence.current;
    operation.current = abort;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      await task(AbortSignal.any([abort.signal, AbortSignal.timeout(timeout)]));
    } catch (e) {
      if (id === sequence.current)
        setError(
          (e as Error).name === 'AbortError'
            ? 'Consulta cancelada.'
            : (e as Error).name === 'TimeoutError'
              ? 'La consulta tardó demasiado. Puedes usar Búsqueda básica.'
              : (e as Error).message,
        );
    } finally {
      if (id === sequence.current) {
        setWorking(false);
        operation.current = null;
      }
    }
  };
  const switchMode = (mode: AssistantMode) =>
    void perform(async (signal) => {
      chrome.current.close();
      if (mode === 'chrome')
        await chrome.current.activate(signal, (p) =>
          setNotice(`Descargando modelo de Chrome: ${p}%`),
        );
      const s = await api<AssistantStatus>('settings', { mode }, signal);
      setStatus(s);
      setNotice(
        mode === 'chrome'
          ? 'IA de Chrome lista. Las preguntas se procesan en este equipo.'
          : 'Modo actualizado.',
      );
    }, 180000);
  const ask = (input = text, page = 1) =>
    void perform(async (signal) => {
      const q = question(input),
        fresh = await get<AssistantStatus>('/api/assistant/status', signal);
      if (fresh.revision !== status?.revision || fresh.mode !== status?.mode) {
        setStatus(fresh);
        chrome.current.close();
        throw new Error('La biblioteca o el modo han cambiado. Repite la consulta.');
      }
      const intent =
        fresh.mode === 'chrome' ? await chrome.current.interpret(q, signal) : undefined;
      const context = turns.at(-1)?.reply.cards;
      const contextId = context?.length === 1 ? context[0].item.id : undefined;
      const reply = await api<AssistantReply>(
        fresh.mode === 'chrome' ? 'resolve' : 'query',
        { question: q, intent, contextId, page, revision: fresh.revision },
        signal,
      );
      signal.throwIfAborted();
      if (reply.cards.length || reply.total === 0) onResults(reply, q);
      setTurns((old) => [...old, { question: q, reply, page }]);
      setText('');
      const current = await get<AssistantStatus>('/api/assistant/status', signal).catch(
        () => fresh,
      );
      if (!signal.aborted) {
        setStatus(current);
        setModel(current.model);
        if (current.model !== fresh.model) setNotice(`Modelo alternativo: ${current.model}`);
      }
    }, 60000);
  const connect = () =>
    void perform(async (signal) => {
      const s = await api<AssistantStatus>(
        'gemini/connect',
        { key, model: autoModel ? 'auto' : model },
        signal,
      );
      setKey('');
      setStatus(s);
      setConfigure(false);
      chrome.current.close();
      setModel(s.model);
      setNotice('Gemini conectado · ' + s.model);
    }, 90000);
  const action = (item: LibraryItem | Channel, mode: 'watch' | 'emit') => {
    if ('itemType' in item && item.itemType === 'series') onSeries(item.id);
    else (mode === 'watch' ? onWatch : onEmit)(item as Channel);
  };
  const renderTurns = (messages: Turn[]) =>
    messages.map((turn, index) => (
      <article key={index} className="assistant-turn">
        <p className="assistant-question">{turn.question}</p>
        <div className="assistant-answer">
          <span className="assistant-answer-label">
            <Sparkles size={13} /> Localcast
          </span>
          <p>{turn.reply.text}</p>
        </div>
        {turn.reply.updatedAt && (
          <small>Guía actualizada: {new Date(turn.reply.updatedAt).toLocaleString('es')}</small>
        )}
        {turn.reply.sources?.map((s, i) => (
          <a key={i} href={s.url} target="_blank" rel="noreferrer">
            {s.title} ↗
          </a>
        ))}
        {turn.reply.searchHtml && (
          <iframe
            title="Fuentes de Google Search"
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer"
            srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'">${turn.reply.searchHtml}`}
          />
        )}
        {(turn.reply.total || 0) > turn.page * 5 && turn.reply.cards.length > 0 && (
          <button disabled={working} onClick={() => ask(turn.question, turn.page + 1)}>
            Ver más resultados
          </button>
        )}
      </article>
    ));
  return (
    <section className="assistant-panel" aria-label="Asistente de Localcast">
      <header>
        <button
          className="assistant-title"
          aria-expanded={open}
          onClick={() => {
            if (open) {
              cancel();
              chrome.current.close();
            }
            setOpen(!open);
          }}
        >
          <MessageCircle size={18} /> Asistente{' '}
          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
        <div className="assistant-header-actions">
          <button
            aria-label="Abrir historial completo"
            title="Ver todos los mensajes"
            onClick={() => setHistoryOpen(true)}
          >
            <Expand size={16} />
          </button>
          <button
            aria-label="Configurar asistente"
            aria-expanded={configure}
            onClick={() => {
              setOpen(true);
              setConfigure(!configure);
            }}
          >
            <Settings2 size={17} />
          </button>
        </div>
      </header>
      {open && (
        <>
          <div className="assistant-mode">
            {status && isCloudProvider(status.mode)
              ? CLOUD_PROVIDERS[status.mode].label + ' · conexión externa'
              : status?.mode === 'chrome'
                ? 'IA de Chrome · local'
                : 'Búsqueda básica · local'}
          </div>
          <label className="assistant-provider-select">
            <span>Responder con</span>
            <select
              aria-label="Proveedor del chat"
              value={status?.mode || 'basic'}
              disabled={working || !status}
              onChange={(e) => switchMode(e.target.value as AssistantMode)}
            >
              <option value="basic">Búsqueda básica</option>
              <option value="chrome" disabled={availability === 'unavailable'}>
                IA de Chrome
              </option>
              {(Object.keys(CLOUD_PROVIDERS) as CloudProvider[]).map((id) => (
                <option
                  key={id}
                  value={id}
                  disabled={
                    !(
                      status?.connections?.find((c) => c.provider === id)?.connected ||
                      (id === 'gemini' && status?.connected && status?.mode === 'gemini')
                    )
                  }
                >
                  {CLOUD_PROVIDERS[id].label}
                </option>
              ))}
            </select>
          </label>
          {configure && (
            <div className="assistant-settings">
              <p>Elige cómo interpretar tus preguntas.</p>
              <button disabled={working} onClick={() => switchMode('basic')}>
                Usar búsqueda básica
              </button>
              <button
                disabled={working || availability === 'unavailable'}
                onClick={() => switchMode('chrome')}
              >
                Activar IA de Chrome
              </button>
              <small>
                {availability === 'unavailable'
                  ? 'IA local de Chrome no disponible en español en este navegador o equipo.'
                  : 'Chrome puede descargar un modelo; requiere espacio y recursos del equipo.'}
              </small>
              <label>
                Configurar proveedor
                <select
                  aria-label="Configurar proveedor"
                  value={connectionProvider}
                  disabled={working}
                  onChange={(e) => {
                    const provider = e.target.value as CloudProvider;
                    setConnectionProvider(provider);
                    setKey('');
                    setAllowPaid(false);
                    setProviderModel(
                      status?.connections?.find((c) => c.provider === provider)?.model ||
                        CLOUD_PROVIDERS[provider].model,
                    );
                    if (provider === 'gemini')
                      setModel(
                        status?.connections?.find((c) => c.provider === provider)?.model ||
                          CLOUD_PROVIDERS.gemini.model,
                      );
                  }}
                >
                  {(Object.keys(CLOUD_PROVIDERS) as CloudProvider[]).map((id) => (
                    <option key={id} value={id}>
                      {CLOUD_PROVIDERS[id].label}
                      {CLOUD_PROVIDERS[id].paid ? ' · De pago' : ' · Nivel gratuito'}
                    </option>
                  ))}
                </select>
              </label>
              {connectionProvider === 'gemini' ? (
                <>
                  {' '}
                  <strong>Conectar Gemini</strong>
                  <p>
                    Obtén tu clave, pégala y guárdala. Solo Gemini envía tus preguntas a Google. La
                    cuota y posibles cargos dependen de tu proyecto.
                  </p>
                  <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
                    1. Obtener mi clave en Google AI Studio ↗
                  </a>
                  <label>
                    2. Clave de Gemini
                    <input
                      type="password"
                      value={key}
                      autoComplete="off"
                      maxLength={512}
                      onChange={(e) => setKey(e.target.value)}
                      placeholder="Pega tu clave"
                    />
                  </label>
                  <details>
                    <summary>Modelo y cuotas</summary>
                    <label className="assistant-auto">
                      <input
                        type="checkbox"
                        checked={autoModel}
                        onChange={(e) => setAutoModel(e.target.checked)}
                      />{' '}
                      Priorizar un modelo estable y ligero con nivel gratuito
                    </label>
                    <label>
                      Modelo Gemini
                      <input
                        disabled={autoModel}
                        value={model}
                        maxLength={80}
                        onChange={(e) => setModel(e.target.value)}
                      />
                    </label>
                    <small>
                      Recomendado: Gemini 3.5 Flash-Lite. La cuota depende de tu proyecto en Google.
                      La selección prioriza modelos estables. Si falla uno, se prueba otro
                      disponible con nivel gratuito; 3.8 Flash queda como último recurso.
                    </small>
                    <a href="https://aistudio.google.com/usage" target="_blank" rel="noreferrer">
                      Ver uso y cuotas ↗
                    </a>
                  </details>
                  <button disabled={!key || working} onClick={connect}>
                    3. Comprobar y guardar
                  </button>
                  {(status?.connections?.find((c) => c.provider === 'gemini')?.connected ??
                    (status?.mode === 'gemini' && status.connected)) && (
                    <>
                      <button disabled={working} onClick={() => switchMode('gemini')}>
                        Usar Gemini conectado
                      </button>
                      <button
                        disabled={working}
                        onClick={() =>
                          void perform(async (signal) => {
                            const s = await api<AssistantStatus>('gemini/disconnect', {}, signal);
                            setStatus(s);
                            setKey('');
                          })
                        }
                      >
                        Desconectar y borrar clave
                      </button>
                    </>
                  )}
                </>
              ) : (
                <>
                  <strong>Conectar {CLOUD_PROVIDERS[connectionProvider].label}</strong>
                  <a
                    href={CLOUD_PROVIDERS[connectionProvider].keys}
                    target="_blank"
                    rel="noreferrer"
                  >
                    1. Obtener mi clave ↗
                  </a>
                  <label>
                    2. Clave de {CLOUD_PROVIDERS[connectionProvider].label}
                    <input
                      type="password"
                      autoComplete="off"
                      value={key}
                      maxLength={512}
                      onChange={(e) => setKey(e.target.value)}
                      placeholder="Pega tu clave"
                    />
                  </label>
                  <label>
                    Modelo
                    <input
                      value={providerModel}
                      maxLength={120}
                      onChange={(e) => setProviderModel(e.target.value)}
                      placeholder={
                        connectionProvider === 'opencode'
                          ? 'Identificador del modelo de pago'
                          : 'Modelo'
                      }
                    />
                  </label>
                  <small>
                    {connectionProvider === 'openrouter'
                      ? 'openrouter/free elige un modelo gratuito. También se aceptan modelos :free; la cuota se comparte entre modelos.'
                      : connectionProvider === 'groq'
                        ? 'Modelo ligero recomendado: openai/gpt-oss-20b. Cuota y condiciones según tu cuenta de Groq.'
                        : connectionProvider === 'opencode'
                          ? 'Los modelos gratuitos de OpenCode no admiten aplicaciones externas. Requiere una clave con acceso a un modelo de pago.'
                          : 'API de pago por consumo. Requiere acceso y saldo en el proveedor.'}
                  </small>
                  {CLOUD_PROVIDERS[connectionProvider].paid && (
                    <label className="assistant-auto">
                      <input
                        type="checkbox"
                        checked={allowPaid}
                        onChange={(e) => setAllowPaid(e.target.checked)}
                      />
                      Acepto usar la API de pago de este proveedor
                    </label>
                  )}
                  <button
                    disabled={
                      working ||
                      !key ||
                      !providerModel ||
                      (CLOUD_PROVIDERS[connectionProvider].paid && !allowPaid)
                    }
                    onClick={() =>
                      void perform(async (signal) => {
                        const next = await api<AssistantStatus>(
                          'providers/connect',
                          { provider: connectionProvider, key, model: providerModel, allowPaid },
                          signal,
                        );
                        setStatus(next);
                        setModel(next.model);
                        setKey('');
                        setConfigure(false);
                        setNotice('Conectado: ' + CLOUD_PROVIDERS[connectionProvider].label);
                      })
                    }
                  >
                    Comprobar y guardar conexión
                  </button>
                  {status?.connections?.find((c) => c.provider === connectionProvider)
                    ?.connected && (
                    <button
                      disabled={working}
                      onClick={() =>
                        void perform(async (signal) => {
                          const next = await api<AssistantStatus>(
                            'providers/disconnect',
                            { provider: connectionProvider },
                            signal,
                          );
                          setStatus(next);
                          setModel(next.model);
                          setKey('');
                        })
                      }
                    >
                      Borrar clave de {CLOUD_PROVIDERS[connectionProvider].label}
                    </button>
                  )}
                </>
              )}
              {isCloudProvider(status?.mode) && status.mode !== 'gemini' && (
                <label className="assistant-auto">
                  <input
                    type="checkbox"
                    disabled={
                      working ||
                      !status.connections?.find((c) => c.provider === 'gemini')?.connected
                    }
                    checked={status.webProvider === 'gemini'}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      void perform(async (signal) =>
                        setStatus(
                          await api<AssistantStatus>(
                            'settings',
                            { mode: status.mode, webProvider: enabled ? 'gemini' : 'none' },
                            signal,
                          ),
                        ),
                      );
                    }}
                  />
                  Usar Gemini para búsqueda web
                </label>
              )}
              <small>
                Las preguntas se envían al proveedor seleccionado. La guía y el catálogo se
                consultan localmente. Las búsquedas web requieren Gemini conectado y acceso a Google
                Search.
              </small>
              <small>
                La clave se guarda cifrada para tu usuario de Windows. No se comparte con
                espectadores.
              </small>
            </div>
          )}
          {status?.mode === 'chrome' && !chrome.current.ready() && (
            <button disabled={working} onClick={() => switchMode('chrome')}>
              Activar IA de Chrome para esta sesión
            </button>
          )}
          <div className="assistant-history" ref={history} role="log" aria-label="Conversación">
            {!turns.length && (
              <p className="assistant-empty">
                Pregunta por tu catálogo o programación. Por ejemplo: «Busca Matrix» o «¿Qué ponen
                ahora en La 1?».
              </p>
            )}
            {renderTurns(turns.slice(-1))}
          </div>
          <div role="status" className="assistant-notice">
            {notice || (working ? 'Consultando…' : '')}
          </div>
          {error && (
            <p role="alert" className="assistant-error">
              {error}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask();
            }}
          >
            <label className="sr-only" htmlFor="assistant-question">
              Pregunta al asistente
            </label>
            <textarea
              id="assistant-question"
              rows={2}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="¿Qué quieres ver?"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (!working && text.trim()) ask();
                }
              }}
            />
            <button
              type="submit"
              disabled={working || !text.trim() || !status || disabled}
              aria-label="Enviar pregunta"
            >
              <Send size={17} />
            </button>
          </form>
          {working && (
            <button onClick={cancel}>
              <X size={14} /> Cancelar
            </button>
          )}
          <details className="assistant-guide">
            <summary>Guía guardada · {status?.guide.channels || 0} canales</summary>
            <p>
              Actualizar consulta solo metadatos del proveedor, sin abrir vídeo. Indica un nombre de
              canal para limitar la actualización.
            </p>
            <label>
              Canal
              <input
                value={guideChannel}
                onChange={(e) => setGuideChannel(e.target.value)}
                maxLength={100}
                placeholder="Ej.: La 1"
              />
            </label>
            <button
              disabled={working || !status || disabled}
              onClick={() =>
                void perform(async (signal) => {
                  const result = await api<{ text: string }>(
                    'guide/refresh',
                    { query: guideChannel, revision: status?.revision },
                    signal,
                  );
                  setNotice(result.text);
                  setStatus(await get<AssistantStatus>('/api/assistant/status', signal));
                }, 125000)
              }
            >
              Actualizar guía
            </button>
            {status?.guide.updatedAt && (
              <small>{new Date(status.guide.updatedAt).toLocaleString('es')}</small>
            )}
          </details>
        </>
      )}
      {historyOpen && (
        <HistoryModal count={turns.length} onClose={() => setHistoryOpen(false)}>
          {!turns.length ? (
            <p className="assistant-empty">
              Todavía no hay mensajes. Haz tu primera pregunta en el chat.
            </p>
          ) : (
            renderTurns(turns)
          )}
        </HistoryModal>
      )}
    </section>
  );
}
