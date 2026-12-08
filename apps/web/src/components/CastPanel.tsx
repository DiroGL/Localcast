import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Search, Square, TvMinimalPlay } from 'lucide-react';
import {
  CAST_QUALITIES,
  type CastDevice,
  type CastState,
} from '../../../../packages/shared/src/index.js';
import type { StreamPhase } from '../../../../packages/shared/src/index.js';
import { autoCast } from '../lib/auto-cast.js';

const STORAGE = 'localcast.chromecast';

function remembered(): {
  address: string;
  name: string;
  quality: number;
  auto: boolean;
  kind?: 'firetv';
} {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE) ?? '{}');
    return {
      address: String(value.address ?? ''),
      name: String(value.name ?? ''),
      ...(value.kind === 'firetv' ? { kind: 'firetv' as const } : {}),
      quality: CAST_QUALITIES.includes(value.quality) ? value.quality : 720,
      auto: value.auto !== false,
    };
  } catch {
    return { address: '', name: '', quality: 720, auto: true };
  }
}

export function CastPanel({
  cast,
  phase,
  post,
  onError,
}: {
  cast: CastState;
  phase: StreamPhase;
  post: <T>(path: string, input?: unknown) => Promise<T>;
  onError: (message: string) => void;
}) {
  const live = phase === 'live';
  const [initial] = useState(remembered);
  const [auto, setAuto] = useState(initial.auto);
  const [address, setAddress] = useState(initial.address);
  const [name, setName] = useState(initial.name);
  const [kind, setKind] = useState(initial.kind);
  /** An address typed by hand is never replaced by a search result. */
  const typed = useRef(false);
  const [quality, setQuality] = useState(initial.quality);
  const [devices, setDevices] = useState<CastDevice[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = !['idle', 'error'].includes(cast.phase);
  const [open, setOpen] = useState(false);
  // Folded to keep the broadcast pane compact; a session or a failure must stay visible.
  useEffect(() => {
    if (cast.phase !== 'idle') setOpen(true);
  }, [cast.phase]);

  const choose = (device: CastDevice) => {
    setAddress(device.address);
    setName(device.name);
    setKind(device.kind);
    typed.current = false;
  };
  const run = async (action: () => Promise<unknown>, pending: (value: boolean) => void) => {
    pending(true);
    try {
      await action();
    } catch (error) {
      onError((error as Error).message);
    } finally {
      pending(false);
    }
  };
  const search = () =>
    run(async () => {
      const result = await post<{ devices: CastDevice[] }>('/api/cast/discover');
      setDevices(result.devices);
      if (typed.current) return;
      // Matching by name follows a television whose address changed after being moved.
      const same =
        result.devices.find((item) => item.name === name) ??
        result.devices.find((item) => item.address === address);
      const device = same ?? result.devices[0];
      if (device) choose(device);
    }, setSearching);
  useEffect(() => {
    if (open && !active && devices === null) void search();
  }, [open]);
  const save = (change: object) => {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE) ?? '{}');
      localStorage.setItem(STORAGE, JSON.stringify({ ...stored, ...change }));
    } catch {
      /* Remembering the receiver is optional. */
    }
  };
  const send = () =>
    run(async () => {
      const device = {
        address: address.trim(),
        name: name || (kind ? 'Fire TV' : 'Chromecast'),
        ...(kind ? { kind } : {}),
      };
      await post('/api/cast/start', { ...device, quality });
      // `kind` is written even when empty, so a Chromecast replaces a remembered Fire TV.
      save({ ...device, kind, name, quality });
    }, setBusy);
  const armed = useRef(false);
  useEffect(() => {
    const next = autoCast(armed.current, phase);
    armed.current = next.armed;
    // Only to a television that was already sent to once.
    if (next.send && auto && !active && remembered().address) void send();
  }, [phase]);

  return (
    <details
      className="cast-box"
      role="group"
      aria-label="Chromecast"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <TvMinimalPlay size={14} aria-hidden="true" />
        Chromecast / Fire TV
      </summary>
      <div className="cast-content">
        {!active && (
          <button className="text-button" onClick={() => void search()} disabled={searching}>
            {searching ? <LoaderCircle className="spin" size={13} /> : <Search size={13} />}
            {searching ? 'Buscando…' : 'Buscar aparatos'}
          </button>
        )}
        {active ? (
          <>
            <p className="cast-device">{cast.device?.name}</p>
            <p className="cast-message" aria-live="polite">
              {cast.message}
            </p>
            <button
              className="secondary"
              onClick={() => void run(() => post('/api/cast/stop'), setBusy)}
              disabled={busy}
            >
              <Square size={13} />
              Detener envío
            </button>
          </>
        ) : (
          <>
            {devices && devices.length > 0 && (
              <label>
                <span>Aparatos encontrados</span>
                <select
                  value={devices.some((item) => item.address === address) ? address : ''}
                  onChange={(event) => {
                    const device = devices.find((item) => item.address === event.target.value);
                    if (device) choose(device);
                  }}
                >
                  <option value="" disabled>
                    Elige un aparato
                  </option>
                  {devices.map((device) => (
                    <option key={device.address} value={device.address}>
                      {device.name} · {device.kind ? 'Fire TV' : 'Chromecast'} · {device.address}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {devices?.length === 0 && (
              <p className="cast-message">
                No se encontró ningún televisor. Enciéndelo, usa la misma red o escribe su
                dirección.
              </p>
            )}
            <label>
              <span>Dirección IP del televisor</span>
              <input
                value={address}
                inputMode="decimal"
                placeholder="Ej. 192.168.1.50"
                onChange={(event) => {
                  setAddress(event.target.value);
                  setName('');
                  typed.current = true;
                }}
              />
            </label>
            <label>
              <span>Tipo de aparato</span>
              <select
                value={kind ?? 'chromecast'}
                onChange={(event) =>
                  setKind(event.target.value === 'firetv' ? 'firetv' : undefined)
                }
              >
                <option value="chromecast">Chromecast</option>
                <option value="firetv">Fire TV</option>
              </select>
            </label>
            {kind && (
              <p className="cast-message">
                En el Fire TV activa Opciones para desarrolladores → Depuración ADB. Con VLC
                instalado la reproducción empieza sola.
              </p>
            )}
            <label>
              <span>Calidad en el televisor</span>
              <select value={quality} onChange={(event) => setQuality(Number(event.target.value))}>
                {CAST_QUALITIES.map((height) => (
                  <option key={height} value={height}>
                    {height}p{height === 720 ? ' · recomendada' : ''}
                    {height === 1080 ? ' · no en Chromecast antiguos' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="cast-auto">
              <input
                type="checkbox"
                checked={auto}
                onChange={(event) => {
                  setAuto(event.target.checked);
                  save({ auto: event.target.checked });
                }}
              />
              <span>Enviar solo al pulsar Emitir</span>
            </label>
            <button
              className="secondary"
              onClick={() => void send()}
              disabled={!live || !address.trim() || busy}
            >
              <TvMinimalPlay size={14} />
              Enviar al televisor
            </button>
            {!live && <p className="cast-message">Inicia una emisión para poder enviarla.</p>}
            {(cast.phase === 'error' || cast.device) && (
              <p
                className={`cast-message ${cast.phase === 'error' ? 'failed' : ''}`}
                aria-live="polite"
              >
                {cast.message}
              </p>
            )}
          </>
        )}
      </div>
    </details>
  );
}
