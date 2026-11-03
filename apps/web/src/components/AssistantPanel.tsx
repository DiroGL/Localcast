import { useEffect, useRef, useState } from 'react';
import { MessageCircle, ChevronDown, ChevronUp, Settings2, Send, X } from 'lucide-react';
import type { Channel, LibraryItem } from '../../../../packages/shared/src/index.js';
import {
  question,
  type AssistantMode,
  type AssistantReply,
  type AssistantStatus,
} from '../../../../packages/shared/src/assistant.js';
import { get } from '../lib/api.js';
import { ChromeAssistant } from '../lib/assistant-chrome.js';

type Turn = { question: string; reply: AssistantReply; page: number };
export function AssistantPanel({
  token,
  revision,
  disabled,
  playbackDisabled,
  onWatch,
  onEmit,
  onSeries,
}: {
  token: string;
  revision: string;
  disabled: boolean;
  playbackDisabled: boolean;
  onWatch: (c: Channel) => void;
  onEmit: (c: Channel) => void;
  onSeries: (id: string) => void;
}) {
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [open, setOpen] = useState(true),
    [configure, setConfigure] = useState(false);
  const [text, setText] = useState(''),
    [key, setKey] = useState(''),
    [model, setModel] = useState('gemini-2.5-flash-lite');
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
    setTurns([]);
    setError('');
    get<AssistantStatus>('/api/assistant/status', abort.signal)
      .then((s) => {
        setStatus(s);
        setModel(s.model);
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
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [turns, working]);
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
      const s = await api<AssistantStatus>(
        'settings',
        { mode, ...(mode === 'gemini' ? { model } : {}) },
        signal,
      );
      setStatus(s);
      setTurns([]);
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
        setTurns([]);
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
      setTurns((old) => [...old, { question: q, reply, page }].slice(-6));
      setText('');
    }, 60000);
  const connect = () =>
    void perform(async (signal) => {
      const s = await api<AssistantStatus>('gemini/connect', { key, model }, signal);
      setKey('');
      setStatus(s);
      setConfigure(false);
      setTurns([]);
      chrome.current.close();
      setNotice('Gemini conectado.');
    });
  const action = (item: LibraryItem | Channel, mode: 'watch' | 'emit') => {
    if ('itemType' in item && item.itemType === 'series') onSeries(item.id);
    else (mode === 'watch' ? onWatch : onEmit)(item as Channel);
  };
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
      </header>
      {open && (
        <>
          <div className="assistant-mode">
            {status?.mode === 'gemini'
              ? 'Gemini · conexión externa'
              : status?.mode === 'chrome'
                ? 'IA de Chrome · local'
                : 'Búsqueda básica · local'}
          </div>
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
                <label>
                  Modelo Gemini
                  <input value={model} maxLength={80} onChange={(e) => setModel(e.target.value)} />
                </label>
                <small>
                  Su disponibilidad y nivel gratuito dependen de Google. No se cambia a otros
                  modelos automáticamente.
                </small>
                <a href="https://aistudio.google.com/usage" target="_blank" rel="noreferrer">
                  Ver uso y cuotas ↗
                </a>
              </details>
              <button disabled={!key || working} onClick={connect}>
                3. Comprobar y guardar
              </button>
              {status?.connected && (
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
                        setTurns([]);
                      })
                    }
                  >
                    Desconectar y borrar clave
                  </button>
                </>
              )}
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
            {turns.map((turn, index) => (
              <article key={index} className="assistant-turn">
                <p className="assistant-question">{turn.question}</p>
                <p>{turn.reply.text}</p>
                {turn.reply.cards.map((card, i) => (
                  <div className="assistant-card" key={`${card.item.id}-${i}`}>
                    <strong>{card.item.name}</strong>
                    {card.detail && <small>{card.detail}</small>}
                    {card.rating && <small>{card.rating}</small>}
                    <div>
                      {'itemType' in card.item && card.item.itemType === 'series' ? (
                        <button disabled={disabled} onClick={() => onSeries(card.item.id)}>
                          Ver temporadas
                        </button>
                      ) : (
                        <>
                          <button
                            disabled={disabled || playbackDisabled || card.playable === false}
                            onClick={() => action(card.item, 'emit')}
                          >
                            Emitir
                          </button>
                          <button
                            disabled={disabled || playbackDisabled || card.playable === false}
                            onClick={() => action(card.item, 'watch')}
                          >
                            Ver yo
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
                {turn.reply.updatedAt && (
                  <small>
                    Guía actualizada: {new Date(turn.reply.updatedAt).toLocaleString('es')}
                  </small>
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
            ))}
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
              placeholder="Pregunta sobre Localcast…"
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
              Actualizar consulta solo metadatos del proveedor, sin abrir vídeo. Hasta 40 canales
              por actualización; indica un nombre para limitarla.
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
    </section>
  );
}
