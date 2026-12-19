// The part of the ADB-over-network protocol needed to run one shell command on a Fire TV.
// Implemented with `node:net` and `node:crypto` so no platform-tools download is required.
import { connect } from 'node:net';
import {
  constants,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  privateEncrypt,
  type KeyObject,
} from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const ADB_PORT = 5555;
const UNREACHABLE =
  'E805 · No se pudo conectar con el Fire TV. Activa la depuración ADB y revisa la red.';
const UNAUTHORISED =
  'E806 · Acepta «Permitir depuración» en el televisor y vuelve a pulsar Enviar.';
/** DigestInfo header for SHA-1: ADB signs the random token as if it were a digest. */
const SHA1_PREFIX = Buffer.from('3021300906052b0e03021a05000414', 'hex');
const AUTH = { token: 1, signature: 2, publicKey: 3 };

/** The key this computer is remembered by; the television asks once for each new key. */
export function loadAdbKey(path: string): KeyObject {
  if (existsSync(path)) return createPrivateKey(readFileSync(path));
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return privateKey;
}

const littleEndian = (value: bigint, bytes: number) => {
  const buffer = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) buffer[i] = Number((value >> BigInt(8 * i)) & 0xffn);
  return buffer;
};

/** Android's own public key layout (mincrypt), as `adbd` expects it. */
export function androidPublicKey(key: KeyObject) {
  const jwk = createPublicKey(key).export({ format: 'jwk' });
  const n = BigInt(`0x${Buffer.from(jwk.n!, 'base64url').toString('hex')}`);
  const e = BigInt(`0x${Buffer.from(jwk.e!, 'base64url').toString('hex')}`);
  const word = 1n << 32n;
  // Newton iteration for the inverse of n modulo 2^32.
  let inverse = 1n;
  for (let i = 0; i < 6; i++) inverse = (inverse * (2n - n * inverse)) % word;
  const n0inv = (word - ((inverse + word) % word)) % word;
  const rr = (1n << 4096n) % n;
  const raw = Buffer.concat([
    littleEndian(64n, 4),
    littleEndian(n0inv, 4),
    littleEndian(n, 256),
    littleEndian(rr, 256),
    littleEndian(e, 4),
  ]);
  return `${raw.toString('base64')} localcast@pc`;
}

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

/** Connects, authorises, runs `command` and returns what it printed. */
export function adbShell(
  host: string,
  key: KeyObject,
  command: string,
  options: { port?: number; timeoutMs?: number; approvalMs?: number } = {},
) {
  const { port = ADB_PORT, timeoutMs = 10000 } = options;
  const approvalMs = options.approvalMs ?? timeoutMs * 3;
  return new Promise<string>((resolve, reject) => {
    const socket = connect({ host, port });
    let pending = Buffer.alloc(0);
    let output = '';
    let signed = false;
    let offered = false;
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(output);
    };
    const expire = () => finish(new Error(offered ? UNAUTHORISED : UNREACHABLE));
    let timer = setTimeout(expire, timeoutMs);

    const receive = (type: string, arg0: number, data: Buffer) => {
      if (type === 'AUTH' && arg0 === AUTH.token) {
        if (!signed) {
          signed = true;
          const signature = privateEncrypt(
            { key, padding: constants.RSA_PKCS1_PADDING },
            Buffer.concat([SHA1_PREFIX, data]),
          );
          socket.write(frame('AUTH', AUTH.signature, 0, signature));
        } else if (!offered) {
          // Unknown key: the television now shows a prompt, which needs a person.
          offered = true;
          clearTimeout(timer);
          timer = setTimeout(expire, approvalMs);
          const publicKey = Buffer.from(`${androidPublicKey(key)}\0`);
          socket.write(frame('AUTH', AUTH.publicKey, 0, publicKey));
        } else finish(new Error(UNAUTHORISED));
      } else if (type === 'CNXN') {
        offered = false;
        clearTimeout(timer);
        timer = setTimeout(expire, timeoutMs);
        socket.write(frame('OPEN', 1, 0, Buffer.from(`shell:${command}\0`)));
      } else if (type === 'WRTE') {
        output += data.toString('utf8');
        if (output.length > 65536) finish(new Error(UNREACHABLE));
        else socket.write(frame('OKAY', 1, arg0));
      } else if (type === 'CLSE') finish();
    };

    socket.on('connect', () =>
      socket.write(frame('CNXN', 0x01000000, 4096, Buffer.from('host::\0'))),
    );
    socket.on('error', () => finish(new Error(UNREACHABLE)));
    socket.on('close', () => expire());
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (!done && pending.length >= 24) {
        const length = pending.readUInt32LE(12);
        if (length > 1 << 20) return finish(new Error(UNREACHABLE));
        if (pending.length < 24 + length) return;
        const data = pending.subarray(24, 24 + length);
        const type = pending.toString('ascii', 0, 4);
        const arg0 = pending.readUInt32LE(4);
        pending = pending.subarray(24 + length);
        try {
          receive(type, arg0, data);
        } catch {
          finish(new Error(UNREACHABLE));
        }
      }
    });
  });
}
