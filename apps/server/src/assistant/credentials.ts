import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function protectSecret(value: string, decrypt = false): Promise<string> {
  if (process.platform !== 'win32')
    throw new Error('El guardado protegido de claves requiere Windows.');
  const script = `Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); $b=[Convert]::FromBase64String($v); $r=[Security.Cryptography.ProtectedData]::${decrypt ? 'Unprotect' : 'Protect'}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($r))`;
  return new Promise((accept, reject) => {
    const child = spawn(
      resolve(
        process.env.SystemRoot || 'C:/Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    let output = '';
    const timer = setTimeout(() => child.kill(), 10000);
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      if (output.length > 16384) child.kill();
    });
    child.stdin.on('error', () => {});
    child.on('error', () => {
      clearTimeout(timer);
      reject(new Error('No se pudo proteger la clave en Windows.'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && output && /^[A-Za-z0-9+/=]+$/.test(output))
        accept(decrypt ? Buffer.from(output, 'base64').toString('utf8') : output);
      else reject(new Error('No se pudo acceder a la clave protegida. Vuelve a conectar Gemini.'));
    });
    child.stdin.end(decrypt ? value : Buffer.from(value).toString('base64'));
  });
}
export class CredentialStore {
  private path: string;
  constructor(
    private directory: string,
    private cipher = protectSecret,
    namespace = 'gemini',
  ) {
    if (!/^[a-z]{3,20}$/.test(namespace)) throw new Error('Proveedor no válido.');
    this.path = resolve(directory, namespace + '.dpapi');
  }
  async get() {
    try {
      return await this.cipher(await readFile(this.path, 'utf8'), true);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  async exists() {
    try {
      await readFile(this.path);
      return true;
    } catch {
      return false;
    }
  }
  async save(key: string) {
    const encrypted = await this.cipher(key);
    await mkdir(this.directory, { recursive: true });
    await writeFile(this.path + '.tmp', encrypted, { mode: 0o600 });
    await rename(this.path + '.tmp', this.path);
  }
  async remove() {
    await rm(this.path, { force: true });
  }
}
