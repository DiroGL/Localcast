// Publishes release/Localcast.exe as a GitHub Release, which is where installed copies of
// Localcast look for updates when they start. It builds with Crear-EXE.cmd, like everything else.
//
// It never merges, never pushes and never touches main: the release is attached to a commit
// that is already on GitHub, and it refuses to run otherwise.
//
//   npm run release                 build, check and publish the version in package.json
//   npm run release -- --dry-run    do every check and show what would be published
//   npm run release -- --skip-build use the release/Localcast.exe that is already there
//   npm run release -- --notes "Qué cambia"
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The same repository the installed app asks (apps/server/src/updater.ts).
const REPOSITORY = 'DiroGL/Localcast';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const notesAt = args.indexOf('--notes');
const notes = notesAt >= 0 ? (args[notesAt + 1] ?? '') : '';

const fail = (message) => {
  console.error('\n' + message);
  process.exit(1);
};
const run = (command, list, options = {}) =>
  spawnSync(command, list, { cwd: root, encoding: 'utf8', shell: false, ...options });
const output = (command, list) => {
  const result = run(command, list);
  if (result.error || result.status !== 0)
    fail(`No se pudo ejecutar ${command} ${list.join(' ')}\n${result.stderr || result.error}`);
  return result.stdout.trim();
};

const version = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`La versión "${version}" de package.json no es X.Y.Z.`);
const tag = `v${version}`;

// 1. Nothing is published twice, and gh must be there and signed in.
if (run('gh', ['--version']).error) fail('Necesitas la CLI de GitHub (gh) instalada.');
if (run('gh', ['auth', 'status']).status !== 0) fail('Inicia sesión con: gh auth login');
const existing = run('gh', ['release', 'view', tag, '--repo', REPOSITORY]);
if (existing.status === 0)
  fail(`La Release ${tag} ya existe. Sube la versión en package.json antes de publicar otra.`);

// 2. The release is attached to a commit GitHub already has, never to one that is only here.
const commit = output('git', ['rev-parse', 'HEAD']);
const branches = output('git', ['branch', '-r', '--contains', commit])
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean);
if (!branches.length)
  fail(
    `El commit ${commit.slice(0, 7)} no está en GitHub. Sube tu rama primero: este script no hace push.`,
  );
const dirty = output('git', ['status', '--porcelain']);
if (dirty && !flag('--allow-dirty'))
  fail(
    'Hay cambios sin confirmar: el EXE incluiría cosas que la Release no tendría en su commit.\n' +
      'Confirma y sube tus cambios, o usa --allow-dirty si es a propósito.\n' +
      dirty,
  );

// 3. The executable, built the usual way.
if (!flag('--skip-build')) {
  console.log('Creando el ejecutable con Crear-EXE.cmd...');
  // By absolute path: cmd.exe does not look in the current folder on every Windows setup.
  const build = run('cmd.exe', ['/c', resolve(root, 'Crear-EXE.cmd'), '--no-pause'], {
    stdio: 'inherit',
  });
  if (build.status !== 0) fail('Crear-EXE.cmd no terminó bien.');
}
const exe = resolve(root, 'release', 'Localcast.exe');
const manifest = resolve(root, 'release', 'package-manifest.json');
if (!existsSync(exe) || !existsSync(manifest))
  fail('No existe release/Localcast.exe. Ejecuta Crear-EXE.cmd o quita --skip-build.');
const built = JSON.parse(readFileSync(manifest, 'utf8')).version;
if (built !== version)
  fail(`release/Localcast.exe es la versión ${built}, no la ${version}. Vuelve a crearlo.`);

console.log(`\nRelease ${tag} sobre el commit ${commit.slice(0, 7)} (${branches.join(', ')})`);
console.log(`Archivo: release/Localcast.exe${dirty ? ' (con cambios sin confirmar)' : ''}`);
// npm takes "--dry-run" for itself and does not pass it on, so its own setting counts too.
if (flag('--dry-run') || process.env.npm_config_dry_run === 'true') {
  console.log('\n--dry-run: no se ha publicado nada.');
  process.exit(0);
}

// 4. Published as a normal release, not a draft or a pre-release, so installed copies see it.
const created = run(
  'gh',
  [
    'release',
    'create',
    tag,
    exe,
    '--repo',
    REPOSITORY,
    '--target',
    commit,
    '--title',
    `Localcast ${version}`,
    '--notes',
    notes || `Localcast ${version}`,
    '--latest',
  ],
  { stdio: 'inherit' },
);
if (created.status !== 0) fail('GitHub no aceptó la Release.');

// 5. Installed copies only update to an installer whose SHA-256 GitHub states.
const digest = output('gh', [
  'api',
  `repos/${REPOSITORY}/releases/tags/${tag}`,
  '--jq',
  '.assets[] | select(.name=="Localcast.exe") | .digest',
]);
if (!/^sha256:[0-9a-f]{64}$/.test(digest))
  fail(
    `La Release ${tag} está publicada, pero GitHub no muestra el SHA-256 de Localcast.exe (${digest || 'vacío'}).\n` +
      'Sin él las copias instaladas no la ofrecerán.',
  );
console.log(`\nPublicada: https://github.com/${REPOSITORY}/releases/tag/${tag}\n${digest}`);
