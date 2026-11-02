import { existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { spawn } from 'node:child_process';

export async function prepareMediaHost() {
  if (process.platform !== 'win32') return;
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const source = resolve(root, 'windows/media/MediaHost.cs');
  const output = resolve(root, 'tools/media-host/Localcast.MediaHost.exe');
  if (existsSync(output) && (await stat(output)).mtimeMs >= (await stat(source)).mtimeMs) return;
  await mkdir(dirname(output), { recursive: true });
  // csc is part of the Windows .NET Framework. No SDK, download or elevation needed.
  const compiler = resolve(
    process.env.WINDIR || 'C:/Windows',
    'Microsoft.NET/Framework64/v4.0.30319/csc.exe',
  );
  await new Promise((done, reject) => {
    const child = spawn(
      compiler,
      ['/nologo', '/optimize+', '/target:exe', `/out:${output}`, source],
      { shell: false, windowsHide: true, stdio: 'inherit' },
    );
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0
        ? done()
        : reject(new Error('No se pudo compilar el supervisor multimedia de Windows.')),
    );
  });
  console.log('Supervisor multimedia preparado con permisos normales.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await prepareMediaHost();
