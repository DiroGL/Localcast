import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import { createPublicKey, generateKeyPairSync, publicDecrypt, constants } from 'node:crypto';
import { androidPublicKey } from '../apps/server/src/cast/adb.js';
import { FireTvClient } from '../apps/server/src/cast/firetv.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const TOKEN = Buffer.alloc(20, 7);
const ONLINE = Buffer.from('device::\0');

function frame(command: string, arg0: number, arg1: number, data: Buffer = Buffer.alloc(0)) {
  const header = Buffer.alloc(24);
  header.write(command, 0, 'ascii');
  header.writeUInt32LE(arg0, 4);
  header.writeUInt32LE(arg1, 8);
  header.writeUInt32LE(data.length, 12);
  header.writeUInt32LE(
    data.reduce((sum, byte) => sum + byte, 0),
    16,
  );
  header.writeUInt32LE(~header.readUInt32LE(0) >>> 0, 20);
  return Buffer.concat([header, data]);
}

/** A device that speaks enough of the ADB protocol to authorise and run shell commands. */
async function fakeFireTv({
  accept = true,
  packages = ['org.videolan.vlc'],
  wakefulness = 'Awake',
} = {}) {
  const commands: string[] = [];
  let trusted = false;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    let pending = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 24 && pending.length >= 24 + pending.readUInt32LE(12)) {
        const command = pending.toString('ascii', 0, 4);
        const arg0 = pending.readUInt32LE(4);
        const data = pending.subarray(24, 24 + pending.readUInt32LE(12));
        pending = pending.subarray(24 + data.length);
        if (command === 'CNXN') socket.write(frame('AUTH', 1, 0, TOKEN));
        else if (command === 'AUTH' && arg0 === 2) {
          const signed = publicDecrypt(
            { key: createPublicKey(privateKey), padding: constants.RSA_PKCS1_PADDING },
            data,
          );
          assert.deepEqual(signed.subarray(-20), TOKEN);
          socket.write(
            trusted ? frame('CNXN', 0x01000000, 4096, ONLINE) : frame('AUTH', 1, 0, TOKEN),
          );
        } else if (command === 'AUTH' && arg0 === 3) {
          // The television asks its owner; no answer means the prompt is still on screen.
          if (!accept) return;
          trusted = true;
          socket.write(frame('CNXN', 0x01000000, 4096, ONLINE));
        } else if (command === 'OPEN') {
          const shell = data.toString('utf8').replace(/^shell:|\0$/g, '');
          commands.push(shell);
          const output = shell.startsWith('pm list packages')
            ? packages.map((name) => `package:${name}\n`).join('')
            : shell === 'dumpsys power'
              ? `  mWakefulness=${wakefulness}
`
              : shell === 'wm size'
                ? 'Physical size: 1280x720\n'
                : 'ok\n';
          socket.write(frame('OKAY', 50, arg0));
          socket.write(frame('WRTE', 50, arg0, Buffer.from(output)));
          socket.write(frame('CLSE', 50, arg0));
        }
      }
    });
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const port = (server.address() as { port: number }).port;
  const close = () => {
    sockets.forEach((socket) => socket.destroy());
    server.close();
  };
  return { port, commands, close };
}

const STREAM = 'http://192.0.2.2:3001/live/one/cast.m3u8?audio=1';
const clientFor = (port: number, timeoutMs = 1000) =>
  new FireTvClient('127.0.0.1', privateKey, { port, timeoutMs, tapAfterMs: [1, 1] });

test('VLC is told to play the broadcast, reported as playing, and closed on stop', async () => {
  const fake = await fakeFireTv();
  const client = clientFor(fake.port);
  const states: string[] = [];
  client.on('player', (status) => states.push(status.state));
  await client.launch();
  await client.load(STREAM, 'Canal uno');
  assert.deepEqual(states, ['PLAYING']);
  const start = fake.commands.find((command) => command.startsWith('am start'))!;
  assert.match(start, /android\.intent\.action\.VIEW/);
  assert.ok(start.includes(`'${STREAM}'`));
  assert.ok(start.endsWith('org.videolan.vlc'));
  await client.stopApp();
  assert.equal(fake.commands.at(-1), 'am force-stop org.videolan.vlc');
  fake.close();
});

test('without VLC the Silk browser shows only the video and is tapped to start it', async () => {
  const fake = await fakeFireTv({ packages: [] });
  const client = clientFor(fake.port);
  await client.launch();
  await client.load(STREAM, 'Canal uno');
  const opened = fake.commands.findIndex((command) => command.startsWith('am start'));
  const start = fake.commands[opened];
  assert.ok(start.includes("'http://192.0.2.2:3001/ver?tv=1&solo=1'"));
  assert.ok(start.endsWith('com.amazon.cloud9'));
  // Silk blocks autoplay: a tap in the middle of the screen is the press it asks for.
  assert.deepEqual(fake.commands.slice(opened + 1), [
    'wm size',
    'input tap 640 360',
    'input tap 640 360',
  ]);
  fake.close();
});

test('stopping while Silk is still loading does not tap the television', async () => {
  const fake = await fakeFireTv({ packages: [] });
  const client = new FireTvClient('127.0.0.1', privateKey, {
    port: fake.port,
    timeoutMs: 1000,
    tapAfterMs: [200],
  });
  await client.launch();
  const loading = client.load(STREAM, 'Canal uno');
  await new Promise((later) => setTimeout(later, 100));
  await client.stopApp();
  await loading;
  assert.equal(
    fake.commands.some((command) => command.startsWith('input tap')),
    false,
  );
  fake.close();
});

test('an unanswered authorisation prompt and a closed port explain what to do', async () => {
  const fake = await fakeFireTv({ accept: false });
  await assert.rejects(clientFor(fake.port, 300).launch(), /^Error: E806/);
  fake.close();
  await assert.rejects(clientFor(fake.port, 300).launch(), /^Error: E805/);
});

test('a sleeping Fire TV is reported and left asleep', async () => {
  const fake = await fakeFireTv({ wakefulness: 'Asleep' });
  await assert.rejects(clientFor(fake.port).launch(), /^Error: E807/);
  assert.deepEqual(fake.commands, ['dumpsys power']);
  fake.close();
});

test('the public key uses the Android layout', () => {
  const [encoded, owner] = androidPublicKey(privateKey).split(' ');
  const raw = Buffer.from(encoded, 'base64');
  assert.equal(owner, 'localcast@pc');
  assert.equal(raw.length, 524);
  assert.equal(raw.readUInt32LE(0), 64);
  assert.equal(raw.readUInt32LE(520), 65537);
  // n0inv is -1/n mod 2^32, so n[0] * n0inv ends in all ones.
  const product = (BigInt(raw.readUInt32LE(8)) * BigInt(raw.readUInt32LE(4))) % (1n << 32n);
  assert.equal(product, (1n << 32n) - 1n);
});
