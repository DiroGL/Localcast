import { useEffect, useRef } from 'react';
import { Clock3 } from 'lucide-react';
import { timeLabel } from './PlaybackControls.js';

export function ResumeDialog({
  name,
  seconds,
  emitting,
  onCancel,
  onSelect,
}: {
  name: string;
  seconds: number;
  emitting: boolean;
  onCancel: () => void;
  onSelect: (continuing: boolean) => void;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLButtonElement>('.primary')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel.current();
      }
      if (event.key === 'Tab') {
        const buttons = Array.from(dialog.current?.querySelectorAll('button') ?? []);
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        event.preventDefault();
        buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      previous?.focus();
    };
  }, []);
  return (
    <div className="modal-backdrop resume-backdrop">
      <div
        ref={dialog}
        className="modal resume-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="resume-title"
        aria-describedby="resume-description"
      >
        <Clock3 size={29} />
        <h2 id="resume-title">¿Continuar la reproducción?</h2>
        <span
          className={`watch-progress in-progress ${emitting ? 'stream-progress' : 'local-progress'}`}
        >
          {emitting ? 'Emitir' : 'Ver yo'}
        </span>
        <p id="resume-description">
          <strong>{name}</strong>
          <br />
          Te quedaste en {timeLabel(seconds)}.
          {emitting && (
            <>
              <br />
              La emisión empezará en el punto que elijas para todos.
            </>
          )}
        </p>
        <div className="resume-actions">
          <button className="secondary" onClick={onCancel}>
            Cancelar
          </button>
          <button className="secondary" onClick={() => onSelect(false)}>
            Empezar de cero
          </button>
          <button className="primary" onClick={() => onSelect(true)}>
            Continuar desde {timeLabel(seconds)}
          </button>
        </div>
      </div>
    </div>
  );
}
