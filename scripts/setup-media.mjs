import { createWriteStream, createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, readdir, copyFile, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { prepareMediaHost } from './setup-host.mjs';

await prepareMediaHost();

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tools = resolve(root, 'tools');
const target = resolve(tools, 'ffmpeg');
const destination = resolve(target, 'bin');
if (process.platform !== 'win32')
  throw new Error(
    'Este instalador está preparado para Windows. En otro sistema instala FFmpeg y FFprobe en PATH.',
  );
if (
  existsSync(resolve(destination, 'ffmpeg.exe')) &&
  existsSync(resolve(destination, 'ffprobe.exe'))
) {
  console.log('FFmpeg y FFprobe ya están en tools/ffmpeg/bin.');
  process.exit(0);
}
const base = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';
const downloads = resolve(tools, 'downloads');
await mkdir(downloads, { recursive: true });
const archive = resolve(downloads, 'ffmpeg-release-essentials.zip');
const extract = resolve(downloads, `extract-${Date.now()}`);
const checksumRes = await fetch(base + '.sha256', { signal: AbortSignal.timeout(30000) });
if (!checksumRes.ok) throw new Error('No se pudo obtener la suma de verificación de FFmpeg.');
const checksum = (await checksumRes.text()).match(/\b[a-f0-9]{64}\b/i)?.[0].toLowerCase();
if (!checksum) throw new Error('La suma de verificación publicada no es válida.');
async function hash(path) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
}
if (!existsSync(archive) || (await hash(archive)) !== checksum) {
  const versionResponse = await fetch(base + '.ver', { signal: AbortSignal.timeout(30000) });
  const version = versionResponse.ok
    ? (await versionResponse.text()).match(/\b\d+\.\d+(?:\.\d+)?\b/)?.[0]
    : null;
  const mirror = version
    ? `https://github.com/GyanD/codexffmpeg/releases/download/${version}/ffmpeg-${version}-essentials_build.zip`
    : null;
  let completed = false;
  for (const source of [mirror, base].filter(Boolean)) {
    try {
      let offset = 0;
      const metadata = JSON.parse(await readFile(archive + '.json', 'utf8').catch(() => '{}'));
      if (metadata.sha256 === checksum && existsSync(archive)) offset = (await stat(archive)).size;
      console.log(
        `Descargando FFmpeg desde ${source === base ? 'gyan.dev' : 'el espejo oficial de Gyan en GitHub'}…`,
      );
      const response = await fetch(source, {
        signal: AbortSignal.timeout(900000),
        ...(offset ? { headers: { Range: `bytes=${offset}-` } } : {}),
      });
      if (!response.ok || !response.body)
        throw new Error(`Descarga rechazada (${response.status}).`);
      const append =
        offset > 0 &&
        response.status === 206 &&
        response.headers.get('content-range')?.startsWith(`bytes ${offset}-`);
      if (!append) offset = 0;
      await writeFile(archive + '.json', JSON.stringify({ sha256: checksum }));
      let downloaded = offset,
        lastPrint = offset;
      const total = Number(response.headers.get('content-length')) + offset;
      const input = Readable.fromWeb(response.body);
      input.on('data', (chunk) => {
        downloaded += chunk.length;
        if (downloaded - lastPrint > 20 * 1024 * 1024) {
          lastPrint = downloaded;
          console.log(
            `${Math.round(downloaded / 1024 / 1024)} MB / ${Math.round(total / 1024 / 1024)} MB`,
          );
        }
      });
      await pipeline(input, createWriteStream(archive, { flags: append ? 'a' : 'w' }));
      if ((await hash(archive)) !== checksum) {
        await writeFile(archive + '.json', '{}');
        throw new Error('SHA-256 incorrecto.');
      }
      completed = true;
      break;
    } catch (error) {
      console.log(`No terminó esta descarga: ${error.message}`);
    }
  }
  if (!completed)
    throw new Error(
      'No se pudo completar la descarga verificada de FFmpeg. Puedes volver a ejecutar Preparar.cmd.',
    );
}
if ((await hash(archive)) !== checksum)
  throw new Error('La descarga no coincide con el SHA-256 publicado. No se ejecutará ni extraerá.');
console.log('SHA-256 correcto. Extrayendo dentro del proyecto…');
await mkdir(extract, { recursive: true });
// Paths are conveyed through the environment, never interpolated into shell source.
const ps = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archivePath = $env:LOCALCAST_ARCHIVE
$destinationPath = [IO.Path]::GetFullPath($env:LOCALCAST_EXTRACT)
$zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
try {
  foreach ($entry in $zip.Entries) {
    $resolvedEntry = [IO.Path]::GetFullPath((Join-Path $destinationPath $entry.FullName))
    if (-not $resolvedEntry.StartsWith($destinationPath + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Ruta no válida dentro del ZIP.' }
  }
} finally { $zip.Dispose() }
Expand-Archive -LiteralPath $archivePath -DestinationPath $destinationPath -Force`;
await new Promise((done, reject) => {
  const child = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(ps, 'utf16le').toString('base64'),
    ],
    {
      shell: false,
      windowsHide: true,
      stdio: 'inherit',
      env: { ...process.env, LOCALCAST_ARCHIVE: archive, LOCALCAST_EXTRACT: extract },
    },
  );
  child.on('error', reject);
  child.on('close', (code) =>
    code === 0 ? done() : reject(new Error('No se pudo extraer FFmpeg.')),
  );
});
const folder = (await readdir(extract, { withFileTypes: true })).find((entry) =>
  entry.isDirectory(),
);
if (!folder) throw new Error('El archivo de FFmpeg no contiene la estructura esperada.');
const source = resolve(extract, folder.name);
await mkdir(destination, { recursive: true });
for (const binary of ['ffmpeg.exe', 'ffprobe.exe'])
  await copyFile(resolve(source, 'bin', binary), resolve(destination, binary));
for (const name of ['LICENSE', 'README.txt']) {
  if (existsSync(resolve(source, name)))
    await copyFile(resolve(source, name), resolve(target, name));
}
await writeFile(
  resolve(target, 'installation.json'),
  JSON.stringify(
    { source: base, sha256: checksum, installedAt: new Date().toISOString() },
    null,
    2,
  ),
);
const checkedExtract = resolve(extract);
if (!checkedExtract.startsWith(resolve(downloads) + sep))
  throw new Error('Ruta de limpieza fuera de downloads.');
await rm(checkedExtract, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
console.log('FFmpeg y FFprobe preparados. No se ha modificado PATH ni el firewall.');
