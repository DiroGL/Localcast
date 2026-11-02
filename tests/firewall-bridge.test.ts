import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { FirewallBridge } from '../apps/server/src/firewall.js';

test(
  'lazy permission connects an authenticated Windows pipe and reuses it without touching firewall',
  { skip: process.platform !== 'win32', timeout: 30000 },
  async () => {
    const session = randomUUID();
    let launches = 0;
    let host: ReturnType<typeof spawn> | undefined;
    let diagnostic = '';
    const bridge = new FirewallBridge(session, false, async () => {
      launches++;
      host = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          resolve('tests/pipe-host.ps1'),
          '-SessionId',
          session,
          '-OwnerPid',
          String(process.pid),
        ],
        { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      host.stderr!.on('data', (chunk) => {
        diagnostic += chunk.toString();
      });
    });
    bridge.start();
    try {
      await delay(100);
      assert.equal(launches, 0);
      assert.equal(bridge.state.connected, false);
      await Promise.all([bridge.ensureConnected(), bridge.ensureConnected()]);
      assert.equal(launches, 1);
      assert.equal(bridge.state.connected, true, diagnostic || 'Pipe did not connect.');
      assert.equal(bridge.state.enabled, false);
      await bridge.request('open', '192.168.7.52');
      assert.equal(bridge.state.enabled, true);
      await bridge.request('close');
      assert.equal(bridge.state.enabled, false);
      await bridge.ensureConnected();
      assert.equal(launches, 1);
      await bridge.request('open', '192.168.7.52');
      assert.equal(bridge.state.enabled, true);
    } finally {
      await bridge.close();
      host?.kill();
    }
  },
);
