const worker = new Worker(new URL('./catalog.worker.ts', import.meta.url), { type: 'module' });
let sequence = 0;
const pending = new Map<
  number,
  {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    progress?: (value: { message: string; count: number }) => void;
  }
>();
worker.onmessage = (event) => {
  const message = event.data,
    task = pending.get(message.id);
  if (!task) return;
  if (message.progress) {
    task.progress?.(message.progress);
    return;
  }
  pending.delete(message.id);
  if (message.error) task.reject(new Error(message.error));
  else task.resolve(message.result);
};
worker.onerror = () => {
  for (const task of pending.values())
    task.reject(new Error('El proceso de catálogo se ha interrumpido. Recarga Localcast.'));
  pending.clear();
};
export function call<T>(
  method: string,
  input?: unknown,
  signal?: AbortSignal,
  progress?: (value: { message: string; count: number }) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const id = ++sequence;
    const abort = () => {
      worker.postMessage({ id, method: 'cancel' });
      pending.delete(id);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', abort, { once: true });
    const cleanup = () => signal?.removeEventListener('abort', abort);
    pending.set(id, {
      resolve: (value) => {
        cleanup();
        resolve(value);
      },
      reject: (error) => {
        cleanup();
        reject(error);
      },
      progress,
    });
    worker.postMessage({ id, method, input });
  });
}
