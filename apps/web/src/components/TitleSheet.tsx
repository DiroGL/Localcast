import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Cast, MonitorPlay, Star, X } from 'lucide-react';
import type { Channel, TitleDetails } from '../../../../packages/shared/src/index.js';
import { sizedImage, thumbnailUrl } from '../lib/images.js';
import { useTitleDetails } from '../lib/title-details.js';
import { folderLabel } from '../lib/text.js';

// The first of these pictures that loads. Without any, nothing is drawn and no room is kept,
// unless the final picture is still on its way: then its room is kept and nothing else is
// shown meanwhile, so that no stand-in is ever swapped for the real one. It fades in.
function Picture({
  sources,
  className,
  pending = false,
}: {
  sources: string[];
  className?: string;
  pending?: boolean;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const [ready, setReady] = useState<string | null>(null);
  const source = sources.find((value) => !failed.includes(value));
  if (!source)
    return pending && className ? (
      <span className={`${className} title-picture-pending`} aria-hidden="true" />
    ) : null;
  return (
    <img
      key={source}
      className={`${className ?? ''} title-picture ${ready === source ? 'ready' : ''}`}
      src={source}
      alt=""
      decoding="async"
      referrerPolicy="no-referrer"
      // A picture already in the browser's cache is complete before any load event is heard.
      ref={(image) => {
        if (image?.complete && image.naturalWidth) setReady(source);
      }}
      onLoad={() => setReady(source)}
      onError={() => setFailed((values) => [...values, source])}
    />
  );
}

/**
 * The title's own wide picture behind its sheet, or else its poster, out of focus. Nothing is
 * drawn until the provider has answered, so the picture shown is the final one.
 */
export function TitleBackdrop({
  details,
  picture,
  loading = false,
}: {
  details: TitleDetails | null;
  /** The picture of the card, ready to be shown. */
  picture?: string | null;
  loading?: boolean;
}) {
  if (loading) return null;
  const wide = details?.backdrop;
  const sources = [
    wide && sizedImage(wide, 'w1280'),
    picture,
    details?.poster && sizedImage(details.poster, 'w500'),
  ].filter((value): value is string => Boolean(value));
  if (!sources.length) return null;
  return (
    <div className={`title-backdrop ${wide ? '' : 'blurred'}`} aria-hidden="true">
      <Picture sources={sources} />
    </div>
  );
}

function lasting(minutes: number) {
  if (!minutes) return '';
  const hours = Math.floor(minutes / 60);
  return (hours ? `${hours} h ` : '') + `${minutes % 60} min`;
}

/** Poster, data and synopsis. Only what is known is shown. */
export function TitleSheet({
  heading,
  picture,
  year,
  rating,
  facts = [],
  details,
  loading,
  compact = false,
}: {
  heading: ReactNode;
  /** The picture of the card, ready to be shown. */
  picture?: string | null;
  year?: number | null;
  rating?: string | null;
  facts?: string[];
  details: TitleDetails | null;
  loading: boolean;
  compact?: boolean;
}) {
  const [whole, setWhole] = useState(false);
  // "Leer más" only where the synopsis is really cut, whatever the width.
  const [clipped, setClipped] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const element = text.current;
    if (!element || whole) return;
    const observer = new ResizeObserver(() =>
      setClipped(element.scrollHeight > element.clientHeight + 1),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [details?.plot, whole]);
  // The picture of the card that was opened is already loaded, so it is there at once and it
  // stays: the provider's own never replaces it as the sheet fills. Only a title without one
  // waits for the provider's.
  const posters = [picture, details?.poster && sizedImage(details.poster, 'w500')].filter(
    (value): value is string => Boolean(value),
  );
  const stars = details?.rating || rating;
  const data = [
    details?.year || (year ? String(year) : ''),
    lasting(details?.minutes ?? 0),
    details?.genres.join(', ') ?? '',
    stars ? `★ ${stars}` : '',
    ...facts,
  ].filter(Boolean);
  const plot = details?.plot ?? '';
  return (
    <div className={`title-sheet ${compact ? 'compact' : ''}`}>
      <Picture sources={posters} className="title-poster" pending={loading} />
      <div className="title-text">
        {heading}
        {data.length > 0 && (
          <ul className="title-facts">
            {data.map((value, index) => (
              <li key={index}>{value}</li>
            ))}
          </ul>
        )}
        {loading && (
          <div className="title-waiting" role="status" aria-label="Buscando la sinopsis">
            <span />
            <span />
            <span />
          </div>
        )}
        {plot && (
          <p ref={text} className={`title-plot ${whole ? 'whole' : ''}`}>
            {plot}
          </p>
        )}
        {plot && clipped && (
          <button className="text-button title-more" onClick={() => setWhole(!whole)}>
            {whole ? 'Ver menos' : 'Leer más'}
          </button>
        )}
        {!compact && details && details.cast.length > 0 && (
          <p className="title-credit">
            <b>Reparto</b> {details.cast.join(', ')}
          </p>
        )}
        {!compact && details?.director && (
          <p className="title-credit">
            <b>Dirección</b> {details.director}
          </p>
        )}
      </div>
    </div>
  );
}

/** The sheet of a film, over the catalogue, with the same two ways of playing as its card. */
export function TitleDialog({
  channel,
  revision,
  importing,
  rating,
  disabled,
  localDisabled,
  onWatch,
  onEmit,
  onFavorite,
  onClose,
}: {
  channel: Channel;
  revision: number;
  importing: boolean;
  rating?: string | null;
  disabled: boolean;
  localDisabled: boolean;
  onWatch: () => void;
  onEmit: () => void;
  onFavorite: () => void;
  onClose: () => void;
}) {
  const { details, loading } = useTitleDetails(channel.id, revision, importing);
  // The same address the card asked for, so it is drawn straight from the browser's cache.
  const shown = channel.logo || channel.poster;
  const picture = shown ? thumbnailUrl(shown, 'movies') : null;
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
      }
      if (event.key === 'Tab') {
        const buttons = Array.from(
          dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
        );
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = index < 0 ? (event.shiftKey ? -1 : 0) : index + (event.shiftKey ? -1 : 1);
        event.preventDefault();
        buttons[(next + buttons.length) % buttons.length]?.focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      previous?.focus();
    };
  }, []);
  const play = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        className="title-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="title-dialog-name"
      >
        <TitleBackdrop details={details} picture={picture} loading={loading} />
        <button className="title-close" onClick={onClose} aria-label="Cerrar ficha">
          <X size={18} />
        </button>
        <TitleSheet
          heading={<h2 id="title-dialog-name">{channel.name}</h2>}
          picture={picture}
          year={channel.year}
          rating={rating}
          facts={[folderLabel(channel.group)]}
          details={details}
          loading={loading}
        />
        {!loading && !details?.plot && (
          <p className="title-missing">El proveedor no tiene sinopsis de este título.</p>
        )}
        <div className="title-actions">
          <button className="primary" disabled={localDisabled} onClick={play(onWatch)}>
            <MonitorPlay size={17} aria-hidden="true" />
            Ver yo
          </button>
          <button className="secondary" disabled={disabled} onClick={play(onEmit)}>
            <Cast size={17} aria-hidden="true" />
            Emitir
          </button>
          <button className="secondary" onClick={onFavorite}>
            <Star size={17} fill={channel.favorite ? 'currentColor' : 'none'} aria-hidden="true" />
            {channel.favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
          </button>
        </div>
      </div>
    </div>
  );
}
