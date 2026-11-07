import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeError, isRecoverablePlaybackError } from '../packages/shared/src/errors.js';
import { json } from '../apps/server/src/http.js';
import type { ServerResponse } from 'node:http';

test('stall reports the observed condition without claiming a confirmed network failure', () => {
  const message = describeError('La fuente dejó de enviar datos. Emisión detenida.');
  assert.match(message, /^E101\b/);
  assert.ok(message.length < 85);
  assert.ok(!/proveedor|conexión|diagnóstico/i.test(message));
  assert.equal(describeError(message), message);
});

test('connection, quota, access, format and storage errors have different actionable codes', () => {
  for (const [input, code] of [
    ['fetch failed', 'E303'],
    ['HTTP 403 Forbidden', 'E201'],
    ['HTTP 429', 'E202'],
    ['ENOSPC', 'E402'],
    ['El navegador no pudo reproducir esta fuente.', 'E104'],
    ['Se alcanzó el límite de espacio temporal.', 'E401'],
  ])
    assert.ok(describeError(input).startsWith(code));
  assert.match(describeError('[LC-MEDIA-001] cualquier texto antiguo'), /^E101\b/);
  assert.ok(!isRecoverablePlaybackError('HTTP 403 Forbidden'));
  assert.ok(!isRecoverablePlaybackError('ENOSPC'));
  assert.ok(isRecoverablePlaybackError('La fuente dejó de enviar datos.'));
});

test('unknown errors have a short generic code and never reveal private sources', () => {
  const message = describeError(
    new Error('Elige otra lista: https://example.test/private/user/password'),
  );
  assert.match(message, /^E001\b/);
  assert.ok(!message.includes('example.test'));
  assert.ok(!message.includes('password'));
  assert.match(describeError('fallo 1403'), /^E001\b/);
});

test('HTTP errors are formatted centrally without changing successes or status codes', () => {
  let status = 0,
    payload = '';
  const response = {
    writeHead(code: number) {
      status = code;
    },
    end(body: string) {
      payload = body;
    },
  } as unknown as ServerResponse;
  json(response, { error: 'fetch failed', retry: true }, 503);
  assert.equal(status, 503);
  assert.equal(JSON.parse(payload).retry, true);
  assert.match(JSON.parse(payload).error, /^E303\b/);
  json(response, { ok: true });
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(payload), { ok: true });
});
