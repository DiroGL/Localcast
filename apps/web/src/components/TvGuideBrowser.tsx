import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, X, Search, ChevronLeft, ChevronRight, Radio, RefreshCw } from 'lucide-react';
import type { TvGuide, AssistantStatus } from '../../../../packages/shared/src/assistant.js';
import { get, hasApiTransport, type Bootstrap } from '../lib/api.js';
import '../tv-guide.css';
import { preloadTvGuide, useTvGuideSnapshot } from '../lib/tv-guide-cache.js';
type Programme = TvGuide['programmes'][number];
const HOUR = 3600;
const WIDTH = 1320;
const SPAN = 6 * HOUR;
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es');
export function TvGuideBrowser({ channel, onClose }: { channel: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(channel);
  const [query, setQuery] = useState('');
  const { data, error: loadError } = useTvGuideSnapshot();
  const [start, setStart] = useState(() => {
    const relevant = data?.programmes.filter((p) => !channel || p.channel === channel) || [];
    const current = Date.now() / 1000;
    const anchor = relevant.some((p) => p.start <= current && p.end > current)
      ? current
      : (relevant.find((p) => p.end > current)?.start ?? relevant[0]?.start ?? current);
    return Math.floor(anchor / HOUR) * HOUR;
  });
  const [scrollTop, setScrollTop] = useState(0);
  const [now, setNow] = useState(Date.now() / 1000);
  const [active, setActive] = useState<Programme | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const [progress, setProgress] = useState({ running: false, total: 0, processed: 0, failed: 0 });
  useEffect(() => {
    const abort = new AbortController();
    let wasRunning = false;
    const poll = async () => {
      try {
        const result = await get<typeof progress>('/api/assistant/guide/progress', abort.signal);
        setProgress(result);
        if (wasRunning && !result.running) void preloadTvGuide(undefined, true);
        wasRunning = result.running;
      } catch {}
    };
    void poll();
    const timer = setInterval(() => void poll(), 3000);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    dialog.current?.showModal();
    const timer = setInterval(() => setNow(Date.now() / 1000), 30000);
    return () => clearInterval(timer);
  }, []);
  const zone =
    data?.programmes.find((p) => !selected || p.channel === selected)?.zone || 'Europe/Madrid';
  const time = (seconds: number, z = zone) =>
    new Intl.DateTimeFormat('es', { timeZone: z, hour: '2-digit', minute: '2-digit' }).format(
      new Date(seconds * 1000),
    );
  const date = (seconds: number) =>
    new Intl.DateTimeFormat('es', {
      timeZone: zone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date(seconds * 1000));
  const rows = useMemo(() => {
    const q = normalize(query.trim());
    const byChannel = new Map<string, Programme[]>();
    for (const p of data?.programmes || []) {
      const list = byChannel.get(p.channel) || [];
      list.push(p);
      byChannel.set(p.channel, list);
    }
    return (data?.channels || [])
      .filter((c) => !selected || c.id === selected)
      .map((c) => ({ ...c, items: byChannel.get(c.id) || [] }))
      .filter(
        (c) =>
          !q ||
          normalize(c.name).includes(q) ||
          c.items.some((p) => normalize(p.title + ' ' + p.description).includes(q)),
      )
      .map((c) => ({
        ...c,
        items: c.items.filter((p) => p.end > start && p.start < start + SPAN),
      }));
  }, [data, query, selected, start]);
  const firstRow = Math.min(
    Math.max(0, rows.length - 1),
    Math.max(0, Math.floor((scrollTop - 44) / 85) - 4),
  );
  const visibleRows = rows.slice(firstRow, firstRow + 20);
  async function refresh() {
    if (hasApiTransport()) {
      onClose();
      window.dispatchEvent(new Event('localcast-open-guide-settings'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const [bootstrap, status] = await Promise.all([
        get<Bootstrap>('/api/bootstrap'),
        get<AssistantStatus>('/api/assistant/status'),
      ]);
      const response = await fetch('/api/assistant/guide/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Localcast-Token': bootstrap.token },
        body: JSON.stringify({
          query: '',
          channelId: selected || undefined,
          revision: status.revision,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'No se pudo actualizar la guía.');
      setNotice(result.text);
      await preloadTvGuide(undefined, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo actualizar la guía.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog ref={dialog} className="tv-guide" onCancel={onClose} onClose={onClose}>
      <header className="epg-header">
        <div>
          <span className="epg-eyebrow">EXPLORA LA PROGRAMACIÓN</span>
          <h2>
            <CalendarDays size={24} />
            Guía de TV
          </h2>
        </div>
        <button className="epg-close" onClick={onClose} aria-label="Cerrar guía">
          <X size={22} />
        </button>
      </header>
      <div className="tv-guide-tools">
        <label className="epg-search">
          <Search size={17} />
          <input
            type="search"
            aria-label="Buscar en la guía"
            placeholder="Buscar canal o programa…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(null);
            }}
          />
        </label>
        <select
          aria-label="Canal de la guía"
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            setActive(null);
          }}
        >
          <option value="">Todos los canales</option>
          {data?.channels.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <button className="secondary compact" disabled={busy} onClick={refresh}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
          {busy ? 'Actualizando…' : 'Actualizar guía'}
        </button>
      </div>
      <div className="epg-navigation">
        <div>
          <strong>{start ? date(start) : 'Programación'}</strong>
          <span>Horarios · {zone}</span>
        </div>
        <div className="epg-time-actions">
          <button
            className="secondary compact"
            aria-label="Seis horas antes"
            onClick={() => {
              setStart(start - SPAN);
              setActive(null);
            }}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            className="epg-now"
            onClick={() => {
              setStart(Math.floor(now / HOUR) * HOUR);
              setActive(null);
            }}
          >
            Ahora
          </button>
          <button
            className="secondary compact"
            aria-label="Seis horas después"
            onClick={() => {
              setStart(start + SPAN);
              setActive(null);
            }}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      {notice && (
        <p className="epg-message" role="status">
          {notice}
        </p>
      )}
      {(error || loadError) && (
        <p className="epg-message" role="alert">
          {error || loadError}
        </p>
      )}
      {!data && !error && (
        <p className="epg-empty" role="status">
          Cargando programación…
        </p>
      )}
      {data && (
        <div
          className="epg-scroll"
          aria-label="Línea de tiempo de programación"
          tabIndex={0}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        >
          <div className="epg-grid" style={{ width: WIDTH + 180 }}>
            <div className="epg-ruler">
              <div className="epg-corner">
                CANALES <span>{rows.length}</span>
              </div>
              <div className="epg-hours" style={{ width: WIDTH }}>
                {Array.from({ length: 12 }, (_, i) => (
                  <span key={i} style={{ left: (i * WIDTH) / 12 }}>
                    {time(start + i * 1800)}
                  </span>
                ))}
              </div>
            </div>
            {firstRow > 0 && <div aria-hidden="true" style={{ height: firstRow * 85 }} />}
            {visibleRows.map((c) => (
              <div className="epg-row" key={c.id}>
                <div className="epg-channel">
                  <span className="epg-channel-number">
                    {String(
                      (c.order ?? data.channels.findIndex((x) => x.id === c.id)) + 1,
                    ).padStart(2, '0')}
                  </span>
                  <strong title={c.name}>{c.name}</strong>
                </div>
                <div className="epg-track" style={{ width: WIDTH }}>
                  {!c.items.length && (
                    <span className="epg-gap">Sin programación disponible en este horario</span>
                  )}
                  {c.items.map((p) => {
                    const current = p.start <= now && p.end > now;
                    const left = ((Math.max(start, p.start) - start) / SPAN) * WIDTH;
                    const width =
                      ((Math.min(start + SPAN, p.end) - Math.max(start, p.start)) / SPAN) * WIDTH;
                    return (
                      <article
                        key={p.start + ':' + p.end}
                        className={
                          'epg-programme ' +
                          (current ? 'is-current ' : '') +
                          (active === p ? 'is-active' : '')
                        }
                        style={{ left, width: Math.max(1, width - 3) }}
                      >
                        <button
                          aria-label={
                            p.title + ', ' + time(p.start, p.zone) + '–' + time(p.end, p.zone)
                          }
                          onMouseEnter={() => setActive(p)}
                          onFocus={() => setActive(p)}
                          onClick={() => setActive(p)}
                          aria-describedby={active === p ? 'epg-programme-detail' : undefined}
                        >
                          <span>
                            {time(p.start, p.zone)} – {time(p.end, p.zone)}
                            {current && <i>EN DIRECTO</i>}
                          </span>
                          <strong>{p.title}</strong>
                        </button>
                      </article>
                    );
                  })}
                  {now >= start && now < start + SPAN && (
                    <div
                      className="epg-now-line"
                      style={{ left: ((now - start) / SPAN) * WIDTH }}
                    />
                  )}
                </div>
              </div>
            ))}
            {rows.length > firstRow + visibleRows.length && (
              <div
                aria-hidden="true"
                style={{ height: (rows.length - firstRow - visibleRows.length) * 85 }}
              />
            )}
            {!rows.length && (
              <p className="epg-empty">
                {query
                  ? 'No hay canales ni programas que coincidan.'
                  : 'No hay programación guardada. Pulsa Actualizar guía.'}
              </p>
            )}
          </div>
        </div>
      )}
      <section
        id="epg-programme-detail"
        className="epg-detail"
        aria-label="Información del programa"
      >
        {active ? (
          <>
            <div className="epg-detail-icon">
              <Radio size={22} />
            </div>
            <div>
              <span className="epg-eyebrow">
                {data?.channels.find((c) => c.id === active.channel)?.name} ·{' '}
                {time(active.start, active.zone)} – {time(active.end, active.zone)}
              </span>
              <h3>{active.title}</h3>
              <p>
                {active.description || 'El proveedor no ofrece una descripción de este programa.'}
              </p>
              <small>
                {new Date(active.start * 1000).toLocaleDateString('es', { timeZone: active.zone })}{' '}
                · {active.zone} · Actualizada {new Date(active.updated).toLocaleString('es')}
              </small>
            </div>
          </>
        ) : (
          <>
            <CalendarDays size={26} />
            <div>
              <h3>Tu próximo programa, de un vistazo</h3>
              <p>Pasa el cursor, enfoca o toca un programa para ver sus detalles.</p>
            </div>
          </>
        )}
      </section>
      <footer className="epg-footer">
        <span>
          <i /> En emisión ahora
        </span>
        <span>
          Guía guardada · {data?.channels.filter((c) => c.programmes > 0).length || 0} canales
          {data?.programmes.length
            ? ` · Actualizada ${new Date(data.programmes.reduce((latest, p) => Math.max(latest, p.updated), 0)).toLocaleString('es', { timeZone: 'Europe/Madrid' })}`
            : ''}
          {' · Actualización cada hora · Orden de la lista'}
        </span>
      </footer>
    </dialog>
  );
}
