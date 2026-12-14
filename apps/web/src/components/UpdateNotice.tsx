import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Download, LoaderCircle } from 'lucide-react';
import type { UpdateState } from '../../../../packages/shared/src/index.js';
import { describeError } from '../../../../packages/shared/src/errors.js';
import { get } from '../lib/api.js';
import '../update-notice.css';

const POSTPONED = 'localcast-update-postponed';
function postponedVersion() {
  try {
    return sessionStorage.getItem(POSTPONED);
  } catch {
    return null;
  }
}

/**
 * Tells that a newer Localcast is published and brings it from GitHub when asked. The server
 * looks for it once, when it starts; this only waits for that answer and follows a download.
 */
export function UpdateNotice({ token }: { token: string }) {
  const [state, setState] = useState<UpdateState | null>(null);
  const [problem, setProblem] = useState('');
  const [postponed, setPostponed] = useState(postponedVersion);
  const [closedError, setClosedError] = useState(false);
  const [retry, setRetry] = useState(0);
  const failures = useRef(0);
  useEffect(() => {
    if (!token) return;
    const quick = state?.phase === 'downloading' || state?.phase === 'installing';
    // Until the start-up check has answered, ask every few seconds; afterwards only while a
    // download is under way. A quiet panel makes no requests at all.
    if (state?.checked && !quick) return;
    const timer = setTimeout(
      () => {
        get<UpdateState>('/api/update')
          .then((next) => {
            failures.current = 0;
            setState(next);
          })
          .catch(() => {
            if (++failures.current < 30) setRetry((value) => value + 1);
          });
      },
      state ? (quick ? 1000 : 4000) : 1500,
    );
    return () => clearTimeout(timer);
  }, [token, state, retry]);
  const act = async (path: string) => {
    setProblem('');
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Localcast-Token': token },
        body: '{}',
      });
      const value = await res.json();
      if (!res.ok) {
        // The server's reason ("Detén la emisión...") is already written for the person.
        setProblem(String(value.error || 'No se pudo completar la operación.'));
        return;
      }
      setClosedError(false);
      setState(value);
    } catch (error) {
      setProblem(describeError(error));
    }
  };
  const later = () => {
    try {
      sessionStorage.setItem(POSTPONED, state?.latest ?? '');
    } catch {
      /* The notice is only hidden for this visit either way. */
    }
    setPostponed(state?.latest ?? '');
  };
  if (!state) return null;
  const { phase, latest, current } = state;
  if (!['available', 'downloading', 'ready', 'installing', 'error'].includes(phase)) return null;
  if ((phase === 'available' || phase === 'ready') && postponed === latest) return null;
  if (phase === 'error' && closedError) return null;
  const version = latest ?? '';
  const title = {
    available: 'Hay una versión nueva de Localcast',
    downloading: `Descargando la versión ${version}`,
    ready: `La versión ${version} está lista`,
    installing: 'Instalando la actualización',
    error: 'No se pudo actualizar',
  }[phase as 'available'];
  const detail = {
    available: `Versión ${version} publicada en GitHub. Tienes la ${current}.`,
    downloading: `${state.progress} %`,
    ready:
      'Localcast se cerrará y se abrirá de nuevo. Tus listas y ajustes se conservan. No debe haber ninguna emisión ni reproducción en curso.',
    installing:
      'Localcast se cerrará y en unos segundos aparecerá una ventana con el progreso y el tiempo que falta. Al terminar se quita la versión anterior y se abre el panel de nuevo.',
    error: state.error,
  }[phase as 'available'];
  return (
    <div className="update-notice" role="status" aria-live="polite">
      {phase === 'error' ? (
        <AlertCircle size={19} aria-hidden="true" />
      ) : phase === 'downloading' || phase === 'installing' ? (
        <LoaderCircle size={19} className="spin" aria-hidden="true" />
      ) : (
        <Download size={19} aria-hidden="true" />
      )}
      <div className="update-text">
        <strong>{title}</strong>
        <span>{detail}</span>
        {phase === 'downloading' && <progress value={state.progress} max={100} />}
        {problem && <span className="update-problem">{problem}</span>}
      </div>
      <div className="update-actions">
        {phase === 'available' && (
          <button className="primary compact" onClick={() => void act('/api/update/download')}>
            Descargar
          </button>
        )}
        {phase === 'ready' && (
          <button className="primary compact" onClick={() => void act('/api/update/install')}>
            Instalar y reiniciar
          </button>
        )}
        {phase === 'error' && latest && (
          <button className="primary compact" onClick={() => void act('/api/update/download')}>
            Reintentar
          </button>
        )}
        {(phase === 'available' || phase === 'ready') && (
          <button className="text-button" onClick={later}>
            Más tarde
          </button>
        )}
        {phase === 'error' && (
          <button className="text-button" onClick={() => setClosedError(true)}>
            Cerrar
          </button>
        )}
      </div>
    </div>
  );
}
