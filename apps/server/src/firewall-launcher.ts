import { execFile } from 'node:child_process';
import { resolve } from 'node:path';

export function launchFirewallHelper(
  root: string,
  session: string,
  signal: AbortSignal,
  stateRoot = root,
) {
  return new Promise<void>((ready, reject) => {
    execFile(
      resolve(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        resolve(root, 'windows/launcher/Request-Firewall.ps1'),
        '-OwnerPid',
        String(process.pid),
        '-SessionId',
        session,
        '-StateRoot',
        stateRoot,
      ],
      { windowsHide: true, timeout: 120000, signal, maxBuffer: 16384 },
      (error) => {
        if (error)
          reject(
            new Error(
              'No se ha autorizado el acceso de emisión. Puedes seguir usando la aplicación y pulsar Emitir para volver a intentarlo.',
            ),
          );
        else ready();
      },
    );
  });
}
