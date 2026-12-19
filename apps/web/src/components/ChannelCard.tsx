import {
  Star,
  MonitorPlay,
  Cast,
  Signal,
  CheckCircle2,
  Clock3,
  CalendarDays,
  Info,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Channel } from '../../../../packages/shared/src/index.js';
import { displayGroup } from '../lib/text.js';
import { CatalogImage } from './CatalogImage.js';
import { usePlaybackProgress } from '../lib/use-playback-progress.js';
import { canSaveProgress, toggleWatched, type PlaybackMode } from '../lib/playback-progress.js';
import { timeLabel } from './PlaybackControls.js';
export function ChannelCard({
  onGuide,
  onDetails,
  onPrepare,
  detail,
  providerRating,
  channel,
  poster,
  artworkSettled,
  selected,
  live,
  disabled,
  localDisabled,
  onWatch,
  onEmit,
  onFavorite,
}: {
  onGuide?: () => void;
  onDetails?: () => void;
  /** Called when the pointer rests on the card, to have its sheet ready before it is opened. */
  onPrepare?: () => void;
  detail?: string;
  providerRating?: string | null;
  channel: Channel;
  /** A picture found on the Internet, for when the list brings none. */
  poster?: string | null;
  /** False while that picture is still being looked for. */
  artworkSettled?: boolean;
  selected: boolean;
  live: boolean;
  disabled: boolean;
  localDisabled: boolean;
  onWatch: () => void;
  onEmit: () => void;
  onFavorite: () => void;
}) {
  const progress = usePlaybackProgress(channel.id);
  // A pointer crossing the grid asks for nothing: only one that stops on a card.
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(resting.current), []);
  const trackable = canSaveProgress(channel);
  const savedModes = (['local', 'stream'] as PlaybackMode[]).filter(
    (mode) => progress[mode].seconds > 0 || progress[mode].watched,
  );
  return (
    <article
      className={`channel-card ${selected ? 'playing' : ''} ${trackable ? 'has-progress' : ''}`}
      onPointerEnter={() => {
        if (onPrepare) resting.current = setTimeout(onPrepare, 150);
      }}
      onPointerLeave={() => clearTimeout(resting.current)}
      onFocus={onPrepare}
    >
      <div className="card-top">
        <CatalogImage
          url={channel.logo || poster}
          name={channel.name}
          category={channel.category}
          settled={artworkSettled}
        />
        {onDetails && (
          <button
            className="card-details-open"
            onClick={onDetails}
            title="Ver ficha"
            aria-label={`Ver ficha de ${channel.name}`}
          >
            <span>
              <Info size={15} aria-hidden="true" />
              Ver ficha
            </span>
          </button>
        )}
        {onGuide && (
          <button
            className="favorite-button channel-guide-button"
            onClick={onGuide}
            title="Ver guía del canal"
            aria-label={`Ver guía de ${channel.name}`}
          >
            <CalendarDays size={19} strokeWidth={1.7} />
          </button>
        )}
        <span className={`content-badge ${channel.category}`}>
          {channel.catchup
            ? 'CATCH UP'
            : channel.category === 'tv'
              ? 'TV'
              : channel.category === 'series'
                ? 'EPISODIO'
                : 'PELÍCULA'}
        </span>
        {channel.category !== 'series' && !channel.catchup && (
          <button
            className={`favorite-button ${channel.favorite ? 'is-favorite' : ''}`}
            onClick={onFavorite}
            title={channel.favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            aria-label={`${channel.favorite ? 'Quitar de' : 'Añadir a'} favoritos: ${channel.name}`}
          >
            <Star size={19} strokeWidth={1.7} fill={channel.favorite ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>
      <div className="card-content">
        <h3 title={channel.name}>{channel.name}</h3>
        {channel.category !== 'tv' && (
          <span className="provider-rating">
            ★{' '}
            {providerRating === undefined
              ? 'Valoración del proveedor…'
              : providerRating || 'Sin valoración del proveedor'}
          </span>
        )}
        <div className="card-group" title={detail || channel.group}>
          {detail || displayGroup(channel.group)}
        </div>
        {trackable && (
          <div className="watch-progress-list">
            {savedModes.map((mode) => {
              const position = progress[mode];
              const label = mode === 'local' ? 'Ver yo' : 'Emitir';
              return (
                <button
                  key={mode}
                  className={`watch-progress ${mode === 'local' ? 'local-progress' : 'stream-progress'} ${position.watched ? 'watched' : 'in-progress'}`}
                  onClick={() => toggleWatched(channel.id, mode)}
                  aria-label={`${position.watched ? 'Marcar como no visto' : 'Marcar como visto'} (${label}): ${channel.name}`}
                  title={`${label}: ${position.watched ? 'visto · pulsa para desmarcar' : 'pulsa para marcar como visto'}`}
                >
                  {position.watched ? <CheckCircle2 size={13} /> : <Clock3 size={13} />}
                  {label} ·{' '}
                  {position.watched ? 'Visto' : `Pendiente · ${timeLabel(position.seconds)}`}
                </button>
              );
            })}
            {!savedModes.length && (
              <button
                className="watch-progress"
                onClick={() => toggleWatched(channel.id, 'local')}
                aria-label={`Marcar como visto (Ver yo): ${channel.name}`}
                title="Pulsa para marcar como visto en Ver yo"
              >
                <Clock3 size={13} /> Sin empezar
              </button>
            )}
          </div>
        )}
        <div className="card-bottom">
          <span>
            {selected ? (
              <>
                <span className="tiny-live" />
                {live ? 'Emitiendo' : 'Preparando'}
              </>
            ) : channel.category === 'series' ? (
              channel.episode != null ? (
                `Episodio ${channel.episode}`
              ) : (
                'Sin numerar'
              )
            ) : channel.kind === 'live' ? (
              'Canal en directo'
            ) : channel.kind === 'vod' ? (
              'Bajo demanda'
            ) : (
              'Contenido'
            )}
          </span>
          <div className="card-actions">
            <button
              className="play-button cast-button"
              disabled={disabled || selected}
              onClick={onEmit}
              aria-label={`Emitir ${channel.name}`}
              title={
                selected
                  ? 'Contenido seleccionado'
                  : disabled
                    ? 'Requiere herramientas multimedia y auxiliar conectado'
                    : 'Emitir para todos'
              }
            >
              {selected ? (
                <Signal size={18} aria-hidden="true" />
              ) : (
                <Cast size={18} strokeWidth={1.8} aria-hidden="true" />
              )}
              <span>{selected ? (live ? 'Emitiendo' : 'Preparando') : 'Emitir'}</span>
            </button>
            <button
              className="play-button"
              disabled={localDisabled}
              onClick={onWatch}
              aria-label={`Ver yo ${channel.name}`}
              title="Ver yo · solo en este ordenador"
            >
              <MonitorPlay size={18} strokeWidth={1.8} aria-hidden="true" />
              <span>Ver yo</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
