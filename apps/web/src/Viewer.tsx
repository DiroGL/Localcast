import { useEffect, useState } from 'react';
import type { StreamState } from '../../../packages/shared/src/index.js';
import { ShieldCheck } from 'lucide-react';
import { Brand } from './components/Brand.js';
import { MediaPlayer } from './components/MediaPlayer.js';
export function Viewer() {
  const [stream, setStream] = useState<StreamState | null>(null);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    let disposed = false,
      busy = false,
      receivedAt = 0;
    const update = (value: { stream: StreamState }) => {
      if (disposed) return;
      setStream(value.stream);
      setConnected(true);
      receivedAt = Date.now();
    };
    const poll = async () => {
      if (busy || disposed) return;
      busy = true;
      try {
        const response = await fetch('/view-api/status', { cache: 'no-store' });
        if (!response.ok) throw new Error('No se pudo consultar el estado.');
        update(await response.json());
      } catch {
        if (!disposed && Date.now() - receivedAt > 15000) setConnected(false);
      } finally {
        busy = false;
      }
    };
    const events = typeof EventSource === 'function' ? new EventSource('/view-api/events') : null;
    if (events) {
      events.onmessage = (event) => update(JSON.parse(event.data));
      events.onerror = () => void poll();
    }
    const timer = setInterval(() => {
      if (!events || Date.now() - receivedAt > 15000) void poll();
    }, 2000);
    void poll();
    return () => {
      disposed = true;
      clearInterval(timer);
      events?.close();
    };
  }, []);
  const live = stream?.phase === 'live' && connected;
  return (
    <div className="viewer-shell">
      <header className="viewer-header">
        <Brand small />
        <span className="network-badge">
          <span />
          EMISIÓN LOCAL
        </span>
      </header>
      <main className="viewer-main">
        <div className="viewer-title">
          <div>
            <span className="eyebrow">COMPARTIENDO EL MOMENTO</span>
            <h1>{stream?.channel?.name ?? 'La emisión está en pausa.'}</h1>
          </div>
          <span className={`status-pill ${live ? 'live' : ''}`}>
            <span />
            {live ? 'EN DIRECTO' : 'ESPERANDO SEÑAL'}
          </span>
        </div>
        <MediaPlayer stream={stream} connected={connected} />
        <p className="viewer-note">
          <ShieldCheck size={15} />
          El contenido, audio y subtítulos los elige el administrador. Tu dispositivo adapta la
          calidad para verlo con fluidez.
        </p>
      </main>
      <footer className="viewer-footer">
        HECHO PARA COMPARTIR, CERCA.<span>localcast.</span>
      </footer>
    </div>
  );
}
