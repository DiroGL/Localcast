import { useEffect, useState, type RefObject } from 'react';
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
