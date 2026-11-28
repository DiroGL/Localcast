import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { castAccess } from '../apps/server/src/cast/http.js';
import { security } from '../apps/server/src/http.js';

const video = '/live/00000000-0000-4000-8000-000000000000/720p/index.m3u8';

async function run(allowed: boolean, method: string, path: string) {
  const server = createServer((req, res) => {
    security(res);
    const access = castAccess(() => allowed, req, res, path);
    if (access === 'handled') return;
    res.writeHead(200, { 'X-Access': access });
    res.end();
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const response = await new Promise<{ status: number; headers: Record<string, unknown> }>(
    (ready, reject) => {
      const { port } = server.address() as AddressInfo;
      const call = request({ host: '127.0.0.1', port, method, path }, (res) => {
        res.resume();
        res.on('end', () => ready({ status: res.statusCode!, headers: res.headers }));
      });
      call.on('error', reject);
      call.end();
    },
  );
  await new Promise<void>((done) => server.close(() => done()));
  return response;
}

test('the casting receiver gets CORS for live video, including its preflight', async () => {
  const get = await run(true, 'GET', video);
  assert.equal(get.headers['x-access'], 'cast');
  assert.equal(get.headers['access-control-allow-origin'], '*');
  assert.equal(get.headers['cross-origin-resource-policy'], 'cross-origin');
  assert.match(String(get.headers['access-control-allow-headers']), /Range/);
  const preflight = await run(true, 'OPTIONS', video);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], '*');
  assert.equal((await run(true, 'HEAD', video)).headers['x-access'], 'cast');
});

test('other devices, other routes and other methods keep the strict policy', async () => {
  for (const [allowed, method, path] of [
    [false, 'GET', video],
    [false, 'OPTIONS', video],
    [true, 'GET', '/view-api/status'],
    [true, 'GET', '/api/bootstrap'],
    [true, 'OPTIONS', '/api/cast/start'],
    [true, 'GET', '/ver'],
    [true, 'POST', video],
  ] as const) {
    const response = await run(allowed, method, path);
    assert.equal(response.headers['x-access'], 'viewer', `${method} ${path}`);
    assert.equal(response.headers['access-control-allow-origin'], undefined);
    assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
  }
});
