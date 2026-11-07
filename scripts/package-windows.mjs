import { createReadStream, existsSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = resolve(root, '.cache/windows-package');
const release = resolve(root, 'release');
const packageJson = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));

function run(file, args, options = {}) {
  return new Promise((ready, reject) => {
    const child = spawn(file, args, {
      cwd: root,
      windowsHide: true,
      stdio: 'inherit',
      shell: false,
      ...options,
    });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? ready() : reject(new Error(`${file} terminó con código ${code}.`)),
    );
  });
}

async function hash(file) {
  const value = createHash('sha256');
  for await (const chunk of createReadStream(file)) value.update(chunk);
  return value.digest('hex');
}

async function removeOwned(directory) {
  const target = resolve(directory);
  if (!target.startsWith(cache + sep))
    throw new Error('Ruta de limpieza fuera de la caché de empaquetado.');
  await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

async function cachedDownload(name, url) {
  const file = resolve(cache, name);
  if (!existsSync(file)) {
    const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`No se pudo descargar ${name} (${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    await writeFile(file + '.tmp', bytes);
    await rename(file + '.tmp', file);
  }
  return readFile(file, 'utf8');
}

async function filesIn(folder) {
  const result = [];
  for (const item of await readdir(folder, { withFileTypes: true })) {
    const file = resolve(folder, item.name);
    if (item.isSymbolicLink()) throw new Error('No se admiten enlaces en el paquete.');
    if (item.isDirectory()) result.push(...(await filesIn(file)));
    else if (item.isFile()) result.push(file);
  }
  return result.sort();
}

async function reservePort() {
  const socket = createServer();
  await new Promise((ready, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', ready);
  });
  return { socket, port: socket.address().port };
}

async function main() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('El generador requiere Windows x64 y Node x64.');
  if (major < 22 || (major === 22 && minor < 13))
    throw new Error('Se requiere Node.js 22.13 o posterior.');
  const compiler = resolve(
    process.env.WINDIR || 'C:/Windows',
    'Microsoft.NET/Framework64/v4.0.30319/csc.exe',
  );
  if (!existsSync(compiler))
    throw new Error('No se encuentra el compilador de .NET Framework de Windows.');
  await mkdir(cache, { recursive: true });
  await mkdir(release, { recursive: true });
  const work = await mkdtemp(resolve(cache, 'build-'));
  const stage = resolve(work, 'payload');
  await mkdir(stage);
  const put = async (source, target) => {
    const destination = resolve(stage, target);
    if (!destination.startsWith(stage + sep)) throw new Error('Ruta fuera del paquete.');
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(resolve(root, source), destination);
  };
  const tree = async (folder, allowed) => {
    for (const file of await filesIn(resolve(root, folder))) {
      const name = relative(root, file).replaceAll('\\', '/');
      if (allowed(name)) await put(file, name);
    }
  };
  try {
    console.log(
      'Preparando los archivos de distribución (sin listas, bases de datos ni registros)...',
    );
    const csharpOptions = [
      '/nologo',
      '/optimize+',
      '/target:winexe',
      '/platform:x64',
      '/r:System.Windows.Forms.dll',
      '/r:System.Drawing.dll',
      '/r:System.IO.Compression.dll',
      '/r:System.Web.Extensions.dll',
      '/r:Microsoft.CSharp.dll',
      `/win32manifest:${resolve(root, 'windows/package/Localcast.manifest')}`,
    ];
    const csharpSources = [
      resolve(root, 'windows/package/LocalcastLauncher.cs'),
      resolve(root, 'windows/package/WindowsIntegration.cs'),
    ];
    const logo = resolve(root, 'apps/web/src/assets/localcast-logo.png');
    if (existsSync(logo)) {
      const icon = resolve(work, 'Localcast.ico');
      await run(
        resolve(
          process.env.SystemRoot || 'C:/Windows',
          'System32/WindowsPowerShell/v1.0/powershell.exe',
        ),
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          resolve(root, 'windows/package/Make-Icon.ps1'),
          '-Source',
          logo,
          '-Destination',
          icon,
        ],
      );
      csharpOptions.push(`/win32icon:${icon}`);
    }
    const uninstaller = resolve(work, 'LocalcastUninstaller.exe');
    await run(compiler, [
      ...csharpOptions,
      '/main:LocalcastUninstaller',
      `/out:${uninstaller}`,
      `/resource:${resolve(root, 'windows/package/Remove-Firewall.ps1')},Remove-Firewall.ps1`,
      `/resource:${resolve(root, 'windows/package/Finish-Uninstall.ps1')},Finish-Uninstall.ps1`,
      ...csharpSources,
      resolve(root, 'windows/package/LocalcastUninstaller.cs'),
    ]);
    await run(uninstaller, ['--self-test', resolve(work, 'uninstaller test')]);
    await put(uninstaller, 'bin/LocalcastUninstaller.exe');
    // Explicit allowlist: never copy the project root, data/, runtime/ or node_modules/ wholesale.
    await tree('dist/apps/server', (name) => name.endsWith('.js'));
    await tree('dist/packages', (name) => name.endsWith('.js'));
    await tree('dist/web', (name) => /\.(html|js|css|png|svg|webp|jpg|jpeg|woff2?)$/i.test(name));
    for (const name of ['ffmpeg.exe', 'ffprobe.exe'])
      await put(`tools/ffmpeg/bin/${name}`, `tools/ffmpeg/bin/${name}`);
    await put(
      'tools/media-host/Localcast.MediaHost.exe',
      'tools/media-host/Localcast.MediaHost.exe',
    );
    await put('windows/launcher/Request-Firewall.ps1', 'windows/launcher/Request-Firewall.ps1');
    await put('windows/firewall/FirewallHelper.ps1', 'windows/firewall/FirewallHelper.ps1');
    await put('tools/ffmpeg/LICENSE', 'licenses/FFmpeg-LICENSE.txt');
    await put('tools/ffmpeg/README.txt', 'licenses/FFmpeg-README.txt');
    for (const name of [
      'react',
      'react-dom',
      'scheduler',
      'hls.js',
      'lucide-react',
      'core-js',
      'flag-icons',
    ]) {
      await put(`node_modules/${name}/LICENSE`, `licenses/${name}-LICENSE.txt`);
    }
    console.log(`Incluyendo Node ${process.version} y comprobando su SHA-256 oficial...`);
    const checksums = await cachedDownload(
      `node-${process.version}-SHASUMS256.txt`,
      `https://nodejs.org/download/release/${process.version}/SHASUMS256.txt`,
    );
    const expected = checksums
      .split(/\r?\n/)
      .find((line) => line.trim().endsWith(' win-x64/node.exe'))
      ?.split(/\s+/)[0];
    if (!expected || expected !== (await hash(process.execPath)))
      throw new Error('El Node instalado no coincide con el binario oficial de Windows x64.');
    const nodeLicense = await cachedDownload(
      `node-${process.version}-LICENSE.txt`,
      `https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`,
    );
    await mkdir(resolve(stage, 'licenses'), { recursive: true });
    await writeFile(resolve(stage, 'licenses/Node-LICENSE.txt'), nodeLicense);
    await put(process.execPath, 'bin/node.exe');
    await writeFile(
      resolve(stage, 'package.json'),
      JSON.stringify(
        { name: 'localcast-studio', version: packageJson.version, private: true, type: 'module' },
        null,
        2,
      ),
    );
    await writeFile(
      resolve(stage, 'licenses/THIRD-PARTY.txt'),
      [
        'Localcast incluye Node.js, FFmpeg y las bibliotecas de su interfaz.',
        'Las licencias y avisos de terceros se conservan en esta carpeta.',
        `Node.js: https://github.com/nodejs/node/tree/${process.version}`,
        'FFmpeg: distribución estática sin modificar de https://www.gyan.dev/ffmpeg/builds/',
        'La versión, configuración, licencia y referencia al código fuente de FFmpeg están en FFmpeg-README.txt.',
        'Las bibliotecas de la interfaz se incluyen en los archivos JavaScript compilados.',
      ].join('\r\n'),
    );
    const entries = async () =>
      Promise.all(
        (await filesIn(stage)).map(async (file) => ({
          path: relative(stage, file).replaceAll('\\', '/'),
          sha256: await hash(file),
          size: (await stat(file)).size,
        })),
      );
    const initial = await entries();
    const launcherHash = await hash(resolve(root, 'windows/package/LocalcastLauncher.cs'));
    const manifestHash = await hash(resolve(root, 'windows/package/Localcast.manifest'));
    const buildId = createHash('sha256')
      .update(
        JSON.stringify({
          version: packageJson.version,
          node: process.version,
          launcherHash,
          manifestHash,
          files: initial,
        }),
      )
      .digest('hex')
      .slice(0, 20);
    await writeFile(
      resolve(stage, 'localcast.package.json'),
      JSON.stringify({ format: 1, version: packageJson.version, buildId, node: process.version }),
    );
    const manifest = {
      format: 1,
      buildId,
      version: packageJson.version,
      node: process.version,
      files: await entries(),
    };
    await writeFile(resolve(work, 'package-manifest.json'), JSON.stringify(manifest));
    console.log('Comprimiendo los componentes del ejecutable...');
    await run(
      resolve(
        process.env.SystemRoot || 'C:/Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        resolve(root, 'windows/package/Compress-Payload.ps1'),
        '-Source',
        stage,
        '-Destination',
        resolve(work, 'payload.zip'),
      ],
    );
    const candidate = resolve(work, 'Localcast.exe');
    console.log('Compilando el lanzador autoextraíble...');
    await run(compiler, [
      ...csharpOptions,
      '/main:LocalcastLauncher',
      `/resource:${resolve(work, 'payload.zip')},payload.zip`,
      `/resource:${resolve(work, 'package-manifest.json')},package-manifest.json`,
      `/resource:${logo},startup-logo.png`,
      `/out:${candidate}`,
      ...csharpSources,
    ]);
    console.log(
      'Probando el EXE con sus herramientas incluidas, sin navegador, UAC ni datos personales...',
    );
    const first = await reservePort(),
      second = await reservePort();
    await Promise.all([
      new Promise((ready) => first.socket.close(ready)),
      new Promise((ready) => second.socket.close(ready)),
    ]);
    await run(candidate, [
      '--self-test',
      resolve(work, 'self test'),
      String(first.port),
      String(second.port),
    ]);
    // Publish only a complete, tested executable. Keep the previous release if any earlier step fails.
    await copyFile(candidate, resolve(release, 'Localcast.exe.tmp'));
    await rename(resolve(release, 'Localcast.exe.tmp'), resolve(release, 'Localcast.exe'));
    await writeFile(resolve(release, 'package-manifest.json'), JSON.stringify(manifest, null, 2));
    const size = (await stat(resolve(release, 'Localcast.exe'))).size;
    console.log(
      `Listo: release/Localcast.exe (${(size / 1024 / 1024).toFixed(1)} MB), versión ${packageJson.version}, compilación ${buildId}.`,
    );
  } finally {
    await removeOwned(work);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
