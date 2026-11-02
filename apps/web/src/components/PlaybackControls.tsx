import { useEffect, useState } from 'react';
import { RotateCcw, RotateCw, Square, LoaderCircle, Pause, Play } from 'lucide-react';
import type { PlaybackControl, StreamState } from '../../../../packages/shared/src/index.js';

export function timeLabel(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return `${value >= 3600 ? `${Math.floor(value / 3600)}:` : ''}${String(Math.floor(value / 60) % 60).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}
export function PlaybackControls({
  stream,
  local = false,
  onControl,
  onStop,
  onError,
}: {
  stream: StreamState;
  local?: boolean;
  onControl: (input: PlaybackControl) => Promise<unknown>;
  onStop: () => Promise<unknown>;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [seek, setSeek] = useState(0);
  const [dragging, setDragging] = useState(false);
  const playback = stream.playback;
  useEffect(() => {
    if (!dragging) setSeek(playback?.position ?? 0);
  }, [playback?.position, dragging]);
  const ready = stream.phase === 'live' && !busy;
  const run = async (input: PlaybackControl) => {
    setBusy(true);
    try {
      await onControl(input);
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`playback-controls ${local ? 'local-controls' : ''}`}>
      {!local && <p className="control-scope">Estos controles cambian la emisión para todos.</p>}
      {playback && (
        <>
          <div className="track-controls">
            <label>
              Audio
              <select
                aria-label={local ? 'Audio local' : 'Audio de emisión'}
                value={playback.audio ?? ''}
                disabled={!ready || !playback.audioTracks.length}
                onChange={(event) =>
                  void run({ audio: event.target.value === '' ? null : Number(event.target.value) })
                }
              >
                <option value="">Sin audio</option>
                {playback.audioTracks.map((track) => (
                  <option key={track.index} value={track.index}>
                    {track.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Subtítulos
              <select
                aria-label={local ? 'Subtítulos locales' : 'Subtítulos de emisión'}
                value={playback.subtitle ?? ''}
                disabled={!ready || !playback.subtitleTracks.length}
                onChange={(event) =>
                  void run({
                    subtitle: event.target.value === '' ? null : Number(event.target.value),
                  })
                }
              >
                <option value="">Desactivados</option>
                {playback.subtitleTracks.map((track) => (
                  <option key={track.index} value={track.index} disabled={!track.supported}>
                    {track.label}
                    {!track.supported
                      ? ' · no compatible'
                      : track.bitmap
                        ? ' · integrados en imagen'
                        : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {playback.seekable && !local ? (
            <div className="seek-controls">
              <div className="seek-time">
                <span>{timeLabel(playback.position)}</span>
                <span>{timeLabel(playback.duration ?? 0)}</span>
              </div>
              <input
                type="range"
                aria-label={local ? 'Posición local' : 'Posición de emisión'}
                min={0}
                max={Math.max(0, (playback.duration ?? 0) - 2)}
                step={1}
                value={Math.floor(seek)}
                disabled={!ready}
                onChange={(event) => {
                  setDragging(true);
                  setSeek(Number(event.target.value));
                }}
              />
              <div className="seek-buttons">
                <button
                  className="secondary compact"
                  disabled={!ready}
                  onClick={() => void run({ paused: !playback.paused })}
                >
                  {playback.paused ? <Play size={14} /> : <Pause size={14} />}
                  {playback.paused ? 'Reanudar' : 'Pausar'}
                </button>
                <button
                  className="secondary compact"
                  disabled={!ready}
                  onClick={() => void run({ seek: Math.max(0, playback.position - 30) })}
                >
                  <RotateCcw size={14} />
                  −30 s
                </button>
                <button
                  className="secondary compact"
                  disabled={!ready || !dragging}
                  onClick={() => {
                    setDragging(false);
                    void run({ seek });
                  }}
                >
                  Ir a {timeLabel(seek)}
                </button>
                <button
                  className="secondary compact"
                  disabled={!ready}
                  onClick={() =>
                    void run({
                      seek: Math.min((playback.duration ?? Infinity) - 2, playback.position + 30),
                    })
                  }
                >
                  +30 s<RotateCw size={14} />
                </button>
              </div>
            </div>
          ) : !local ? (
            <p className="control-hint">
              {stream.channel?.kind === 'live'
                ? 'Señal en directo: sin saltos de tiempo.'
                : 'La fuente no indica una duración para permitir saltos de tiempo.'}
            </p>
          ) : null}
        </>
      )}
      {!ready && !['idle', 'error'].includes(stream.phase) && (
        <p className="control-hint">
          <LoaderCircle size={13} className="spin" />
          Preparando reproducción…
        </p>
      )}
      <button
        className="stop-button"
        onClick={() => void onStop().catch((error) => onError(error.message))}
      >
        <Square size={14} fill="currentColor" />
        {local ? 'Detener reproducción local' : 'Detener emisión'}
      </button>
    </div>
  );
}
