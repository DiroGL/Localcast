import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  Cast,
  Clock3,
  History,
  LoaderCircle,
  MonitorPlay,
  RefreshCw,
  Search,
} from 'lucide-react';
import type {
  CatchupChannel,
  CatchupGuide,
  CatchupProgramme,
  Channel,
} from '../../../../packages/shared/src/index.js';
import { archiveId } from '../../../../packages/shared/src/catchup.js';
import { get } from '../lib/api.js';
import { normalize } from '../lib/text.js';
import { CatalogImage } from './CatalogImage.js';

const dayLabel = (date: string) =>
  new Date(date + 'T12:00:00').toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
function dateKey(timestamp: number, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(timestamp * 1000);
  const part = (key: string) => parts.find((p) => p.type === key)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function localInput(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function CatchupBrowser({
  revision,
  disabled,
  onCount,
  onEmit,
  onWatch,
}: {
  revision: number;
  disabled: boolean;
  onCount: (count: number) => void;
  onEmit: (channel: Channel) => void;
  onWatch: (channel: Channel) => void;
}) {
  const [channels, setChannels] = useState<CatchupChannel[] | null>(null);
  const [selected, setSelected] = useState<CatchupChannel | null>(null);
  const [guide, setGuide] = useState<CatchupGuide | null>(null);
  const [error, setError] = useState('');
  const [guideError, setGuideError] = useState('');
  const [query, setQuery] = useState('');
  const [day, setDay] = useState('');
  const [reload, setReload] = useState(0);
  const [start, setStart] = useState(() => localInput(new Date(Date.now() - 2 * 3600000)));
  const [minutes, setMinutes] = useState(60);
  const [manualError, setManualError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setChannels(null);
    setSelected(null);
    setGuide(null);
    setError('');
    setQuery('');
    get<CatchupChannel[]>(`/api/catchup/channels${reload ? '?refresh=1' : ''}`, controller.signal)
      .then((value) => {
        setChannels(value);
        onCount(value.length);
      })
      .catch((e) => {
        if (e.name !== 'AbortError') setError(e.message);
      });
    return () => controller.abort();
  }, [revision, reload, onCount]);
  useEffect(() => {
    setGuide(null);
    setGuideError('');
    setDay('');
    setManualError('');
    if (!selected) return;
    const controller = new AbortController();
    get<CatchupGuide>(
      `/api/catchup/guide?channel=${encodeURIComponent(selected.id)}`,
      controller.signal,
    )
      .then(setGuide)
      .catch((e) => {
        if (e.name !== 'AbortError') setGuideError(e.message);
      });
    return () => controller.abort();
  }, [selected]);
  const visible = channels?.filter((c) =>
    normalize(c.name + ' ' + c.group).includes(normalize(query)),
  );
  const days = [
    ...new Set(guide?.programmes.map((p) => dateKey(p.catchup.start, guide.timezone)) ?? []),
  ];
  const programmes = guide?.programmes.filter(
    (p) =>
      (!day || dateKey(p.catchup.start, guide.timezone) === day) &&
      normalize(p.name).includes(normalize(query)),
  );
  const select = (channel: CatchupChannel | null) => {
    setSelected(channel);
    setQuery('');
  };
  const manual = (mode: 'local' | 'stream') => {
    if (!selected) return;
    const from = Math.floor(new Date(start).getTime() / 1000),
      to = from + minutes * 60;
    const now = Math.floor(Date.now() / 1000);
    if (
      !Number.isSafeInteger(from) ||
      !Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > 720 ||
      from < now - selected.days * 86400 ||
      to > now
    ) {
      setManualError(
        `Elige una hora de los últimos ${selected.days} días y una duración de 1 a 720 minutos que termine antes de ahora.`,
      );
      return;
    }
    setManualError('');
    const channel: Channel = {
      ...selected,
      id: archiveId(selected.id, from, to),
      name: `${selected.name} · ${new Date(from * 1000).toLocaleString('es-ES')}`,
      kind: 'vod',
      favorite: false,
      catchup: { channelId: selected.id, start: from, end: to, timezone: guide?.timezone ?? 'UTC' },
    };
    (mode === 'local' ? onWatch : onEmit)(channel);
  };
  return (
    <div className="library-browser catchup-browser">
      <div className="page-heading library-hero">
        <div>
          <h1>Catch up</h1>
          <p>
            {selected
              ? `${selected.name} · Hasta ${selected.days} días en diferido.`
              : 'Vuelve a los programas que ya se han emitido.'}
          </p>
        </div>
        <div className="heading-actions">
          {selected ? (
            <button className="secondary compact" onClick={() => select(null)}>
              <ArrowLeft size={16} />
              Todos los canales
            </button>
          ) : (
            <button className="secondary compact" onClick={() => setReload((v) => v + 1)}>
              <RefreshCw size={16} />
              Actualizar
            </button>
          )}
        </div>
      </div>
      <div className="catalog-tools">
        <label className="main-search">
          <Search size={19} />
          <input
            type="search"
            aria-label="Buscar en Catch up"
            placeholder={selected ? 'Buscar un programa' : 'Buscar un canal en diferido'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      {error ? (
        <div className="notice error" role="alert">
          {error}
        </div>
      ) : !channels ? (
        <div className="empty-state">
          <LoaderCircle className="spin" />
          <p>Consultando canales en diferido…</p>
        </div>
      ) : !selected ? (
        <>
          <div className="results-heading">
            <div>
              <h2>Canales en diferido</h2>
              <span>{visible?.length} canales</span>
            </div>
          </div>
          {!visible?.length ? (
            <div className="empty-state">
              <History size={30} />
              <p>
                {channels.length
                  ? 'No hay canales que coincidan con la búsqueda.'
                  : 'Esta lista no anuncia canales con catch-up compatible.'}
              </p>
            </div>
          ) : (
            <div className="catchup-channel-grid">
              {visible.map((channel) => (
                <article className="channel-card collection-card" key={channel.id}>
                  <div className="card-top">
                    <CatalogImage url={channel.logo} name={channel.name} category="tv" />
                    <span className="collection-badge">CATCH UP</span>
                  </div>
                  <button
                    className="collection-open card-content"
                    aria-label={`Ver programas de ${channel.name}`}
                    onClick={() => select(channel)}
                  >
                    <h3>{channel.name}</h3>
                    <div className="card-group">{channel.group}</div>
                    <div className="card-bottom">
                      <span>
                        <Clock3 size={14} /> Hasta {channel.days} días
                      </span>
                      <CalendarDays size={18} />
                    </div>
                  </button>
                </article>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <details className="catchup-manual">
            <summary>Elegir fecha y hora manualmente</summary>
            <p>
              Úsalo si falta un programa en la guía. La hora se muestra en la zona de tu dispositivo
              ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
            </p>
            <div className="catchup-manual-fields">
              <label>
                Desde
                <input
                  aria-label="Hora de inicio"
                  type="datetime-local"
                  value={start}
                  min={localInput(new Date(Date.now() - selected.days * 86400000))}
                  max={localInput(new Date())}
                  onChange={(e) => setStart(e.target.value)}
                />
              </label>
              <label>
                Duración (minutos)
                <input
                  aria-label="Duración en minutos"
                  type="number"
                  min={1}
                  max={720}
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                />
              </label>
              <button
                className="secondary compact"
                disabled={disabled}
                onClick={() => manual('stream')}
              >
                <Cast size={16} />
                Emitir
              </button>
              <button
                className="primary compact"
                disabled={disabled}
                onClick={() => manual('local')}
              >
                <MonitorPlay size={16} />
                Ver yo
              </button>
            </div>
            {manualError && (
              <p className="notice error" role="alert">
                {manualError}
              </p>
            )}
          </details>
          {guideError ? (
            <div className="notice error" role="alert">
              {guideError}
            </div>
          ) : !guide ? (
            <div className="empty-state">
              <LoaderCircle className="spin" />
              <p>Cargando programas…</p>
            </div>
          ) : (
            <>
              <div className="results-heading">
                <div>
                  <h2>Programas disponibles</h2>
                  <span>Horarios: {guide.timezone}</span>
                </div>
                <label className="content-sort">
                  Fecha
                  <select
                    aria-label="Fecha de los programas"
                    value={day}
                    onChange={(e) => setDay(e.target.value)}
                  >
                    <option value="">Todos los días</option>
                    {days.map((d) => (
                      <option key={d} value={d}>
                        {dayLabel(d)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {!programmes?.length ? (
                <div className="empty-state">
                  <CalendarDays size={30} />
                  <p>
                    No hay programas disponibles en esta selección. Puedes elegir una hora
                    manualmente.
                  </p>
                </div>
              ) : (
                <div className="catchup-programmes">
                  {programmes.map((programme) => (
                    <Programme
                      key={programme.id}
                      programme={programme}
                      timezone={guide.timezone}
                      disabled={disabled}
                      onEmit={onEmit}
                      onWatch={onWatch}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
function Programme({
  programme,
  timezone,
  disabled,
  onEmit,
  onWatch,
}: {
  programme: CatchupProgramme;
  timezone: string;
  disabled: boolean;
  onEmit: (channel: Channel) => void;
  onWatch: (channel: Channel) => void;
}) {
  const format = (timestamp: number) =>
    new Date(timestamp * 1000).toLocaleTimeString('es-ES', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
    });
  return (
    <article className="catchup-programme">
      <div className="catchup-programme-time">
        <span>{dayLabel(dateKey(programme.catchup.start, timezone))}</span>
        <strong>
          {format(programme.catchup.start)} – {format(programme.catchup.end)}
        </strong>
      </div>
      <div className="catchup-programme-info">
        <h3>{programme.name}</h3>
        {programme.description && <p>{programme.description}</p>}
      </div>
      <div className="catchup-programme-actions">
        <button
          className="secondary compact"
          disabled={disabled}
          onClick={() => onEmit(programme)}
          aria-label={`Emitir ${programme.name}`}
        >
          <Cast size={16} />
          Emitir
        </button>
        <button
          className="primary compact"
          disabled={disabled}
          onClick={() => onWatch(programme)}
          aria-label={`Ver yo ${programme.name}`}
        >
          <MonitorPlay size={16} />
          Ver yo
        </button>
      </div>
    </article>
  );
}
