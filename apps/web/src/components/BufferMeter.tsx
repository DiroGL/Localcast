import { useEffect, useState, type CSSProperties, type RefObject } from 'react';
import { bufferedAhead } from '../../../../packages/shared/src/playback-buffer.js';

/**
 * How much video is loaded ahead, shown in the player's bar. It keeps its own count so that the
 * player is not drawn again each second, and only counts while the bar is on screen.
 */
export function BufferMeter({
  video,
  target,
  active,
}: {
  video: RefObject<HTMLVideoElement | null>;
  /** The most this device keeps ahead, in seconds. */
  target: () => number;
  active: boolean;
}) {
  const [level, setLevel] = useState({ seconds: 0, target: 4 });
  useEffect(() => {
    if (!active) return;
    const read = () => {
      const element = video.current;
      if (!element) return;
      const seconds = Math.floor(bufferedAhead(element.buffered, element.currentTime));
      const goal = Math.round(target());
      setLevel((current) =>
        current.seconds === seconds && current.target === goal
          ? current
          : { seconds, target: goal },
      );
    };
    read();
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
  }, [active]);
  return (
    <span
      className="player-buffer"
      role="meter"
      aria-label="Búfer cargado"
      aria-valuemin={0}
      aria-valuemax={level.target}
      aria-valuenow={Math.min(level.seconds, level.target)}
      aria-valuetext={`${level.seconds} segundos cargados`}
    >
      <span className="player-buffer-track" aria-hidden="true">
        <i style={{ width: `${Math.min(100, (level.seconds / level.target) * 100)}%` }} />
      </span>
      Búfer {level.seconds} s
    </span>
  );
}

/**
 * A film's time bar. The light stretch after the position is what is already loaded: jumping
 * inside it is immediate.
 */
export function SeekBar({
  video,
  start,
  position,
  value,
  max,
  disabled,
  active,
  onSeek,
}: {
  video: RefObject<HTMLVideoElement | null>;
  /** The film's second at which the loaded video starts counting. */
  start: number;
  position: number;
  value: number;
  max: number;
  disabled: boolean;
  active: boolean;
  onSeek: (seconds: number) => void;
}) {
  const [ahead, setAhead] = useState(0);
  useEffect(() => {
    if (!active) return;
    const read = () => {
      const element = video.current;
      if (element) setAhead(Math.floor(bufferedAhead(element.buffered, element.currentTime)));
    };
    read();
    const timer = setInterval(read, 500);
    return () => clearInterval(timer);
  }, [active]);
  const percent = (seconds: number) => `${max > 0 ? Math.min(100, (seconds / max) * 100) : 0}%`;
  const loaded = video.current ? start + video.current.currentTime + ahead : position;
  return (
    <input
      type="range"
      aria-label="Posición local"
      min={0}
      max={max}
      step={1}
      value={Math.floor(value)}
      disabled={disabled}
      title={`${ahead} s cargados por delante`}
      data-loaded-ahead={ahead}
      style={
        {
          '--played': percent(value),
          '--loaded': percent(Math.max(loaded, value)),
        } as CSSProperties
      }
      onChange={(event) => onSeek(Number(event.target.value))}
    />
  );
}
