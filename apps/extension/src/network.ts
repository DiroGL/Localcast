export function httpUrl(value: string): URL {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Introduce una dirección HTTP/HTTPS válida, sin credenciales en el dominio.');
  return url;
}
export async function allowNetwork(value: string, all = false) {
  const url = httpUrl(value);
  const origins = all ? ['http://*/*', 'https://*/*'] : [url.origin + '/*'];
  const permissions = window.chrome?.permissions;
  if (permissions && !(await permissions.request({ origins })))
    throw new Error('Acceso no concedido. Puedes autorizarlo al volver a intentarlo.');
  await prepareNetwork();
}
export async function prepareNetwork(source?: { userAgent?: string; referer?: string }) {
  const runtime = window.chrome?.runtime;
  if (!runtime) return;
  const result = await runtime
    .sendMessage({ type: 'localcast-prepare-network', ...source })
    .catch(() => undefined);
  if (!result?.ok)
    throw new Error(
      result?.error ||
        'Recarga la extensión desde chrome://extensions para activar el acceso a las fuentes.',
    );
}
export function mediaAsset(path: string) {
  return window.chrome?.runtime.getURL(path) ?? new URL(path, location.href).href;
}
