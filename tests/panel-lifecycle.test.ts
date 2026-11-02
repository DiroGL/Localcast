import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { PanelLifecycle } from '../apps/server/src/panel-lifecycle.js';

test('startup does not exit before the first panel has connected', async () => {
  let exits = 0;
  const panels = new PanelLifecycle(() => exits++, 20);
  await delay(60);
  assert.equal(exits, 0);
  panels.dispose();
});

test('only the last panel closes the application, and reload cancels pending shutdown', async () => {
  let exits = 0;
  const panels = new PanelLifecycle(() => exits++, 30);
  const first = panels.connect();
  const second = panels.connect();
  first();
  first(); // A socket may report close more than once.
  await delay(60);
  assert.equal(exits, 0);
  second();
  const reloaded = panels.connect();
  await delay(60);
  assert.equal(exits, 0);
  reloaded();
  await delay(60);
  assert.equal(exits, 1);
  panels.dispose();
});

test('explicit shutdown cancels an automatic shutdown already scheduled', async () => {
  let exits = 0;
  const panels = new PanelLifecycle(() => exits++, 20);
  panels.connect()();
  panels.dispose();
  await delay(60);
  assert.equal(exits, 0);
});
