import { spawn } from 'node:child_process';

export function capture(
  command: string,
  args: string[],
  options: {
    signal?: AbortSignal;
    timeout?: number;
    maxBuffer?: number;
    env?: NodeJS.ProcessEnv;
  } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: options.env,
    });
    let stdout = '',
      stderr = '',
      settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      if (error) {
        child.kill();
        reject(error);
      } else resolve(stdout);
    };
    const abort = () => finish(new Error('Operación cancelada.'));
    const timer = setTimeout(
      () => finish(new Error('La operación ha superado el tiempo de espera.')),
      options.timeout ?? 12000,
    );
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    child.stdout.on('data', (data) => {
      stdout += data.toString();
      if (stdout.length > (options.maxBuffer ?? 2_000_000))
        finish(new Error('Respuesta del proceso demasiado grande.'));
    });
    child.stderr.on('data', (data) => {
      stderr = (stderr + data.toString()).slice(-4000);
    });
    child.on('error', () =>
      finish(new Error('No se pudo iniciar la herramienta multimedia. Ejecuta la preparación.')),
    );
    child.on('close', (code) =>
      finish(
        code === 0
          ? undefined
          : new Error(
              `La herramienta multimedia terminó con código ${code}. ${redact(stderr).slice(-700)}`,
            ),
      ),
    );
  });
}

export function redact(value: string): string {
  return value
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[fuente privada]')
    .replace(/(Authorization|Cookie):[^\r\n]*/gi, '$1: [oculto]');
}
