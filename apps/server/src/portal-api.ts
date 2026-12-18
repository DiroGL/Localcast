export type PortalConfig = { endpoint: string; approved: string[] };
export type PortalCache = { time: number; origins: string[] };

function https(value: unknown, originOnly = false) {
  if (typeof value !== 'string' || value.length > 4096 || !/^https:\/\//i.test(value))
    throw new Error('API-servidor requiere una dirección HTTPS.');
  const url = URL.parse(value);
  if (
    !url ||
    url.username ||
    url.password ||
    url.hash ||
    (originOnly && (url.pathname !== '/' || url.search))
  )
    throw new Error('Dirección de API o portal no válida.');
  return originOnly ? url.origin : url.href;
}

export function portalConfig(value: unknown): PortalConfig | undefined {
  if (value == null) return;
  const { endpoint, approved } = value as PortalConfig;
  if (!Array.isArray(approved) || !approved.length || approved.length > 5)
    throw new Error('Selecciona de uno a cinco portales de confianza.');
  return { endpoint: https(endpoint), approved: [...new Set(approved.map((v) => https(v, true)))] };
}

function object(value: unknown): Record<string, unknown> {
  const data = typeof value === 'string' ? JSON.parse(value) : value;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
  return data;
}

export async function discover(endpoint: unknown, cancel?: AbortSignal): Promise<string[]> {
  const address = https(endpoint);
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(8000),
    ...(cancel ? [cancel] : []),
  ]);
  try {
    const response = await fetch(address, {
      signal,
      redirect: 'error',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok || !response.body) throw new Error();
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of response.body) {
      size += part.length;
      if (size > 256 * 1024) throw new Error();
      parts.push(Buffer.from(part));
    }
    const root = object(Buffer.concat(parts).toString('utf8'));
    if (
      root.status !== undefined &&
      !['success', 'ok', 1, '1', true].includes(root.status as string)
    )
      throw new Error();
    const urls = object(root.urls ?? root);
    const origins = new Set<string>();
    for (const key of ['portal', 'portal2', 'portal3', 'portal4', 'portal5']) {
      try {
        origins.add(https(urls[key], true));
      } catch {
        /* Skip empty or unsupported slots. */
      }
    }
    if (!origins.size) throw new Error();
    return [...origins];
  } catch {
    throw new Error(
      'No se pudieron consultar los portales. Comprueba la URL de la API y su respuesta JSON.',
    );
  } finally {
    controller.abort();
  }
}

export async function resolvePortals(
  config: PortalConfig,
  previous?: PortalCache,
  cancel?: AbortSignal,
) {
  let cache: PortalCache | undefined;
  try {
    const origins = await discover(config.endpoint, cancel);
    cache = { time: Date.now(), origins };
  } catch {
    cancel?.throwIfAborted();
    if (previous && Date.now() >= previous.time && Date.now() - previous.time < 7 * 86400000)
      cache = previous;
  }
  return { cache, origins: cache?.origins.filter((o) => config.approved.includes(o)) ?? [] };
}
